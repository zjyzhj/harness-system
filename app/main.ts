/**
 * Harness Bot — Electron 壳
 * Tray(菜单栏) + 主控窗口 + 宠物窗口(无边框透明)
 * 核心逻辑全部在 core/（纯 TS），这里只做宿主桥接。
 */
import { app, BrowserWindow, Tray, Menu, ipcMain, dialog, clipboard, Notification, screen, nativeImage, nativeTheme, shell, safeStorage, systemPreferences, desktopCapturer, globalShortcut, powerSaveBlocker, protocol, session } from "electron";
import { hasActiveShellForBot, getActiveShellCount, killAllActiveShells } from "../core/tool-executor";
import { SecretStore } from "../core/secret-store";
import { EnvStore } from "../core/env-store";
import { FileCheckpointStore } from "../core/file-checkpoint";
import { LocalKnowledgeBase } from "../core/local-rag";
import { IssueBoard } from "../core/issue-board";
import { BudgetGovernor } from "../core/budget-governor";
import { DlpGuard } from "../core/dlp-guard";
import { DryRunStage } from "../core/dry-run-stage";
import { captureWorkspaceSnapshot } from "../core/os-sandbox";
import { registerPowerToolsIpc } from "./host/channels-kb-ipc";
import { registerIntegrationsAndPipelinesIpc } from "./host/integrations-ipc";
import { registerQuickBarHost } from "./host/quickbar-host";
import { registerBrowserCodingIpc } from "./host/browser-coding-ipc";
import { registerConnectIpc } from "./host/connect-ipc";
import { registerBoardDiscoveryIpc } from "./host/board-discovery-ipc";
import { registerExtremeIpc } from "./host/extreme-ipc";
import { registerPluginsIpc } from "./host/plugins-ipc";
import { registerOrgArchitectIpc } from "./host/org-architect-ipc";
import { DecisionInboxStore } from "../core/decision-inbox";
import { globalResourceLocks } from "../core/resource-lock";
import { McpOAuthManager } from "../core/mcp-oauth";
import { PluginKernel } from "../core/plugin-kernel";
import { PluginMarketplace } from "../core/plugin-marketplace";
import { checkGithubReleaseUpdate } from "./host/updater";
import { GroupSessionRunner, pickGroupSession, type GroupProgress, type GroupSessionHooks } from "../core/group-session";
import { join, resolve, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { execFile as execFileCb } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync, mkdirSync, readFileSync, existsSync, unlinkSync, statSync, openSync, readSync, closeSync, readdirSync, watch, realpathSync } from "node:fs";
import { createUsageBook } from "./host/usage";
import { createSemanticRecall, type EmbeddingConfig } from "./host/semantic";
import { EVAL_MODE, prepareEvalHome, runEvalMode } from "./host/eval-mode";
import { pathToFileURL } from "node:url";

// 应用根：electron . 运行时 getAppPath() 返回项目根目录
// bun build 会把 import.meta.url / __dirname 编译成源码路径，不能用于定位运行文件。
const APP_ROOT = app.getAppPath();
const DIST_DIR = join(APP_ROOT, "dist");
import { Store } from "../core/store";
import { AgentRegistry, buildSystemPrompt, inferArchetypeColor, ruleParse } from "../core/agent-registry";
import {
  applyBotPermissionProfile,
  isBotPermissionFactoryBlank,
  isStrictReadOnlyBot,
  resolveDelegatedThreadMode,
  type PermissionEnvContext,
} from "../core/bot-permission-profile";
import { seedBotWelcome } from "../core/bot-onboard";
import { seedGroupWelcome } from "../core/group-onboard";
import { detectChoiceOffer } from "../core/choice-offer";
import { gatewayBindAllowed, isLoopbackHost } from "../core/bot-access";
import { MessageBus } from "../core/message-bus";
import { ProviderCenter } from "../core/provider-center";
import { PersonaGenerator, parseAppearancePick, type AppearancePick } from "../core/persona";
import {
  buildPetMind, formatMindForPrompt, notePetDecision, listPetActivity, extractCompanionFact, levelFromXp, type PetMind,
} from "../core/pet-mind";
import { resolveMotion, traitsBlob } from "../core/pet-motion";
import { expandPhraseToBeats, estimateScriptMs, type PetBeat } from "../core/pet-script";
import type { PetActName } from "../core/pet-director";
import { MigrationV2 } from "../core/migration-v2";
import { SystemKit } from "../core/system-kit";
import { MemorySystem, memoRewriteMessages } from "../core/memory-system";
import { SkillRegistry, BUILTIN_SKILL_TEMPLATES } from "../core/skill-registry";
import { Scheduler } from "../core/scheduler";
import { GroupRegistry } from "../core/group-registry";
import { FileLogger } from "../core/logger";
import { SCHEMA_VERSION, ensureSchema } from "../core/schema";
import { DelegationIsolationHub, isProgressQueryText } from "../core/delegation-isolation";
import { formatMissionAnchor } from "../core/mission-contract";
import { resolveDepartmentTarget } from "../core/section-chief";
import { ProactiveEngine, collectSignals } from "../core/proactive";
import { GatewayServer } from "../core/gateway-server";
import {
  buildInboundExtraSystem,
  buildInboundUserText,
  InboundDedupe,
  parseInboundWebhookBody,
  claimInboundEvent,
  sortInboundEventsByPriority,
  type InboundPriority,
} from "../core/inbound-webhook";
import { isQuietRoutineReply, pickRoutineTranscriptSessionId, stripRoutineToolNoise } from "../core/routine-session";
import { pendingChoice, reactionEffect, toggleReaction } from "../core/message-reaction";
import { appendDelegateStage, findOpenDelegateMessage } from "../core/delegate-trail";
import { branchMessagesBefore, branchSessionTitle } from "../core/thread-branch";
import { formatThreadUsageTip, resolveThreadModel, sumThreadUsage } from "../core/thread-prefs";
import { buildCalendarEvents, LAST_CONCLUSION_CAP, shouldCatchUpOnStart, withRememberedConclusion } from "../core/routine-calendar";
import { ThreadGate } from "../core/thread-gate";
import { RunInspector, formatCallSummary, parseSpokenConsent } from "../core/run-inspector";
import { HostLock } from "../core/host-lock";
import { isAllowedComposioUrl } from "../core/composio";
import { registerG12P2Ipc } from "./host/g12-p2-ipc";
import {
  CloudDesktopBackend,
  DesktopRouter,
  HostDesktopBackend,
  LocalLinuxDesktopBackend,
  detectContainerEngine,
  normalizeComputerPlacement,
  type ComputerPlacement,
} from "../core/desktop-backend";
import { buildInbox, infoItemsFromMessages, needsCount, waitingRunItems, type InboxConsentSource } from "../core/inbox";
import { InboxDoneStore } from "../core/inbox-done";
import { PetSkinRegistry } from "../core/pet-skin";
import { classifyClipboardText, isSelfAppName, profileActiveApp } from "../core/pet/desktop-context";
import { ConsentCenter, capLabel as capLabelOf, consentDecisionChoices, consentHeadline, type ConsentDecision } from "../core/consent-center";
import { isDisplayState, statusLabelOf } from "../core/status-dict";
import { CodingThreadStore } from "../core/coding-thread";
import { CodingPresence, dropCodingDir, gazeCodingDir, type CodingPresenceView } from "../core/coding-presence";
import { BrowserPresence } from "../core/browser-presence";
import { ElectronBrowserHost } from "./host/browser-host";
import { appendCodingActivity } from "../core/coding-activity";
import { codingCliIdentity, resolveAppIdentity, type AppIdentity } from "../core/app-identity";
import { formatObserveText, observeDiskAsync, observeFrontmostAsync, observeProcessesAsync, observeSystem, type ProcessHit } from "../core/system-observe";
import { listInstalledApps, readBotWatch, watchKeywords, writeBotWatch, type BotSystemWatch } from "../core/system-watch";
import { CliAgentPathError, hasActiveCliAgentForBot, resolveAgentCwd } from "../core/cli-agent";
import { hasActiveUpstreamSdkForBot } from "../core/upstream-sdk-runner";
import {
  applyCodingCliPrefs,
  getCodingAgent,
  getCodingCliPrefs,
  invalidateCodingAgentsCache,
  probeCodingAgents,
  testSingleCodingAgent,
  type CodingCliOverride,
  type CodingCliPrefs,
  type CustomCodingCliSpec,
} from "../core/coding-agents";
import { AuditLog } from "../core/audit-log";
import { SystemAccess } from "../core/system-access";
import { BotRuntime } from "../core/bot-runtime";
import { attachPetEntertainment, type PetHost } from "../core/pet";
import { DemoSkillEngine } from "../core/demo-skill";
import { ContactStore } from "../core/contacts";
import { LoginStore } from "../core/login-store";
import { ConnectorStore, CONNECT_INSTALL_CARDS } from "../core/connectors";
import { parseRunAt } from "../core/runtime/tool-helpers";
import { Vault } from "../core/vault";
import { OfflinePersona } from "../core/offline-persona";
import { ToolExecutor } from "../core/tool-executor";
import { McpClient, type McpServerConfig } from "../core/mcp-client";
import { COMPUTER_MCP_ID, ensureBuiltinMcpServers, isBuiltinMcpId, mcpServersForClient } from "../core/builtin-mcp";
import { buildComputerSteps, computerMcpConfig, ensureManagedUv, humanizeComputerError, warmComputerUseKit, type ComputerUseStatus } from "../core/computer-use-setup";
import { CompanionEngine } from "../core/companion";
import {
  parsePetIntent,
  parsePetIntentsRule,
  shouldUseDirectorModel,
  directorSystemPrompt,
  directorUserPrompt,
  parseDirectorIntents,
  type PetIntent,
} from "../core/pet-director";
import {
  clearPetBotPrefs, mergePrefs, patchPetBotPrefs, petPrefsFromConfig, resolvePetPrefs, type PetPrefs,
} from "../core/pet-prefs";
import { PetEvolveEngine, parseEvolveInvent } from "../core/pet-evolve";
import { PetVisitEngine, parseVisitLines } from "../core/pet-visit";
import {
  PetEffectRegistry,
  fxInventSystemPrompt,
  fxInventUserPrompt,
  parseInventedEffect,
  type FxRecipe,
} from "../core/pet-effects";
import { RECOMMENDED_PETDEX, fetchPetdexManifest, installPetdex, petdexSkinId, searchPetdex } from "../core/petdex";
import { OpenAICompatImageGen } from "../core/adapters/image-gen";
import { AgentStatus, contentText, type Bot, type ContentBlock, type ScheduledTask, type Session } from "../core/types";
import { defaultAvatar, withDefaultAvatar } from "../core/avatar";
import type { ImageGenConfig } from "../core/image-tool";
import { ProjectRegistry, instructionsPrompt, type GlobalInstructions } from "../core/projects";
import { ingestFiles } from "../core/attachments";
import { registerShareIpc } from "./host/share";
import { registerSecurityIpc } from "./host/security-ipc";
import { registerSkinsIpc } from "./host/skins-ipc";
import { registerVoiceIpc } from "./host/voice-ipc";
import { registerRealmIpc } from "./host/realm-ipc";
import { ALLOWED_WASM_FILES, MediaPipeAssetManager } from "../core/realm/mediapipe-assets";
import { registerKnowledgeIpc } from "./host/knowledge-ipc";
import { TEMPLATE_EXT, TEMPLATE_SCHEME, normalizeTemplate, parseTemplate, templateLink, templateOf, uniqueBotName, type BotTemplate } from "../core/bot-template";
import {
  collectNeeds,
  diffNeeds,
  hasNeeds,
  onboardGreeting,
  type NeedsDiff,
} from "../core/bot-share-needs";
import {
  ackCloudInboundEvents,
  clearShareBridgeCreds,
  cloudInboundWebhookUrl,
  deleteShareBridgeLink,
  listShareBridgeLinks,
  probeShareBridge,
  pullCloudInboundEvents,
  putHarnessShortLink,
  registerCloudInboundTokens,
  resolveTemplateInput,
  saveShareBridgeCreds,
  shareBridgeCreds,
  shareBridgeStatus,
  unregisterCloudInboundTokens,
} from "../core/share-bridge";
import {
  clearCloudflareCreds,
  cloudflareCredsStatus,
  provisionShareBridge,
  saveCloudflareCreds,
} from "../core/share-bridge-provision";

if (EVAL_MODE) prepareEvalHome(process.env.HARNESS_HOME || join(app.getPath("userData"), "..", "harness-bot"), (dir) => app.setPath("userData", dir));

// 两个进程同时读写同一份数据会互相覆盖，只允许开一个
if (!EVAL_MODE && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
/** 最近一条 osascript 降级系统通知（带短有效期）：osascript 点不了 onClick，靠短期内 activate 打开对应会话；超时失效以免误劫持普通 Dock 点击 */
let pendingNotifySession: string | null = null;
let pendingNotifyExpiresAt = 0;
const PENDING_NOTIFY_TTL_MS = 90_000;
/** 入站投递（whenReady 里挂上；网关 / 云轮询共用） */
let deliverInboundWebhook: ((task: ScheduledTask, parsed: ReturnType<typeof parseInboundWebhookBody>) => Promise<void>) | null = null;
type InboundJob = {
  task: ScheduledTask;
  parsed: ReturnType<typeof parseInboundWebhookBody>;
  source: "gateway" | "cloud";
  eventId?: string;
  kvKey?: string;
};
let enqueueInboundJob: ((job: InboundJob) => void) | null = null;

function focusMainPanel(sessionId?: string | null) {
  const validPending =
    pendingNotifySession && Date.now() < pendingNotifyExpiresAt ? pendingNotifySession : null;
  const sid = sessionId ?? validPending;
  pendingNotifySession = null;
  pendingNotifyExpiresAt = 0;
  if (!mainWin || mainWin.isDestroyed()) {
    createMainWindow();
    if (sid) mainWin?.webContents.once("did-finish-load", () => mainWin?.webContents.send("window:open-session", sid));
    return;
  }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  // Dock / activate 常带着上次通知的 sessionId；渲染端会对「已在看的会话」直接跳过，避免 clear→空白→重绘
  if (sid) mainWin.webContents.send("window:open-session", sid);
}

app.on("second-instance", () => focusMainPanel());

// 为插件沙箱面板与实时画布预览注册独立自定义协议：
// 让 iframe 不再走继承主窗口严苛 script-src 'self' CSP 的 about:srcdoc，
// 同时由协议响应头下发专属最小权限沙箱 CSP（禁外连、禁读父 DOM），实现真正零妥协的安全交互。
protocol.registerSchemesAsPrivileged([
  { scheme: "harness-plugin", privileges: { standard: true, secure: true } },
  { scheme: "harness-canvas", privileges: { standard: true, secure: true } },
  { scheme: "harness-model", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const home = process.env.HARNESS_HOME || join(app.getPath("userData"), "..", "harness-bot");
const schemaBoot = ensureSchema(home);
const logger = new FileLogger(home);
logger.captureConsole();
if (schemaBoot.created || schemaBoot.from !== schemaBoot.to) {
  logger.write("info", `[schema] ${schemaBoot.created ? "创建" : "升级"} ${schemaBoot.from} → ${schemaBoot.to}`);
}
let reportingCrash = false;
process.on("uncaughtException", (e) => {
  if (reportingCrash) return;
  reportingCrash = true;
  try {
    logger.write("error", "[harness] 未捕获的异常", e);
    console.error("[harness] 未捕获的异常", e);
  } finally { reportingCrash = false; }
});
process.on("unhandledRejection", (r) => {
  if (reportingCrash) return;
  reportingCrash = true;
  try {
    logger.write("error", "[harness] 未处理的 Promise 拒绝", r);
    console.error("[harness] 未处理的 Promise 拒绝", r);
  } finally { reportingCrash = false; }
});
app.on("child-process-gone", (_e, d) => { if (d.reason !== "clean-exit") console.error(`[harness] 子进程退出：${d.type} ${d.reason}`); });
const store = new Store(home);
const assetsDir = join(home, "assets");
const petSkins = new PetSkinRegistry(assetsDir);
const providers = new ProviderCenter(store);
const registry = new AgentRegistry(store, {
  parseCreate: async (text) => {
    const fastProv =
      [providers.getDefault(), ...providers.list()].find(
        (p): p is NonNullable<typeof p> => !!p && p.kind !== "cli" && !!p.apiKey,
      ) ?? null;
    if (!fastProv) return null;
    const base = ruleParse(text);
    const r = await providers.complete(fastProv, {
      system:
        '你负责把用户创建智能体的一句话解析为严格 JSON（不要代码块和多余文字）：{"name":"简短名称(2~12字或英文名)","role":"精准专业头衔","persona":"3~4个核心特质词与职责短语","systemPrompt":"完整专业的第二人称中文系统提示词(含角色定位、核心职责、工作原则)"}。忠实保留用户指定的名字与业务领域。',
      user: text.slice(0, 500),
      signal: AbortSignal.timeout(4_500),
    });
    const raw = (r.text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const obj = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    const name = String(obj.name ?? "").trim();
    const role = String(obj.role ?? "").trim();
    if (!name || !role) return null;
    return {
      name: name.slice(0, 24),
      role: role.slice(0, 32),
      persona: String(obj.persona ?? "").trim().slice(0, 80) || base.persona,
      systemPrompt: String(obj.systemPrompt ?? "").trim().slice(0, 800) || undefined,
      model: base.model,
      petEnabled: base.petEnabled,
    };
  },
});
const bus = new MessageBus(store);
const persona = new PersonaGenerator(store, assetsDir);

const system = new SystemKit({
  allowedRoot: join(home, "workspace"),
  notify: (p) => deliverNotification({ title: p.title, body: p.body, sessionId: p.sessionId }),
  clipboardWrite: (t) => clipboard.writeText(t),
  clipboardRead: () => clipboard.readText(),
});

// ---- Bot 底层运行时（持久记忆 / 技能 / 定时任务）----
const memory = new MemorySystem(home);
/** MEMORY.md：新增 fact/rule 后后台蒸馏（对齐 Grok Build 的 capture→dream，不挡回复） */
memory.setMemoRewriter(async (_ns, cur, recent) => {
  const p = providers.getDefault();
  if (!p) return cur;
  const msg = memoRewriteMessages(cur, recent);
  const r = await providers.complete(p, { system: msg.system, user: msg.user });
  return r.text.trim() || cur;
});
const skillsDir = join(home, "skills");
const skills = new SkillRegistry(skillsDir);
if (skills.list().length === 0) {
  for (const [k, md] of Object.entries(BUILTIN_SKILL_TEMPLATES)) {
    try { skills.create(k, md); } catch {}
  }
}
const scheduler = new Scheduler(home);
const groups = new GroupRegistry(home);
bus.setGroups(groups);

/** 本机 HTTP 网关（例行入站）；Connect 设置页可热启停 */
type GatewayCfg = { port?: number; token?: string; host?: string; allowRemote?: boolean; requireHmac?: boolean };
let gatewayServer: GatewayServer | null = null;
let channelBridgesRef: import("../core/channel-bridge").ChannelBridgeManager | null = null;
let eventPipelinesRef: import("../core/event-pipelines").EventPipelineManager | null = null;
const readGatewayCfg = (): GatewayCfg | undefined =>
  (store.readConfig() as { gateway?: GatewayCfg }).gateway;
function maskToken(tok: string): string {
  if (!tok) return "";
  if (tok.length <= 8) return "••••";
  return `${tok.slice(0, 4)}…${tok.slice(-4)}`;
}

function gatewaySnapshot() {
  const gw = readGatewayCfg();
  if (!gw?.port) {
    return {
      enabled: false as const,
      running: false,
      configured: false,
      host: "127.0.0.1",
      port: 8787,
      allowRemote: false,
      requireHmac: false,
      loopback: true,
      hasMsgToken: false,
      msgTokenHint: "",
    };
  }
  const bind = gatewayBindAllowed(gw);
  const host = bind.ok ? bind.host : (gw.host ?? "127.0.0.1");
  const token = gw.token && gw.token.length >= 16 ? gw.token : "";
  return {
    enabled: bind.ok && !!gatewayServer,
    running: !!gatewayServer,
    configured: true,
    host,
    port: gw.port,
    allowRemote: !!gw.allowRemote,
    requireHmac: !!gw.requireHmac,
    loopback: isLoopbackHost(host),
    remoteBlocked: !bind.ok,
    routinesBase: bind.ok && gatewayServer ? `http://${host}:${gw.port}/routines` : undefined,
    botsMsgUrl: bind.ok && gatewayServer ? `http://${host}:${gw.port}/bots/msg` : undefined,
    hasMsgToken: !!token,
    msgTokenHint: maskToken(token),
    warning: bind.ok ? undefined : bind.reason,
    guide: "例行：面板 🪝 复制能力 URL。跨机 bot：用下方 Bearer 调 POST /bots/msg。令牌等同密码。"
      + (gw.requireHmac ? " 已强制要求 X-Harness-Signature。" : ""),
  };
}

async function rotateGatewayMsgToken() {
  const gw = readGatewayCfg();
  if (!gw?.port) return { ok: false as const, error: "请先启用入站网关", info: gatewaySnapshot() };
  gw.token = randomBytes(24).toString("hex");
  store.writeConfig({ ...store.readConfig(), gateway: gw });
  const started = await startGatewayFromConfig();
  return {
    ok: started.ok,
    error: started.error,
    info: started.info ?? gatewaySnapshot(),
    token: gw.token,
  };
}

function copyGatewayMsgToken(): { ok: boolean; token?: string; error?: string; info: ReturnType<typeof gatewaySnapshot> } {
  const gw = readGatewayCfg();
  if (!gw?.port || !gw.token || gw.token.length < 16) {
    return { ok: false, error: "网关未启用或尚无令牌", info: gatewaySnapshot() };
  }
  try {
    clipboard.writeText(gw.token);
  } catch { /* ignore headless clipboard errors */ }
  return { ok: true, token: gw.token, info: gatewaySnapshot() };
}
async function stopGateway() {
  if (!gatewayServer) return;
  try { await gatewayServer.stop(); } catch { /* ignore */ }
  gatewayServer = null;
}
async function startGatewayFromConfig(): Promise<{ ok: boolean; error?: string; info?: ReturnType<typeof gatewaySnapshot> }> {
  await stopGateway();
  const gw = readGatewayCfg();
  if (!gw?.port) return { ok: true, info: gatewaySnapshot() };
  if (!gw.token || gw.token.length < 16 || gw.token === "harness-default-token") {
    gw.token = randomBytes(24).toString("hex");
    store.writeConfig({ ...store.readConfig(), gateway: gw });
  }
  const bind = gatewayBindAllowed(gw);
  if (!bind.ok) {
    console.error(`[harness] ${bind.reason}`);
    return { ok: false, error: bind.reason, info: gatewaySnapshot() };
  }
  const host = bind.host;
  if (!bind.loopback) {
    console.warn(`[harness] 网关 host=${host} 非本机回环（已显式 allowRemote）：POST /routines/:token 为能力 URL（无 Bearer），勿把令牌发到不可信渠道`);
  }
  const server = new GatewayServer(gw.port, gw.token, bus, { host, requireHmac: !!gw.requireHmac });
  server.onRoutine = async (token, body, meta) => {
    const task = scheduler.findByWebhookToken(token);
    if (!task) return { ok: false, error: "not found" };
    if (!task.enabled) return { ok: false, error: "routine paused" };
    const parsed = parseInboundWebhookBody(body, { priority: meta?.priorityHeader });
    // 快速受理：入队；真正注入由 inbound pump（会话串行 + urgent 插队）
    if (!enqueueInboundJob) return { ok: false, error: "runtime not ready" };
    enqueueInboundJob({ task, parsed, source: "gateway" });
    return {
      ok: true,
      accepted: true,
      taskId: task.id,
      name: task.name,
      priority: parsed.priority,
    };
  };
  server.onPipelineWebhook = async (token, body) => {
    if (!eventPipelinesRef) return { ok: false, error: "pipelines not ready" };
    return eventPipelinesRef.triggerByWebhook(token, body);
  };
  server.onChannelInbound = async (channelId, body) => {
    if (!channelBridgesRef) return { ok: false, error: "channels not ready" };
    return channelBridgesRef.handleGatewayInbound(channelId, body);
  };
  try {
    const port = await server.start();
    gatewayServer = server;
    console.log(`[harness] 网关已启动 ${host}:${port} 🕸（例行 POST /routines/:token · 流水线 /pipelines/:token · 渠道 /channels/:id/inbound）`);
    return { ok: true, info: gatewaySnapshot() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.log("[harness] 网关启动失败:", msg);
    return { ok: false, error: msg, info: gatewaySnapshot() };
  }
}
async function applyGatewaySettings(input: {
  enabled: boolean;
  port?: number;
  host?: string;
  allowRemote?: boolean;
  requireHmac?: boolean;
}) {
  const prev = readGatewayCfg() ?? {};
  if (!input.enabled) {
    store.writeConfig({ ...store.readConfig(), gateway: undefined });
    await stopGateway();
    return { ok: true as const, info: gatewaySnapshot() };
  }
  const port = Math.max(1, Math.min(65535, Number(input.port ?? prev.port ?? 8787) || 8787));
  const host = String(input.host ?? prev.host ?? "127.0.0.1").trim() || "127.0.0.1";
  const allowRemote = input.allowRemote === true;
  const requireHmac = input.requireHmac === true;
  if (!isLoopbackHost(host) && !allowRemote) {
    return {
      ok: false as const,
      error: "绑定非本机地址时必须勾选「允许远程访问」。默认只监听 127.0.0.1 更安全。",
      info: gatewaySnapshot(),
    };
  }
  const gw: GatewayCfg = {
    port,
    host,
    allowRemote: allowRemote || undefined,
    requireHmac: requireHmac || undefined,
    token: prev.token && prev.token.length >= 16 ? prev.token : randomBytes(24).toString("hex"),
  };
  store.writeConfig({ ...store.readConfig(), gateway: gw });
  const started = await startGatewayFromConfig();
  if (!started.ok) return { ok: false as const, error: started.error, info: started.info ?? gatewaySnapshot() };
  return { ok: true as const, info: started.info ?? gatewaySnapshot() };
}

const migration = new MigrationV2(store, assetsDir, memory, skills, scheduler, groups);
const workspace = join(home, "workspace");
const consent = new ConsentCenter(home);
const codingThreads = new CodingThreadStore(home);
const codingPresence = new CodingPresence({
  home,
  bridgePath: join(APP_ROOT, "assets", "pty-bridge.py"),
});
let browserPresence!: BrowserPresence;
const browserHost = new ElectronBrowserHost({
  home,
  getMainWindow: () => mainWin,
  onState: (botId, patch) => {
    browserPresence?.applyHostState(botId, patch as any);
  },
});
browserPresence = new BrowserPresence(browserHost);
const audit = new AuditLog(home);
const checkpoints = new FileCheckpointStore(home);
const knowledgeBase = new LocalKnowledgeBase(home);
const sessionPlans = new Map<string, { sessionId: string; botId: string; title?: string; steps: Array<{ title: string; status: string }>; updatedAt: number }>();
const systemAccess = new SystemAccess(consent, audit, { workDir: workspace, screenshotDir: join(workspace, "screenshots") });
const executor = new ToolExecutor({
  allowedRoots: [workspace],
  consent,
  audit,
  checkpoints,
  bashGroups: {
    echo: "bash:read", ls: "bash:read", cat: "bash:read", head: "bash:read", tail: "bash:read", grep: "bash:read", rg: "bash:read", find: "bash:read", pwd: "bash:read", date: "bash:read", whoami: "bash:read", wc: "bash:read", sort: "bash:read", uniq: "bash:read", sed: "bash:read", awk: "bash:read", jq: "bash:read", df: "bash:read", du: "bash:read",
    git: "bash:dev", npm: "bash:dev", pnpm: "bash:dev", bun: "bash:dev", node: "bash:dev", swift: "bash:dev", make: "bash:dev",
    curl: "bash:net", wget: "bash:net", ping: "bash:net", dig: "bash:net", nslookup: "bash:net",
    mkdir: "bash:io", touch: "bash:io", cp: "bash:io", mv: "bash:io", rm: "bash:io", chmod: "bash:io", chown: "bash:io", open: "bash:io",
  },
}, system, memory);
const mcp = new McpClient(loadMcpServers());
const statuses = new Map<string, AgentStatus>();
// 启动时加载用户持久化的 Coding CLI 偏好（默认引擎、路径覆盖、附加参数、自定义 CLI）
try {
  const savedCliPrefs = store.readConfig().codingCliPrefs as CodingCliPrefs | undefined;
  if (savedCliPrefs) applyCodingCliPrefs(savedCliPrefs);
} catch { /* ignore */ }
{
  // 状态变化实时推给面板（侧栏「正在处理」提示）
  const rawSet = statuses.set.bind(statuses);
  statuses.set = (k, v) => {
    rawSet(k, v);
    try {
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("status:changed", v);
      const pet = petWins.get(v?.botId || k);
      if (pet && !pet.isDestroyed()) pet.webContents.send("status:changed", v);
    } catch {
      // 启动早期 mainWin / petWins 尚未声明
    }
    return statuses;
  };
}
/** 回复结束后：有未答 UI 卡 → waiting；否则 idle（对齐 Grok presence） */
function settleBotStatus(botId: string, content?: import("../core/types").ContentBlock[], sessionId?: string) {
  const pending = (content ?? []).some((b) =>
    (b.type === "choice" && !b.answer) || (b.type === "form" && !b.answer) || (b.type === "secret" && !b.saved),
  );
  if (pending) {
    statuses.set(botId, { botId, state: "waiting", lastRunAt: Date.now(), sessionId });
  } else {
    statuses.set(botId, { botId, state: "idle", lastRunAt: Date.now() });
  }
}

/** 将内部工具调用转换为侧栏一眼可读的中文实时动作短语 */
function humanizeLiveToolStatus(tool: string, args?: Record<string, unknown>, progressTail?: string): string {
  const tailLine = progressTail
    ? String(progressTail).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()
    : "";
  if (tailLine && tailLine.length >= 4) {
    return tailLine.slice(0, 44);
  }
  switch (tool) {
    case "cli.agent":
      return "⚡ 开源编码引擎施工中";
    case "subagent.parallel": {
      const cnt = Array.isArray(args?.tasks) ? args.tasks.length : 0;
      return cnt > 0 ? `🔀 ${cnt} 路并行分身施工中` : "🔀 并行分身施工中";
    }
    case "subagent.spawn": {
      const m = String(args?.mode || "explore");
      return m === "cli_worker"
        ? "⚡ 独立分身改仓中"
        : m === "oracle"
          ? "🧠 Oracle 深度会诊中"
          : m === "verify"
            ? "🧪 独立编译验收中"
            : "🔍 极速扫仓探路中";
    }
    case "bot.ask":
      return `🤝 委派 @${String(args?.to || "队友")} 协作中`;
    case "bot.broadcast":
      return "📡 部门并发会诊中";
    case "bash.run":
      return `💻 执行命令：${String(args?.command || "").slice(0, 28)}`;
    case "fs.read":
    case "fs.search":
    case "fs.glob":
      return "📖 检索与阅读代码";
    case "fs.write":
    case "fs.edit":
      return "📝 修改工程文件";
    case "todo.write":
    case "plan.update":
      return "📋 更新任务账本";
    case "worktree.merge":
      return "🌿 合并隔离分支";
    default:
      return `🔧 执行 ${tool}`;
  }
}
/** 进行中的回复：sessionId → 中止控制器（停止生成） */
const inflight = new Map<string, AbortController>();
/** 例行结果等：等该会话流式结束后再帖，避免插进半截回复（G12 C2） */
const deferredSessionPosts = new Map<string, Array<() => void>>();
function whenSessionIdle(sid: string, fn: () => void) {
  if (!inflight.has(sid)) {
    fn();
    return;
  }
  const q = deferredSessionPosts.get(sid) ?? [];
  q.push(fn);
  deferredSessionPosts.set(sid, q);
}
function flushDeferredSessionPosts(sid: string) {
  const q = deferredSessionPosts.get(sid);
  if (q?.length) {
    deferredSessionPosts.delete(sid);
    for (const fn of q) {
      try { fn(); } catch (e) { console.error("[deferred-post]", e); }
    }
  }
  flushQueuedReaction(sid);
  void pumpIdleSends(sid);
}
/** G13 地图喊话：同一会话排队，等 inflight 结束后串行发送 */
const idleSendQueues = new Map<string, Array<() => Promise<void>>>();
function enqueueIdleSend(sid: string, job: () => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    const wrapped = async () => {
      try {
        await job();
        resolve();
      } catch (e) {
        reject(e);
      }
    };
    const q = idleSendQueues.get(sid) ?? [];
    q.push(wrapped);
    idleSendQueues.set(sid, q);
    if (q.length === 1) void pumpIdleSends(sid);
  });
}
async function pumpIdleSends(sid: string) {
  const q = idleSendQueues.get(sid);
  if (!q?.length) return;
  if (inflight.has(sid)) return; // flushDeferredSessionPosts 结束时会再唤
  const job = q[0];
  if (!job) return;
  try {
    await job();
  } finally {
    q.shift();
    if (!q.length) idleSendQueues.delete(sid);
    else void pumpIdleSends(sid);
  }
}
/** G2：bot 忙时 👍/👎 回答排队；取消反应则收回 */
const queuedReactions = new Map<string, { msgId: number; botId: string; text: string; emoji: string }>();
function flushQueuedReaction(sid: string) {
  const q = queuedReactions.get(sid);
  if (!q || inflight.has(sid)) return;
  queuedReactions.delete(sid);
  sendUi("reaction:deliver", { sessionId: sid, botId: q.botId, text: q.text, msgId: q.msgId, emoji: q.emoji });
}
const keyCipher = {
  encrypt: (v: string) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("系统钥匙串暂不可用，已拒绝明文保存密钥。请先解锁 macOS 钥匙串后重试。");
    }
    return `enc:${safeStorage.encryptString(v).toString("base64")}`;
  },
  decrypt: (c: string) => (c.startsWith("enc:") ? safeStorage.decryptString(Buffer.from(c.slice(4), "base64")) : Buffer.from(c.slice(4), "base64").toString("utf8")),
};
const secrets = new SecretStore(home, keyCipher);
/** 配置里存的 key：加密的解开，旧版明文原样返回 */
function openStoredKey(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  if (!/^(enc|b64):/.test(s)) return s;
  try { return keyCipher.decrypt(s); } catch { return ""; }
}
/** 旧版明文存的接口 key（图片生成、语音识别）改成加密存储 */
function encryptLegacyConfigKeys() {
  const all = store.readConfig();
  const changed: string[] = [];
  for (const [section, label] of [["imageGen", "图片生成"], ["asr", "语音识别"], ["tts", "语音合成"]] as const) {
    const v = all[section] as Record<string, unknown> | undefined;
    if (v && typeof v.apiKey === "string" && v.apiKey && !/^(enc|b64):/.test(v.apiKey)) {
      all[section] = { ...v, apiKey: keyCipher.encrypt(v.apiKey) };
      changed.push(label);
    }
  }
  if (changed.length) {
    store.writeConfig(all);
    console.log(`[harness] ${changed.join("、")}接口的 key 已改为加密存储`);
  }
}
const env = new EnvStore(home);
const contacts = new ContactStore(home);
const logins = new LoginStore(home, secrets);
const connectors = new ConnectorStore(home);
const vault = new Vault({
  secrets,
  env,
  contacts,
  connectors,
  logins,
  mcp: () => mcpManage.list(),
  cli: () => [
    { id: "bash", name: "本机 Shell（bash.run）", ready: true, detail: "经授权后执行" },
    { id: "fs", name: "工作区文件（fs.*）", ready: true, detail: "读写 bot 工作目录" },
    { id: "computer-use", name: "电脑操控 MCP", ready: !!mcpManage.list().find((s) => s.id === "computer" && !s.error), detail: "看屏 / 点击（设置 → MCP）" },
  ],
});
mcp.setSecretFiller((m) => {
  const r = secrets.fill(m);
  if (r.missing.length) console.warn(`[mcp] 未找到密钥：${r.missing.join("、")}`);
  return r.args as Record<string, string>;
});
void mcp.init();
const usage = createUsageBook(join(home, "usage.json"), (id) => providers.get(id)?.name);
const semantic = createSemanticRecall({
  home, store, memory, cipher: keyCipher,
  groupsOf: (botId) => groups.list(botId).map((g) => g.id),
  log: (msg) => logger.write("info", "[recall]", msg),
});
knowledgeBase.setEmbedderProvider(() => semantic.getEmbedder());
function mcpIdFromName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `mcp-${Date.now().toString(36)}`;
}
function mcpFingerprint(servers: Array<{ id: string; command?: string; args?: string[]; url?: string }>): string {
  return servers
    .map((s) => `${s.id}\t${s.url ?? ""}\t${s.command ?? ""}\t${(s.args ?? []).join("\0")}`)
    .sort()
    .join("\n");
}
const mcpManage = {
  list: () => mcp.status(),
  /** 磁盘 config 被外部改过时（shell 手改 config.json），补一次热重连，不必重启软件 */
  resync: async () => {
    const disk = loadMcpServers();
    if (mcpFingerprint(disk) === mcpFingerprint(mcp.status())) return { reloaded: false, count: disk.length };
    await mcp.reload(disk);
    return { reloaded: true, count: disk.length };
  },
  add: async (input: { id?: string; name: string; command?: string; args?: string[]; url?: string; env?: Record<string, string>; headers?: Record<string, string> }) => {
    const id = (input.id?.trim() || mcpIdFromName(input.name)).slice(0, 40);
    if (isBuiltinMcpId(id)) return { id, name: input.name, tools: 0, error: "「电脑操控」是内置能力，不用再 mcp.add" };
    if (input.url && /composio/i.test(input.url)) {
      const check = g12p2Api
        ? g12p2Api.isComposioUrlOk(input.url)
        : isAllowedComposioUrl(input.url);
      if (!check.ok) return { id, name: input.name, tools: 0, error: check.error };
    }
    const next: McpServerConfig = {
      id, name: input.name.trim(),
      ...(input.url ? { url: input.url } : { command: input.command, args: input.args ?? [] }),
      ...(input.env && Object.keys(input.env).length ? { env: input.env } : {}),
      ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
    };
    const cur = allMcpServers();
    const servers = ensureBuiltinMcpServers([...cur.filter((s) => s.id !== id), next], home);
    store.writeConfig({ ...store.readConfig(), mcpServers: servers });
    await mcp.reload(mcpServersForClient(servers, home));
    const st = mcp.status().find((s) => s.id === id)!;
    return { id: st.id, name: st.name, tools: st.tools, error: st.error };
  },
  remove: async (idOrName: string) => {
    const cur = allMcpServers();
    const hit = cur.find((s) => s.id === idOrName || s.name === idOrName)
      ?? cur.find((s) => s.name.includes(idOrName) || s.id.includes(idOrName));
    if (!hit) return { error: `找不到 MCP「${idOrName}」。现有：${cur.map((s) => s.name).join("、") || "无"}` };
    if (hit.builtin || isBuiltinMcpId(hit.id)) return { error: `「${hit.name}」是软件内置能力，请用设置里的开关关闭` };
    const servers = ensureBuiltinMcpServers(cur.filter((s) => s.id !== hit.id), home);
    store.writeConfig({ ...store.readConfig(), mcpServers: servers });
    await mcp.reload(mcpServersForClient(servers, home));
    return { removed: hit.name };
  },
};

const petHost: PetHost = {
    show: (botId) => {
      if (EVAL_MODE) return;
      const b = store.getBot(botId);
      if (b && !b.petEnabled) store.saveBot({ ...b, petEnabled: true });
      showPetWindow(botId);
    },
    hide: (botId) => { hidePetWindow(botId); },
    skinLabel: (botId) => {
      const b = store.getBot(botId);
      if (!b) return "默认";
      if (b.skinId && petSkins.has(b.skinId)) return petSkins.get(b.skinId).name;
      return b.skinId || petSkins.get(undefined).name || "默认";
    },
    isShown: (botId) => isPetShown(botId),
    xp: (botId) => store.listPets().find((p) => p.botId === botId)?.xp ?? 0,
    listSkins: () => petSkins.list().map((s) => ({ id: s.id, name: s.name })),
    setSkin: (botId, skinId) => {
      try {
        const next = applyBotSkin(botId, skinId);
        const label = petSkins.get(next.skinId)?.name || next.skinId || skinId;
        return { ok: true as const, label };
      } catch (e) {
        return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
      }
    },
    searchCatalog: async (query) => {
      const q = (query || "").trim();
      if (!q) {
        return RECOMMENDED_PETDEX.slice(0, 12).map((r) => ({
          slug: r.slug, name: r.name, id: petdexSkinId(r.slug),
          installed: petSkins.has(petdexSkinId(r.slug)),
        }));
      }
      const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
      return searchPetdex(pets, q, 15).map((p) => ({
        slug: p.slug,
        name: RECOMMENDED_PETDEX.find((r) => r.slug === p.slug)?.name || p.displayName,
        id: petdexSkinId(p.slug),
        installed: petSkins.has(petdexSkinId(p.slug)),
      }));
    },
    installCatalog: async (slug, opts) => {
      try {
        const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
        let entry = pets.find((p) => p.slug === slug);
        if (!entry) {
          const hit = searchPetdex(pets, slug, 1)[0];
          entry = hit;
        }
        if (!entry) {
          const rec = RECOMMENDED_PETDEX.find((r) => r.slug === slug || r.name === slug || r.name.includes(slug));
          if (rec) entry = pets.find((p) => p.slug === rec.slug);
        }
        if (!entry) return { ok: false as const, error: `petdex 上找不到「${slug}」（需能访问 petdex.dev）` };
        const id = petdexSkinId(entry.slug);
        const label = opts?.name || RECOMMENDED_PETDEX.find((r) => r.slug === entry!.slug)?.name || entry.displayName;
        if (!petSkins.has(id)) {
          const skin = await installPetdex(entry, assetsDir, label);
          petSkins.register(skin);
        }
        let worn = false;
        if (opts?.wearBotId) {
          applyBotSkin(opts.wearBotId, id, label);
          worn = true;
        }
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "skins");
        for (const w of petWins.values()) if (!w.isDestroyed()) w.webContents.send("app:changed", "skins");
        return { ok: true as const, id, label, worn };
      } catch (e) {
        return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
      }
    },
    maySpawn: () => readPetPrefs().agentMaySpawn,
    mayVisit: (botId) => readPetPrefs(botId).petVisit,
    registerBot: (nb) => { bus.register(nb.id, defaultHandler); },
    act: (botId, action, holdSec) => {
      const allowed = new Set(["idle", "walk", "jump", "sleep", "celebrate", "work", "think"]);
      const a = String(action || "").toLowerCase();
      if (!allowed.has(a)) return { ok: false as const, error: `动作仅支持 ${[...allowed].join("/")}` };
      const bot = store.getBot(botId);
      if (!bot) return { ok: false as const, error: "bot 不存在" };
      const plan = resolveMotion(a as PetActName, { holdSec, traits: { blob: traitsBlob(bot) } });
      pushPetEvent(botId, { type: "action", action: plan.action, hold: plan.holdSec, motion: plan });
      return { ok: true as const, action: plan.action };
    },
    move: (botId, args) => {
      if (!store.getBot(botId)) return { ok: false as const, error: "bot 不存在" };
      if (args.roam) {
        return setPetRoam(botId, args.roam, args.durationSec);
      }
      if (args.to) {
        return movePetWindow(botId, args.to as import("../core/pet-script").PetMoveTarget, {
          distancePx: args.distancePx,
        });
      }
      return { ok: false as const, error: "需要 to 或 roam 参数" };
    },
    mind: (botId) => {
      const mind = loadPetMindFor(botId);
      if (!mind) return { ok: false as const, error: "bot 不存在" };
      return { ok: true as const, mind, prompt: formatMindForPrompt(mind, { peers: listPetPeersOf(botId) }) };
    },
    activity: (botId, limit) => listPetActivity(home, { botId: botId || undefined, limit: limit ?? 20 }),
    playScript: (botId, beats) => {
      if (!store.getBot(botId)) return { ok: false as const, error: "bot 不存在" };
      if (!Array.isArray(beats) || !beats.length) return { ok: false as const, error: "beats 为空" };
      schedulePetScript(botId, beats as PetBeat[]);
      return { ok: true as const, ms: estimateScriptMs(beats as PetBeat[]) };
    },
    say: (botId, text, opts) => {
      if (!store.getBot(botId)) return { ok: false as const, error: "bot 不存在" };
      const t = String(text || "").trim();
      if (!t) return { ok: false as const, error: "要说的话不能为空" };
      pushPetEvent(botId, {
        type: "say",
        text: t.slice(0, 200),
        title: opts?.title || store.getBot(botId)?.name,
        action: opts?.action,
        hold: opts?.holdSec,
      });
      return { ok: true as const };
    },
    fx: async (botId, args) => {
      if (!store.getBot(botId)) return { ok: false as const, error: "bot 不存在" };
      const action = (args.action || "play").toLowerCase();
      if (action === "list") {
        const list = petEffects.list().map((e) => ({
          id: e.id, name: e.name, kind: e.kind, sticky: e.sticky, useCount: e.useCount,
        }));
        return {
          ok: true as const,
          message: `共 ${list.length} 个特效（自定义会过期回收，钉住除外）`,
          list,
        };
      }
      if (action === "gc") {
        const { removed } = petEffects.gc(false);
        return { ok: true as const, message: removed.length ? `已回收：${removed.join("、")}` : "没有需要回收的特效" };
      }
      if (action === "pin" || action === "unpin") {
        const key = args.name || args.phrase || "";
        if (!key) return { ok: false as const, error: "pin/unpin 需要 name" };
        const e = petEffects.pin(key, action === "pin");
        if (!e) return { ok: false as const, error: `找不到自定义特效「${key}」（内置无需钉住）` };
        return { ok: true as const, message: action === "pin" ? `已钉住「${e.name}」，不会自动回收` : `已取消钉住「${e.name}」`, effect: { id: e.id, name: e.name, kind: e.kind } };
      }
      if (action === "forget" || action === "delete") {
        const key = args.name || args.phrase || "";
        if (!key) return { ok: false as const, error: "forget 需要 name" };
        if (!petEffects.remove(key)) return { ok: false as const, error: `删不了「${key}」（内置或未找到）` };
        return { ok: true as const, message: `已忘掉自定义特效「${key}」` };
      }
      // play：有相近则复用并告知；否则模型现场发明；失败才规则兜底。
      // 用户只说「发明特效」没起名时，自动取一个有画面感的即兴名，避免空参失败。
      const IMPROV = ["星屑雨", "即兴光晕", "彩纸风暴", "涟漪脉冲", "萤火旋涡", "虹彩冲击", "泡泡烟花"];
      const given = (args.phrase || args.name || "").trim();
      const phrase = given || IMPROV[Math.floor(Math.random() * IMPROV.length)]!;
      const { effect, mode, message } = await resolveAndPlayFx(botId, phrase);
      const improvised = !given ? `（你没起名，我用了「${phrase}」）` : "";
      return {
        ok: true as const,
        message: `${message}${improvised}`,
        effect: { id: effect.id, name: effect.name, kind: effect.kind, created: mode === "invent" || mode === "fallback" },
      };
    },
    visit: async (fromId, toId) => {
      if (!readPetPrefs(fromId).petVisit) return { ok: false as const, error: "用户已关闭「多宠互访」" };
      const rec = await runPetVisit(fromId, toId, true);
      if (!rec) return { ok: false as const, error: "现在去不了（对方未出台或太频繁）" };
      return { ok: true as const, line: rec.lineFrom };
    },
    visitHistory: (botId, limit = 20) =>
      petVisit.list(botId, limit).map((v) => ({
        fromId: v.fromId, toId: v.toId, fromName: v.fromName, toName: v.toName,
        lineFrom: v.lineFrom, lineTo: v.lineTo, at: v.at,
      })),
    revertSkin: (botId) => {
      const b = store.getBot(botId);
      if (!b?.prevSkinId) return { ok: false as const, error: "没有可恢复的上一套形象" };
      const next = applyBotSkin(botId, b.prevSkinId);
      const label = petSkins.get(next.skinId)?.name || next.skinId || "上一套";
      return { ok: true as const, label };
    },
    generatePersona: async (botId, desc, style) => {
      const b = store.getBot(botId);
      if (!b) return { ok: false as const, error: "bot 不存在" };
      try {
        const result = await resolveAppearance(botId, desc, style as "default" | "pixel" | "cute" | undefined);
        return {
          ok: true as const,
          name: result.card?.name || b.name,
          message: result.message,
          imaged: result.imaged,
          codeDrawn: result.codeDrawn,
          skin: result.appliedSkin?.name,
          suggestions: result.suggestions.slice(0, 5).map((s) => ({ kind: s.kind, id: s.id, name: s.name })),
        };
      } catch (e) {
        return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
      }
    },
    disable: (botId) => {
      const b = store.getBot(botId);
      if (!b) return;
      store.saveBot({ ...b, petEnabled: false });
      const w = petWins.get(botId);
      if (w && !w.isDestroyed()) w.close();
      petWins.delete(botId);
      persistPetVisible(botId, false);
      updateTrayIcon();
    },
    prefs: (botId) => {
      const p = readPetPrefs(botId);
      return {
        companionChat: p.companionChat, proactiveFollowup: p.proactiveFollowup,
        idleWork: p.idleWork, autoAppearance: p.autoAppearance,
        agentMaySpawn: p.agentMaySpawn, selfEvolve: p.selfEvolve,
        autoEvolve: p.autoEvolve, petVisit: p.petVisit,
        idleMinutes: p.idleMinutes, maxChatPerDay: p.maxChatPerDay,
        maxWorkPerDay: p.maxWorkPerDay, maxAppearPerWeek: p.maxAppearPerWeek,
      };
    },
    setPrefs: (botId, patch) => {
      const all = store.readConfig();
      const prev = (all.prefs as Record<string, unknown> | undefined) || {};
      const next = patchPetBotPrefs(prev, botId, patch as Partial<PetPrefs>);
      store.writeConfig({ ...all, prefs: next });
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "pet-prefs");
      const w = petWins.get(botId);
      if (w && !w.isDestroyed()) w.webContents.send("app:changed", "pet-prefs");
      return readPetPrefs(botId) as unknown as Record<string, unknown>;
    },
    evolveList: (botId, mode) => {
      const rows = mode === "pending" ? petEvolve.listPending(botId) : petEvolve.listHistory(botId);
      return rows.map((p) => ({
        id: p.id, title: p.title, detail: p.detail, status: p.status, kind: p.kind, createdAt: p.createdAt,
      }));
    },
    evolveDecide: (botId, action, id) => {
      const q = id ? String(id).trim() : "";
      if (q) {
        const hit = petEvolve.listPending(botId).find((x) => x.id === q || (q.length >= 6 && x.id.startsWith(q)));
        if (!hit) return { ok: false as const, error: "没有这条待确认提议（或已处理）" };
        const p = action === "accept" ? petEvolve.accept(hit.id) : petEvolve.reject(hit.id);
        if (!p) return { ok: false as const, error: "没有待确认的进化提议" };
        return { ok: true as const, title: p.title, status: p.status };
      }
      const p = action === "accept" ? petEvolve.acceptLatest(botId) : petEvolve.rejectLatest(botId);
      if (!p) return { ok: false as const, error: "没有待确认的进化提议" };
      return { ok: true as const, title: p.title, status: p.status };
    },
    remind: (botId, delayMs, text) => {
      if (!store.getBot(botId)) return { ok: false as const, error: "bot 不存在" };
      const at = Date.now() + Math.max(5_000, delayMs);
      scheduler.create({
        botId,
        name: text.slice(0, 40) || "提醒",
        cron: "0 0 1 1 *",
        kind: "once",
        alarmAt: at,
        notifyPet: true,
        runPrompt: false,
        deleteAfterRun: true,
        prompt: text,
      });
      return { ok: true as const, at };
    },
  };

const demoSkills = new DemoSkillEngine();
demoSkills.onChange = () => {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "demo");
};
const hostLock = new HostLock();
const resourceLock = hostLock.resourceLock;
/** G12 P2 API；mcpManage.add 在 register 前也可能被调用，故提前占位 */
let g12p2Api: ReturnType<typeof registerG12P2Ipc> | null = null;
const runInspector = new RunInspector();
const hostDesktop = new HostDesktopBackend({
  hostLock,
  botName: (id) => store.getBot(id)?.name ?? id,
  computerUseOk: () => {
    try {
      const cu = computerUseStatus();
      if (process.platform !== "darwin") {
        return { ok: false, previewOk: false, actingOk: false, reason: "本机电脑面板仅支持 macOS" };
      }
      const screen = !!cu.permissions?.screen;
      const a11y = !!cu.permissions?.accessibility;
      const previewOk = screen; // 预览靠 desktopCapturer / 屏幕录制
      const actingOk = !!cu.enabled && screen && a11y && !cu.error;
      if (!previewOk && !actingOk) {
        return {
          ok: false,
          previewOk: false,
          actingOk: false,
          needsPermission: !!cu.needsPermission,
          permissions: cu.permissions,
          reason: !screen ? "需要屏幕录制权限才能预览" : (!cu.enabled ? "电脑操控未启用（设置 → MCP → 电脑操控）" : (cu.error || "权限不足")),
        };
      }
      if (!actingOk) {
        return {
          ok: true,
          previewOk: true,
          actingOk: false,
          needsPermission: !a11y || !cu.enabled,
          permissions: cu.permissions,
          reason: !cu.enabled
            ? "可预览；点控需先启用电脑操控"
            : !a11y
              ? "可预览画面；点控还需要辅助功能权限"
              : (cu.error || "可预览；点控暂不可用"),
        };
      }
      return { ok: true, previewOk: true, actingOk: true, permissions: cu.permissions };
    } catch (e) {
      return { ok: false, previewOk: false, actingOk: false, reason: e instanceof Error ? e.message : String(e) };
    }
  },
  frame: async () => {
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 960, height: 600 } });
      const src = sources[0];
      if (!src) return { ok: false, error: "没有可用的屏幕画面" };
      return { ok: true, dataUrl: src.thumbnail.toDataURL(), label: src.name };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
});
const localDesktop = new LocalLinuxDesktopBackend({ home, resources: resourceLock });
const desktopRouter = new DesktopRouter(hostDesktop, localDesktop);
const issueBoard = new IssueBoard(home);
const budgetGovernor = new BudgetGovernor(home);
providers.setCrossProviderFallbackPolicy(() => budgetGovernor.get().autoFallbackProvider !== false);
const dlpGuard = new DlpGuard();
const dryRunStage = new DryRunStage();
const wsSnapRootMain = join(home, "ws-snapshots");
// 启动时清理历史崩溃/强制退出残留的 partial=true 僵尸草稿标记，防止 UI 永久转圈
try { store.clearStalePartialMessages(); } catch { /* ignore */ }
let dispatchIssueFn: ((id: string) => void) | null = null;
let dispatchIssueReviewFn: ((id: string) => void) | null = null;
const decisionInbox = new DecisionInboxStore(home);
const runtime: BotRuntime = new BotRuntime({
  store, providers, memory, skills, system, systemAccess, executor, checkpoints, offline: new OfflinePersona(), mcp, mcpManage, askBot, tasks: scheduler, notifyCheck,
  groups, secrets, env, workspaceRoot: workspace, harnessHome: home, demo: demoSkills, vault, connectors, logins, codingThreads, codingPresence, browserPresence, hostLock, knowledgeBase,
  issues: issueBoard,
  decisions: decisionInbox,
  resourceLocks: globalResourceLocks,
  onDecisionCreated: (item) => {
    sendUi("decisions:changed", { id: item.id, status: item.status, item });
    sendUi("app:changed", "mission");
  },
  governor: budgetGovernor,
  dlp: dlpGuard,
  dryRunStage,
  onDryRunStaged: (item) => {
    sendUi("dryrun:changed", { sessionId: item.sessionId, item });
  },
  onCodingOutput: (ev) => {
    sendUi("coding:screen", ev);
  },
  onAutoSnapshot: async (workspaceDir, label) => {
    const res = await captureWorkspaceSnapshot(workspaceDir, wsSnapRootMain, label);
    if (res.ok) sendUi("app:changed", "snapshots");
  },
  getTodayTokens: () => {
    const t = usage.summary().today;
    return Object.values(t ?? {}).reduce((sum, row) => sum + (row.input || 0) + (row.output || 0), 0);
  },
  onIssueDispatch: (issueId) => { dispatchIssueFn?.(issueId); },
  onIssueReviewDispatch: (issueId) => { dispatchIssueReviewFn?.(issueId); },
  onPlanUpdate: (ev) => {
    const rec = { ...ev, updatedAt: Date.now() };
    sessionPlans.set(ev.sessionId, rec);
    sendUi("plan:state", rec);
  },
  getGroupDecisions: (groupNameOrId: string) => {
    const all = groups.list();
    const g =
      all.find((x) => x.id === groupNameOrId || x.name === groupNameOrId) ??
      all.find((x) => x.name.includes(groupNameOrId) || groupNameOrId.includes(x.name));
    if (!g) return null;
    const gSid = pickGroupSession(g.id, {
      gazed: groupGaze.get(g.id),
      live: groupSessions.liveSession(g.id),
      sessions: store.listSessions().map((s) => ({ id: s.id, updatedAt: s.updatedAt })),
    });
    return { groupId: g.id, groupName: g.name, decisions: groupSessions.boardOf(gSid) };
  },
  groupPost: async (from, name, message, signal, opts) => {
    const all = groups.list();
    const g = all.find((x) => x.name === name) ?? all.find((x) => x.name.includes(name) || name.includes(x.name));
    if (!g) return { ok: false, error: `没有叫「${name}」的群聊。现有群聊：${all.map((x) => x.name).join("、") || "无"}` };
    if (!g.members.includes(from.id)) return { ok: false, error: `你不在群聊「${g.name}」里，发不进去。你所在的群：${groups.list(from.id).map((x) => x.name).join("、") || "无"}` };
    const sid = pickGroupSession(g.id, {
      gazed: groupGaze.get(g.id),
      live: groupSessions.liveSession(g.id),
      sessions: store.listSessions().map((s) => ({ id: s.id, updatedAt: s.updatedAt })),
    });
    const mode = opts?.mode ?? "notify";
    // notify 模式：0ms 零 LLM 实时动态广播，物理不拉起群成员接龙
    if (mode === "notify") {
      const r = groupSessions.notify(g.id, from, message, { sessionId: sid });
      sendUi("messages:new", { sessionId: sid, from: from.id, to: g.id, kind: "chat" });
      return { ok: true, group: r.groupName, replies: [], reason: r.reasonText, joined: false, mode: "notify" };
    }
    if (groupSessions.isLive(sid)) {
      const joined = await groupSessions.speakInto(g.id, from, message, sid);
      if (!joined.ok) return { ok: false, error: `群聊「${g.name}」这轮接力刚刚结束` };
      return { ok: true, group: g.name, replies: [], reason: "插进正在进行的接力", joined: true, mode: "discuss" };
    }
    const ctrl = new AbortController();
    signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
    inflight.set(sid, ctrl);
    try {
      const r = await groupSessions.post(g.id, from, message, groupHooks(sid, ctrl), {
        sessionId: sid,
        maxTurns: opts?.maxTurns ?? 4,
      });
      return { ok: true, group: r.groupName, replies: r.replies, reason: r.reasonText, joined: r.joined, mode: "discuss" };
    } finally {
      if (inflight.get(sid) === ctrl) inflight.delete(sid);
    }
  },
  appFacts: () => ({ projects: projects.list().map((x) => ({ name: x.name })) }), consent, audit,
  imageConfig: () => {
    const c = store.readConfig().imageGen as ImageGenConfig | undefined;
    if (!c?.baseUrl || !c.model) return null;
    return { ...c, apiKey: openStoredKey(c.apiKey) };
  },
  onAppChanged: (what) => {
    if (what === "bots") registerAll();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", what);
  },
  onBotCreated: ({ botId, sessionId }) => {
    registerAll();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send("app:changed", "bots");
      mainWin.webContents.send("bot:created", { botId, sessionId });
    }
  },
  onOpenOrgArchitect: ({ scenario }) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send("org:openArchitect", { scenario });
    }
  },
  onUsage: (u) => usage.record(u),
  recall: (bot, query, excludeSession) => semantic.recall(bot, query, excludeSession),
});

// 桌宠 = 娱乐侧车：不进入 Bot 完整设计；未挂载则无 pet.* 工具与桌宠提示词
attachPetEntertainment(runtime, {
  store,
  host: petHost,
  onAppChanged: (what) => {
    if (what === "bots") registerAll();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", what);
  },
});

// G21：Cordis 式可逆插件微内核 + 四源联邦插件市场
const pluginKernel = new PluginKernel({
  homeDir: home,
  distDir: DIST_DIR,
  toolRegistry: runtime.toolRegistry(),
  skillRegistry: skills,
  secrets,
  governor: budgetGovernor,
  audit,
  getActiveWorkspace: (botId) => {
    const b = botId ? store.getBot(botId) : null;
    return b?.agentCwd || workspace;
  },
  llmComplete: async ({ system: sys, user }) => {
    const picked = budgetGovernor.routeProvider("chat", providers.list()).provider ?? providers.getDefault();
    if (!picked) throw new Error("尚未配置可用模型供应商");
    const r = await providers.complete(picked, { system: sys, user, signal: AbortSignal.timeout(45_000) });
    return r.text;
  },
  emitPipelineEvent: async (eventKey, payload) => {
    if (!eventPipelinesRef) return { triggered: 0 };
    return eventPipelinesRef.emitPluginEvent(eventKey, payload);
  },
  onChanged: () => sendUi("app:changed", "plugins"),
  onUiEvent: (ev) => sendUi("plugins:ui-event", ev),
  onOpenStagePanel: (ev) => sendUi("plugins:open-panel", ev),
});
const pluginMarketplace = new PluginMarketplace({
  homeDir: home,
  kernel: pluginKernel,
});
runtime.attachPluginSystem(pluginKernel, pluginMarketplace);
function currentPermissionEnv(): PermissionEnvContext {
  return {
    pluginIds: pluginKernel.list().filter((p) => p.enabled).map((p) => p.id),
    mcpServers: mcpManage.list().map((s) => ({ id: s.id, name: s.name })),
    sharedSkills: skills
      .list()
      .filter((s) => s.enabled && !s.owner)
      .map((s) => ({ key: s.key, name: s.name, description: s.description, requires: s.requires })),
  };
}
void pluginKernel
  .bootAll([workspace])
  .then(async () => {
    const synced = await pluginMarketplace.syncOfficialBuiltins().catch(() => []);
    if (synced.length > 0) {
      console.log(`[plugins] 已平滑同步 ${synced.length} 款内置官方插件: ${synced.join(", ")}`);
      sendUi("app:changed", "plugins");
    }
  })
  .catch((err) => {
    console.warn("[plugins] bootAll error:", err);
  })
  .finally(() => {
    if (EVAL_MODE) return;
    // 一次性幂等升级：对历史上从未配置过任何权限的出厂空白存量 Bot 按岗位自动补齐智能权限（绝不覆盖任何手动调整）
    const markerFile = join(home, "smart-perm-bootstrap-v1.json");
    if (existsSync(markerFile)) return;
    try {
      const envSnap = currentPermissionEnv();
      let upgraded = 0;
      for (const b of store.listBots()) {
        if (!isBotPermissionFactoryBlank(b, consent)) continue;
        const { botPatch } = applyBotPermissionProfile({ bot: b, consent, env: envSnap });
        const next: Bot = { ...b };
        if (botPatch.disabledPlugins?.length) next.disabledPlugins = botPatch.disabledPlugins;
        if (botPatch.disabledMcpServers?.length) next.disabledMcpServers = botPatch.disabledMcpServers;
        if (botPatch.disabledSkills?.length) next.disabledSkills = botPatch.disabledSkills;
        if (botPatch.computer && (!next.computer || next.computer === "off")) next.computer = botPatch.computer;
        store.saveBot(next);
        upgraded++;
      }
      writeFileSync(markerFile, JSON.stringify({ version: 1, upgraded, at: Date.now() }), "utf8");
      if (upgraded > 0) sendUi("app:changed", "bots");
    } catch (e) {
      console.warn("[smart-perm-bootstrap] skipped:", e);
    }
  });


ipcMain.handle("usage:summary", () => usage.summary());
ipcMain.handle("embedding:get", () => semantic.getConfig());
ipcMain.handle("embedding:set", (_e, value: EmbeddingConfig) => semantic.setConfig(value));
ipcMain.handle("embedding:status", () => semantic.status());
ipcMain.handle("embedding:syncNow", () => semantic.syncNow());

const projects = new ProjectRegistry(home);
migration.attachExtras({ env, secrets, projects, consent });
const groupGaze = new Map<string, string>();
function forgetGaze(sessionId: string) {
  for (const [gid, sid] of groupGaze) if (sid === sessionId) groupGaze.delete(gid);
}
const groupSessions: GroupSessionRunner = new GroupSessionRunner({ store, groups, runtime, providers });
/** 全局自定义指令 + 会话所属项目的指令和资料 */
function instructionsFor(sessionId?: string, projectId?: string | null): string {
  const pid = projectId !== undefined ? projectId : sessionId ? store.getSession(sessionId)?.projectId : null;
  return instructionsPrompt(store.readConfig().instructions as GlobalInstructions | undefined, projects.get(pid));
}

/** 群聊 IPC → core GroupSessionRunner 的宿主桥接（UI / 状态 / 中止） */
function groupHooks(sessionId: string, ctrl: AbortController): GroupSessionHooks {
  return {
    onProgress: (p: GroupProgress) => sendUi("group:progress", p),
    onStream: (ev) => sendUi("chat:stream", { ...ev.block, sessionId: ev.sessionId, botId: ev.botId, turn: ev.turn }),
    setRunning: (botId, sid, task) => {
      statuses.set(botId, { botId, state: "running", lastRunAt: Date.now(), currentTask: task, sessionId: sid });
      activeSession.set(botId, sid);
    },
    setIdle: (botId) => {
      activeSession.delete(botId);
      statuses.set(botId, { botId, state: "idle", lastRunAt: Date.now() });
    },
    extraSystem: instructionsFor(sessionId),
    signal: ctrl.signal,
  };
}

/** 这个 bot 当前在哪个会话里干活（授权卡片显示到那个会话） */
const activeSession = new Map<string, string>();
/** bot.ask 委派调用方映射（childBotId → callerBotId），使主控设为 Always 时子成员在委派期内继承免弹窗信任 */
const delegatedBy = new Map<string, string>();
/** G12 J：同意卡读当前注视线程的权限档与上游主控委派信任档（不改子 bot 持久化默认） */
consent.threadMode = (botId) => {
  const bot = store.getBot(botId);
  const sid = activeSession.get(botId);
  const session = sid ? store.getSession(sid) : null;
  const isGroup = Boolean(sid?.startsWith("group-"));
  let groupModeratorBotId: string | null = null;
  if (isGroup && sid) {
    const g = groups.list().find((item) => sid === `group-${item.id}` || sid.startsWith(`group-${item.id}-`));
    if (g) {
      groupModeratorBotId =
        g.settings?.moderator ||
        g.members.find((mId) => store.getBot(mId)?.isMaster) ||
        g.members.find((mId) => store.getBot(mId)?.chiefOfStaff) ||
        null;
    }
  }
  return resolveDelegatedThreadMode({
    botId,
    isUntrustedTemplate: Boolean(bot?.untrustedTemplate),
    isReadOnlyBoundary: Boolean(bot && isStrictReadOnlyBot(bot)),
    sessionPermissionMode: session?.permissionMode ?? null,
    sessionOwnerBotId: session?.botId ?? null,
    isGroupSession: isGroup,
    groupModeratorBotId,
    delegatedBy,
    getBotMode: (id) => consent.botPermissionMode(id),
  });
};
const pendingConsent = new Map<string, (d: ConsentDecision) => void>();
const pendingConsentRisk = new Map<string, { strong: boolean; capLabel: string }>();
/** G12：未决同意的展示元数据（收件箱） */
const pendingConsentMeta = new Map<string, InboxConsentSource>();
/** G12-O：口头批准的同意卡 id */
const voiceConsentIds = new Set<string>();
const threadGate = new ThreadGate();
const inboxDone = new InboxDoneStore(store.home);
/** 单聊的用户消息在回复结束时才落盘：期间的授权记录先攒着，回复写完再补上，保证顺序 */
const consentNotes = new Map<string, string[]>();
/** shell 解析不出命令名时 head 记为 "$()"，不能原文展示给用户 */
const opaqueConsentCmd = (cmd?: string) => {
  const c = String(cmd ?? "").trim();
  return !c || c === "$()";
};
/** 授权结果条里写什么动作：优先可读命令名，其次 description 里的原文，最后能力名 */
const consentActionLabel = (req: { command?: string; description?: string }, capLabel: string) => {
  if (!opaqueConsentCmd(req.command)) return `执行 ${String(req.command).trim()}`;
  const desc = String(req.description ?? "").replace(/^执行命令:\s*/i, "").trim().replace(/\s+/g, " ");
  if (desc) return `执行 ${desc.length > 100 ? `${desc.slice(0, 100)}…` : desc}`;
  return `使用「${capLabel}」`;
};
const pushConsentNote = (sid: string, note: string) => {
  const held = consentNotes.get(sid);
  if (held) {
    if (held.at(-1) !== note) held.push(note);
    return;
  }
  const last = store.listMessages(sid).at(-1);
  if (last?.kind === "event" && last.content === note) return;
  store.addMessage({ sessionId: sid, from: "system", to: "user", role: "assistant", content: note, kind: "event", createdAt: Date.now() });
};
const flushConsentNotes = (sid: string) => {
  const notes = consentNotes.get(sid) ?? [];
  consentNotes.delete(sid);
  const uniq: string[] = [];
  for (const n of notes) if (uniq.at(-1) !== n) uniq.push(n);
  let last = store.listMessages(sid).at(-1);
  for (const content of uniq) {
    if (last?.kind === "event" && last.content === content) continue;
    last = store.addMessage({ sessionId: sid, from: "system", to: "user", role: "assistant", content, kind: "event", createdAt: Date.now() });
  }
};
const sendUi = (channel: string, payload: unknown) => {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
  // 同步广播到所有独立副屏窗口（如拆出的插件舞台 / Diff / 画布窗口）
  if (channel === "plugins:ui-event" || channel === "plugins:open-panel" || channel === "app:changed" || channel === "theme:changed") {
    const petWinSet = new Set(petWins.values());
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w || w.isDestroyed() || w === mainWin || petWinSet.has(w)) continue;
      w.webContents.send(channel, payload);
    }
  }
  // 同步把工具授权请求/结算与主题变更广播到对应桌面宠物窗口，支持桌宠气泡内一键拍板
  if (channel === "consent:request" || channel === "consent:resolved" || channel === "theme:changed" || channel === "app:changed") {
    for (const [bid, w] of petWins.entries()) {
      if (!w || w.isDestroyed()) continue;
      if (channel === "consent:request" && payload && typeof payload === "object" && "botId" in payload && (payload as { botId?: string }).botId !== bid) {
        continue;
      }
      w.webContents.send(channel, payload);
    }
  }
};
ipcMain.handle("consent:respond", async (_e, id: string, decision: ConsentDecision, meta?: { viaVoice?: boolean }) => {
  const risk = pendingConsentRisk.get(id);
  // 主进程强制生物审批卡口：任何高风险授权（不限于某一个前端按钮，含总控/快问条/外部调用）在开启 Touch ID 策略时必须先通过本机指纹校验
  if (
    decision !== "deny" &&
    risk?.strong &&
    budgetGovernor.get().requireTouchIdHighRisk &&
    process.platform === "darwin" &&
    typeof systemPreferences.canPromptTouchID === "function" &&
    systemPreferences.canPromptTouchID()
  ) {
    try {
      await systemPreferences.promptTouchID(`批准高风险操作：${risk.capLabel || "敏感权限"}`);
    } catch (err) {
      audit.append({ botId: "user", cap: "touchid", action: "consent:respond", args: id, granted: false, ok: false, detail: err instanceof Error ? err.message : "Touch ID 验证取消" });
      return { ok: false, error: "Touch ID 验证未通过，已取消授权" };
    }
  }
  if (meta?.viaVoice) voiceConsentIds.add(id);
  pendingConsent.get(id)?.(decision);
  return { ok: true };
});
ipcMain.handle("consent:parseSpoken", (_e, text: string) => parseSpokenConsent(String(text ?? "")));
const hydrateInspectorFromStore = (sid: string) => {
  const live = runInspector.list(sid, 200);
  if (live.length > 0 || !sid) return live;
  const msgs = store.listMessages(sid);
  const out: import("../core/run-inspector").InspectorEvent[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (!m || m.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (let bi = 0; bi < m.content.length; bi++) {
      const b = m.content[bi] as any;
      if (b?.type === "tool_call" && b.tool) {
        out.push({
          id: b.callId || `hist-${m.id ?? i}-${bi}`,
          sessionId: sid,
          botId: m.from || "",
          at: m.createdAt || Date.now(),
          kind: "tool",
          title: `${b.status === "error" ? "工具失败" : "工具完成"} ${b.tool}${b.summary ? ` · ${String(b.summary).slice(0, 48)}` : ""}`,
          detail: typeof b.result === "string" ? b.result.slice(0, 800) : b.args ? JSON.stringify(b.args).slice(0, 400) : undefined,
          status: b.status || "done",
          tool: String(b.tool),
          callId: typeof b.callId === "string" ? b.callId : undefined,
          durationMs: typeof b.durationMs === "number" ? b.durationMs : undefined,
        });
      }
    }
  }
  return out;
};
ipcMain.handle("inspector:list", (_e, sessionId: string) => hydrateInspectorFromStore(String(sessionId ?? "")));
ipcMain.handle("inspector:page", (_e, sessionId: string, limit?: number) => {
  const sid = String(sessionId ?? "");
  const lim = typeof limit === "number" ? Math.max(1, limit) : 80;
  const livePage = runInspector.listPage(sid, lim);
  if (livePage.total > 0) return livePage;
  const hist = hydrateInspectorFromStore(sid);
  return { events: hist.slice(-lim), total: hist.length, truncated: hist.length > lim };
});
ipcMain.handle("inspector:clear", (_e, sessionId: string) => { runInspector.clear(String(sessionId ?? "")); return true; });
ipcMain.handle("host:status", async (_e, botId?: string) => {
  const bot = botId ? store.getBot(String(botId)) : null;
  const placement = desktopRouter.placementOf(bot);
  const st = await desktopRouter.backend(placement).status(bot?.id ?? "—");
  const cu = (() => { try { return computerUseStatus(); } catch { return null; } })();
  const { holder } = hostLock.status();
  return {
    ...st,
    available: st.phase === "ready",
    reason: st.reason,
    holder,
    holderLabel: st.exclusiveBy?.label
      ?? (holder?.kind === "bot" ? (store.getBot(holder.botId)?.name ?? holder.botId) : holder?.kind === "user" ? "你（接管中）" : null),
    conflict: holder && placement === "host"
      ? hostLock.conflictMessage(holder, (id) => store.getBot(id)?.name ?? id)
      : st.exclusiveBy?.kind === "user" ? "你正在接管，bot 暂时不能操作。点「交还」后再让 bot 继续。" : null,
    computerUse: cu ? {
      enabled: cu.enabled,
      platformOk: cu.platformOk,
      needsPermission: cu.needsPermission,
      permissions: cu.permissions,
      error: cu.error,
    } : undefined,
  };
});
ipcMain.handle("host:frame", async (_e, botId?: string) => {
  const bot = botId ? store.getBot(String(botId)) : null;
  const placement = desktopRouter.placementOf(bot);
  return desktopRouter.backend(placement).frame(bot?.id ?? "—");
});
ipcMain.handle("host:takeover", async (_e, botId?: string) => {
  const id = botId ? String(botId) : "";
  const bot = id ? store.getBot(id) : null;
  const placement = desktopRouter.placementOf(bot);
  const st = await desktopRouter.backend(placement).exclusive(id || "—", true, "user");
  sendUi("host:changed", st);
  return st;
});
ipcMain.handle("host:release", async (_e, opts?: { botId?: string; user?: boolean }) => {
  const id = opts?.botId ? String(opts.botId) : "";
  const bot = id ? store.getBot(id) : null;
  const placement = desktopRouter.placementOf(bot);
  const st = await desktopRouter.backend(placement).exclusive(id || "—", false, opts?.user === false ? "bot" : "user");
  sendUi("host:changed", st);
  return st;
});
ipcMain.handle("desktop:status", async (_e, botId: string) => {
  const bot = store.getBot(String(botId ?? ""));
  if (!bot) throw new Error("bot 不存在");
  return desktopRouter.backend(desktopRouter.placementOf(bot)).status(bot.id);
});
ipcMain.handle("desktop:start", async (_e, botId: string) => {
  const bot = store.getBot(String(botId ?? ""));
  if (!bot) throw new Error("bot 不存在");
  const st = await desktopRouter.backend(desktopRouter.placementOf(bot)).start(bot.id);
  sendUi("host:changed", st);
  return st;
});
ipcMain.handle("desktop:stop", async (_e, botId: string) => {
  const bot = store.getBot(String(botId ?? ""));
  if (!bot) throw new Error("bot 不存在");
  const be = desktopRouter.backend(desktopRouter.placementOf(bot));
  const st = be.stop ? await be.stop(bot.id) : await be.status(bot.id);
  sendUi("host:changed", st);
  return st;
});
ipcMain.handle("desktop:setPlacement", (_e, botId: string, placement: ComputerPlacement) => {
  const bot = store.getBot(String(botId ?? ""));
  if (!bot) throw new Error("bot 不存在");
  const p = normalizeComputerPlacement(placement);
  const next = { ...bot };
  if (p === "off") delete next.computer;
  else {
    next.computer = p;
    if (next.disabledMcpServers?.includes("computer")) {
      const rest = next.disabledMcpServers.filter((x) => x !== "computer");
      if (rest.length) next.disabledMcpServers = rest;
      else delete next.disabledMcpServers;
    }
  }
  store.saveBot(next);
  sendUi("app:changed", "bots");
  return next;
});
ipcMain.handle("desktop:engineStatus", async () => {
  const containerEngine = await detectContainerEngine().catch(() => ({ engine: "none" as const, error: "检测失败" }));
  const { holder } = hostLock.status();
  const hostLockView = holder
    ? {
        kind: holder.kind,
        botId: holder.kind === "bot" ? holder.botId : undefined,
        label: holder.kind === "bot" ? (store.getBot(holder.botId)?.name ?? holder.botId) : "你（用户接管）",
        since: holder.since,
      }
    : null;
  const localStatuses: Record<string, { phase: string; containerId?: string; reason?: string }> = {};
  for (const b of store.listBots()) {
    if (b.computer === "desktop-local") {
      const st = await localDesktop.status(b.id).catch(() => null);
      if (st) localStatuses[b.id] = { phase: st.phase, containerId: st.desktopId, reason: st.reason };
    }
  }
  return {
    containerEngine,
    hostLock: hostLockView,
    localStatuses,
  };
});
ipcMain.handle("host:forceRelease", () => {
  const { holder } = hostLock.status();
  if (holder) {
    if (holder.kind === "user") hostLock.release({ user: true });
    else hostLock.release({ botId: holder.botId });
  }
  sendUi("host:changed", {});
  return { ok: true };
});
ipcMain.handle("call:summary", (_e, input: {
  sessionId: string;
  botId: string;
  durationMs: number;
  steps?: string[];
  decisions?: Array<{ action: string; decision: string; viaVoice?: boolean }>;
  connected?: boolean;
}) => {
  if (!input?.connected) return { ok: false, skipped: true };
  const bot = store.getBot(input.botId);
  const sid = String(input.sessionId ?? "");
  if (!bot || !sid || !store.getSession(sid)) return { ok: false, error: "会话不存在" };
  const text = formatCallSummary({
    botName: bot.name,
    durationMs: Number(input.durationMs) || 0,
    steps: input.steps ?? [],
    decisions: input.decisions ?? [],
  });
  const msg = store.addMessage({
    sessionId: sid,
    from: "system",
    to: "user",
    role: "assistant",
    content: text,
    kind: "event",
    createdAt: Date.now(),
    meta: { tag: "call-summary" },
  });
  sendUi("messages:new", { sessionId: sid, from: "system", to: "user", id: msg.id });
  return { ok: true, text };
});

/** bot 间会话：同一对 bot 固定复用一个会话，被问方能接着之前的问答 */
const isB2bSession = (sid: string) => sid.startsWith("b2b-");
/** 同一 b2b 会话串行：并行 handleStream 会抢同一 live 草稿，正文拼成两遍、偶发整轮失败 */
const b2bChain = new Map<string, Promise<unknown>>();
const delegationHub = new DelegationIsolationHub();

async function askBot(
  from: Bot,
  target: string,
  message: string,
  depth: number,
  parentSessionId?: string,
  signal?: AbortSignal,
  callChain?: string[],
  onProgress?: (note: string) => void,
): Promise<string> {
  const all = store.listBots().filter((b) => b.id !== from.id);
  const to =
    all.find((b) => b.name === target) ??
    resolveDepartmentTarget(all, target, from.id)?.chief ??
    all.find((b) => b.name.includes(target) || target.includes(b.name));
  if (!to) return `找不到名为「${target}」的 bot 或部门。现有成员：${all.map((b) => b.name).join("、")}`;
  const sid = `b2b-${from.id}-${to.id}`;
  const b2bTitle = `协作 · 来自 ${from.name}`;
  const existingB2b = store.ensureSession(sid, to.id, b2bTitle);
  if (!existingB2b.title || existingB2b.title === "新会话") {
    store.patchSession(sid, { title: b2bTitle });
  }
  const trailSid = parentSessionId && !isB2bSession(parentSessionId) ? parentSessionId : undefined;
  let trailMsgId: number | undefined;
  const trailRunId = `ask-${to.id}-${Date.now()}`;
  const trail = (content: string, phase: "sent" | "replied" | "failed" | "cancelled") => {
    if (!trailSid) return;
    const now = Date.now();
    let id = trailMsgId;
    if (id == null) {
      const open = findOpenDelegateMessage(store.listMessages(trailSid), to.name);
      if (open?.id != null) id = open.id as number;
    }
    if (id == null) {
      const built = appendDelegateStage(null, { to: to.name, phase, text: content, runId: trailRunId, at: now });
      const msg = store.addMessage({
        sessionId: trailSid,
        from: "system",
        to: "user",
        role: "assistant",
        content: built.content,
        kind: "event",
        createdAt: now,
        meta: { delegate: built.delegate },
      });
      trailMsgId = msg.id as number;
      sendUi("messages:new", { sessionId: trailSid, from: "system", to: "user", id: trailMsgId, kind: "event" });
      return;
    }
    const prev = store.listMessages(trailSid).find((m) => m.id === id) || null;
    const built = appendDelegateStage(prev, { to: to.name, phase, text: content, runId: trailRunId, at: now });
    store.updateMessage(
      trailSid,
      id,
      (m) => ({
        ...m,
        content: built.content,
        meta: { ...m.meta, delegate: built.delegate },
      }),
      true,
    );
    trailMsgId = id;
    sendUi("messages:new", { sessionId: trailSid, from: "system", to: "user", id: trailMsgId, kind: "event" });
  };
  let sentNote = `已交给 ${to.name}`;
  // E2：群里问到群外成员 → 工作进对方自己的线程（b2b），并写明「不在这个群里」
  if (trailSid?.startsWith("group-")) {
    const g = groups.list().find((x) => trailSid === `group-${x.id}` || trailSid.startsWith(`group-${x.id}-`));
    if (g && !g.members.includes(to.id)) sentNote = `已直接交给 ${to.name}：它不在这个群里`;
  }
  const prev = b2bChain.get(sid);
  const job = (async () => {
    if (prev) {
      onProgress?.(`⏳ 排队等待中：@${to.name} 正在执行上一条协作任务，完成后自动承接（也可在底部实况条点 × 取消旧任务）`);
      if (signal) {
        if (signal.aborted) {
          trail(`${to.name} 排队期间已取消`, "cancelled");
          return `${to.name} 回复：（已取消）`;
        }
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", finish);
            resolve();
          };
          signal.addEventListener("abort", finish, { once: true });
          void prev.catch(() => {}).finally(finish);
        });
        if (signal.aborted) {
          trail(`${to.name} 排队期间已取消`, "cancelled");
          return `${to.name} 回复：（已取消）`;
        }
      } else {
        await prev.catch(() => {});
      }
    }
    let lastProgressPushAt = 0;
    const emitProgress = (note: string, force = false) => {
      if (!onProgress || !note) return;
      const now = Date.now();
      if (!force && now - lastProgressPushAt < 1100) return;
      lastProgressPushAt = now;
      onProgress(note);
    };
    emitProgress(`🚀 @${to.name} 已接单，正在启动分析…`, true);
    statuses.set(to.id, { botId: to.id, state: "running", lastRunAt: Date.now(), currentTask: `${from.name} 的提问` });
    const parentActive = parentSessionId ?? activeSession.get(from.id);
    if (parentActive) activeSession.set(to.id, parentActive);
    delegatedBy.set(to.id, from.id);
    trail(sentNote, "sent");
    sendUi("threads:changed", { botId: to.id });
    // 多宠桌面具身协同：主控派活给子 Bot 时，若双方都可见则真的小跑过去交接再走回原位
    const fromPetWin = isPetShown(from.id) ? petWins.get(from.id) : null;
    const toPetWin = isPetShown(to.id) ? petWins.get(to.id) : null;
    if (fromPetWin && toPetWin && !fromPetWin.isDestroyed() && !toPetWin.isDestroyed()) {
      const [fx, fy] = fromPetWin.getPosition();
      const [tx, ty] = toPetWin.getPosition();
      const savedFrom = store.listPets().find((p) => p.botId === from.id);
      const homeX = savedFrom ? savedFrom.x : fx;
      const homeY = savedFrom ? savedFrom.y : fy;
      const midX = Math.round(fx + (tx - fx) * 0.58);
      const midY = Math.round(fy + (ty - fy) * 0.42);
      const dirGo: "left" | "right" = midX >= fx ? "right" : "left";
      pushPetEvent(from.id, { type: "edge-peek", edge: "none" });
      pushPetEvent(from.id, { type: "action", action: "walk", hold: 1.0, dir: dirGo, moving: true });
      animatePetWindow(from.id, midX, midY, 680, {
        arcLiftPx: 10,
        onDone: () => {
          pushPetEvent(from.id, {
            type: "b2b-handoff",
            role: "sender",
            peerId: to.id,
            peerName: to.name,
            title: `派活 → ${to.name}`,
            text: `交给 ${to.name}：${message.replace(/\s+/g, " ").slice(0, 48)}`,
            action: "celebrate",
            hold: 2,
          });
          pushPetEvent(to.id, {
            type: "b2b-handoff",
            role: "receiver",
            peerId: from.id,
            peerName: from.name,
            title: `${from.name} 委派`,
            text: `收到 ${from.name} 的任务，立即开工！`,
            action: "work",
            hold: 4,
          });
          setTimeout(() => {
            if (fromPetWin.isDestroyed()) return;
            const [cx] = fromPetWin.getPosition();
            const dirBack: "left" | "right" = homeX >= cx ? "right" : "left";
            pushPetEvent(from.id, { type: "action", action: "walk", hold: 1.0, dir: dirBack, moving: true });
            animatePetWindow(from.id, homeX, homeY, 720, {
              arcLiftPx: 8,
              onDone: () => pushPetEvent(from.id, { type: "action", action: "idle", hold: 0, moving: false }),
            });
          }, 1500);
        },
      });
    } else {
      if (isPetShown(from.id)) {
        pushPetEvent(from.id, {
          type: "b2b-handoff",
          role: "sender",
          peerId: to.id,
          peerName: to.name,
          title: `派活 → ${to.name}`,
          text: `交给 ${to.name}：${message.replace(/\s+/g, " ").slice(0, 48)}`,
          action: "celebrate",
          hold: 2,
        });
      }
      if (isPetShown(to.id)) {
        pushPetEvent(to.id, {
          type: "b2b-handoff",
          role: "receiver",
          peerId: from.id,
          peerName: from.name,
          title: `${from.name} 委派`,
          text: `收到 ${from.name} 的任务，立即开工！`,
          action: "work",
          hold: 4,
        });
      }
    }
    const t0 = Date.now();
    // M4 非破坏性委派隔离 + 双时钟心跳超时（可由安全治理面板配置）：
    // 流式活跃 / 人工审批等待 / 浏览器接管 / Coding CLI 运行 / 嵌套下级委派（A→B→C）期间自动豁免续期
    const govCfg = budgetGovernor.get();
    const idleTimeoutMs = Math.max(60, govCfg.delegationIdleTimeoutSec || 180) * 1000;
    const maxTimeoutMs = Math.max(5, govCfg.delegationMaxTimeoutMin || 60) * 60_000;
    const childIso = delegationHub.register({
      runId: trailRunId,
      parentSessionId: parentActive,
      childSessionId: sid,
      fromBotId: from.id,
      toBotId: to.id,
      toBotName: to.name,
      preview: message,
      idleTimeoutMs,
      maxTimeoutMs,
      extendOnActiveProgress: true,
      isPaused: () => {
        if (delegationHub.hasActiveFrom(to.id)) return true;
        if (hasActiveShellForBot(to.id)) return true;
        if (hasActiveCliAgentForBot(to.id) || hasActiveUpstreamSdkForBot(to.id)) return true;
        if (statuses.get(to.id)?.state === "waiting") return true;
        for (const c of pendingConsentMeta.values()) {
          if (c.botId === to.id || c.sessionId === sid) return true;
        }
        if (browserPresence.snapshot(to.id)?.takeover) return true;
        const liveCoding = codingPresence.groundingSnapshot(to.id);
        if (
          liveCoding &&
          (liveCoding.phase === "starting" || liveCoding.phase === "busy") &&
          Date.now() - liveCoding.lastActiveAt < idleTimeoutMs
        ) {
          return true;
        }
        return false;
      },
    });
    try {
      let childTextAcc = "";
      let childThinkAcc = "";
      // 任务域隔离上下文（AutoGen Actor / Agent Teams 范式）：
      // 严禁加载其他旧项目（如上周 RunSheet）的历史污染本次委派，仅保留同一 parentSessionId 的最近 8 条交互
      const allB2bMsgs = store.listMessages(sid);
      const scopedHistory = parentActive
        ? allB2bMsgs
            .filter((m, idx) => {
              const mPid = (m.meta as Record<string, unknown> | undefined)?.parentSessionId;
              if (mPid === parentActive) return true;
              const next = allB2bMsgs[idx + 1];
              return m.role === "user" && (next?.meta as Record<string, unknown> | undefined)?.parentSessionId === parentActive;
            })
            .slice(-8)
        : allB2bMsgs.slice(-6);
      const r = await runtime.handleStream(
        { bot: to, from: from.id, text: message, sessionId: sid, history: scopedHistory },
        {
          depth,
          callChain: callChain ? [...callChain, to.id] : [from.id, to.id],
          extraSystem: instructionsFor(parentActive),
          meta: parentActive ? ({ parentSessionId: parentActive } as any) : undefined,
          signal: childIso.signal,
          onSteerApplied: (steers) => {
            const summary = steers
              .filter((s) => !s.startsWith("[同步记录]"))
              .map((s) => s.slice(0, 80))
              .join("；");
            if (!summary) return;
            if (mainWin && !mainWin.isDestroyed()) {
              mainWin.webContents.send("chat:stream", {
                type: "text",
                text: `\n> ✅ **已读取实时纠偏并按新指令调整**：${summary}\n`,
                sessionId: sid,
                botId: to.id,
              });
              if (trailSid) {
                mainWin.webContents.send("chat:stream", {
                  type: "text",
                  text: `\n> ✅ **@${to.name} 已读取实时纠偏并开始调整**：${summary}\n`,
                  sessionId: trailSid,
                });
              }
            }
          },
          onBlock: (block) => {
            if (block.type === "tool_call") {
              childTextAcc = "";
              childThinkAcc = "";
              if (block.status === "running") {
                const liveLabel = humanizeLiveToolStatus(block.tool, block.args, block.result);
                statuses.set(to.id, {
                  botId: to.id,
                  state: "running",
                  lastRunAt: Date.now(),
                  currentTask: liveLabel,
                  sessionId: sid,
                });
                childIso.touch({
                  currentTool: block.tool,
                  currentToolSummary: block.result || block.summary || undefined,
                  preview: liveLabel,
                });
                emitProgress(`🔧 正在执行 ${block.tool}${block.result ? `：${String(block.result).split(/\r?\n/).pop()}` : block.summary ? `：${block.summary}` : ""}`, true);
              } else {
                childIso.touch({
                  currentTool: null,
                  currentToolSummary: null,
                  stepDelta: 1,
                });
                emitProgress(`✅ 已完成 ${block.tool}，继续推进…`);
              }
            } else if ((block.type === "text" || block.type === "thinking") && block.text) {
              if (block.type === "thinking") {
                childThinkAcc = `${childThinkAcc}${String(block.text)}`.slice(-400);
              } else {
                childTextAcc = `${childTextAcc}${String(block.text)}`.slice(-500);
              }
              const accRaw = block.type === "thinking" ? childThinkAcc : childTextAcc;
              const snippet = accRaw
                .replace(/```[\s\S]*?(?:```|$)/g, " ")
                .replace(/\s+/g, " ")
                .trim();
              childIso.touch(snippet ? { preview: snippet.slice(-120) } : undefined);
              if (snippet.length >= 6) {
                if (Date.now() - lastProgressPushAt >= 1100) {
                  statuses.set(to.id, {
                    botId: to.id,
                    state: "running",
                    lastRunAt: Date.now(),
                    currentTask: block.type === "thinking" ? "🧠 深度思考推演中" : "✍️ 正在输出协作回执",
                    sessionId: sid,
                  });
                }
                emitProgress(
                  block.type === "thinking"
                    ? `🧠 深度思考中：${snippet.slice(-90)}`
                    : `✍️ 正在整理回执：${snippet.slice(-110)}`,
                );
              }
            } else {
              childIso.touch();
            }
            if (mainWin && !mainWin.isDestroyed()) {
              mainWin.webContents.send("chat:stream", { ...block, sessionId: sid, botId: to.id });
              if (parentSessionId) {
                mainWin.webContents.send("chat:b2b", { parentSessionId, botId: to.id, block });
              }
            }
          },
        },
      );
      if (childIso.controller.signal.aborted) {
        trail(`${to.name} 已取消`, "cancelled");
        sendUi("messages:new", { sessionId: sid, from: to.id, to: from.id, role: "assistant" });
        if (trailSid && !inflight.has(trailSid)) {
          sendUi("messages:new", { sessionId: trailSid, from: "system", to: "user", id: trailMsgId });
        }
        return `❌ 询问 ${to.name} 已取消（对方任务已被中止，未产出完整结果）`;
      }
      if (childIso.signal.aborted) {
        const why = childIso.abortReason();
        const reasonLabel =
          why === "max_timeout"
            ? `已达 ${Math.round(maxTimeoutMs / 60_000)} 分钟运行上限`
            : `连续 ${Math.round(idleTimeoutMs / 1000)} 秒无新输出（疑似卡死）`;
        const partial = r.text.trim();
        trail(
          partial ? `${to.name} ${reasonLabel}（已保留 ${partial.length} 字半成品）` : `${to.name} ${reasonLabel}`,
          "failed",
        );
        sendUi("messages:new", { sessionId: sid, from: to.id, to: from.id, role: "assistant" });
        if (trailSid && !inflight.has(trailSid)) {
          sendUi("messages:new", { sessionId: trailSid, from: "system", to: "user", id: trailMsgId });
        }
        if (partial) {
          return `❌ 询问 ${to.name} 中止（${reasonLabel}）。以下为中止前已产出的部分内容（可直接续接后半段，无需重做）：\n\n${partial.slice(0, 1800)}`;
        }
        return `❌ 询问 ${to.name} 中止（${reasonLabel}），可拆小任务或重试`;
      }
      const ms = Date.now() - t0;
      const durText = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
      trail(`${to.name} 回复了（${durText}）`, "replied");
      sendUi("messages:new", { sessionId: sid, from: to.id, to: from.id, role: "assistant" });
      // 若父会话已被用户「仅停主控」提前结束，存活子 Bot 完成后主动将结果回传写入父会话并通知前端刷新
      if (trailSid && !inflight.has(trailSid) && r.text.trim()) {
        const delivered = store.addMessage({
          sessionId: trailSid,
          from: to.id,
          to: "user",
          role: "assistant",
          content: [{ type: "text", text: `**${to.name}（独立委派已完成回传 · ${durText}）**\n\n${r.text.trim()}` }],
          kind: "chat",
          createdAt: Date.now(),
          meta: { isolatedDelegation: { fromBotId: to.id, viaBotId: from.id, runId: trailRunId } },
        });
        sendUi("messages:new", { sessionId: trailSid, from: to.id, to: "user", id: delivered.id });
        sendUi("threads:changed", { botId: from.id });
      }
      pushPetEvent(to.id, { type: "reply", text: r.text.slice(0, 120) });
      return `${to.name} 回复：${r.text}`;
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      if (/abort|取消|停止/i.test(err)) trail(`${to.name} 已取消`, "cancelled");
      else trail(`${to.name} 失败：${err.slice(0, 120)}`, "failed");
      sendUi("messages:new", { sessionId: sid, from: to.id, to: from.id, role: "assistant" });
      if (trailSid && !inflight.has(trailSid)) {
        sendUi("messages:new", { sessionId: trailSid, from: "system", to: "user", id: trailMsgId });
      }
      throw e;
    } finally {
      childIso.cleanup();
      if (delegatedBy.get(to.id) === from.id) delegatedBy.delete(to.id);
      if (parentActive && activeSession.get(to.id) === parentActive) activeSession.delete(to.id);
      statuses.set(to.id, { botId: to.id, state: "idle", lastRunAt: Date.now() });
      sendUi("threads:changed", { botId: to.id });
    }
  })();
  const tail = job.then(() => {}, () => {});
  b2bChain.set(sid, tail);
  void tail.finally(() => {
    if (b2bChain.get(sid) === tail) b2bChain.delete(sid);
  });
  return job;
}

/** 冷启动：用最近一次用户消息时间；没有则视为「刚活跃」，避免 idle 闸门 fail-open */
function seedLastUserAt(): number {
  let latest = 0;
  for (const s of store.listSessions()) {
    for (const m of store.listMessages(s.id)) {
      if (m.role === "user" && m.from === "user" && m.createdAt > latest) latest = m.createdAt;
    }
  }
  return latest || Date.now();
}
let lastUserAt = seedLastUserAt();
function touchUserActivity() { lastUserAt = Date.now(); }
function readPetPrefs(botId?: string): PetPrefs {
  return resolvePetPrefs(store.readConfig() as Record<string, unknown>, botId);
}

/** 窗口当前是否在桌面可见（藏起来 ≠ 关宠） */
function isPetShown(botId: string): boolean {
  const w = petWins.get(botId);
  return !!(w && !w.isDestroyed() && w.isVisible());
}

/** 持久化 PetState.visible，并与窗口 show/hide 对齐 */
function persistPetVisible(botId: string, visible: boolean, pos?: { x: number; y: number; displayId?: number; anchor?: "bottom" | "top" }) {
  const cur = store.listPets().find((p) => p.botId === botId) || { botId, x: 0, y: 0, visible: true };
  store.savePet({
    ...cur,
    visible,
    ...(pos ? { x: pos.x, y: pos.y, displayId: pos.displayId ?? cur.displayId, anchor: pos.anchor ?? petAnchors.get(botId) ?? cur.anchor } : {}),
  });
}

function hidePetWindow(botId?: string) {
  const ids = botId ? [botId] : [...petWins.keys()];
  for (const id of ids) {
    const w = petWins.get(id);
    if (w && !w.isDestroyed()) {
      w.hide();
      const [x, y] = w.getPosition();
      persistPetVisible(id, false, { x, y, displayId: screen.getDisplayNearestPoint({ x, y }).id });
    } else {
      persistPetVisible(id, false);
    }
  }
}

function showPetWindow(botId?: string) {
  let targets = botId
    ? [botId].filter((id) => store.getBot(id)?.petEnabled)
    : store.listBots().filter((b) => b.petEnabled).map((b) => b.id);
  // 若用户从菜单栏点「宠物：全部显示」但尚无任何 Bot 开启桌宠，自动唤醒主控（或首个）Bot，拒绝无响应死按钮
  if (!botId && targets.length === 0) {
    const fallback = store.listBots().find((b) => b.isMaster) ?? store.listBots()[0];
    if (fallback) {
      store.saveBot({ ...fallback, petEnabled: true });
      sendUi("app:changed", "bots");
      targets = [fallback.id];
    }
  }
  for (const id of targets) {
    const t = petSnoozeTimers.get(id);
    if (t) { clearTimeout(t); petSnoozeTimers.delete(id); }
    createPetWindow(id, { forceShow: true });
    persistPetVisible(id, true);
  }
  if (!botId) {
    const tAll = petSnoozeTimers.get("__all__");
    if (tAll) { clearTimeout(tAll); petSnoozeTimers.delete("__all__"); }
  }
  updateTrayIcon();
  try { refreshTray(); } catch { /* ignore */ }
}

function listPetPeersOf(botId: string): Array<{ id: string; name: string }> {
  return store.listBots().filter((b) => b.id !== botId).map((b) => ({ id: b.id, name: b.name }));
}

function applyBotSkin(botId: string, skinId: string, label?: string) {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const prev = bot.skinId;
  const next = { ...bot, skinId, prevSkinId: prev && prev !== skinId ? prev : bot.prevSkinId };
  store.saveBot(next);
  pushPetEvent(botId, { type: "skin-updated", text: `皮肤已切换为「${label || skinId}」` });
  updateTrayIcon();
  return next;
}
const proactive = new ProactiveEngine(home, {
  collect: () => collectSignals({
    sessions: store.listSessions(),
    messages: (sid) => store.listMessages(sid),
    tasks: scheduler.list(),
    masterId: store.listBots().find((b) => b.isMaster)?.id,
    nameOf: (id) => store.getBot(id)?.name ?? id,
    now: Date.now(),
  }),
  lastUserActivity: () => lastUserAt,
  idleMs: () => readPetPrefs().idleMinutes * 60_000,
  phrase: async (sig) => {
    const bot = store.getBot(sig.botId);
    const provider = (bot && providers.get(bot.providerId)) || providers.getDefault();
    if (!bot || !provider || statuses.get(bot.id)?.state === "running") return null;
    const r = await providers.complete(provider, {
      model: providers.get(bot.providerId) ? bot.model : undefined,
      system: `${bot.systemPrompt || `你是 ${bot.name}（${bot.role}）`}\n\n现在由你主动跟用户跟进一件没完成的事。用一两句口语说清是哪件事，再给一个具体的下一步提议（比如「要我重跑一遍吗？」「选好了告诉我，我接着做」）。不寒暄、不道歉、不编造事实，不超过 80 字。`,
      user: `事情：${sig.fact}`,
      signal: AbortSignal.timeout(30_000),
    });
    return r.text.replace(/```[\s\S]*?```/g, "").trim();
  },
  deliver: (sig, text) => {
    const bot = store.getBot(sig.botId);
    // 跟进只服务已上台桌宠；气泡仅对当前可见窗
    if (!bot?.petEnabled) return;
    if (!readPetPrefs(sig.botId).proactiveFollowup) return;
    const sid = sig.sessionId ?? store.listSessions(sig.botId).filter((s) => /^s-/.test(s.id)).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
    if (!sid) return;
    store.addMessage({ sessionId: sid, from: sig.botId, to: "user", role: "assistant", content: [{ type: "text", text }], kind: "chat", createdAt: Date.now(), meta: { proactive: true } });
    if (isPetShown(sig.botId)) pushPetEvent(sig.botId, { type: "proactive", title: "跟进", text, sessionId: sid });
    void deliverNotification({
      title: `${bot.name} · 跟进`,
      body: text.slice(0, 120),
      sessionId: sid,
      onClick: () => focusMainPanel(sid),
    });
    console.log(`[proactive] ${sig.kind} → ${bot.name}：${text.slice(0, 60)}`);
  },
});
const companion = new CompanionEngine(home, {
  bots: () => store.listBots(),
  memory: (id) => memory.list(id),
  lastUserActivity: () => lastUserAt,
  isBusy: (id) => statuses.get(id)?.state === "running",
  prefs: (botId) => {
    const p = readPetPrefs(botId);
    return {
      companionChat: p.companionChat,
      idleWork: p.idleWork,
      autoAppearance: p.autoAppearance,
      idleMs: p.idleMinutes * 60_000,
      maxChatPerDay: p.maxChatPerDay,
      maxWorkPerDay: p.maxWorkPerDay,
      maxAppearPerWeek: p.maxAppearPerWeek,
    };
  },
  isShown: (id) => isPetShown(id),
  work: async (bot) => {
    if (statuses.get(bot.id)?.state === "running" || statuses.get(bot.id)?.state === "waiting") return null;
    const sid = `s-pet-idle-${bot.id}`;
    const signals = collectSignals({
      sessions: store.listSessions(bot.id),
      messages: (id) => store.listMessages(id),
      tasks: scheduler.list().filter((t) => t.botId === bot.id),
      masterId: bot.id,
      nameOf: (id) => store.getBot(id)?.name ?? id,
      now: Date.now(),
    }).slice(0, 5);
    const fact = signals.map((s) => s.fact).join("；") || "最近没有明显未完成事项";
    const mind = loadPetMindFor(bot.id);
    // 严格遵守 G7 娱乐侧车边界：不把全局 bot status 标成 running，避免误杀并发真实任务或授权等待态
    pushPetEvent(bot.id, { type: "action", action: "think", hold: 4 });
    try {
      const provider = providers.get(bot.providerId) || providers.getDefault();
      let text = "";
      let via: "model" | "rule" = "rule";
      if (provider) {
        const r = await providers.complete(provider, {
          model: providers.get(bot.providerId) ? bot.model : undefined,
          system: `${bot.systemPrompt || `你是 ${bot.name}`}\n你是桌宠，空闲时做一件只读观察并汇报。禁止假装已执行操作/改文件。要具体、有用，引用心智里的记忆或信号，不超过 80 字。`,
          user: `${mind ? formatMindForPrompt(mind, { peers: listPetPeersOf(bot.id) }) + "\n\n" : ""}未完成信号：${fact}\n给一句真正有用的观察或下一步提议。`,
          signal: AbortSignal.timeout(30_000),
        });
        text = (r.text || "").replace(/```[\s\S]*?```/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
        if (text) via = "model";
      }
      if (!text && signals[0]?.fact) {
        text = `对了，还有件事：${signals[0].fact.slice(0, 60)}…需要的话叫我。`;
      }
      if (!text) {
        notePetDecision(home, { botId: bot.id, kind: "idleWork", via: "system", note: "无信号可汇报", blocked: true });
        return null;
      }
      store.ensureSession(sid, bot.id, "桌宠空闲观察");
      store.addMessage({
        sessionId: sid, from: bot.id, to: "user", role: "assistant",
        content: [{ type: "text", text }], kind: "chat", createdAt: Date.now(),
        meta: { petIdleWork: true, via },
      });
      notePetDecision(home, { botId: bot.id, kind: "idleWork", via, note: text.slice(0, 80) });
      return { text, title: "空闲小事" };
    } catch (e) {
      console.error("[companion.work]", e);
      notePetDecision(home, { botId: bot.id, kind: "idleWork", via: "system", note: String(e).slice(0, 80), blocked: true });
      return null;
    }
  },
  appear: async (bot) => {
    if (statuses.get(bot.id)?.state === "running" || statuses.get(bot.id)?.state === "waiting") return null;
    pushPetEvent(bot.id, { type: "action", action: "think", hold: 3 });
    try {
      const msgs = store.listSessions(bot.id)
        .filter((s) => /^s-/.test(s.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 2)
        .flatMap((s) => store.listMessages(s.id).filter((m) => m.role === "user").slice(-2));
      const hint = msgs.map((m) => contentText(m.content)).join(" ").replace(/\s+/g, " ").slice(0, 120);
      const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
      const local = petSkins.list().filter((s) => s.id !== bot.skinId).slice(0, 12)
        .map((s) => ({ slug: s.id, name: s.name, installed: true }));
      const searched = searchPetdex(pets, hint.slice(0, 24) || bot.role || "cute", 8)
        .map((p) => ({
          slug: p.slug,
          name: RECOMMENDED_PETDEX.find((r) => r.slug === p.slug)?.name || p.displayName,
          installed: petSkins.has(petdexSkinId(p.slug)),
        }));
      const candidates = [...local, ...searched].filter((c, i, arr) => arr.findIndex((x) => x.slug === c.slug) === i).slice(0, 16);
      if (!candidates.length) return null;

      let pick = candidates[0];
      let reason = "";
      let via: "model" | "rule" = "rule";
      const mind = loadPetMindFor(bot.id);
      const provider = providers.get(bot.providerId) || providers.getDefault();
      if (provider) {
        try {
          const r = await providers.complete(provider, {
            model: providers.get(bot.providerId) ? bot.model : undefined,
            system: `你是桌宠 ${bot.name}。根据心智与近期话题从候选里选一个形象。只输出 JSON：{"slug":"...","name":"...","why":"≤40字"}。必须选候选里有的 slug；对不上就选最不突兀的。`,
            user: `${mind ? formatMindForPrompt(mind, { peers: listPetPeersOf(bot.id) }) + "\n\n" : ""}近期话题：${hint || "（无）"}\n候选：\n${candidates.map((c) => `- ${c.slug}｜${c.name}`).join("\n")}`,
            signal: AbortSignal.timeout(20_000),
          });
          const m = (r.text || "").match(/\{[\s\S]*\}/);
          if (m) {
            const j = JSON.parse(m[0]) as { slug?: string; name?: string; why?: string };
            const hit = candidates.find((c) => c.slug === j.slug || c.name === j.name);
            if (hit) { pick = hit; reason = String(j.why || "").trim().slice(0, 40); via = "model"; }
          }
        } catch (e) {
          console.error("[companion.appear.invent]", e);
        }
      }

      let skinId = pick.slug;
      let label = pick.name;
      if (!petSkins.has(skinId)) {
        const entry = pets.find((p) => p.slug === pick.slug) || searchPetdex(pets, pick.slug, 1)[0];
        if (!entry) {
          notePetDecision(home, { botId: bot.id, kind: "autoAppearance", via, note: "候选无法安装", blocked: true });
          return null;
        }
        skinId = petdexSkinId(entry.slug);
        label = RECOMMENDED_PETDEX.find((r) => r.slug === entry.slug)?.name || entry.displayName;
        if (!petSkins.has(skinId)) {
          const skin = await installPetdex(entry, assetsDir, label);
          petSkins.register(skin);
        }
      }
      if (bot.skinId === skinId) {
        notePetDecision(home, { botId: bot.id, kind: "autoAppearance", via, note: "已是当前皮，跳过", blocked: true });
        return null;
      }
      applyBotSkin(bot.id, skinId, label);
      const line = reason
        ? `我换上了「${label}」——${reason}。不喜欢就说「换回去」。`
        : `我换上了「${label}」。不喜欢就说「换回去」。`;
      notePetDecision(home, { botId: bot.id, kind: "autoAppearance", via, note: `→ ${label}` });
      return { text: line, title: "自动换装" };
    } catch (e) {
      console.error("[companion.appear]", e);
      return null;
    }
  },
  chat: async (bot) => {
    if (statuses.get(bot.id)?.state === "running" || statuses.get(bot.id)?.state === "waiting") return null;
    const provider = providers.get(bot.providerId) || providers.getDefault();
    if (!provider) return null;
    const mind = loadPetMindFor(bot.id);
    const hour = new Date().getHours();
    const slot = hour < 6 ? "深夜" : hour < 12 ? "上午" : hour < 18 ? "下午" : "晚上";
    try {
      const r = await providers.complete(provider, {
        model: providers.get(bot.providerId) ? bot.model : undefined,
        system: `${bot.systemPrompt || `你是 ${bot.name}`}\n你是桌宠，空闲时主动说一句。要像记得对方的事：优先引用心智里的记忆或最近用户话；不要命令式、不编造刚做完的事，不超过 60 字。`,
        user: `${mind ? formatMindForPrompt(mind, { peers: listPetPeersOf(bot.id) }) + "\n\n" : ""}现在是${slot}。说一句自然、有记忆感的搭话。`,
        signal: AbortSignal.timeout(20_000),
      });
      const text = (r.text || "").replace(/```[\s\S]*?```/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (!text) return null;
      notePetDecision(home, { botId: bot.id, kind: "companionChat", via: "model", note: text.slice(0, 80) });
      return { text, title: "搭话" };
    } catch (e) {
      console.error("[companion.chat]", e);
      return null;
    }
  },
  deliver: (botId, line) => {
    const bot = store.getBot(botId);
    const sid = store.listSessions(botId).filter((s) => /^s-/.test(s.id)).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
      || `s-pet-companion-${botId}`;
    try {
      store.ensureSession(sid, botId, "桌宠陪伴");
      store.addMessage({
        sessionId: sid, from: botId, to: "user", role: "assistant",
        content: [{ type: "text", text: line.text }], kind: "chat", createdAt: Date.now(),
        meta: { companion: line.kind || "chat" },
      });
    } catch (e) {
      console.error("[companion.persist]", e);
    }
    // 显著句沉淀进记忆（去重防重复写），下次搭话/互访能引用
    const fact = extractCompanionFact(line.text);
    if (fact) {
      try {
        const exists = memory.list(botId).some((m) => m.content === fact);
        if (!exists) memory.add(botId, { kind: "fact", content: fact, source: `pet-${line.kind || "chat"}` });
      } catch { /* ignore */ }
    }
    const title = line.title || (line.kind === "work" ? "空闲小事" : line.kind === "appear" ? "自动换装" : bot?.name || "陪伴");
    const evType = line.kind === "work" ? "companion-work" : line.kind === "appear" ? "companion-appear" : "companion";
    pushPetEvent(botId, {
      type: evType,
      title,
      text: line.text,
      sessionId: sid,
      action: line.kind === "work" ? "work" : line.kind === "appear" ? "celebrate" : "think",
      hold: 3,
    });
    console.log(`[companion] ${bot?.name}：${line.text.slice(0, 60)}`);
  },
});
const petVisit = new PetVisitEngine(home, {
  bots: () => store.listBots(),
  enabled: (botId) => readPetPrefs(botId).petVisit,
  isShown: (id) => isPetShown(id),
  isBusy: (id) => statuses.get(id)?.state === "running" || statuses.get(id)?.state === "waiting",
  inventLines: async (from, to) => {
    const provider = providers.get(from.providerId) || providers.get(to.providerId) || providers.getDefault();
    if (!provider) return null;
    try {
      const fromMind = loadPetMindFor(from.id);
      const toMind = loadPetMindFor(to.id);
      const warm = fromMind?.bond.affinity[to.id] ?? 0;
      const r = await providers.complete(provider, {
        model: undefined,
        system: "两个桌宠见面打招呼。只输出 JSON：{\"from\":\"访客说的一句≤40字\",\"to\":\"主人回应≤40字\"}。要贴合人设与关系温度，口语有趣，可点到共同记忆，不要解释。",
        user: `关系温度：${warm}\n访客心智：\n${fromMind ? formatMindForPrompt(fromMind, { peers: listPetPeersOf(from.id) }) : from.name}\n\n主人心智：\n${toMind ? formatMindForPrompt(toMind, { peers: listPetPeersOf(to.id) }) : to.name}`,
        signal: AbortSignal.timeout(15_000),
      });
      const lines = parseVisitLines(r.text || "");
      if (lines) notePetDecision(home, { botId: from.id, kind: "visit", via: "model", note: `→ ${to.name}` });
      return lines;
    } catch (e) {
      console.error("[pet-visit.invent]", e);
      return null;
    }
  },
});
/** 叠加特效库：复用 / 模型现场发明 / 规则兜底；不改皮肤；TTL/LRU 回收 */
const petEffects = new PetEffectRegistry(home);

async function inventFxWithModel(botId: string, phrase: string): Promise<{ name: string; aliases: string[]; recipe: FxRecipe } | null> {
  const bot = store.getBot(botId);
  const provider = (bot?.providerId && providers.get(bot.providerId)) || providers.getDefault();
  if (!provider) return null;
  const model = (bot?.providerId && providers.get(bot.providerId) && bot.model) || provider.model;
  try {
    const r = await providers.complete(provider, {
      model,
      system: fxInventSystemPrompt(),
      user: fxInventUserPrompt(phrase),
      signal: AbortSignal.timeout(12_000),
    });
    const drafted = parseInventedEffect(r.text || "");
    if (drafted) return drafted;
    // 再钉一句，减少「解释一堆但不给 JSON」
    const r2 = await providers.complete(provider, {
      model,
      system: fxInventSystemPrompt(),
      user: `${fxInventUserPrompt(phrase)}\n上一次输出无效。只回一行 JSON，overlay 必须是 ${["beam", "aura", "burst", "rings", "spark", "hearts", "zzz", "sweat", "shake"].join("|")} 之一。`,
      signal: AbortSignal.timeout(10_000),
    });
    return parseInventedEffect(r2.text || "");
  } catch (e) {
    console.error("[fx.invent]", e instanceof Error ? e.message : e);
    return null;
  }
}

function fxUserMessage(mode: "reuse" | "invent" | "fallback", name: string): string {
  if (mode === "reuse") return `复用已有「${name}」——喝！`;
  if (mode === "invent") return `现场做了「${name}」并记住了（叠加层，不改形象；久不用会回收，可钉住）。`;
  // 规则配方也是正经产出，别跟用户说「模型没空」
  return `已放出「${name}」并记下了（下次可复用；可钉住防回收）。`;
}

function playPetEffect(
  botId: string,
  effect: { id: string; name: string; recipe: FxRecipe },
  mode: "reuse" | "invent" | "fallback" = "reuse",
) {
  const r = effect.recipe;
  pushPetEvent(botId, {
    type: "fx",
    title: effect.name,
    text: fxUserMessage(mode, effect.name),
    action: r.motion,
    hold: r.holdSec ?? 2,
    fx: {
      id: effect.id,
      overlay: r.overlay,
      color: r.color,
      durationMs: r.durationMs ?? 1800,
      label: r.label,
      dir: r.dir,
    },
  });
}

async function resolveAndPlayFx(botId: string, phrase: string) {
  const { effect, mode } = await petEffects.resolveSmart(phrase, (p) => inventFxWithModel(botId, p));
  playPetEffect(botId, effect, mode);
  return { effect, mode, message: fxUserMessage(mode, effect.name) };
}

/** 程序化移动锁与平滑插值动画表：防止串门/重力回弹触发 win.on('moved') 覆写用户落盘的原位 homePos */
const programmaticMoveBots = new Set<string>();
const activePetTweens = new Map<string, { cancel: () => void }>();
const activeVisitTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

function cancelPetTween(botId: string) {
  const tw = activePetTweens.get(botId);
  if (tw) {
    tw.cancel();
    activePetTweens.delete(botId);
  }
  const timers = activeVisitTimers.get(botId);
  if (timers) {
    for (const t of timers) clearTimeout(t);
    activeVisitTimers.delete(botId);
  }
}

function setPetPosProgrammatic(botId: string, win: BrowserWindow, x: number, y: number) {
  if (win.isDestroyed()) return;
  programmaticMoveBots.add(botId);
  try {
    win.setPosition(Math.round(x), Math.round(y));
  } finally {
    setTimeout(() => programmaticMoveBots.delete(botId), 40);
  }
}

/** 60fps 贝塞尔平滑移动桌宠窗口；若中途用户手动拖拽则自动取消 */
function animatePetWindow(
  botId: string,
  toX: number,
  toY: number,
  durationMs: number,
  opts?: { arcLiftPx?: number; onDone?: () => void },
) {
  const win = petWins.get(botId);
  if (!win || win.isDestroyed()) return;
  const prev = activePetTweens.get(botId);
  if (prev) prev.cancel();
  const [fromX, fromY] = win.getPosition();
  const t0 = Date.now();
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped || win.isDestroyed()) {
      clearInterval(timer);
      activePetTweens.delete(botId);
      return;
    }
    const u = Math.min(1, (Date.now() - t0) / Math.max(16, durationMs));
    // easeInOutCubic
    const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    const arc = opts?.arcLiftPx ? -Math.sin(u * Math.PI) * opts.arcLiftPx : 0;
    const cx = fromX + (toX - fromX) * ease;
    const cy = fromY + (toY - fromY) * ease + arc;
    setPetPosProgrammatic(botId, win, cx, cy);
    if (u >= 1) {
      clearInterval(timer);
      activePetTweens.delete(botId);
      opts?.onDone?.();
    }
  }, 16);
  activePetTweens.set(botId, {
    cancel: () => {
      stopped = true;
      clearInterval(timer);
    },
  });
}

// ---- 真实桌面行走、自主巡逻漫游、追鼠标逗宠与全屏视频/游戏自动避让 ----
const roamingPets = new Map<string, ReturnType<typeof setTimeout>>();
const followCursorPets = new Map<string, { timer: ReturnType<typeof setInterval>; endAt: number }>();
const petAnchors = new Map<string, "bottom" | "top">();
const petHeights = new Map<string, number>();
let fullscreenDodgeEnabled = true;
let fullscreenDodgedNow = false;

function getPetAnchor(botId: string): "bottom" | "top" {
  return petAnchors.get(botId) === "top" ? "top" : "bottom";
}

function petFlipDelta(botId: string, winH: number): number {
  const petH = Math.min(420, Math.max(120, petHeights.get(botId) ?? 268));
  return Math.max(120, Math.round(winH - petH - 10));
}

function applyPetAnchor(botId: string, anchor: "bottom" | "top") {
  if (petAnchors.get(botId) === anchor) return;
  petAnchors.set(botId, anchor);
  pushPetEvent(botId, { type: "anchor", anchor });
}

function stopPetFollow(botId: string) {
  const f = followCursorPets.get(botId);
  if (f) {
    clearInterval(f.timer);
    followCursorPets.delete(botId);
  }
}

function stopPetRoam(botId: string) {
  const t = roamingPets.get(botId);
  if (t) {
    clearTimeout(t);
    roamingPets.delete(botId);
  }
}

function movePetWindow(
  botId: string,
  to: import("../core/pet-script").PetMoveTarget,
  opts?: { distancePx?: number; durationMs?: number; persist?: boolean; onDone?: () => void },
): { ok: true; message: string; durationMs: number } | { ok: false; error: string } {
  let win = petWins.get(botId);
  if (!win || win.isDestroyed()) {
    const bot = store.getBot(botId);
    if (!bot?.petEnabled) return { ok: false, error: "该桌宠未上台" };
    createPetWindow(botId, { forceShow: true });
    win = petWins.get(botId);
  }
  if (!win || win.isDestroyed()) return { ok: false, error: "桌宠窗口未就绪" };
  if (!win.isVisible()) win.show();
  stopPetFollow(botId);

  let [wx, wy] = win.getPosition();
  const [ww, wh] = win.getSize();
  const disp = screen.getDisplayNearestPoint({ x: wx + ww / 2, y: wy + wh / 2 });
  const wa = disp.workArea;
  const maxX = Math.max(wa.x, wa.x + wa.width - ww);
  const maxBottomWinY = Math.max(wa.y, wa.y + wa.height - wh);
  const petH = Math.min(420, Math.max(120, petHeights.get(botId) ?? 268));
  const maxTopWinY = Math.max(wa.y, wa.y + wa.height - petH - 10);
  const flipDelta = petFlipDelta(botId, wh);
  const clampX = (x: number) => Math.round(Math.min(Math.max(x, wa.x), maxX));
  const ensureAnchor = (want: "bottom" | "top") => {
    const cur = getPetAnchor(botId);
    if (cur === want) return;
    applyPetAnchor(botId, want);
    wy = want === "top" ? Math.round(wy + flipDelta) : Math.round(wy - flipDelta);
    setPetPosProgrammatic(botId, win!, wx, wy);
  };
  const clampY = (y: number) => {
    const cur = getPetAnchor(botId);
    return Math.round(Math.min(Math.max(y, wa.y), cur === "top" ? maxTopWinY : maxBottomWinY));
  };
  const step = Math.min(800, Math.max(60, Math.round(opts?.distancePx ?? 240)));

  let tx = wx;
  let ty = wy;
  let edgeAfter: "left" | "right" | "none" = "none";
  let label = "走过去";

  switch (to) {
    case "left":
      tx = clampX(wx - step);
      label = "往左走了一段";
      break;
    case "right":
      tx = clampX(wx + step);
      label = "往右走了一段";
      break;
    case "up":
      if (getPetAnchor(botId) === "bottom" && wy - step < wa.y) ensureAnchor("top");
      ty = clampY(wy - step);
      label = "往上挪了一点";
      break;
    case "down":
      if (getPetAnchor(botId) === "top" && wy + step >= wa.y + flipDelta + 24) ensureAnchor("bottom");
      ty = clampY(wy + step);
      label = "往下挪了一点";
      break;
    case "top-left":
      ensureAnchor("top");
      tx = clampX(wa.x + 12);
      ty = wa.y + 6;
      label = "走到左上角";
      break;
    case "top-right":
      ensureAnchor("top");
      tx = clampX(maxX - 12);
      ty = wa.y + 6;
      label = "走到右上角";
      break;
    case "bottom-left":
      ensureAnchor("bottom");
      tx = clampX(wa.x + 12);
      ty = clampY(maxBottomWinY - 8);
      label = "走到左下角";
      break;
    case "bottom-right":
      ensureAnchor("bottom");
      tx = clampX(maxX - 12);
      ty = clampY(maxBottomWinY - 8);
      label = "走到右下角";
      break;
    case "center":
      tx = clampX(wa.x + (wa.width - ww) / 2);
      ty = clampY(getPetAnchor(botId) === "top" ? wa.y + (wa.height - petH) / 2 : wa.y + (wa.height - wh) / 2);
      label = "来到屏幕正中";
      break;
    case "edge-left":
      tx = wa.x;
      ty = clampY(wy);
      edgeAfter = "left";
      label = "靠左边探头";
      break;
    case "edge-right":
      tx = maxX;
      ty = clampY(wy);
      edgeAfter = "right";
      label = "靠右边探头";
      break;
    case "cursor": {
      const c = screen.getCursorScreenPoint();
      const cDisp = screen.getDisplayNearestPoint(c);
      const cWa = cDisp.workArea;
      const cMaxX = Math.max(cWa.x, cWa.x + cWa.width - ww);
      const wantTop = c.y < cWa.y + flipDelta + 40;
      ensureAnchor(wantTop ? "top" : "bottom");
      const offsetX = c.x > cWa.x + cWa.width / 2 ? -Math.round(ww * 0.72) : Math.round(ww * 0.12);
      tx = Math.round(Math.min(Math.max(c.x + offsetX, cWa.x), cMaxX));
      if (wantTop) {
        ty = Math.round(Math.min(Math.max(c.y - Math.round(petH / 2), cWa.y), cWa.y + cWa.height - petH - 10));
      } else {
        ty = Math.round(Math.min(Math.max(c.y - wh + 140, cWa.y), cWa.y + cWa.height - wh));
      }
      label = "小跑到你鼠标旁";
      break;
    }
    case "home": {
      const saved = store.listPets().find((p) => p.botId === botId);
      ensureAnchor(saved?.anchor === "top" ? "top" : "bottom");
      tx = clampX(saved?.x ?? maxX - 16);
      ty = clampY(saved?.y ?? maxBottomWinY - 12);
      label = "走回原位";
      break;
    }
    case "stroll":
    default: {
      const roomLeft = wx - wa.x;
      const roomRight = maxX - wx;
      const goRight = roomRight > roomLeft + 80 ? true : roomLeft > roomRight + 80 ? false : Math.random() < 0.5;
      const delta = 220 + Math.round(Math.random() * 200);
      tx = clampX(wx + (goRight ? delta : -delta));
      ty = clampY(wy + Math.round((Math.random() - 0.5) * 32));
      label = "溜达了一小圈";
      break;
    }
  }

  const dist = Math.hypot(tx - wx, ty - wy);
  const durationMs = opts?.durationMs ?? Math.min(2200, Math.max(520, Math.round(dist * 2.1)));
  const dir: "left" | "right" = tx >= wx ? "right" : "left";
  pushPetEvent(botId, { type: "edge-peek", edge: "none" });
  pushPetEvent(botId, {
    type: "action",
    action: "walk",
    hold: Math.max(0.8, durationMs / 1000 + 0.2),
    dir,
    moving: true,
  });

  animatePetWindow(botId, tx, ty, durationMs, {
    arcLiftPx: dist > 120 ? 8 : 4,
    onDone: () => {
      pushPetEvent(botId, { type: "action", action: "idle", hold: 0, moving: false });
      pushPetEvent(botId, { type: "edge-peek", edge: edgeAfter });
      if (opts?.persist !== false && !win!.isDestroyed()) {
        const [fx, fy] = win!.getPosition();
        persistPetVisible(botId, true, { x: fx, y: fy, displayId: screen.getDisplayNearestPoint({ x: fx, y: fy }).id });
      }
      opts?.onDone?.();
    },
  });
  return { ok: true, message: `已${label}～`, durationMs };
}

function scheduleNextRoamStep(botId: string) {
  stopPetRoam(botId);
  const delay = 8500 + Math.round(Math.random() * 6500);
  const timer = setTimeout(() => {
    if (!roamingPets.has(botId)) return;
    const win = petWins.get(botId);
    if (!win || win.isDestroyed() || !win.isVisible()) {
      roamingPets.delete(botId);
      return;
    }
    const draggingThis = petDrags.has(win.id);
    if (!draggingThis && !activePetTweens.has(botId) && !fullscreenDodgedNow) {
      const roll = Math.random();
      if (roll < 0.72) {
        movePetWindow(botId, "stroll", { persist: false });
      } else if (roll < 0.88) {
        pushPetEvent(botId, { type: "action", action: "jump", hold: 1.5 });
      } else {
        pushPetEvent(botId, { type: "action", action: "celebrate", hold: 2 });
      }
    }
    if (roamingPets.has(botId)) scheduleNextRoamStep(botId);
  }, delay);
  timer.unref?.();
  roamingPets.set(botId, timer);
}

function setPetRoam(
  botId: string,
  mode: "on" | "off" | "follow-cursor",
  durationSec = 12,
): { ok: true; message: string; roaming: boolean } | { ok: false; error: string } {
  const win = petWins.get(botId);
  if (!win || win.isDestroyed()) return { ok: false, error: "桌宠窗口未打开" };
  if (mode === "off") {
    stopPetRoam(botId);
    stopPetFollow(botId);
    cancelPetTween(botId);
    pushPetEvent(botId, { type: "action", action: "idle", hold: 0, moving: false });
    pushPetEvent(botId, { type: "roam-state", roaming: false });
    return { ok: true, message: "已停下漫游，乖乖待在原地～", roaming: false };
  }
  if (mode === "follow-cursor") {
    stopPetRoam(botId);
    stopPetFollow(botId);
    const dur = Math.min(30, Math.max(4, Math.round(Number(durationSec) || 12)));
    const endAt = Date.now() + dur * 1000;
    pushPetEvent(botId, { type: "edge-peek", edge: "none" });
    const timer = setInterval(() => {
      if (Date.now() >= endAt || win.isDestroyed() || !win.isVisible() || petDrags.has(win.id)) {
        stopPetFollow(botId);
        pushPetEvent(botId, { type: "action", action: "celebrate", hold: 1.8, moving: false });
        return;
      }
      const c = screen.getCursorScreenPoint();
      const [wx, wy] = win.getPosition();
      const [ww, wh] = win.getSize();
      const curAnchor = getPetAnchor(botId);
      const anchorX = wx + ww / 2;
      const anchorY = curAnchor === "top" ? wy + 120 : wy + wh - 120;
      const dx = c.x - anchorX;
      const dy = c.y - anchorY;
      const dist = Math.hypot(dx, dy);
      if (dist > 120) {
        const disp = screen.getDisplayNearestPoint(c);
        const wa = disp.workArea;
        const maxX = Math.max(wa.x, wa.x + wa.width - ww);
        const flipDelta = petFlipDelta(botId, wh);
        const step = Math.min(dist - 96, 48);
        const nx = Math.round(Math.min(Math.max(wx + (dx / dist) * step, wa.x), maxX));
        let ny = Math.round(wy + (dy / dist) * step);
        if (curAnchor === "bottom" && ny <= wa.y + 4) {
          applyPetAnchor(botId, "top");
          ny += flipDelta;
        } else if (curAnchor === "top" && ny >= wa.y + flipDelta + 24) {
          applyPetAnchor(botId, "bottom");
          ny -= flipDelta;
        }
        const activeAnchor = getPetAnchor(botId);
        const petH = Math.min(420, Math.max(120, petHeights.get(botId) ?? 268));
        const maxY = activeAnchor === "top" ? wa.y + wa.height - petH - 10 : wa.y + wa.height - wh;
        ny = Math.round(Math.min(Math.max(ny, wa.y), Math.max(wa.y, maxY)));
        pushPetEvent(botId, { type: "action", action: "walk", hold: 0.4, dir: dx >= 0 ? "right" : "left", moving: true });
        setPetPosProgrammatic(botId, win, nx, ny);
      } else {
        pushPetEvent(botId, { type: "action", action: "idle", hold: 0, moving: false });
      }
    }, 90);
    timer.unref?.();
    followCursorPets.set(botId, { timer, endAt });
    return { ok: true, message: `开始追你鼠标玩啦（${dur} 秒）！`, roaming: false };
  }
  // mode === "on"
  stopPetFollow(botId);
  roamingPets.set(botId, setTimeout(() => {}, 0));
  movePetWindow(botId, "stroll", { persist: false });
  scheduleNextRoamStep(botId);
  pushPetEvent(botId, { type: "roam-state", roaming: true });
  return { ok: true, message: "开启自由漫游啦！我会在桌面溜达～", roaming: true };
}

/** 轻量检测全屏视频/游戏应用并柔和淡出避让（不挡画面、不打扰） */
function startPetFullscreenGuard() {
  if (process.platform !== "darwin") return;
  let lastCareAt = 0;
  setInterval(() => {
    const visibleWins = [...petWins.entries()].filter(([, w]) => !w.isDestroyed() && w.isVisible());
    if (!visibleWins.length) return;
    if (fullscreenDodgeEnabled) {
      const script = 'tell application "System Events" to try\nset p to first application process whose frontmost is true\nif name of p is "Electron" then return "self"\nget value of attribute "AXFullScreen" of window 1 of p\non error\nreturn "false"\nend try';
      execFileCb("osascript", ["-e", script], { timeout: 1400 }, (err, stdout) => {
        if (err) return;
        const out = String(stdout || "").trim().toLowerCase();
        if (out === "self") return;
        const isFs = out === "true";
        if (isFs !== fullscreenDodgedNow) {
          fullscreenDodgedNow = isFs;
          for (const [, w] of visibleWins) {
            if (w.isDestroyed()) continue;
            try {
              w.setOpacity(isFs ? 0.08 : 1);
              if (isFs) w.setIgnoreMouseEvents(true, { forward: true });
            } catch { /* ignore */ }
          }
        }
      });
    } else if (fullscreenDodgedNow) {
      fullscreenDodgedNow = false;
      for (const [, w] of visibleWins) {
        if (!w.isDestroyed()) { try { w.setOpacity(1); } catch { /* ignore */ } }
      }
    }
    // 深夜轻关怀（00:30-04:00 且用户仍在活跃操作，每晚至多轻声提醒一次）
    const now = new Date();
    const hour = now.getHours();
    if (hour >= 0 && hour < 4 && Date.now() - lastCareAt > 4 * 3600_000 && Date.now() - lastUserAt < 10 * 60_000) {
      lastCareAt = Date.now();
      const [firstId] = visibleWins[0]!;
      pushPetEvent(firstId, {
        type: "say",
        title: "深夜关怀",
        text: "已经很晚啦，注意护眼和休息，收尾后早点睡哦 🌙",
        action: "sleep",
        hold: 4,
      });
    }
  }, 20_000).unref();
}

/** 把已记录的互访用 60fps 走位 + 回合制对白演出来：访客小跑过去 → 访客开口 → 主人回应 → 小跑回家 */
function stagePetVisit(
  rec: { fromId: string; toId: string; fromName: string; toName: string; lineFrom: string; lineTo: string },
  opts?: { forceShow?: boolean },
) {
  if (opts?.forceShow) {
    createPetWindow(rec.fromId, { forceShow: true });
    createPetWindow(rec.toId, { forceShow: true });
  }
  const guest = petWins.get(rec.fromId);
  const host = petWins.get(rec.toId);
  if (guest && host && !guest.isDestroyed() && !host.isDestroyed()) {
    if (opts?.forceShow || guest.isVisible()) guest.show();
    if (opts?.forceShow || host.isVisible()) host.show();
    if (guest.isVisible() && host.isVisible()) {
      cancelPetTween(rec.fromId);
      const savedGuest = store.listPets().find((p) => p.botId === rec.fromId);
      const [gx, gy] = guest.getPosition();
      const homePos = savedGuest ? { x: savedGuest.x, y: savedGuest.y } : { x: gx, y: gy };
      const [hx, hy] = host.getPosition();
      const [gw] = guest.getSize();
      const disp = screen.getDisplayNearestPoint({ x: hx, y: hy });
      const wa = disp.workArea;
      // 智能选主人左侧或右侧站位，严防越界出屏
      const preferLeft = hx - 136 >= wa.x;
      const rawTargetX = preferLeft ? hx - 136 : hx + 136;
      const targetX = Math.min(Math.max(rawTargetX, wa.x), wa.x + wa.width - gw);
      const targetY = Math.min(Math.max(hy, wa.y), wa.y + wa.height - guest.getSize()[1]);
      const dirThere: "left" | "right" = targetX >= gx ? "right" : "left";

      pushPetEvent(rec.fromId, { type: "edge-peek", edge: "none" });
      pushPetEvent(rec.fromId, { type: "action", action: "walk", hold: 1.3, dir: dirThere });
      animatePetWindow(rec.fromId, targetX, targetY, 1100, { arcLiftPx: 10 });

      const t1 = setTimeout(() => {
        if (guest.isDestroyed()) return;
        pushPetEvent(rec.fromId, {
          type: "visit", title: `去找 ${rec.toName}`, text: rec.lineFrom,
          peerId: rec.toId, peerName: rec.toName, role: "guest", action: "celebrate", hold: 4,
        });
      }, 1150);

      const t2 = setTimeout(() => {
        if (host.isDestroyed()) return;
        pushPetEvent(rec.toId, {
          type: "visit", title: `${rec.fromName} 来串门`, text: rec.lineTo,
          peerId: rec.fromId, peerName: rec.fromName, role: "host", action: "celebrate", hold: 4,
        });
      }, 2400);

      const t3 = setTimeout(() => {
        if (guest.isDestroyed()) return;
        const [curX] = guest.getPosition();
        const dirBack: "left" | "right" = homePos.x >= curX ? "right" : "left";
        pushPetEvent(rec.fromId, { type: "action", action: "walk", hold: 1.3, dir: dirBack });
        animatePetWindow(rec.fromId, homePos.x, homePos.y, 1100, {
          arcLiftPx: 8,
          onDone: () => pushPetEvent(rec.fromId, { type: "action", action: "idle", hold: 0 }),
        });
        activeVisitTimers.delete(rec.fromId);
      }, 7800);

      activeVisitTimers.set(rec.fromId, [t1, t2, t3]);
      grantPetXp(rec.fromId, 3);
      grantPetXp(rec.toId, 3);
      try {
        memory.add(rec.fromId, { kind: "event", content: `去找 ${rec.toName} 串门：${rec.lineFrom}`, source: "pet-visit" });
        memory.add(rec.toId, { kind: "event", content: `${rec.fromName} 来串门：${rec.lineTo}`, source: "pet-visit" });
      } catch { /* ignore */ }
      notePetDecision(home, { botId: rec.fromId, kind: "visit", via: "system", note: `串门 ${rec.toName}` });
      return rec;
    }
  }
  // 窗口不可见时仍推气泡，不演位置
  pushPetEvent(rec.fromId, {
    type: "visit", title: `去找 ${rec.toName}`, text: rec.lineFrom,
    peerId: rec.toId, peerName: rec.toName, role: "guest", action: "celebrate", hold: 3,
  });
  pushPetEvent(rec.toId, {
    type: "visit", title: `${rec.fromName} 来串门`, text: rec.lineTo,
    peerId: rec.fromId, peerName: rec.fromName, role: "host", action: "celebrate", hold: 3,
  });
  grantPetXp(rec.fromId, 3);
  grantPetXp(rec.toId, 3);
  try {
    memory.add(rec.fromId, { kind: "event", content: `去找 ${rec.toName} 串门：${rec.lineFrom}`, source: "pet-visit" });
    memory.add(rec.toId, { kind: "event", content: `${rec.fromName} 来串门：${rec.lineTo}`, source: "pet-visit" });
  } catch { /* ignore */ }
  notePetDecision(home, { botId: rec.fromId, kind: "visit", via: "system", note: `串门 ${rec.toName}` });
  return rec;
}

/** 发起互访（用户/工具）；force 忽略冷却并强制亮窗；台词优先模型 */
async function runPetVisit(fromId: string, toId: string, force = false) {
  const from = store.getBot(fromId);
  const to = store.getBot(toId);
  if (!from || !to) return null;
  const rec = await petVisit.visitSmart(from, to, { force });
  if (!rec) return null;
  return stagePetVisit(rec, { forceShow: force });
}

const petEvolve = new PetEvolveEngine(home, {
  bots: () => store.listBots(),
  memory: (id) => memory.list(id),
  recentUserMessages: (botId, limit = 12) => {
    const sessions = store.listSessions(botId).filter((s) => /^s-/.test(s.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
    const out: import("../core/types").ChatMessage[] = [];
    for (const s of sessions) {
      for (const m of store.listMessages(s.id)) {
        if (m.role === "user" && m.from === "user") out.push(m);
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  },
  petXp: (botId) => store.listPets().find((p) => p.botId === botId)?.xp ?? 0,
  enabled: (botId) => readPetPrefs(botId).selfEvolve,
  autoApply: (botId) => readPetPrefs(botId).autoEvolve,
  isBusy: (id) => statuses.get(id)?.state === "running" || statuses.get(id)?.state === "waiting",
  invent: async (bot, ctx) => {
    const provider = providers.get(bot.providerId) || providers.getDefault();
    if (!provider) return null;
    try {
      const mind = loadPetMindFor(bot.id);
      const r = await providers.complete(provider, {
        model: providers.get(bot.providerId) ? bot.model : undefined,
        system: `你是桌宠 ${bot.name}，观察相处后提出一条自进化小提议。只输出 JSON：{"kind":"play"|"work_style"|"habit"|"skill_hint","title":"≤20字问句","detail":"≤80字说明","personaAppend":"可选","memory":{"kind":"fact"|"rule","content":"可选"}}。要具体、可拒绝，贴合心智里已有记忆，不要重复已有规矩。`,
        user: `${mind ? formatMindForPrompt(mind, { peers: listPetPeersOf(bot.id) }) + "\n\n" : ""}等级：Lv.${ctx.level}\n最近用户话：\n${ctx.messages.map((t) => `- ${t.slice(0, 60)}`).join("\n") || "（无）"}`,
        signal: AbortSignal.timeout(20_000),
      });
      return parseEvolveInvent(r.text || "");
    } catch (e) {
      console.error("[pet-evolve.invent]", e);
      return null;
    }
  },
  apply: (botId, proposal) => {
    const bot = store.getBot(botId);
    if (!bot) return;
    if (proposal.personaAppend) {
      const persona = `${bot.persona || ""}${bot.persona ? "\n" : ""}${proposal.personaAppend}`.trim();
      store.saveBot({ ...bot, persona });
    }
    if (proposal.memory) {
      memory.add(botId, { kind: proposal.memory.kind, content: proposal.memory.content, source: "pet-evolve" });
    }
    notePetDecision(home, { botId, kind: "evolveAccept", via: "user", note: proposal.title });
    pushPetEvent(botId, { type: "proactive", title: "进化生效", text: `好，我记下了：${proposal.title}` });
  },
  deliver: (botId, proposal) => {
    notePetDecision(home, { botId, kind: "evolvePropose", via: "model", note: proposal.title });
    pushPetEvent(botId, {
      type: "proactive",
      title: "进化提议",
      text: `${proposal.title}\n${proposal.detail}\n\n回「好」接受，回「不要」算了。`,
    });
  },
});

/** 聚合一只宠的心智投影（须在 companion/visit/evolve 之后定义） */
function loadPetMindFor(botId: string): PetMind | null {
  const bot = store.getBot(botId);
  if (!bot) return null;
  const sessions = store.listSessions(botId).filter((s) => /^s-/.test(s.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  const recentUserLines: string[] = [];
  for (const s of sessions) {
    for (const m of store.listMessages(s.id).filter((x) => x.role === "user").slice(-4)) {
      const t = contentText(m.content).trim();
      if (t) recentUserLines.push(t);
    }
  }
  const q = companion.snapshotQuotas(botId);
  const pending = petEvolve.listPending(botId)[0];
  return buildPetMind({
    bot,
    xp: store.listPets().find((p) => p.botId === botId)?.xp ?? 0,
    prefs: readPetPrefs(botId),
    memories: memory.list(botId),
    recentUserLines: recentUserLines.reverse().slice(0, 8),
    affinity: petVisit.affinityOf(botId),
    pendingEvolveTitle: pending?.title,
    companionQuotas: { dayCount: q.dayCount, workCount: q.workCount, appearCount: q.appearCount },
  });
}

function forgetPetSideState(botId: string) {
  try { petEvolve.forgetBot(botId); } catch { /* ignore */ }
  try { petVisit.forgetBot(botId); } catch { /* ignore */ }
  try { companion.forgetBot(botId); } catch { /* ignore */ }
  const all = store.readConfig();
  const prev = (all.prefs as Record<string, unknown> | undefined) || {};
  store.writeConfig({ ...all, prefs: clearPetBotPrefs(prev, botId) });
}

store.onMessageAdded((m) => {
  if (m.role === "user" && m.from === "user") lastUserAt = m.createdAt;
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("messages:new", m);
  notifyReply(m);
});

/**
 * 通知投递：先走 Electron UNNotification；开发态即使系统设置里 Electron 已开，
 * 也常报 UNErrorDomain 1 —— 再降级 osascript `display notification`（本机已验证可用）。
 * blocked 持久化；notifyMuted = 用户点「不再提醒」。
 */
const initNotifyCfg = store.readConfig();
let notifyState: "unknown" | "ok" | "blocked" = initNotifyCfg.notifyBlocked
  ? "blocked"
  : initNotifyCfg.notifyOk
  ? "ok"
  : "unknown";
let notifyMuted = !!initNotifyCfg.notifyMuted;
let notifyProbePending = notifyState === "blocked" && !notifyMuted;
let notifyProbeInflight: Promise<"ok" | "blocked" | "unknown"> | null = null;
let notifyProbedThisSession = false;
/** Electron UNNotification 在本进程已成功展示过一次（用于区分专注/勿扰静默入通知中心与未授权卡死，避免勿扰时再发 osascript 造成双份通知） */
let electronNotifyProven = false;
/** 保活尚未关闭/点击的 Notification 实例，防止 V8 GC 回收后横幅点击 onClick 失效 */
const activeNotifications = new Set<Electron.Notification>();
const ACTIVE_NOTIFICATION_CAP = 32;
const notifyAppLabel = () => (app.isPackaged ? "harness-bot" : "Electron");
function pushNotifyUi(reason?: string) {
  sendUi("notify:state", { state: notifyState, reason, muted: notifyMuted, appLabel: notifyAppLabel() });
}
function setNotifyState(next: "ok" | "blocked", reason?: string) {
  if (next === "ok" && notifyMuted) {
    notifyMuted = false;
    store.writeConfig({ ...store.readConfig(), notifyMuted: false });
  }
  if (next === notifyState) {
    pushNotifyUi(reason);
    return;
  }
  notifyState = next;
  store.writeConfig({
    ...store.readConfig(),
    notifyBlocked: next === "blocked",
    notifyOk: next === "ok",
  });
  pushNotifyUi(reason);
}

function escapeAppleScript(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** osascript 兜底：不依赖 Electron 的 UNNotification 授权 */
async function notifyOsascript(title: string, body: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const { execFile } = await import("node:child_process");
  return new Promise((resolve) => {
    execFile(
      "osascript",
      ["-e", `display notification "${escapeAppleScript(body.slice(0, 180))}" with title "${escapeAppleScript(title.slice(0, 80))}"`],
      { timeout: 8000 },
      (err) => {
        if (err) {
          console.log(`[notify] osascript failed：${err.message}`);
          resolve(false);
        } else {
          console.log("[notify] ok：osascript");
          resolve(true);
        }
      },
    );
  });
}

/** 只测 Electron 通道，不改全局状态 */
function showElectronNotification(opts: { title: string; body: string; silent?: boolean; onClick?: () => void }): Promise<boolean> {
  return new Promise((resolve) => {
    if (!Notification.isSupported()) return resolve(false);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = (ok: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      console.log(`[notify] electron ${ok ? "ok" : "failed"}${reason ? `：${reason}` : ""}`);
      resolve(ok);
    };
    try {
      const n = new Notification({ title: opts.title, body: opts.body, silent: !!opts.silent });
      if (activeNotifications.size >= ACTIVE_NOTIFICATION_CAP) {
        const oldest = activeNotifications.values().next().value;
        if (oldest) activeNotifications.delete(oldest);
      }
      activeNotifications.add(n);
      const release = () => { activeNotifications.delete(n); };
      n.once("close", release);
      if (opts.onClick) {
        n.on("click", () => {
          release();
          opts.onClick?.();
        });
      } else {
        n.once("click", release);
      }
      n.once("show", () => {
        electronNotifyProven = true;
        done(true);
      });
      n.once("failed", (_e, err) => {
        release();
        const msg = String(err ?? "");
        if (/UNErrorDomain/i.test(msg) && !app.isPackaged) {
          console.log("[notify] 开发态 Electron 未正确签名（linker-signed）。跑 bun run sign:electron 后重启；点通知才能进会话。");
        }
        done(false, msg);
      });
      n.show();
      // 若本进程已证明 UNNotification 可用，2 秒无 show 也无 failed 通常是专注/勿扰模式静默入通知中心，不再补发 osascript 以免双份通知
      timer = setTimeout(() => {
        if (electronNotifyProven) done(true, "已投递通知中心（横幅可能受专注模式抑制）");
        else done(false, "超时未回调");
      }, 2000);
    } catch (e) {
      done(false, e instanceof Error ? e.message : String(e));
    }
  });
}

/** Electron → osascript；两者都失败才记 blocked。osascript 点不了 onClick，靠 pendingNotifySession + activate。 */
/** G14 S40：通知标题统一「Harness · {态/场景}」 */
function notifyTitle(scene: string): string {
  const s = String(scene || "").replace(/^(?:⏰|🤝|🪝)\s*/, "").trim();
  if (!s || s === "Harness Bot") return "Harness Bot";
  if (s.startsWith("Harness")) return s;
  return `Harness · ${s}`;
}

async function deliverNotification(opts: {
  title: string;
  body: string;
  silent?: boolean;
  onClick?: () => void;
  sessionId?: string | null;
  updateState?: boolean;
}): Promise<boolean> {
  const update = opts.updateState !== false;
  const click = opts.onClick ?? (opts.sessionId ? () => focusMainPanel(opts.sessionId) : undefined);
  const title = notifyTitle(opts.title);
  let ok = await showElectronNotification({ ...opts, title, onClick: click });
  let viaOsascript = false;
  if (!ok) {
    ok = await notifyOsascript(title, opts.body);
    viaOsascript = ok;
  }
  // G14 S40：仅 osascript 兜底点不了原生横幅时记录短期 pendingNotifySession + 推主窗内可点条
  if (viaOsascript) {
    if (opts.sessionId) {
      pendingNotifySession = opts.sessionId;
      pendingNotifyExpiresAt = Date.now() + PENDING_NOTIFY_TTL_MS;
    }
    if (click) {
      sendUi("notify:chip", {
        title,
        body: opts.body,
        sessionId: opts.sessionId ?? null,
      });
    }
  }
  if (update) setNotifyState(ok ? "ok" : "blocked", ok ? undefined : "Electron 与系统通知均失败");
  return ok;
}

/** 探测：每会话默认一次；重新检测 force=true */
async function probeNotify(force = false): Promise<"ok" | "blocked" | "unknown"> {
  if (notifyState === "ok" && !force) return "ok";
  if (notifyProbedThisSession && !force && notifyState === "blocked") {
    pushNotifyUi("本会话已测过");
    return notifyState;
  }
  if (notifyProbeInflight) return notifyProbeInflight;
  notifyProbeInflight = (async () => {
    try {
      notifyProbedThisSession = true;
      await deliverNotification({ title: "Harness Bot", body: "通知已就绪 ✓", silent: false });
      return notifyState;
    } finally {
      notifyProbeInflight = null;
    }
  })();
  return notifyProbeInflight;
}

/** 设提醒时确认通知能弹 */
async function notifyCheck(title: string, body: string): Promise<boolean> {
  if (notifyState === "ok") return true;
  return deliverNotification({ title, body });
}

/** 窗口不在前台时 Dock 图标跳动 + 任务栏闪烁（系统通知被拦时也能注意到） */
function attention() {
  if (mainWin && !mainWin.isDestroyed() && mainWin.isFocused()) return;
  if (process.platform === "darwin") app.dock?.bounce("critical");
  else mainWin?.flashFrame(true);
}

/** 窗口不在前台时，bot 的新回复（含定时任务）弹系统通知，点一下跳到那个会话 */
const lastNotified = new Map<string, number>();
function notifyReply(m: import("../core/types").ChatMessage) {
  if (m.meta?.partial) return;
  if (m.role !== "assistant" || m.kind === "bot-to-bot" || m.kind === "event" || isB2bSession(m.sessionId) || m.sessionId.startsWith("group-")) return;
  // 定时提醒到点：窗口在前台也要弹，且不受普通回复 4s 节流拦截（同一分钟多条闹钟都能送达）
  if (!m.meta?.scheduled && mainWin && !mainWin.isDestroyed() && mainWin.isFocused()) return;
  if (!m.meta?.scheduled && Date.now() - (lastNotified.get(m.sessionId) ?? 0) < 4000) return;
  lastNotified.set(m.sessionId, Date.now());
  const bot = store.getBot(m.from);
  const body = contentText(m.content).replace(/```tool[\s\S]*?```/g, "").replace(/\s+/g, " ").trim().slice(0, 90) || "发来了新内容";
  void deliverNotification({
    title: bot?.name ?? "Harness Bot",
    body,
    sessionId: m.sessionId,
    onClick: () => focusMainPanel(m.sessionId),
  });
}

// 形象生成：有图像 provider 时用真 API，否则降级
function personaWithImage() {
  const imgProv = providers.list().find((p) => p.kind === "openai-compat" && (p.model?.startsWith("dall") || p.model?.startsWith("gpt-image")));
  // 也认设置页单独配的 imageGen
  const cfg = store.readConfig().imageGen as { baseUrl?: string; model?: string; apiKey?: string } | undefined;
  if (cfg?.baseUrl && cfg.model) {
    return new PersonaGenerator(store, assetsDir, new OpenAICompatImageGen({
      kind: "openai-compat",
      id: "image-gen",
      name: "图片",
      baseUrl: cfg.baseUrl,
      apiKey: openStoredKey(cfg.apiKey),
      model: cfg.model,
      createdAt: 0,
    } as any));
  }
  if (imgProv) return new PersonaGenerator(store, assetsDir, new OpenAICompatImageGen(imgProv));
  return persona;
}

/**
 * 智能形象（模型优先）：
 * AI 生图 → 真图；否则代码画头像，并由模型/规则决定 keep / shape / 换本地皮；
 * 无本地强匹配时再尝试 petdex。绝不写字母渐变假 PNG，不无脑硬切形状色块。
 */
async function resolveAppearance(botId: string, desc: string, style?: "default" | "pixel" | "cute") {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const localSkins = petSkins.list().map((s) => ({ id: s.id, name: s.name, desc: s.desc }));
  const gen = personaWithImage();

  const pickSmart = async (ctx: {
    description: string;
    suggestions: import("../core/persona").AppearanceSuggestion[];
    currentSkinId?: string;
  }): Promise<AppearancePick | null> => {
    const provider = providers.get(bot.providerId) || providers.getDefault();
    if (!provider) return null;
    const locals = ctx.suggestions.filter((s) => s.kind === "live2d" || s.kind === "local");
    try {
      const r = await providers.complete(provider, {
        model: providers.get(bot.providerId) ? bot.model : undefined,
        system: `你是桌宠形象导演。用户一句话要改形象。在候选里选最合适的落地方式。只输出 JSON：
{"action":"keep"|"shape"|"skin","id":"仅 skin 时填候选 id","why":"≤30字"}
规则：几何/简单色块（球/心/星/色块）→ shape；有明显匹配的 Live2D/本地皮 → skin；写实复杂但候选对不上 → keep（只改聊天头像，桌宠保持原皮）。禁止编造不在候选里的 id。`,
        user: `描述：${ctx.description}\n当前皮：${ctx.currentSkinId || "无"}\n候选：\n${locals.map((s) => `- ${s.id}｜${s.name}｜分${s.score}｜${s.why}`).join("\n") || "（无）"}`,
        signal: AbortSignal.timeout(15_000),
      });
      return parseAppearancePick(r.text || "", ctx.suggestions);
    } catch (e) {
      console.error("[appear.pickSmart]", e);
      return null;
    }
  };

  let result = await gen.generate(bot, desc, style, { localSkins, preferSkin: true, pickSmart });

  if (result.appliedSkin) {
    applyBotSkin(botId, result.appliedSkin.id, result.appliedSkin.name);
  } else if (!result.imaged) {
    // keep：高分 petdex 再尝试装社区皮；失败则头像已写好、桌宠保持原皮
    const pd = result.suggestions.find((s) => s.kind === "petdex" && s.score >= 50);
    if (pd) {
      try {
        const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
        const entry = pets.find((p) => p.slug === pd.id) || searchPetdex(pets, pd.id, 1)[0];
        if (entry) {
          const id = petdexSkinId(entry.slug);
          if (!petSkins.has(id)) {
            const skin = await installPetdex(entry, assetsDir, pd.name);
            petSkins.register(skin);
          }
          applyBotSkin(botId, id, pd.name);
          result = {
            ...result,
            appliedSkin: { id, name: pd.name },
            message: `${result.message} 已从社区库装上「${pd.name}」。`,
          };
        }
      } catch {
        // 网络失败：保留代码形状头像 + 原皮
      }
    }
  }

  const title = result.imaged
    ? (result.card?.name || bot.name)
    : (result.codeDrawn ? "代码形状头像" : (result.appliedSkin?.name || "角色卡已更新"));
  pushPetEvent(botId, {
    type: result.imaged || result.codeDrawn || result.appliedSkin ? "avatar-updated" : "proactive",
    text: result.message,
    title,
  });
  return result;
}

function loadMcpServers(): McpServerConfig[] {
  const cfg = store.readConfig();
  const servers = ((cfg as { mcpServers?: McpServerConfig[] }).mcpServers ?? []) as McpServerConfig[];
  const ensured = ensureBuiltinMcpServers(servers, home);
  const needWrite = !servers.some((s) => s.id === COMPUTER_MCP_ID && s.builtin)
    || servers.length !== ensured.length
    || servers.find((s) => s.id === COMPUTER_MCP_ID)?.command !== ensured.find((s) => s.id === COMPUTER_MCP_ID)?.command
    || servers.find((s) => s.id === COMPUTER_MCP_ID)?.enabled !== ensured.find((s) => s.id === COMPUTER_MCP_ID)?.enabled;
  if (needWrite) store.writeConfig({ ...cfg, mcpServers: ensured });
  return mcpServersForClient(ensured, home);
}
function allMcpServers(): McpServerConfig[] {
  return ensureBuiltinMcpServers((store.readConfig().mcpServers as McpServerConfig[] | undefined) ?? [], home);
}
let computerDoctorNote = "";
let computerPrefsPending = false;
function computerUseStatus(): ComputerUseStatus {
  if (process.platform !== "darwin") {
    return { platformOk: false, enabled: false, runtimeReady: false, tools: 0, permissions: { accessibility: false, screen: false }, needsPermission: false, error: "仅支持 macOS", steps: [] };
  }
  const all = allMcpServers();
  const row = all.find((s) => s.id === COMPUTER_MCP_ID);
  const enabled = !!(row && row.enabled !== false);
  const st = mcp.status().find((s) => s.id === COMPUTER_MCP_ID);
  const perms = tccStatus();
  const tools = st?.tools ?? 0;
  const rawErr = enabled ? st?.error : undefined;
  const runtimeReady = !!(row?.command && (!row.command.startsWith("/") || existsSync(row.command)) && (tools > 0 || !rawErr));
  const error = humanizeComputerError(rawErr);
  const base = { enabled, runtimeReady: runtimeReady || tools > 0, tools, permissions: perms, error };
  return {
    platformOk: true,
    ...base,
    needsPermission: !perms.accessibility || !perms.screen,
    uvx: row?.command,
    steps: buildComputerSteps(base),
    doctor: computerDoctorNote || undefined,
  };
}
async function probeComputerDoctor(): Promise<string> {
  try {
    const out = await mcp.callTool(COMPUTER_MCP_ID, "macos_doctor", {});
    computerDoctorNote = String(out).replace(/\s+/g, " ").slice(0, 280);
    return computerDoctorNote;
  } catch (e) {
    computerDoctorNote = humanizeComputerError(e instanceof Error ? e.message : String(e)) ?? "";
    return computerDoctorNote;
  }
}
async function setComputerUseEnabled(on: boolean, onProgress?: (msg: string) => void): Promise<ComputerUseStatus> {
  if (process.platform !== "darwin") throw new Error("仅支持 macOS");
  let next = allMcpServers();
  if (on) {
    const { uvx } = await ensureManagedUv(home, onProgress);
    await warmComputerUseKit(uvx, onProgress);
    const ready = computerMcpConfig(home);
    next = ensureBuiltinMcpServers([...next.filter((s) => s.id !== COMPUTER_MCP_ID), { ...ready, enabled: true }], home);
    onProgress?.("正在连接电脑操控…");
  } else {
    next = next.map((s) => (s.id === COMPUTER_MCP_ID ? { ...s, enabled: false } : s));
    computerDoctorNote = "";
  }
  store.writeConfig({ ...store.readConfig(), mcpServers: next });
  await mcp.reload(mcpServersForClient(next, home));
  if (on) {
    onProgress?.("正在自检权限与能力…");
    await probeComputerDoctor();
    const st = computerUseStatus();
    if (st.needsPermission) computerPrefsPending = true;
  }
  return computerUseStatus();
}

// 为所有 bot 注册默认消息处理器：调用其绑定的 provider 生成回复
/** 总线 handler：用户消息已由 MessageBus 落盘，runtime 只记回复；返回 recorded 避免总线再写一遍 */
async function defaultHandler(from: any, to: any, text: string, ctx: any): Promise<{ text: string; recorded: true }> {
  const bot = store.getBot(to.id);
  if (!bot) return { text: "bot 不存在", recorded: true };
  statuses.set(bot.id, { botId: bot.id, state: "running", lastRunAt: Date.now(), currentTask: text.slice(0, 60) });
  try {
    const r = await runtime.handle(
      { bot, from: from.id || "user", text, sessionId: ctx.sessionId, history: store.listMessages(ctx.sessionId).slice(-200) },
      { skipUserRecord: true, extraSystem: instructionsFor(ctx.sessionId) },
    );
    settleBotStatus(bot.id, r.content, ctx.sessionId);
    if (bot.petEnabled) {
      const xp = grantPetXp(bot.id, 10);
      pushPetEvent(bot.id, { type: "reply", text: r.text.slice(0, 120), rich: r.content, model: bot.model || providers.get(bot.providerId)?.model || providers.getDefault()?.model, xp, xpGain: 10 });
    } else {
      pushPetEvent(bot.id, { type: "reply", text: r.text.slice(0, 120), rich: r.content });
    }
    return { text: r.text, recorded: true };
  } catch (e) {
    statuses.set(bot.id, { botId: bot.id, state: "error", lastRunAt: Date.now(), lastError: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}

// 注册已有 bot + 新 bot 时自动注册
function registerAll() {
  for (const b of store.listBots()) {
    const patched = withDefaultAvatar(b);
    if (patched) store.saveBot(patched);
    bus.register(b.id, defaultHandler);
  }
}
registerAll();

let tray: Tray | null = null;
let mainWin: BrowserWindow | null = null;
const petWins = new Map<string, BrowserWindow>();
const PET_WIN_W = 360, PET_WIN_H = 620;

// Live2D 视线跟随：定时把全局鼠标位置（换算为窗口内坐标）推给宠物窗口
let lastCursor = "";
setInterval(() => {
  if (!petWins.size) return;
  const p = screen.getCursorScreenPoint();
  const key = `${p.x},${p.y}`;
  if (key === lastCursor) return;
  lastCursor = key;
  for (const w of petWins.values()) {
    if (w.isDestroyed() || !w.isVisible()) continue;
    const [wx, wy] = w.getPosition();
    w.webContents.send("pet:cursor", { x: p.x - wx, y: p.y - wy });
  }
}, 80);

ipcMain.on("pet:setIgnoreMouse", (e, ignore: boolean) => {
  BrowserWindow.fromWebContents(e.sender)?.setIgnoreMouseEvents(ignore, { forward: true });
});

ipcMain.on("pet:height", (e, h: number) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  const botId = [...petWins.entries()].find(([, w]) => w === win)?.[0];
  if (botId && Number.isFinite(h) && h >= 80 && h <= 500) {
    petHeights.set(botId, Math.round(h));
  }
});

// 宠物拖动 + 物理抛掷缓落 + 屏幕边缘探头吸附
const petDrags = new Map<
  number,
  {
    timer: ReturnType<typeof setInterval>;
    dx: number;
    dy: number;
    samples: Array<{ x: number; y: number; t: number }>;
  }
>();
ipcMain.on("pet:drag", (e, phase: "start" | "end") => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  const botId = [...petWins.entries()].find(([, w]) => w === win)?.[0];
  const prev = petDrags.get(win.id);
  if (prev) { clearInterval(prev.timer); petDrags.delete(win.id); }
  if (botId) cancelPetTween(botId);

  if (phase === "end") {
    if (!botId || win.isDestroyed()) return;
    const [bx, by] = win.getPosition();
    const [bw, bh] = win.getSize();
    const disp = screen.getDisplayNearestPoint({ x: bx + Math.round(bw / 2), y: by + Math.round(bh / 2) });
    const wa = disp.workArea;

    // 计算松手瞬间的甩动速度（px/s），做带重力弧线的弹性落点
    let vx = 0, vy = 0;
    const samples = prev?.samples ?? [];
    if (samples.length >= 2) {
      const first = samples[0]!;
      const last = samples[samples.length - 1]!;
      const dt = Math.max(12, last.t - first.t);
      vx = ((last.x - first.x) / dt) * 1000;
      vy = ((last.y - first.y) / dt) * 1000;
    }
    const throwSpeed = Math.hypot(vx, vy);
    let landX = bx + (throwSpeed > 180 ? Math.max(-220, Math.min(220, vx * 0.16)) : 0);
    let landY = by + (throwSpeed > 180 ? Math.max(-140, Math.min(200, vy * 0.16 + 24)) : 0);
    const flipDelta = petFlipDelta(botId, bh);
    if (getPetAnchor(botId) === "bottom" && landY < wa.y) {
      applyPetAnchor(botId, "top");
      landY += flipDelta;
    } else if (getPetAnchor(botId) === "top" && landY >= wa.y + flipDelta + 24) {
      applyPetAnchor(botId, "bottom");
      landY -= flipDelta;
    }
    const activeAnchor = getPetAnchor(botId);
    const petH = Math.min(420, Math.max(120, petHeights.get(botId) ?? 268));
    const maxLandY = activeAnchor === "top" ? Math.max(wa.y, wa.y + wa.height - petH - 10) : Math.max(wa.y, wa.y + wa.height - bh);
    landX = Math.min(Math.max(landX, wa.x - 36), wa.x + wa.width - bw + 36);
    landY = Math.min(Math.max(landY, wa.y), maxLandY);

    // 边缘探头吸附：贴近屏幕左右边缘 ≤24px 时自动进入「扒边探头」省空间姿态
    let edge: "left" | "right" | "none" = "none";
    if (landX <= wa.x + 18) {
      landX = wa.x - 32;
      edge = "left";
    } else if (landX >= wa.x + wa.width - bw - 18) {
      landX = wa.x + wa.width - bw + 32;
      edge = "right";
    } else {
      landX = Math.min(Math.max(landX, wa.x), wa.x + wa.width - bw);
    }

    const finalize = () => {
      if (win.isDestroyed()) return;
      pushPetEvent(botId, { type: "edge-peek", edge });
      persistPetVisible(botId, win.isVisible(), {
        x: Math.round(landX),
        y: Math.round(landY),
        displayId: disp.id,
        anchor: getPetAnchor(botId),
      });
    };

    if (Math.hypot(landX - bx, landY - by) > 6) {
      animatePetWindow(botId, landX, landY, 240, {
        arcLiftPx: throwSpeed > 260 ? 18 : 6,
        onDone: finalize,
      });
    } else {
      setPetPosProgrammatic(botId, win, landX, landY);
      finalize();
    }
    return;
  }

  if (botId) {
    stopPetFollow(botId);
    pushPetEvent(botId, { type: "edge-peek", edge: "none" });
  }
  const c = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();
  const samples: Array<{ x: number; y: number; t: number }> = [{ x: c.x, y: c.y, t: Date.now() }];
  const drag = {
    dx: c.x - wx,
    dy: c.y - wy,
    samples,
    timer: setInterval(() => {
      if (win.isDestroyed()) { clearInterval(drag.timer); petDrags.delete(win.id); return; }
      const p = screen.getCursorScreenPoint();
      const now = Date.now();
      samples.push({ x: p.x, y: p.y, t: now });
      while (samples.length > 5 || (samples.length > 2 && now - samples[0]!.t > 90)) samples.shift();
      let nextX = p.x - drag.dx;
      let nextY = p.y - drag.dy;
      if (botId) {
        const [, bh] = win.getSize();
        const disp = screen.getDisplayNearestPoint(p);
        const wa = disp.workArea;
        const flipDelta = petFlipDelta(botId, bh);
        const curAnchor = getPetAnchor(botId);
        // 拖到菜单栏附近时无缝把桌宠切到窗口顶部（气泡改向下展开），让桌宠可一路拖到屏幕最顶端
        if (curAnchor === "bottom" && nextY <= wa.y + 4) {
          applyPetAnchor(botId, "top");
          nextY += flipDelta;
          drag.dy -= flipDelta;
        } else if (curAnchor === "top" && nextY >= wa.y + flipDelta + 24) {
          applyPetAnchor(botId, "bottom");
          nextY -= flipDelta;
          drag.dy += flipDelta;
        }
        nextY = Math.max(wa.y, nextY);
      }
      setPetPosProgrammatic(botId || "", win, nextX, nextY);
    }, 16),
  };
  petDrags.set(win.id, drag);
});

/** G5.5：宠物成长经验 +n（落盘 pets.json，返回新 xp） */
function grantPetXp(botId: string, n: number): number {
  const pet = store.listPets().find((p) => p.botId === botId) || { botId, x: 0, y: 0, visible: true };
  const prevXp = pet.xp || 0;
  const xp = prevXp + n;
  store.savePet({ ...pet, xp });
  const prevLv = levelFromXp(prevXp);
  const nextLv = levelFromXp(xp);
  // 娱乐成长：跨级可顺带提议（不打断工作回合；关 selfEvolve 则只涨 XP/称号）
  if (nextLv > prevLv) {
    notePetDecision(home, { botId, kind: "xpLevelUp", via: "system", note: `Lv.${prevLv}→${nextLv}（娱乐成长）` });
    if (readPetPrefs(botId).selfEvolve && statuses.get(botId)?.state !== "running") {
      void petEvolve.onLevelUp(botId, nextLv).catch((e) => console.error("[pet-evolve.levelup]", e));
    }
  }
  return xp;
}

/** 娱乐节拍：异步推事件，绝不把 bot 标成 running */
function schedulePetScript(botId: string, beats: PetBeat[]) {
  notePetDecision(home, { botId, kind: "script", via: "user", note: `${beats.length} 拍` });
  void (async () => {
    const bot = store.getBot(botId);
    for (const b of beats.slice(0, 6)) {
      if (b.type === "wait") {
        await new Promise((r) => setTimeout(r, b.ms));
        continue;
      }
      if (b.type === "action") {
        const plan = resolveMotion(b.action, {
          holdSec: b.hold,
          traits: { blob: bot ? traitsBlob(bot) : "" },
        });
        pushPetEvent(botId, { type: "action", action: plan.action, hold: plan.holdSec, motion: plan });
        await new Promise((r) => setTimeout(r, Math.max(400, (plan.holdSec || 1) * 700)));
        continue;
      }
      if (b.type === "move") {
        const res = movePetWindow(botId, b.to, { distancePx: b.distancePx, durationMs: b.durationMs, persist: false });
        const waitMs = res.ok ? res.durationMs + 120 : 400;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (b.type === "fx") {
        try { await resolveAndPlayFx(botId, b.phrase); } catch (e) { console.error("[pet-script.fx]", e); }
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      if (b.type === "say") {
        pushPetEvent(botId, {
          type: "say",
          text: b.text,
          title: b.title || bot?.name || "表演",
          action: "celebrate",
          hold: 2,
        });
        await new Promise((r) => setTimeout(r, 1100));
      }
    }
  })();
}

/** 向某 bot 的宠物窗口推送事件（不存在则跳过） */
function pushPetEvent(botId: string, event: {
  type: string; text?: string; title?: string; rich?: import("../core/types").ContentBlock[];
  sessionId?: string; model?: string; xp?: number; xpGain?: number;
  peerId?: string; peerName?: string; role?: string;
  action?: string; hold?: number;
  dir?: "left" | "right";
  edge?: "left" | "right" | "none";
  appName?: string;
  moving?: boolean;
  roaming?: boolean;
  anchor?: "bottom" | "top";
  cmd?: string;
  arg?: number;
  motion?: ReturnType<typeof resolveMotion>;
  fx?: { id?: string; overlay: string; color?: string; durationMs?: number; label?: string; dir?: string };
}) {
  const win = petWins.get(botId);
  if (win && !win.isDestroyed()) {
    win.webContents.send("pet:event", event);
  }
}

// G5：macOS 辅助功能 / 屏幕录制 TCC 权限检测
// 必须查 Electron 本进程（AXIsProcessTrusted），不能用子进程 osascript——那会误报未授权。
// 注意：系统设置里同名「Electron」可能是另一份签名；开发态本进程常是 Apple Development 重签的 com.github.Electron。
const ELECTRON_APP_PATH = process.platform === "darwin"
  ? join(process.execPath, "..", "..", "..") // .../Electron.app/Contents/MacOS/Electron → Electron.app
  : "";
function tccStatus() {
  if (process.platform !== "darwin") {
    return { accessibility: false, screen: false, microphone: false, camera: false, electronAppPath: "", hint: undefined as string | undefined };
  }
  const accessibility = systemPreferences.isTrustedAccessibilityClient(false);
  const screen = systemPreferences.getMediaAccessStatus("screen") === "granted";
  const microphone = systemPreferences.getMediaAccessStatus("microphone") === "granted";
  const camera = systemPreferences.getMediaAccessStatus("camera") === "granted";
  let hint: string | undefined;
  if (!accessibility) {
    // 必须以 execPath 判断：app.getAppPath() 在开发态常是项目目录，外置盘项目会误报。
    const electronOnExternal = /^\/Volumes\//.test(process.execPath);
    hint = electronOnExternal
      ? "当前 Electron 在外置盘上，macOS 辅助功能经常勾了也不认。请复制到 /Applications 或 ~/Library/Application Support/harness-bot/runtime/ 后再启动，删掉旧条目，用「+」添加这份，打开开关并完全退出再开。"
      : `系统列表开着也可能不是当前这份（重签后 CDHash 会变）。请删掉「Harness-Electron / Electron」，用「+」添加：${ELECTRON_APP_PATH || "当前 Electron.app"}，打开开关后完全退出再开。`;
  }
  return { accessibility, screen, microphone, camera, electronAppPath: ELECTRON_APP_PATH, hint };
}

function createMainWindow() {
  const isMac = process.platform === "darwin";
  mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: "Harness Bot",
    titleBarStyle: "hiddenInset",
    ...(isMac
      ? {
          trafficLightPosition: { x: 16, y: 16 },
          vibrancy: "under-window" as const,
          visualEffectState: "followWindow" as const,
        }
      : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0b0e" : "#f6f5f1",
    show: false,
    webPreferences: {
      preload: join(DIST_DIR, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const useLegacy = process.env.HARNESS_UI === "legacy" || EVAL_MODE;
  const uiEntry = !useLegacy && existsSync(join(DIST_DIR, "renderer-v2", "index.html"))
    ? join(DIST_DIR, "renderer-v2", "index.html")
    : join(DIST_DIR, "renderer", "index.html");
  mainWin.loadURL(pathToFileURL(uiEntry).toString());
  // 主窗重载时先隐去所有原生 WebContentsView，避免旧坐标的网页视图悬空遮挡界面
  mainWin.webContents.on("did-start-loading", () => {
    for (const s of browserPresence.list()) browserPresence.show(s.botId, false);
  });
  // 用户从「系统设置 → 通知 / 电脑操控权限」回来时重测
  mainWin.on("focus", () => {
    if (notifyProbePending) {
      notifyProbePending = false;
      void probeNotify(true);
    }
    if (computerPrefsPending) {
      computerPrefsPending = false;
      const st = computerUseStatus();
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send("app:changed", "mcp");
        mainWin.webContents.send("computerUse:status", st);
      }
      if (st.needsPermission) computerPrefsPending = true; // 还没勾完，下次再看
    }
  });
  // 消息里的链接（来源引用等）用系统浏览器打开，面板本身不跳走
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWin.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith("file:") && url.includes("/renderer/index.html")) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });
  // 主进程卡住时页面可能既不完成也不报失败：30 秒没加载完就重新加载
  const loadWatchdog = setTimeout(() => {
    if (!mainWin || mainWin.isDestroyed()) return;
    console.error("[harness] 主面板 30 秒没加载完，重新加载");
    mainWin.reload();
  }, 30_000);
  mainWin.webContents.on("did-finish-load", () => {
    clearTimeout(loadWatchdog);
    console.log("[harness] 主控面板渲染完成 ✅");
    for (const s of pendingImports.splice(0)) mainWin?.webContents.send("bots:importLink", s);
    if (pendingAbout) {
      pendingAbout = false;
      mainWin?.webContents.send("app:openAbout");
    }
    mainWin?.webContents.executeJavaScript("typeof window.harness !== 'undefined' ? 'bridge-ok' : 'bridge-missing'")
      .then((r) => console.log("[harness] preload bridge:", r))
      .catch(() => console.log("[harness] bridge check skipped"));
  });
  mainWin.once("ready-to-show", () => mainWin?.show());
  mainWin.on("closed", () => { mainWin = null; });
  mainWin.webContents.on("console-message", (e) => {
    if (e.level === "error") logger.write("error", `[renderer] ${e.message} (${e.sourceId.split("/").pop()}:${e.lineNumber})`);
  });
  mainWin.webContents.on("render-process-gone", (_e, d) => {
    console.error(`[harness] 主面板渲染进程退出：${d.reason}`);
    if (d.reason !== "clean-exit" && mainWin && !mainWin.isDestroyed()) mainWin.reload();
  });
  // 启动时主进程被卡住（如等钥匙串授权）会让页面加载失败、窗口白屏：失败就重新加载
  mainWin.webContents.on("did-fail-load", (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    console.error(`[harness] 主面板加载失败（${code} ${desc}），重新加载`);
    setTimeout(() => { if (mainWin && !mainWin.isDestroyed()) mainWin.reload(); }, 1000);
  });
}

/**
 * 创建/复用宠物窗口。
 * - 仅 petEnabled 可建窗
 * - forceShow：强制亮出来（托盘「显示」、手动拜访）
 * - 否则尊重 PetState.visible（启动恢复可保持隐藏）
 */
function createPetWindow(botId: string, opts?: { forceShow?: boolean }) {
  const bot = store.getBot(botId);
  if (!bot?.petEnabled) return;
  const saved = store.listPets().find((p) => p.botId === botId);
  const wantShow = opts?.forceShow || saved?.visible !== false;

  const existing = petWins.get(botId);
  if (existing && !existing.isDestroyed()) {
    if (wantShow && !existing.isVisible()) existing.show();
    if (!wantShow && existing.isVisible()) existing.hide();
    return existing;
  }

  // 宠物默认固定在窗口底部（上方留给气泡），拖到屏幕上沿时自动切 top（下方留给气泡）
  const PW = PET_WIN_W, PH = PET_WIN_H;
  const initAnchor: "bottom" | "top" = saved?.anchor === "top" ? "top" : "bottom";
  petAnchors.set(botId, initAnchor);
  let x: number, y: number;
  if (saved) {
    // 多显示器记忆：优先恢复到记录所在显示器（displayId），越界时夹回屏内而不是重置到角落
    const disp = (saved.displayId != null ? screen.getAllDisplays().find((d) => d.id === saved.displayId) : undefined)
      ?? screen.getDisplayNearestPoint({ x: saved.x, y: saved.y });
    const wa = disp.workArea;
    x = Math.min(Math.max(saved.x, wa.x), wa.x + wa.width - PW);
    const maxY = initAnchor === "top" ? Math.max(wa.y, wa.y + wa.height - 280) : Math.max(wa.y, wa.y + wa.height - PH);
    y = Math.min(Math.max(saved.y, wa.y), maxY);
  } else {
    const wa = screen.getPrimaryDisplay().workArea;
    x = wa.x + wa.width - PW - 8;
    y = wa.y + wa.height - PH - 8;
  }
  const win = new BrowserWindow({
    width: PW,
    height: PH,
    x, y,
    show: wantShow,
    transparent: true,
    // 不设透明底色时，macOS 激活/点通知后常把透明区刷成白块
    backgroundColor: "#00000000",
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: join(DIST_DIR, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL(pathToFileURL(join(DIST_DIR, "renderer", "pet.html")).toString() + `?botId=${botId}&anchor=${initAnchor}`);
  win.webContents.on("did-finish-load", () => {
    const cur = statuses.get(botId);
    if (cur && !win.isDestroyed()) win.webContents.send("status:changed", cur);
    // 若该 Bot 当前正处于等待授权（consent），立即把待拍板请求同步给新打开的桌宠窗
    for (const meta of pendingConsentMeta.values()) {
      if (meta.botId === botId && !win.isDestroyed()) {
        const risk = pendingConsentRisk.get(meta.id);
        win.webContents.send("consent:request", {
          id: meta.id,
          botId: meta.botId,
          botName: meta.botName,
          cap: meta.capLabel,
          capLabel: meta.capLabel,
          description: meta.description,
          danger: !!risk?.strong,
          sessionId: meta.sessionId,
        });
      }
    }
    console.log(`[harness] 宠物窗口渲染完成 🐾 ${bot.name}`);
    win?.webContents.executeJavaScript("typeof window.harness !== 'undefined' ? 'pet-bridge-ok' : 'pet-bridge-missing'")
      .then((r) => console.log("[harness] pet preload bridge:", r))
      .catch(() => console.log("[harness] pet bridge check skipped"));
  });
  win.on("closed", () => {
    cancelPetTween(botId);
    petWins.delete(botId);
  });
  win.on("moved", () => {
    if (programmaticMoveBots.has(botId)) return;
    const [bx, by] = win.getPosition();
    const displayId = screen.getDisplayNearestPoint({ x: bx, y: by }).id;
    persistPetVisible(botId, !win.isDestroyed() && win.isVisible(), { x: bx, y: by, displayId });
  });
  petWins.set(botId, win);
  if (!saved) persistPetVisible(botId, wantShow, { x, y });
  return win;
}

/** 托盘图标：优先用当前启用宠物的 sprite 首帧，否则用默认粉团子 */
function trayIconFromSkin(): Electron.NativeImage {
  const fallback = () => {
    const p2 = join(DIST_DIR, "..", "assets", "tray@2x.png");
    const p1 = join(DIST_DIR, "..", "assets", "tray.png");
    const hi = nativeImage.createFromPath(p2);
    if (!hi.isEmpty()) return hi.resize({ width: 22, height: 22 });
    const lo = nativeImage.createFromPath(p1);
    return lo.isEmpty() ? nativeImage.createEmpty() : lo.resize({ width: 22, height: 22 });
  };
  const bot = store.listBots().find((b) => b.petEnabled && b.skinId);
  if (!bot?.skinId) return fallback();
  const skin = petSkins.get(bot.skinId);
  const sp = skin?.sprite;
  if (!sp?.path || !existsSync(sp.path)) return fallback();
  try {
    const sheet = nativeImage.createFromPath(sp.path);
    if (sheet.isEmpty()) return fallback();
    const { width, height } = sheet.getSize();
    const cols = Math.max(1, sp.cols || 8);
    const rows = Math.max(1, sp.rows || 9);
    const cellW = sp.cellW || Math.floor(width / cols);
    const cellH = sp.cellH || Math.floor(height / rows);
    if (cellW < 4 || cellH < 4) return fallback();
    // idle 首帧通常在 (0,0)
    const frame = sheet.crop({ x: 0, y: 0, width: Math.min(cellW, width), height: Math.min(cellH, height) });
    return frame.resize({ width: 22, height: 22, quality: "best" });
  } catch {
    return fallback();
  }
}

function updateTrayIcon() {
  if (!tray) return;
  try {
    const icon = trayIconFromSkin();
    if (!icon.isEmpty()) tray.setImage(icon);
  } catch { /* tray 已销毁时忽略 */ }
}

/** G12：扫最近用户线程里的未答 choice + 未决同意 + 例行通知 / 等待 → 角标 */
function collectInbox() {
  const consents = [...pendingConsentMeta.values()];
  const messagesBySession: import("../core/types").ChatMessage[][] = [];
  const infoItems: import("../core/inbox").InboxItem[] = [];
  const coveredWaitSessions = new Set(
    consents.map((c) => c.sessionId).filter(Boolean) as string[],
  );
  for (const b of store.listBots()) {
    for (const s of store.listUserThreads(b.id).slice(0, 20)) {
      const msgs = store.listMessages(s.id).slice(-40);
      messagesBySession.push(msgs);
      infoItems.push(...infoItemsFromMessages(msgs, b.id));
    }
  }
  // 例行执行会话里的结果标记也扫一眼（不进侧栏线程）
  for (const b of store.listBots()) {
    for (const s of store.listSessionsPage({ botId: b.id, limit: 40 }).sessions) {
      if (!String(s.id).startsWith("sched-")) continue;
      infoItems.push(...infoItemsFromMessages(store.listMessages(s.id).slice(-10), b.id));
    }
  }
  const waits: { botId: string; botName?: string; sessionId: string; title?: string; at?: number }[] = [];
  for (const [botId, st] of statuses.entries()) {
    if (st.state !== "waiting") continue;
    const sid = st.sessionId || "";
    if (!sid || coveredWaitSessions.has(sid)) continue;
    const bot = store.getBot(botId);
    waits.push({
      botId,
      botName: bot?.name,
      sessionId: sid,
      title: st.currentTask || statusLabelOf("waiting"),
      at: st.lastRunAt,
    });
  }
  // info 去重（同一 msg 可能被用户线程与 sched 各扫一次）
  const seenInfo = new Set<string>();
  const infoDedup = infoItems.filter((it) => {
    if (seenInfo.has(it.id)) return false;
    seenInfo.add(it.id);
    return true;
  }).slice(0, 80);

  return buildInbox({
    consents,
    messagesBySession,
    infoItems: infoDedup,
    extraNeeds: waitingRunItems(waits),
    doneIds: inboxDone.list(),
  });
}

function refreshInboxBadge() {
  const n = needsCount(collectInbox());
  try { app.setBadgeCount(n); } catch { /* */ }
  try { tray?.setTitle(n > 0 ? String(n > 99 ? "99+" : n) : ""); } catch { /* */ }
  sendUi("inbox:changed", { needs: n });
  try { refreshTray(); } catch { /* */ }
}

/** J8：托盘 / Dock 共用落点 — 主面板与「打开等你」 */
function openMainPanelFromShell() {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.show();
    mainWin.focus();
  } else createMainWindow();
}
function openWaitingFromShell() {
  const needs = needsCount(collectInbox());
  openMainPanelFromShell();
  sendUi("inbox:openNeeds", { needs });
}

/** 托盘右键菜单（不 setContextMenu：否则 macOS 左键被菜单吃掉，J8 一键回正事失效） */
let trayMenu: Electron.Menu | null = null;
function refreshTray() {
  const needs = needsCount(collectInbox());
  const waitLab = statusLabelOf("waiting") || "等你";
  const openWaitingLabel = needs > 0 ? `打开${waitLab}（${needs > 99 ? "99+" : needs}）` : `打开${waitLab}`;
  const primary: Electron.MenuItemConstructorOptions[] = [
    { label: "打开主控面板", accelerator: "CmdOrCtrl+Shift+O", click: () => openMainPanelFromShell() },
    { label: openWaitingLabel, accelerator: "CmdOrCtrl+Shift+U", enabled: needs > 0, click: () => openWaitingFromShell() },
  ];
  const petSubmenu: Electron.MenuItemConstructorOptions[] = store.listBots().map((b) => ({
    label: `${b.name}${b.isMaster ? "（主控）" : ""}`,
    type: "checkbox",
    checked: !!b.petEnabled && isPetShown(b.id),
    click: () => {
      const currentlyShown = !!b.petEnabled && isPetShown(b.id);
      if (currentlyShown) {
        hidePetWindow(b.id);
      } else {
        if (!b.petEnabled) {
          store.saveBot({ ...b, petEnabled: true });
          sendUi("app:changed", "bots");
        }
        showPetWindow(b.id);
      }
      try { refreshTray(); } catch { /* ignore */ }
    },
  }));
  trayMenu = Menu.buildFromTemplate([
    ...primary,
    { type: "separator" },
    { label: "宠物：全部显示", click: () => showPetWindow() },
    { label: "宠物：全部隐藏", click: () => { hidePetWindow(); try { refreshTray(); } catch { /* ignore */ } } },
    ...(petSubmenu.length ? [{ label: "桌面宠物名单", submenu: petSubmenu } as Electron.MenuItemConstructorOptions] : []),
    { type: "separator" },
    { label: "打开日志文件夹", click: () => void shell.openPath(logger.dir) },
    { type: "separator" },
    { label: "GitHub 仓库", click: () => void shell.openExternal("https://github.com/zjyzhj/harness-system") },
    { label: "关于与开源声明…", click: () => openAboutInApp() },
    { label: "退出", click: () => app.quit() },
  ]);
  // 显式清空系统菜单绑定，保证左键走 click → trayPrimaryAction
  try { tray?.setContextMenu(null as unknown as Electron.Menu); } catch { /* */ }
  // Dock 右键菜单与托盘主路径同文案
  try {
    if (process.platform === "darwin") app.dock?.setMenu(Menu.buildFromTemplate(primary));
  } catch { /* */ }
  updateTrayIcon();
  // macOS 菜单栏 Live Activity：实时显示运行中与待拍板计数
  if (process.platform === "darwin" && tray) {
    try {
      const running = Array.from(statuses.values()).filter((s) => s.state === "running").length;
      const parts: string[] = [];
      if (running > 0) parts.push(`●${running}`);
      if (needs > 0) parts.push(`!${needs}`);
      tray.setTitle(parts.join(" "));
    } catch { /* ignore */ }
  }
  publishTrayBounds();
}

/** J8：写出托盘热区，便于坐标点击核对（非密钥） */
function publishTrayBounds() {
  try {
    if (!tray) return;
    const b = tray.getBounds();
    // macOS 偶发 height=0：延后重试，避免写出无效点
    if (!b.width || !b.height) {
      setTimeout(() => {
        try {
          if (!tray) return;
          const again = tray.getBounds();
          if (!again.width || !again.height) return;
          writeFileSync(join(home, "tray-bounds.json"), JSON.stringify({
            x: again.x, y: again.y, width: again.width, height: again.height, t: Date.now(),
          }));
        } catch { /* */ }
      }, 800);
      return;
    }
    writeFileSync(join(home, "tray-bounds.json"), JSON.stringify({
      x: b.x, y: b.y, width: b.width, height: b.height, t: Date.now(),
    }));
  } catch { /* */ }
}

/** 别人分享的 bot 模板：harnessbot:// 链接或 .harnessbot 文件，交给界面预览后导入 */
const pendingImports: string[] = [];
let pendingAbout = false;
function deliverImport(payload: string) {
  if (mainWin && !mainWin.webContents.isLoading()) {
    mainWin.show();
    mainWin.webContents.send("bots:importLink", payload);
  } else pendingImports.push(payload);
}
function openAboutInApp() {
  if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isLoading()) {
    mainWin.show();
    mainWin.focus();
    mainWin.webContents.send("app:openAbout");
    return;
  }
  pendingAbout = true;
  if (!mainWin || mainWin.isDestroyed()) createMainWindow();
  else { mainWin.show(); mainWin.focus(); }
}
if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(TEMPLATE_SCHEME, process.execPath, [resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(TEMPLATE_SCHEME);
app.on("open-url", (e, url) => {
  e.preventDefault();
  if (url.toLowerCase().startsWith(`${TEMPLATE_SCHEME}://`)) deliverImport(url);
});
app.on("open-file", (e, path) => {
  if (extname(path).toLowerCase() !== `.${TEMPLATE_EXT}`) return;
  e.preventDefault();
  try { deliverImport(readFileSync(path, "utf8")); } catch { /* 读不了就忽略 */ }
});

const realmCanvasDocs = new Map<string, string>();
const mediaPipeAssets = new MediaPipeAssetManager(home);

app.whenReady().then(() => {
  // 灵境 2.0 本地 MediaPipe WASM 与神经视觉模型协议（harness-model://wasm/... 与 harness-model://task/...）
  // 使用正确 application/wasm MIME，开启 WebAssembly.instantiateStreaming 硬件加速零阻塞加载
  protocol.handle("harness-model", (req) => {
    try {
      const u = new URL(req.url);
      const bucket = u.hostname;
      const rawPath = decodeURIComponent(u.pathname.replace(/^\/+/, ""));
      if (!rawPath || rawPath.includes("..")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (bucket === "live2d") {
        const live2dRoot = resolve(home, "realm", "live2d");
        const target = resolve(live2dRoot, rawPath);
        if (!target.startsWith(live2dRoot + sep) || !existsSync(target) || statSync(target).isDirectory()) {
          return new Response("Live2D asset not found", { status: 404 });
        }
        const ext = extname(target).toLowerCase();
        const mime =
          ext === ".json"
            ? "application/json; charset=utf-8"
            : ext === ".png"
              ? "image/png"
              : ext === ".jpg" || ext === ".jpeg"
                ? "image/jpeg"
                : ext === ".webp"
                  ? "image/webp"
                  : "application/octet-stream";
        return new Response(readFileSync(target), {
          status: 200,
          headers: {
            "Content-Type": mime,
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }
      const fileName = rawPath;
      if (fileName.includes("/")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (bucket === "wasm") {
        if (!ALLOWED_WASM_FILES.has(fileName)) return new Response("Not found", { status: 404 });
        const distWasm = join(DIST_DIR, "renderer", "mediapipe", "wasm", fileName);
        const nodeWasm = join(process.cwd(), "node_modules", "@mediapipe", "tasks-vision", "wasm", fileName);
        const target = existsSync(distWasm) ? distWasm : existsSync(nodeWasm) ? nodeWasm : "";
        if (!target) return new Response("WASM missing", { status: 404 });
        const mime = fileName.endsWith(".wasm") ? "application/wasm" : "application/javascript; charset=utf-8";
        return new Response(readFileSync(target), {
          status: 200,
          headers: {
            "Content-Type": mime,
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
      if (bucket === "task") {
        const target = mediaPipeAssets.resolveCachedTaskFile(fileName);
        if (!target) return new Response("Model not cached", { status: 404 });
        return new Response(readFileSync(target), {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
      return new Response("Unknown bucket", { status: 404 });
    } catch {
      return new Response("Bad model URL", { status: 400 });
    }
  });
  // 灵境 2.0 音视频权限网关：仅对本应用渲染源放行受控摄像头/麦克风/屏幕媒体权限，严守沙箱边界
  const isTrustedRendererOrigin = (originOrUrl: string): boolean => {
    const raw = String(originOrUrl || "");
    if (!raw || raw === "null") return true; // file:// 渲染源在 Chromium 中 origin 可能为 "null"
    return raw.startsWith("file://") || /^http:\/\/(127\.0\.0\.1|localhost):5179(?:\/|$)/.test(raw);
  };
  const ALLOWED_MEDIA_PERMS = new Set(["media", "audioCapture", "videoCapture", "mediaKeySystem", "display-capture"]);
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (ALLOWED_MEDIA_PERMS.has(permission)) return isTrustedRendererOrigin(requestingOrigin);
    return false;
  });
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    if (ALLOWED_MEDIA_PERMS.has(permission) && isTrustedRendererOrigin(wc.getURL())) {
      callback(true);
      return;
    }
    callback(false);
  });

  // 灵境 2.0 沙箱全息微应用协议（harness-canvas://widget/<id>）：独立安全 CSP，允许 AI 现场生成可交互脚本但彻底断网防外泄
  protocol.handle("harness-canvas", (req) => {
    try {
      const u = new URL(req.url);
      const id = decodeURIComponent(u.pathname.replace(/^\/+/, ""));
      const html = realmCanvasDocs.get(id);
      if (!html) {
        return new Response("Canvas widget not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
      return new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none';",
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return new Response("Invalid canvas URL", { status: 400 });
    }
  });

  // 注册沙箱插件面板协议（独立 CSP 允许面板内联脚本执行，同时彻底禁止直接外网请求与父窗口越权）
  protocol.handle("harness-plugin", async (req) => {
    try {
      const u = new URL(req.url);
      const pluginId = u.searchParams.get("pluginId") || "";
      const panelId = u.searchParams.get("panelId") || "";
      const themeMode = u.searchParams.get("theme") === "light" ? "light" : "dark";
      if (!pluginId || !panelId) {
        return new Response("Missing pluginId or panelId", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
      const doc = await pluginKernel.renderPanelDocument(pluginId, panelId, themeMode);
      return new Response(doc.html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:; connect-src 'none';",
          "Cache-Control": "no-store",
        },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const safeMsg = msg.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const errHtml = `<!doctype html><html><head><meta charset="utf-8" /><style>body{margin:0;padding:18px;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:#11161f;color:#e2e8f0;font-size:12.5px;}.box{border:1px solid rgba(244,63,94,.35);background:rgba(244,63,94,.1);border-radius:12px;padding:14px;color:#fda4af;line-height:1.6;}strong{display:block;margin-bottom:4px;color:#fecdd3;}</style></head><body><div class="box"><strong>插件面板加载失败</strong><div>${safeMsg}</div></div></body></html>`;
      return new Response(errHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline';",
          "Cache-Control": "no-store",
        },
      });
    }
  });

  // 先碰一次钥匙串：签名变了 macOS 会弹授权框并卡住主进程；放在建窗口之前，免得页面加载到一半超时白屏
  try { if (safeStorage.isEncryptionAvailable()) safeStorage.decryptString(safeStorage.encryptString("probe")); } catch (e) { console.error("[harness] 钥匙串不可用", e); }
  store.setKeyCipher(keyCipher);
  try { channelBridges.setCipher(keyCipher); } catch (e) { console.error("[harness] 加密渠道桥密钥失败", e); }
  try { encryptLegacyConfigKeys(); } catch (e) { console.error("[harness] 加密旧配置 key 失败", e); }
  semantic.setup();
  setInterval(() => semantic.schedule(0), 10 * 60_000).unref();
  setTimeout(() => {
    try {
      const n = store.offloadInlineImages();
      if (n) console.log(`[harness] ${n} 个会话里的内嵌图片已改存为文件`);
    } catch (e) { console.error("[harness] 整理会话失败", e); }
  }, 3000);
  if (!EVAL_MODE) {
    tray = new Tray(trayIconFromSkin());
    tray.setToolTip("Harness Bot");
    // J8：左键一键回正事——有「等你」则打开等你，否则主面板；右键仍是完整菜单
    const trayPrimaryAction = (via = "click", forceNeeds?: number) => {
      const needs = forceNeeds != null ? forceNeeds : needsCount(collectInbox());
      try {
        writeFileSync(join(home, "tray-click.json"), JSON.stringify({ t: Date.now(), needs, via }));
      } catch { /* */ }
      if (needs > 0) openWaitingFromShell();
      else openMainPanelFromShell();
    };
    tray.on("click", () => trayPrimaryAction("click"));
    tray.on("right-click", (_e, bounds) => {
      publishTrayBounds();
      try {
        if (trayMenu) tray?.popUpContextMenu(trayMenu, bounds);
      } catch { /* */ }
    });
    // 本机 AX 关着时：SIGUSR2 / tray-fire.json = 与托盘左键同一条路径（等价行为核对，非产品入口）
    try {
      process.on("SIGUSR2", () => trayPrimaryAction("sigusr2"));
    } catch { /* */ }
    try {
      const firePath = join(home, "tray-fire.json");
      setInterval(() => {
        try {
          if (!existsSync(firePath)) return;
          const raw = JSON.parse(readFileSync(firePath, "utf8") || "{}") as { needs?: number; emit?: boolean };
          unlinkSync(firePath);
          // 默认走 tray.emit('click')，与用户左键同一监听器；needs 强制时才直调
          if (typeof raw.needs === "number") trayPrimaryAction("fire", raw.needs);
          else tray?.emit("click");
        } catch { /* */ }
      }, 400).unref();
    } catch { /* */ }
    refreshTray();
    // J8：与托盘/Dock 同落点的全局快捷键（AX 点不了菜单时仍可核）
    try {
      globalShortcut.register("CommandOrControl+Shift+O", () => openMainPanelFromShell());
      globalShortcut.register("CommandOrControl+Shift+U", () => openWaitingFromShell());
      globalShortcut.register("Alt+Space", () => toggleQuickBar());
      globalShortcut.register("Alt+Shift+P", () => { void summonPetQuickChat(); });
      globalShortcut.register("Alt+Shift+R", () => {
        openMainPanelFromShell();
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("realm:summon", { mini: false });
      });
    } catch (e) {
      console.error("[harness] 注册托盘快捷键失败", e);
    }
    createMainWindow();
    // 启动已启用的远程消息渠道桥接（如 Telegram 长轮询）与剪贴板历史监听
    setTimeout(() => channelBridges.startAll(), 800).unref();
    startClipboardWatcher();
    // G3：启动时恢复已启用的宠物窗口（多显示器记忆位置）
    for (const b of store.listBots().filter((x) => x.petEnabled)) createPetWindow(b.id);
    startPetFullscreenGuard();
    updateTrayIcon();
    refreshInboxBadge();
  }

  // G5：授权请求以卡片形式出现在 bot 正在干活的会话里（没有窗口时退回系统弹窗）
  consent.decider = async (req) => {
    const bot = store.getBot(req.botId);
    const name = bot?.name || req.botId;
    const capLabel = capLabelOf(req.cap);
    if (!mainWin || mainWin.isDestroyed()) {
      try { createMainWindow(); } catch { /* */ }
      if (mainWin && !mainWin.isDestroyed() && mainWin.webContents.isLoading()) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 4000);
          mainWin!.webContents.once("did-finish-load", () => { clearTimeout(t); resolve(); });
        });
      }
    }
    if (!mainWin || mainWin.isDestroyed()) {
      // 严禁调用 showMessageBoxSync 同步冻死 Electron 主进程（会阻塞后台调度器与 IM 远程拍板）
      const choices = consentDecisionChoices(req);
      const ruleNote = req.suggestAllowRule ? `\n\n可写入规则：${req.suggestAllowRule}` : "";
      const detail = `与对话里的决策卡同一决定。\n能力：${capLabel}${ruleNote}\n\n${req.description}${req.reasons?.length ? `\n\n需要注意：${req.reasons.join("；")}` : ""}`;
      const raced = await Promise.race([
        dialog.showMessageBox({
          type: "question",
          title: `Harness · 等你决定 — ${name}`,
          message: `${name} ${consentHeadline(req)}`,
          detail,
          buttons: choices.map((c) => c.label),
          defaultId: choices.length - 1,
          cancelId: choices.length - 1,
          noLink: true,
        }).then((r) => choices[r.response]?.decision ?? "deny").catch(() => "deny" as ConsentDecision),
        new Promise<ConsentDecision>((resolveTimeout) => setTimeout(() => resolveTimeout("deny"), 10 * 60_000)),
      ]);
      return raced;
    }
    const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const sessionId = activeSession.get(req.botId) ?? null;
    if (sessionId) threadGate.tryBegin(req.botId, sessionId, "waiting");
    const signal = sessionId ? inflight.get(sessionId)?.signal : undefined;
    const decision = await new Promise<ConsentDecision>((resolve) => {
      const done = (d: ConsentDecision) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        pendingConsent.delete(id);
        pendingConsentRisk.delete(id);
        pendingConsentMeta.delete(id);
        resolve(d);
      };
      const timer = setTimeout(() => done("deny"), 10 * 60_000);
      const onAbort = () => done("deny");
      signal?.addEventListener("abort", onAbort);
      pendingConsent.set(id, done);
      pendingConsentRisk.set(id, { strong: Boolean(req.requiresStrongConsent || req.onceOnly), capLabel });
      pendingConsentMeta.set(id, {
        id, botId: req.botId, botName: name, sessionId, description: req.description, capLabel, at: Date.now(),
      });
      sendUi("consent:request", {
        id, botId: req.botId, botName: name, cap: req.cap, capLabel, description: req.description,
        danger: !!req.requiresStrongConsent, requiresStrongConsent: !!req.requiresStrongConsent,
        command: req.command, onceOnly: !!req.onceOnly,
        rememberPath: req.rememberPath, reasons: req.reasons ?? [], suggestAllowRule: req.suggestAllowRule,
        sessionId,
      });
      // 将待审批请求同步推送到已启用的手机/IM 双向渠道，支持回复「允许/拒绝」远程拍板
      void channelBridgesRef?.broadcastApproval({
        id,
        botName: name,
        capLabel,
        description: String(req.description || req.command || ""),
      }).catch(() => {});
      refreshInboxBadge();
      if (!mainWin || mainWin.isDestroyed() || !mainWin.isFocused()) {
        attention();
        const preview = String(req.description || req.command || "").replace(/\s+/g, " ").trim().slice(0, 100);
        void deliverNotification({
          title: `${name} · 等你审批`,
          body: preview ? `${capLabel}：${preview}` : `请求授权：${capLabel}`,
          sessionId,
          onClick: () => (sessionId ? focusMainPanel(sessionId) : openWaitingFromShell()),
        });
      }
    });
    if (sessionId && inflight.has(sessionId)) threadGate.tryBegin(req.botId, sessionId, "running");
    else if (sessionId) threadGate.end(sessionId);
    const viaVoice = voiceConsentIds.delete(id);
    if (sessionId) {
      const action = consentActionLabel(req, capLabel);
      const note = decision === "allow-command"
        ? (req.rememberPath
          ? `🔐 你允许 ${name} 以后在目录「${req.rememberPath}」直接写文件、开后台终端和派 Coding CLI`
          : req.suggestAllowRule && (req.onceOnly || opaqueConsentCmd(req.command))
            ? `🔐 已写入自定义规则「${req.suggestAllowRule}」，以后同类动作自动过`
            : opaqueConsentCmd(req.command)
              ? `🔐 你允许 ${name} 以后直接${action}`
              : `🔐 你允许 ${name} 以后直接执行 ${String(req.command).trim()}`)
        : `🔐 你${decision === "allow-once" ? "批准了一次" : decision === "allow" ? "长期批准了" : "拒绝了"} ${name} ${action}`;
      pushConsentNote(sessionId, viaVoice ? `${note}（语音决定）` : note);
    }
    sendUi("consent:resolved", { id, decision, viaVoice });
    refreshInboxBadge();
    return decision;
  };

  if (!EVAL_MODE) void startGatewayFromConfig();

  /** 云端入站：短链桥 POST /w/:token → 本机轮询入队（pull 与执行解耦，urgent 可插队） */
  let inboundPollBusy = false;
  const inboundDedupe = new InboundDedupe();
  /** 已接过、尚未记入 dedupe 的云端事件。pull 不删队列，不占上这个集合就会在 bot 回复期间被下一次轮询再开一轮 */
  const inboundQueued = new Set<string>();
  const pendingInboundAcks = new Set<string>();
  const inboundJobQ: InboundJob[] = [];
  let inboundPumpBusy = false;
  /** 每会话入站串行，避免两个 normal 同时过 waitSessionIdle */
  const sessionInboundTail = new Map<string, Promise<void>>();

  async function flushInboundAcks(creds: NonNullable<ReturnType<typeof shareBridgeCreds>>) {
    if (!pendingInboundAcks.size) return;
    const keys = [...pendingInboundAcks];
    try {
      await ackCloudInboundEvents(keys, creds);
      for (const k of keys) pendingInboundAcks.delete(k);
    } catch (e) {
      console.warn("[harness] cloud inbound ack failed:", e instanceof Error ? e.message : e);
    }
  }

  function resolveInboundSession(task: ScheduledTask): string {
    const pinned = task.sessionId;
    if (pinned && store.getSession(pinned) && !pinned.startsWith("group-") && !isB2bSession(pinned)) return pinned;
    const gazed = activeSession.get(task.botId);
    if (gazed && store.getSession(gazed) && !gazed.startsWith("group-") && !isB2bSession(gazed)) return gazed;
    const sid = `wh-${task.id}`;
    store.ensureSession(sid, task.botId, task.name || "Webhook");
    return sid;
  }

  async function withSessionInboundChain<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prev = sessionInboundTail.get(sessionId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const held = prev.then(() => gate);
    sessionInboundTail.set(sessionId, held.then(() => undefined, () => undefined));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (sessionInboundTail.get(sessionId) === held.then(() => undefined, () => undefined)) {
        /* keep map tidy only when no successor — skip; GC via overwrite */
      }
    }
  }

  enqueueInboundJob = (job) => {
    const claim = claimInboundEvent(job.eventId, { done: inboundDedupe, queued: inboundQueued });
    if (claim === "done") {
      if (job.kvKey) {
        pendingInboundAcks.add(job.kvKey);
        const c = shareBridgeCreds();
        if (c) void flushInboundAcks(c);
      }
      return;
    }
    if (claim === "queued") return;
    if (job.parsed.priority === "urgent") {
      const i = inboundJobQ.findIndex((j) => j.parsed.priority !== "urgent");
      if (i < 0) inboundJobQ.push(job);
      else inboundJobQ.splice(i, 0, job);
    } else {
      inboundJobQ.push(job);
    }
    void pumpInboundJobs();
  };

  async function pumpInboundJobs() {
    if (inboundPumpBusy) return;
    inboundPumpBusy = true;
    try {
      while (inboundJobQ.length) {
        inboundJobQ.sort((a, b) => {
          const au = a.parsed.priority === "urgent" ? 0 : 1;
          const bu = b.parsed.priority === "urgent" ? 0 : 1;
          return au - bu;
        });
        const job = inboundJobQ.shift()!;
        if (job.eventId && inboundDedupe.has(job.eventId)) {
          inboundQueued.delete(job.eventId);
          if (job.kvKey) pendingInboundAcks.add(job.kvKey);
          continue;
        }
        try {
          if (!deliverInboundWebhook) throw new Error("runtime not ready");
          await deliverInboundWebhook(job.task, job.parsed);
          if (job.eventId) {
            inboundDedupe.add(job.eventId);
            inboundQueued.delete(job.eventId);
          }
        } catch (e) {
          console.error("[harness] inbound deliver failed:", e instanceof Error ? e.message : e);
          try {
            const sid = resolveInboundSession(job.task);
            const bot = store.getBot(job.task.botId);
            store.addMessage({
              sessionId: sid,
              from: bot?.id || "system",
              to: "user",
              role: "assistant",
              content: `❌ 入站 Webhook「${job.task.name}」投递失败：${e instanceof Error ? e.message : String(e)}`,
              kind: "event",
              createdAt: Date.now(),
              meta: { webhook: true },
            });
          } catch { /* ignore */ }
          if (job.eventId) {
            inboundDedupe.add(job.eventId);
            inboundQueued.delete(job.eventId);
          }
        } finally {
          if (job.kvKey) {
            pendingInboundAcks.add(job.kvKey);
            const creds = shareBridgeCreds();
            if (creds) await flushInboundAcks(creds);
          }
        }
      }
    } finally {
      inboundPumpBusy = false;
      if (inboundJobQ.length) void pumpInboundJobs();
    }
  }

  async function pollCloudInboundOnce() {
    if (inboundPollBusy) return;
    const creds = shareBridgeCreds();
    if (!creds) return;
    // 只拉启用中的令牌，避免暂停例行占满 pull 窗口
    const tokens = scheduler.list()
      .filter((t) => t.enabled && t.webhookToken && t.webhookToken.length >= 8)
      .map((t) => t.webhookToken!);
    if (!tokens.length && !pendingInboundAcks.size) return;
    inboundPollBusy = true;
    try {
      await flushInboundAcks(creds);
      if (!tokens.length) return;
      const items = sortInboundEventsByPriority(await pullCloudInboundEvents(tokens, creds));
      for (const ev of items) {
        if (ev.id && (inboundDedupe.has(ev.id) || inboundQueued.has(ev.id))) {
          if (inboundDedupe.has(ev.id) && ev.kvKey) pendingInboundAcks.add(ev.kvKey);
          continue;
        }
        const task = scheduler.findByWebhookToken(ev.token);
        if (!task || !task.enabled) {
          // 令牌作废或不该拉到：ack 丢掉；暂停例行本不在 tokens 里
          if (ev.kvKey) pendingInboundAcks.add(ev.kvKey);
          if (ev.id) inboundDedupe.add(ev.id);
          continue;
        }
        const parsed = parseInboundWebhookBody(ev.body, { priority: ev.priority });
        enqueueInboundJob!({
          task,
          parsed,
          source: "cloud",
          eventId: ev.id,
          kvKey: ev.kvKey,
        });
      }
      await flushInboundAcks(creds);
    } catch (e) {
      if (Math.random() < 0.05) console.warn("[harness] cloud inbound poll:", e instanceof Error ? e.message : e);
    } finally {
      inboundPollBusy = false;
    }
  }

  async function syncCloudInboundRegistrations() {
    const creds = shareBridgeCreds();
    if (!creds) return;
    const tokens = scheduler.list()
      .map((t) => t.webhookToken)
      .filter((t): t is string => !!t && t.length >= 8);
    if (!tokens.length) return;
    try {
      await registerCloudInboundTokens(tokens, creds);
    } catch (e) {
      console.warn("[harness] cloud inbound register:", e instanceof Error ? e.message : e);
    }
  }

  /** 入站 Webhook：解析 message 注入用户会话；普通等空闲，紧急打断本会话 */
  async function waitSessionIdle(sessionId: string, timeoutMs: number): Promise<boolean> {
    const start = Date.now();
    while (inflight.has(sessionId)) {
      if (Date.now() - start > timeoutMs) return false;
      await new Promise((r) => setTimeout(r, 200));
    }
    return true;
  }

  deliverInboundWebhook = async function runInboundWebhook(
    task: ScheduledTask,
    parsed: ReturnType<typeof parseInboundWebhookBody>,
  ) {
    const bot = store.getBot(task.botId);
    if (!bot) throw new Error(`例行所属 bot 已删除（${task.botId}）`);
    const priority: InboundPriority = parsed.priority;
    const sid = resolveInboundSession(task);
    store.ensureSession(sid, bot.id, task.name || "Webhook");

    await withSessionInboundChain(sid, async () => {
      if (priority === "urgent") {
        const mine = inflight.get(sid);
        if (mine) mine.abort();
        await new Promise((r) => setTimeout(r, 50));
        void deliverNotification({
          title: parsed.title || `🚨 ${bot.name}`,
          body: "正在处理紧急 Webhook…",
          sessionId: sid,
        });
        focusMainPanel(sid);
      } else {
        const ok = await waitSessionIdle(sid, 120_000);
        if (!ok) {
          store.addMessage({
            sessionId: sid,
            from: "system",
            to: "user",
            role: "assistant",
            content: `⚠️ 入站 Webhook「${task.name}」在等待当前回复时超时，已放弃本轮（普通优先级不会打断）。紧急任务请带 \`"priority":"urgent"\` 或头 \`X-Harness-Priority: urgent\`。`,
            kind: "event",
            createdAt: Date.now(),
            meta: { webhook: true, priority: "normal" },
          });
          return;
        }
      }

      const { userText, usedMessage } = buildInboundUserText(parsed, task.prompt ?? task.name);
      const extra = buildInboundExtraSystem(parsed, task.prompt ?? "", usedMessage);
      // from=webhook：UI 左侧入站卡（不是用户绿泡）；role=user：模型仍当作用户当面请求
      store.addMessage({
        sessionId: sid,
        from: "webhook",
        to: bot.id,
        role: "user",
        content: userText,
        kind: "chat",
        createdAt: Date.now(),
        meta: { webhook: true, priority },
      });
      const ctrl = new AbortController();
      const prev = inflight.get(sid);
      if (prev && prev !== ctrl) prev.abort("webhook_preempt");
      inflight.set(sid, ctrl);
      activeSession.set(bot.id, sid);
      statuses.set(bot.id, {
        botId: bot.id,
        state: "running",
        lastRunAt: Date.now(),
        currentTask: `${priority === "urgent" ? "紧急 · " : "入站 · "}${userText.slice(0, 48)}`,
        sessionId: sid,
      });

      try {
        const timeout = AbortSignal.timeout(15 * 60_000);
        const onTimeout = () => ctrl.abort("timeout");
        timeout.addEventListener("abort", onTimeout, { once: true });
        const r = await runtime.handle(
          { bot, from: "user", text: userText, sessionId: sid, history: store.listMessages(sid).slice(-200) },
          {
            signal: ctrl.signal,
            skipUserRecord: true,
            unattended: true,
            extraSystem: `${extra}\n\n${instructionsFor(sid)}`,
            meta: { webhook: true, priority },
          },
        );
        statuses.set(bot.id, { botId: bot.id, state: "idle", lastRunAt: Date.now() });
        attention();
        const preview = (r.text || userText).replace(/```tool[\s\S]*?```/g, "").trim().slice(0, 120);
        if (priority === "urgent") {
          void deliverNotification({
            title: parsed.title || `🚨 ${bot.name}`,
            body: preview || "紧急 Webhook 已完成",
            sessionId: sid,
          });
          pushPetEvent(bot.id, {
            type: "task-done",
            title: parsed.title || `紧急 · ${task.name}`,
            text: preview,
            rich: r.content,
            sessionId: sid,
          });
        } else {
          pushPetEvent(bot.id, {
            type: "task-done",
            title: task.name,
            text: preview,
            rich: r.content,
            sessionId: sid,
          });
        }
      } catch (e) {
        const err = e instanceof Error ? e.message : String(e);
        if (!/abort|停止/i.test(err)) {
          statuses.set(bot.id, { botId: bot.id, state: "error", lastError: err });
          store.addMessage({
            sessionId: sid,
            from: bot.id,
            to: "user",
            role: "assistant",
            content: `❌ 入站 Webhook 处理失败：${err}`,
            kind: "chat",
            createdAt: Date.now(),
            meta: { webhook: true, priority },
          });
          if (priority === "urgent") {
            void deliverNotification({ title: `${bot.name} · Webhook 失败`, body: err.slice(0, 120), sessionId: sid });
          }
        }
      } finally {
        if (activeSession.get(bot.id) === sid) activeSession.delete(bot.id);
        if (inflight.get(sid) === ctrl) inflight.delete(sid);
        flushDeferredSessionPosts(sid);
      }
    });
  };

  if (!EVAL_MODE) {
    void syncCloudInboundRegistrations();
    setInterval(() => { void pollCloudInboundOnce(); }, 2500);
    setTimeout(() => { void pollCloudInboundOnce(); }, 1500);
    setInterval(() => { void syncCloudInboundRegistrations(); }, 6 * 60 * 60_000);
  }

  /** 例行结果写入该 bot 可见单聊（Grok Routines in transcript）；执行历史仍在 sched-* */
  function resolveRoutineTranscript(task: ScheduledTask): string {
    const picked = pickRoutineTranscriptSessionId({
      pinned: task.sessionId,
      gazed: activeSession.get(task.botId),
      sessionExists: (id) => !!store.getSession(id),
      recentSessions: store.listSessionsPage({ botId: task.botId, limit: 20 }).sessions,
    });
    if (picked) return picked;
    const sid = `s-routine-${task.botId}`;
    store.ensureSession(sid, task.botId, "例行");
    return sid;
  }

  // 定时任务：到期时唤醒对应 bot（走运行时）；结果延后到目标会话空闲后再帖
  scheduler.onRun = async (task) => {
    const bot = store.getBot(task.botId);
    if (!bot) throw new Error(`例行所属 bot 已删除（${task.botId}）`);
    // 同一个任务每次运行都记在同一个会话里，不会每跑一次多一个会话
    const sid = `sched-${task.id}`;
    store.ensureSession(sid, task.botId, `例行 · ${task.name}`);
    // 结果一定进该 bot 对话（钉死会话 / 注视会话 / 最近单聊 / 兜底「例行」会话）
    const replySid = resolveRoutineTranscript(task);
    try {
      statuses.set(task.botId, { botId: task.botId, state: "running", lastRunAt: Date.now(), currentTask: task.name });
      const routineMaxMin = Math.max(30, budgetGovernor.get().delegationMaxTimeoutMin || 60);
      const limit = AbortSignal.timeout(routineMaxMin * 60_000);
      const basePrompt = `${task.prompt ?? task.name}\n\n（这是例行「${task.name}」，现在到点了。你的回复会直接显示在和用户的聊天里：直接对用户说要提醒的内容或任务结果，不要说「我来发通知」之类的过程话，也不用调用 notify，系统会自动弹通知。若确实没有新内容，只回复「没有新内容」。）`;
      // L4：单 bot 重复例行可附带上次结论
      const text = task.rememberLast && task.kind !== "once"
        ? withRememberedConclusion(basePrompt, task.lastConclusion)
        : basePrompt;
      const r = await runtime.handle(
        { bot, from: "scheduler", text, sessionId: sid, history: store.listMessages(sid).slice(-20) },
        { signal: limit, unattended: true },
      );
      if (limit.aborted) throw new Error(`运行超过 ${routineMaxMin} 分钟，已停止`);
      statuses.set(task.botId, { botId: task.botId, state: "idle", lastRunAt: Date.now() });
      const reply = stripRoutineToolNoise(r.text);
      if (isQuietRoutineReply(reply || r.text)) {
        // C4：安静运行 — 不进用户对话、不亮未读；执行会话留一条标记
        store.addMessage({
          sessionId: sid,
          from: "system",
          to: "user",
          role: "assistant",
          content: `例行「${task.name}」没有新内容`,
          kind: "event",
          createdAt: Date.now(),
          meta: { scheduled: task.name, quiet: true, returnTo: replySid },
        });
        return { quiet: true };
      }
      const body = reply || task.name;
      if (task.rememberLast && task.kind !== "once") {
        scheduler.setLastConclusion(task.id, body.slice(0, LAST_CONCLUSION_CAP));
      }
      // G23：若例行任务绑定了外部渠道，自动将汇报摘要同步推送到手机/工作群
      if (Array.isArray(task.notifyChannelIds) && task.notifyChannelIds.length > 0) {
        const pushText = `⏰ 例行汇报「${task.name}」（@${bot.name}）\n\n${body}`;
        for (const chId of task.notifyChannelIds) {
          void channelBridges.testSend(chId, pushText).catch(() => {});
        }
      }
      whenSessionIdle(replySid, () => {
        store.addMessage({
          sessionId: replySid,
          from: "system",
          to: "user",
          role: "assistant",
          content: `⏰ 例行「${task.name}」已跑完`,
          kind: "event",
          createdAt: Date.now(),
          meta: { scheduled: task.name, runSessionId: sid },
        });
        store.addMessage({
          sessionId: replySid,
          from: bot.id,
          to: "user",
          role: "assistant",
          content: [{ type: "text", text: body }],
          kind: "chat",
          createdAt: Date.now(),
          meta: { scheduled: task.name, runSessionId: sid },
        });
        // 执行页可「回到结果」
        store.addMessage({
          sessionId: sid,
          from: "system",
          to: "user",
          role: "assistant",
          content: `结果已发到对话`,
          kind: "event",
          createdAt: Date.now(),
          meta: { scheduled: task.name, returnTo: replySid },
        });
        attention();
        refreshInboxBadge();
        const xp = bot.petEnabled ? grantPetXp(task.botId, 20) : undefined;
        pushPetEvent(task.botId, { type: "task-done", title: task.name, text: body.slice(0, 120), rich: r.content, sessionId: replySid, model: bot.model || providers.get(bot.providerId)?.model || providers.getDefault()?.model, xp, xpGain: bot.petEnabled ? 20 : undefined });
      });
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      statuses.set(task.botId, { botId: task.botId, state: "error", lastError: err });
      // C5：失败只在目标线程说一次
      whenSessionIdle(replySid, () => {
        store.addMessage({
          sessionId: replySid,
          from: "system",
          to: "user",
          role: "assistant",
          content: `❌ 例行「${task.name}」失败：${err.slice(0, 200)}`,
          kind: "event",
          createdAt: Date.now(),
          meta: { scheduled: task.name, runSessionId: sid },
        });
        attention();
        refreshInboxBadge();
        if (!mainWin || mainWin.isDestroyed() || !mainWin.isFocused()) {
          void deliverNotification({
            title: `${bot.name} · 例行失败`,
            body: `「${task.name}」${err.replace(/\s+/g, " ").trim().slice(0, 100)}`,
            sessionId: replySid,
          });
        }
        pushPetEvent(task.botId, { type: "task-error", title: task.name, text: err.slice(0, 120), sessionId: replySid });
      });
      throw e;
    }
  };
  scheduler.onAlarm = (task) => {
    const bot = store.getBot(task.botId);
    if (!bot) return;
    pushPetEvent(task.botId, {
      type: "alarm",
      title: task.name,
      text: task.prompt ?? "时间到啦！⏰",
      sessionId: task.sessionId,
    });
  };
  scheduler.onReminder = (task) => {
    const bot = store.getBot(task.botId);
    if (!bot) return;
    const replySid = resolveRoutineTranscript(task);
    const detail = task.prompt && task.prompt.trim() && task.prompt.trim() !== task.name.trim()
      ? `⏰ 提醒：${task.name}\n${task.prompt.trim()}`
      : `⏰ 提醒：${task.name}`;
    whenSessionIdle(replySid, () => {
      // 写入可见单聊后由 store.onMessageAdded → notifyReply 自动投递系统通知（附带 sessionId 落点）；通知被拦截时聊天内也可见
      store.addMessage({
        sessionId: replySid,
        from: bot.id,
        to: "user",
        role: "assistant",
        content: [{ type: "text", text: detail }],
        kind: "chat",
        createdAt: Date.now(),
        meta: { scheduled: task.name },
      });
      attention();
      refreshInboxBadge();
    });
  };
  // 创建 / 删除 / 到期自动删 后刷新右栏定时任务列表
  scheduler.onChange = () => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "tasks");
  };
  if (EVAL_MODE) { void runEvalMode({ home, store, groups, providers, runtime, consent, exit: (code) => app.exit(code) }); return; }
  scheduler.lastUserAt = () => lastUserAt;
  scheduler.onAwayPause = (paused) => {
    const names = paused.slice(0, 4).map((t) => t.name).join("、");
    void system.notify("例行已暂停", `离开超过 14 天，已暂停 ${paused.length} 条${names ? `：${names}` : ""}。回来后在例行面板打开开关即可继续。`);
  };
  scheduler.start();

  // L3：启动补跑一次（错过超过 12 小时；同一次启动不跑两遍；暂停不跑）
  const catchUpDone = new Set<string>();
  const runStartupCatchUp = async () => {
    for (const t of scheduler.list()) {
      if (!shouldCatchUpOnStart(t) || catchUpDone.has(t.id)) continue;
      catchUpDone.add(t.id);
      try {
        await scheduler.runNow(t.id, { wait: true });
      } catch (e) {
        console.warn("[routine-catchup]", t.name, e instanceof Error ? e.message : e);
      }
    }
  };
  if (!EVAL_MODE) setTimeout(() => { void runStartupCatchUp(); }, 8_000);

  // 主动跟进：有真实的悬而未决的事才开口（prefs.pet.proactiveFollowup 可关）
  const tickProactive = () => {
    if (!store.listBots().some((b) => b.petEnabled && readPetPrefs(b.id).proactiveFollowup)) return;
    void proactive.tick().catch((e) => console.error("[proactive]", e));
  };
  setTimeout(tickProactive, 2 * 60_000);
  setInterval(tickProactive, 5 * 60_000);
  // 轻量陪伴 / 空闲做事 / 自动换装（由 prefs.pet 闸门）
  const tickCompanion = () => { void companion.tick().catch((e) => console.error("[companion]", e)); };
  setTimeout(tickCompanion, 3 * 60_000);
  setInterval(tickCompanion, 10 * 60_000);
  // 自进化：低频观察 → 模型提议（失败规则兜底）或 autoEvolve 自动接受
  setTimeout(() => { void petEvolve.tick().catch((e) => console.error("[pet-evolve]", e)); }, 8 * 60_000);
  setInterval(() => { void petEvolve.tick().catch((e) => console.error("[pet-evolve]", e)); }, 30 * 60_000);
  // 多宠互访：约每 15 分钟试一次（台词优先模型）
  setTimeout(() => { void petVisit.tick().then((r) => { if (r) stagePetVisit(r); }).catch((e) => console.error("[pet-visit]", e)); }, 12 * 60_000);
  setInterval(() => { void petVisit.tick().then((r) => { if (r) stagePetVisit(r); }).catch((e) => console.error("[pet-visit]", e)); }, 15 * 60_000);

  // Dock / 点系统通知（含 osascript 兜底）都会 activate：打开主面板，别只露出宠物白窗
  app.on("activate", () => focusMainPanel());
});

// ---- IPC：主控面板 / 宠物调用 core ----
ipcMain.handle("bots:list", () => store.listBots());
ipcMain.handle("bots:previews", () => {
  const out: Record<string, { text: string; at: number; running: boolean }> = {};
  for (const b of store.listBots()) {
    const s = store.listSessionsPage({ botId: b.id, limit: 20 }).sessions.find((x) => isB2bSession(x.id) ? x.id.endsWith(`-${b.id}`) : !/^(plan|sched)-/.test(x.id));
    const last = s ? store.listMessages(s.id).findLast((m) => m.kind !== "event") : undefined;
    const asker = s && isB2bSession(s.id) ? store.getBot(s.id.slice(4, -(b.id.length + 1)))?.name ?? "另一个 bot" : null;
    const raw = (asker ? `${asker}：` : "") + (last ? (typeof last.content === "string" ? last.content : last.content.map((c: any) => c.text ?? "").join(" ")) : "");
    out[b.id] = { text: raw.replace(/\[([^\]]+)\]\((?:app:|https?:)[^)]*\)/g, "$1").replace(/\s+/g, " ").slice(0, 60), at: last?.createdAt ?? s?.updatedAt ?? 0, running: statuses.get(b.id)?.state === "running" };
  }
  return out;
});
ipcMain.handle("bots:draft", async (_e, text: string) => registry.draftFromText(text));
ipcMain.handle("bots:create", async (_e, text: string, opts?: { name?: string; role?: string; persona?: string; systemPrompt?: string; avatar?: Bot["avatar"]; permissionMode?: "ask" | "auto" | "always" }) => {
  const skipLlmParse = Boolean(opts?.name?.trim() && opts?.role?.trim());
  let bot = await registry.createBotFromText(text, { defaultProviderId: providers.getDefault()?.id, skipLlmParse });
  const taken = new Set(store.listBots().filter((b) => b.id !== bot.id).map((b) => b.name));
  let name = opts?.name?.trim() || bot.name;
  for (let i = 2; taken.has(name); i++) name = `${(opts?.name?.trim() || bot.name)} ${i}`;
  const patch: Partial<Bot> = {};
  if (name !== bot.name) patch.name = name;
  if (opts?.role?.trim()) patch.role = opts.role.trim();
  if (opts?.persona?.trim()) patch.persona = opts.persona.trim();
  if (opts?.systemPrompt?.trim()) {
    patch.systemPrompt = opts.systemPrompt.trim();
  } else if ((patch.role || patch.persona) && bot.systemPrompt === "你是通用助手，回答简洁准确，默认中文。") {
    patch.systemPrompt = buildSystemPrompt({
      name,
      role: patch.role || bot.role,
      persona: patch.persona || bot.persona,
    });
  }
  if (opts?.avatar) {
    patch.avatar = opts.avatar;
  } else {
    const archColor = inferArchetypeColor(`${name} ${patch.role || bot.role} ${patch.persona || bot.persona}`);
    if (archColor && bot.avatar && bot.avatar.color !== archColor) {
      patch.avatar = { ...bot.avatar, color: archColor };
    }
  }
  // 若一句话里提到了具体引擎/模型（如 claude / codex / agy / deepseek），自动关联本机已配置的匹配供应商
  if (bot.model) {
    const kw = bot.model.toLowerCase();
    const matchedProv = providers.list().find(
      (p) =>
        (p.cliName && p.cliName.toLowerCase() === kw) ||
        p.name.toLowerCase().includes(kw) ||
        (p.model && p.model.toLowerCase() === kw),
    );
    if (matchedProv) {
      patch.providerId = matchedProv.id;
      if (matchedProv.kind === "cli" && matchedProv.cliName?.toLowerCase() === kw) {
        patch.model = undefined;
      }
    }
  }
  if (Object.keys(patch).length) bot = registry.updateBot(bot.id, patch) ?? bot;
  // 按智能体最终角色与职责自动配齐岗位权限画像（替代千篇一律的裸默认 Ask）
  const { botPatch: permPatch } = applyBotPermissionProfile({
    bot,
    consent,
    env: currentPermissionEnv(),
    modeOverride: opts?.permissionMode,
  });
  const permEntityPatch: Partial<Bot> = {};
  if (permPatch.disabledPlugins?.length) permEntityPatch.disabledPlugins = permPatch.disabledPlugins;
  if (permPatch.disabledMcpServers?.length) permEntityPatch.disabledMcpServers = permPatch.disabledMcpServers;
  if (permPatch.disabledSkills?.length) permEntityPatch.disabledSkills = permPatch.disabledSkills;
  if (permPatch.computer && (!bot.computer || bot.computer === "off")) permEntityPatch.computer = permPatch.computer;
  if (permPatch.readOnlyBoundary !== undefined && bot.readOnlyBoundary === undefined) {
    permEntityPatch.readOnlyBoundary = permPatch.readOnlyBoundary;
  }
  if (Object.keys(permEntityPatch).length) bot = registry.updateBot(bot.id, permEntityPatch) ?? bot;
  bus.register(bot.id, defaultHandler);
  const welcomeSessionId = seedBotWelcome(store, bot);
  // 只有已经打开桌宠的 bot 才出台；新建默认关闭
  if (bot.petEnabled && !EVAL_MODE) createPetWindow(bot.id);
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("bot:created", { botId: bot.id, sessionId: welcomeSessionId });
  return { ...bot, welcomeSessionId };
});
ipcMain.handle("bots:update", (_e, id: string, patch: {
  name?: string; role?: string; persona?: string; systemPrompt?: string | null; providerId?: string; model?: string | null; isMaster?: boolean; order?: number;
  pinned?: boolean; hidden?: boolean; section?: string | null; disabledSkills?: string[] | null; disabledPlugins?: string[] | null; disabledMcpServers?: string[] | null;
  avatar?: Bot["avatar"]; reasoning?: Bot["reasoning"]; agentCwd?: string | null; dropAgentCwd?: string | null;
  agentCli?: Bot["agentCli"] | null; agentResume?: Bot["agentResume"] | null;
  /** G12-V：电脑后端 */
  computer?: ComputerPlacement | null;
  /** 物理只读审阅/合规安全边界（与桌面 GUI computer 解耦） */
  readOnlyBoundary?: boolean | null;
  /** v4 通用内核角色类型与按需触发标签 */
  roleKind?: Bot["roleKind"] | null;
  activationTags?: string[] | null;
  /** G12-S */
  chiefOfStaff?: boolean;
  managedSections?: string[] | null;
  /** G12 I3：把已结束线程上的自选模型也换成 bot 新模型 */
  syncThreadModels?: boolean;
  /** 团队剧本/批量编排落地后按最新主控/部门/桌面状态重新对齐岗位智能权限 */
  applySmartPermissions?: boolean;
  permissionMode?: "ask" | "auto" | "always";
}) => {
  const bot = store.getBot(id);
  if (!bot) throw new Error("bot 不存在");
  if (patch.isMaster) {
    for (const b of store.listBots()) if (b.id !== id && b.isMaster) store.saveBot({ ...b, isMaster: false });
  }
  const modelChanging = patch.providerId !== undefined || patch.model !== undefined;
  const next = { ...bot };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error("名字不能为空");
    const clash = store.listBots().find((b) => b.id !== id && b.name === name);
    if (clash) throw new Error(`已经有叫「${name}」的 bot`);
    next.name = name;
  }
  if (patch.role !== undefined) next.role = patch.role.trim();
  if (patch.persona !== undefined) next.persona = patch.persona.trim();
  if (patch.systemPrompt !== undefined) {
    const sp = typeof patch.systemPrompt === "string" ? patch.systemPrompt.trim() : "";
    next.systemPrompt = sp || buildSystemPrompt({ name: next.name, role: next.role, persona: next.persona });
  }
  if (patch.providerId !== undefined) next.providerId = patch.providerId;
  if (patch.model !== undefined) {
    if (patch.model) next.model = patch.model;
    else delete next.model;
  }
  if (patch.isMaster !== undefined) next.isMaster = patch.isMaster;
  if (patch.order !== undefined) next.order = patch.order;
  if (patch.pinned !== undefined) {
    if (patch.pinned) next.pinned = true;
    else delete next.pinned;
  }
  if (patch.hidden !== undefined) {
    if (patch.hidden) next.hidden = true;
    else delete next.hidden;
  }
  if (patch.section !== undefined) {
    const s = typeof patch.section === "string" ? patch.section.trim() : "";
    if (s) next.section = s;
    else delete next.section;
  }
  if (patch.chiefOfStaff !== undefined) {
    if (patch.chiefOfStaff) next.chiefOfStaff = true;
    else delete next.chiefOfStaff;
  }
  if (patch.managedSections !== undefined) {
    if (Array.isArray(patch.managedSections) && patch.managedSections.length) {
      next.managedSections = [...new Set(patch.managedSections.map((x) => String(x).trim()).filter(Boolean))];
    } else delete next.managedSections;
  }
  if (patch.roleKind !== undefined) {
    if (patch.roleKind && ["coordinator", "producer", "evaluator", "specialist"].includes(patch.roleKind)) {
      next.roleKind = patch.roleKind;
    } else delete next.roleKind;
  }
  if (patch.activationTags !== undefined) {
    if (Array.isArray(patch.activationTags) && patch.activationTags.length) {
      next.activationTags = [...new Set(patch.activationTags.map((x) => String(x).trim()).filter(Boolean))];
    } else delete next.activationTags;
  }
  if (patch.disabledSkills !== undefined) {
    const keys = Array.isArray(patch.disabledSkills) ? [...new Set(patch.disabledSkills.map(String).filter(Boolean))] : [];
    if (keys.length) next.disabledSkills = keys;
    else delete next.disabledSkills;
  }
  if (patch.disabledPlugins !== undefined) {
    const ids = Array.isArray(patch.disabledPlugins) ? [...new Set(patch.disabledPlugins.map(String).filter(Boolean))] : [];
    if (ids.length) next.disabledPlugins = ids;
    else delete next.disabledPlugins;
  }
  if (patch.disabledMcpServers !== undefined) {
    const ids = Array.isArray(patch.disabledMcpServers) ? [...new Set(patch.disabledMcpServers.map(String).filter(Boolean))] : [];
    if (ids.length) next.disabledMcpServers = ids;
    else delete next.disabledMcpServers;
  }
  if (patch.reasoning && ["auto", "always", "off"].includes(patch.reasoning)) next.reasoning = patch.reasoning;
  if (patch.avatar) { next.avatar = patch.avatar; delete next.avatarPath; }
  if (typeof patch.dropAgentCwd === "string" && patch.dropAgentCwd.trim()) {
    const dropped = dropCodingDir(next, patch.dropAgentCwd);
    if (dropped.agentCwd) next.agentCwd = dropped.agentCwd;
    else delete next.agentCwd;
    if (dropped.agentDirs?.length) next.agentDirs = dropped.agentDirs;
    else delete next.agentDirs;
    consent.revokeCliAgentPath(id, patch.dropAgentCwd);
  } else if (typeof patch.agentCwd === "string" && patch.agentCwd.trim()) {
    const gazed = gazeCodingDir(next, patch.agentCwd);
    next.agentCwd = gazed.agentCwd;
    next.agentDirs = gazed.agentDirs;
    // 用户为该智能体显式绑定专属代码目录时，自动联动信任该目录的写文件、终端与 Coding CLI 权限
    if (!next.untrustedTemplate && next.agentCwd) {
      consent.grantCliAgentPath(id, next.agentCwd);
      consent.grantTermOpenPath(id, next.agentCwd);
    }
  } else if (patch.agentCwd === null) {
    delete next.agentCwd;
  }
  if (patch.agentCli !== undefined) {
    if (!patch.agentCli) delete next.agentCli;
    else {
      const id = String(patch.agentCli).trim().toLowerCase();
      if (id) next.agentCli = id;
      else delete next.agentCli;
    }
  }
  if (patch.agentResume !== undefined) {
    if (!patch.agentResume || patch.agentResume === "auto") delete next.agentResume;
    else if (patch.agentResume === "always" || patch.agentResume === "once") next.agentResume = patch.agentResume;
  }
  if (patch.computer !== undefined) {
    const p = normalizeComputerPlacement(patch.computer);
    if (p === "off") delete next.computer;
    else {
      next.computer = p;
      if (next.disabledMcpServers?.includes("computer")) {
        const rest = next.disabledMcpServers.filter((x) => x !== "computer");
        if (rest.length) next.disabledMcpServers = rest;
        else delete next.disabledMcpServers;
      }
    }
  }
  if (patch.readOnlyBoundary !== undefined) {
    if (patch.readOnlyBoundary === null) {
      delete next.readOnlyBoundary;
    } else {
      next.readOnlyBoundary = Boolean(patch.readOnlyBoundary);
      if (next.readOnlyBoundary) {
        // 物理只读岗位自动卸载桌面 GUI 操控并确保内置 computer MCP 隔离
        delete next.computer;
        const curDis = new Set(next.disabledMcpServers ?? []);
        curDis.add("computer");
        next.disabledMcpServers = [...curDis];
      }
    }
  }
  if (patch.applySmartPermissions) {
    const { botPatch } = applyBotPermissionProfile({
      bot: next,
      consent,
      env: currentPermissionEnv(),
      modeOverride: patch.permissionMode,
      resetAutoGrants: true,
    });
    if (patch.disabledPlugins === undefined) {
      if (botPatch.disabledPlugins?.length) next.disabledPlugins = botPatch.disabledPlugins;
      else delete next.disabledPlugins;
    }
    if (patch.disabledMcpServers === undefined) {
      if (botPatch.disabledMcpServers?.length) next.disabledMcpServers = botPatch.disabledMcpServers;
      else delete next.disabledMcpServers;
    }
    if (patch.disabledSkills === undefined) {
      if (botPatch.disabledSkills?.length) next.disabledSkills = botPatch.disabledSkills;
      else delete next.disabledSkills;
    }
    if (patch.computer === undefined && botPatch.computer && (!next.computer || next.computer === "off") && !next.readOnlyBoundary) {
      next.computer = botPatch.computer;
    }
    if (patch.readOnlyBoundary === undefined && botPatch.readOnlyBoundary !== undefined && next.readOnlyBoundary === undefined) {
      next.readOnlyBoundary = botPatch.readOnlyBoundary;
    }
  }
  store.saveBot(next);
  // 对话只跟侧栏这只 bot 的模型。改模型时清掉普通线程上另存的覆盖，避免顶栏和侧栏各记一套。
  // 第二意见线程保留自己的模型。
  let syncedThreads = 0;
  if (modelChanging) {
    const overrideThreads = store.listUserThreads(id).filter((s) =>
      s.modelOverride?.providerId && !s.id.startsWith("s-opinion-") && !(s.title ?? "").includes("第二意见"));
    for (const s of overrideThreads) {
      store.patchSession(s.id, { modelOverride: null });
      syncedThreads++;
    }
    if (overrideThreads.length) sendUi("threads:changed", { botId: id });
  }
  return { ...next, offerSyncThreadModels: false, syncedThreads, pendingLive: 0 };
});
function avatarDataUrl(path: string | undefined, maxSide?: number): string | undefined {
  if (!path) return undefined;
  if (path.startsWith("data:")) return path;
  if (!existsSync(path)) return undefined;
  const img = nativeImage.createFromPath(path);
  if (img.isEmpty()) return undefined;
  if (!maxSide) return `data:image/png;base64,${img.toPNG().toString("base64")}`;
  const { width, height } = img.getSize();
  const scaled = width > maxSide || height > maxSide ? img.resize(width >= height ? { width: maxSide, quality: "best" } : { height: maxSide, quality: "best" }) : img;
  return `data:image/jpeg;base64,${scaled.toJPEG(85).toString("base64")}`;
}
function localNeedsReady(botId?: string) {
  return {
    secretNames: secrets.list(botId).map((s) => s.name),
    envKeys: (botId ? env.visibleTo(botId) : env.list()).map((e) => e.key),
    mcpNames: mcpManage.list().map((m) => m.name),
    skills: skills.list().flatMap((s) => [s.name, s.key]),
  };
}

function needsForBot(bot: Bot) {
  const privateSkills = skills.list().filter((k) => k.owner === bot.id);
  const sharedSkills = skills.list().filter((k) => !k.owner);
  return collectNeeds({
    privateSkills,
    sharedSkills,
    vault: {
      secrets: secrets.list(bot.id),
      env: env.visibleTo(bot.id),
      mcp: mcpManage.list().map((m) => ({ id: m.id, name: m.name })),
    },
    // 账号级保险库：botId 已不作 ACL；用 savedBy 归因「谁收录」进分享 needs
    ownedSecrets: secrets.list(bot.id).filter((s) => s.savedBy === bot.id).map((s) => ({ name: s.name, label: s.label, note: s.note })),
    ownedEnv: env.visibleTo(bot.id).filter((e) => e.botId === bot.id),
  });
}

function botTemplate(id: string, avatarSide?: number): BotTemplate {
  const bot = store.getBot(id);
  if (!bot) throw new Error("bot 不存在");
  const own = skills.list().filter((k) => k.owner === bot.id).map((k) => ({ name: k.name, description: k.description, body: k.body }));
  return templateOf(bot, own, avatarDataUrl(bot.avatarPath, avatarSide), needsForBot(bot));
}
function createFromTemplate(t: BotTemplate, name = t.name, opts?: { onboard?: boolean; untrusted?: boolean }): Bot {
  const id = randomUUID();
  let avatarPath: string | undefined;
  const m = t.avatar?.match(/^data:image\/(png|jpe?g|webp);base64,(.+)$/);
  if (m) {
    mkdirSync(assetsDir, { recursive: true });
    avatarPath = join(assetsDir, `${id}.${m[1] === "jpeg" ? "jpg" : m[1]}`);
    writeFileSync(avatarPath, Buffer.from(m[2], "base64"));
  }
  const needs = t.needs;
  const doOnboard = opts?.onboard !== false;
  const bot: Bot = {
    id, name: uniqueBotName(name, store.listBots().map((b) => b.name)), role: t.role, persona: t.persona, systemPrompt: t.systemPrompt,
    personaCard: t.personaCard, skinId: t.skinId, avatarPath, providerId: "", petEnabled: false, createdAt: Date.now(),
    shareOnboard: doOnboard && hasNeeds(needs) ? needs : undefined,
    ...(opts?.untrusted ? { untrustedTemplate: true } : {}),
  };
  if (!avatarPath) bot.avatar = t.shape ?? defaultAvatar(id);
  store.saveBot(bot);
  for (const k of t.skills) skills.save({ ...k, owner: id });
  bus.register(bot.id, defaultHandler);
  if (doOnboard) {
    const diff = diffNeeds(needs, localNeedsReady(id));
    const sid = `s-${Date.now()}`;
    store.ensureSession(sid, bot.id, "开箱");
    store.addMessage({
      sessionId: sid,
      from: "system",
      to: "user",
      role: "assistant",
      content: [{ type: "text", text: onboardGreeting(bot.name, needs ?? { secrets: [], env: [] }, diff) }],
      kind: "event",
      createdAt: Date.now(),
    });
  }
  return bot;
}
ipcMain.handle("bots:duplicate", (_e, id: string) => {
  const src = store.getBot(id);
  const t = botTemplate(id);
  // 本机副本：不带开箱会话/记忆；拷贝技能开关（disabledSkills）
  const bot = createFromTemplate(t, `${t.name} 副本`, { onboard: false });
  if (src?.disabledSkills?.length) {
    store.saveBot({ ...bot, disabledSkills: [...src.disabledSkills] });
    return store.getBot(bot.id)!;
  }
  return bot;
});
/** 分享链接复制到剪贴板，同时在「下载」里存一份 .harnessbot 文件（链接太长发不出去时发文件） */
ipcMain.handle("bots:share", async (_e, id: string) => {
  const t = botTemplate(id, 192);
  const link = templateLink(t);
  const file = join(app.getPath("downloads"), `${t.name.replace(/[\\/:*?"<>|]/g, "_")}.${TEMPLATE_EXT}`);
  writeFileSync(file, JSON.stringify(t, null, 2), "utf8");
  let shortUrl: string | undefined;
  let shortError: string | undefined;
  if (shareBridgeCreds()) {
    try {
      const short = await putHarnessShortLink(link, { name: t.name, role: t.role });
      shortUrl = short.url;
      clipboard.writeText(short.url);
    } catch (e) {
      shortError = e instanceof Error ? e.message : String(e);
      clipboard.writeText(link);
    }
  } else {
    clipboard.writeText(link);
  }
  return {
    link,
    shortUrl,
    shortError,
    file,
    skills: t.skills.length,
    chars: link.length,
    needs: t.needs ?? null,
    needCounts: {
      secrets: t.needs?.secrets.length ?? 0,
      env: t.needs?.env.length ?? 0,
      commands: t.needs?.commands?.length ?? 0,
      mcp: t.needs?.mcp?.length ?? 0,
      sharedSkills: t.needs?.sharedSkills?.length ?? 0,
    },
  };
});
ipcMain.handle("bots:parseTemplate", async (_e, input: string) => parseTemplate(await resolveTemplateInput(input)));
ipcMain.handle("bots:diffNeeds", (_e, needs: unknown): NeedsDiff => {
  const t = normalizeTemplate({ v: 2, name: "_", role: "", persona: "", skills: [], needs });
  return diffNeeds(t.needs, localNeedsReady());
});
ipcMain.handle("bots:pickTemplate", async () => {
  const r = await dialog.showOpenDialog(mainWin!, { title: "导入 bot 模板", properties: ["openFile"], filters: [{ name: "Harness Bot 模板", extensions: [TEMPLATE_EXT, "json"] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return parseTemplate(readFileSync(r.filePaths[0], "utf8"));
});
ipcMain.handle("bots:importTemplate", (_e, raw: unknown) => createFromTemplate(normalizeTemplate(raw), undefined, { onboard: true, untrusted: true }));

ipcMain.handle("bots:delete", (_e, id: string) => {
  // 级联清理群成员、例行任务、运行态与活体浏览器槽位，避免留下孤儿引用
  for (const g of groups.list(id)) {
    try { groups.leave(g.id, id); } catch { /* ignore */ }
  }
  for (const t of scheduler.list().filter((x) => x.botId === id)) {
    try { scheduler.delete(t.id); } catch { /* ignore */ }
  }
  statuses.delete(id);
  void browserPresence.stop(id).catch(() => {});
  registry.deleteBot(id);
  bus.unregister(id);
  petWins.get(id)?.close();
  petWins.delete(id);
  forgetPetSideState(id);
  updateTrayIcon();
});
ipcMain.handle("bots:setPet", (_e, id: string, enabled: boolean) => {
  registry.setPetEnabled(id, enabled);
  if (enabled) {
    createPetWindow(id, { forceShow: true });
    persistPetVisible(id, true);
  } else {
    const w = petWins.get(id);
    if (w && !w.isDestroyed()) w.close();
    petWins.delete(id);
    persistPetVisible(id, false);
  }
  updateTrayIcon();
});
/** 暂时藏起来：只 hide 窗口并记 visible=false，不关 petEnabled——托盘「全部显示」即可回来 */
ipcMain.handle("pets:hide", (_e, botId?: string) => { hidePetWindow(botId); });
ipcMain.handle("pets:show", (_e, botId?: string) => { showPetWindow(botId); });
ipcMain.handle("pets:visit", async (_e, fromId: string, toId: string) => {
  if (!readPetPrefs(fromId).petVisit) throw new Error("已关闭多宠互访。可在「桌面宠物智能」里打开。");
  const rec = await runPetVisit(fromId, toId, true);
  if (!rec) throw new Error("拜访失败（对方需已开启桌宠）");
  return rec;
});
ipcMain.handle("pets:visitHistory", (_e, botId?: string) => petVisit.list(botId));
ipcMain.handle("pet:evolveHistory", (_e, botId?: string) =>
  petEvolve.listHistory(botId).map((p) => ({
    id: p.id, botId: p.botId, kind: p.kind, title: p.title, detail: p.detail,
    status: p.status, createdAt: p.createdAt,
  })));
ipcMain.handle("pets:peers", (_e, botId: string) =>
  store.listBots().filter((b) => b.id !== botId && b.petEnabled).map((b) => ({ id: b.id, name: b.name })));
registerSkinsIpc({ petSkins, assetsDir });
ipcMain.handle("bots:setSkin", (_e, id: string, skinId: string) => applyBotSkin(id, skinId));

async function executePetIntent(botId: string, intent: PetIntent): Promise<{ handled: boolean; message?: string; chat?: boolean }> {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  switch (intent.type) {
    case "chat":
      return { handled: false, chat: true };
    case "setSkin": {
      applyBotSkin(botId, intent.skinId, intent.label);
      return { handled: true, message: `已换上「${intent.label}」。` };
    }
    case "installPetdex": {
      const pets = await fetchPetdexManifest(join(assetsDir, "skins"));
      const entry = pets.find((p) => p.slug === intent.slug);
      if (!entry) throw new Error(`petdex 上找不到 ${intent.slug}`);
      const id = petdexSkinId(entry.slug);
      if (!petSkins.has(id)) {
        const skin = await installPetdex(entry, assetsDir, intent.name);
        petSkins.register(skin);
      }
      applyBotSkin(botId, id, intent.name);
      return { handled: true, message: `已从形象库换上「${intent.name}」。` };
    }
    case "generatePersona": {
      const result = await resolveAppearance(botId, intent.desc, intent.style);
      return { handled: true, message: result.message };
    }
    case "updatePersona": {
      store.saveBot({ ...bot, persona: intent.persona });
      return { handled: true, message: `人设已更新：${intent.persona.slice(0, 60)}` };
    }
    case "setPace": {
      // 单宠口令只改该宠覆盖，避免一只「安静」拖垮全体
      const all = store.readConfig();
      const prev = (all.prefs as Record<string, unknown> | undefined) || {};
      const patch: Partial<PetPrefs> = {};
      if (intent.companionChat !== undefined) patch.companionChat = intent.companionChat;
      if (intent.idleWork !== undefined) patch.idleWork = intent.idleWork;
      if (intent.autoAppearance !== undefined) patch.autoAppearance = intent.autoAppearance;
      store.writeConfig({ ...all, prefs: patchPetBotPrefs(prev, botId, patch) });
      if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "pet-prefs");
      const w = petWins.get(botId);
      if (w && !w.isDestroyed()) w.webContents.send("app:changed", "pet-prefs");
      return { handled: true, message: intent.note };
    }
    case "remind": {
      const at = Date.now() + Math.max(5_000, intent.delayMs);
      scheduler.create({
        botId,
        name: intent.text.slice(0, 40) || "提醒",
        cron: "0 0 1 1 *",
        kind: "once",
        alarmAt: at,
        notifyPet: true,
        runPrompt: false,
        deleteAfterRun: true,
        prompt: intent.text,
      });
      const mins = Math.round(intent.delayMs / 60_000);
      return { handled: true, message: `好，大约 ${mins < 1 ? "不到 1 分钟" : mins + " 分钟"}后提醒你：${intent.text}` };
    }
    case "revertSkin": {
      if (!bot.prevSkinId) return { handled: true, message: "没有可恢复的上一套形象。" };
      const back = bot.prevSkinId;
      applyBotSkin(botId, back);
      return { handled: true, message: "已换回上一套形象。" };
    }
    case "evolveAccept": {
      const p = petEvolve.acceptLatest(botId);
      if (!p) return { handled: false, chat: true }; // 没有待确认提议时，「好」走普通对话
      return { handled: true, message: `好，已接受：${p.title}` };
    }
    case "evolveReject": {
      const p = petEvolve.rejectLatest(botId);
      if (!p) return { handled: false, chat: true };
      return { handled: true, message: `好，先不改：${p.title}` };
    }
    case "act": {
      const plan = resolveMotion(intent.action, {
        holdSec: intent.holdSec,
        traits: { blob: traitsBlob(bot) },
      });
      pushPetEvent(botId, { type: "action", action: plan.action, hold: plan.holdSec, motion: plan });
      return { handled: true, message: intent.note };
    }
    case "move": {
      const res = movePetWindow(botId, intent.to, { distancePx: intent.distancePx });
      return { handled: true, message: res.ok ? intent.note : res.error };
    }
    case "roam": {
      const res = setPetRoam(botId, intent.mode, intent.durationSec);
      return { handled: true, message: res.ok ? intent.note : res.error };
    }
    case "uiCmd": {
      if (intent.cmd === "snooze") {
        const mins = Math.max(1, Math.min(120, Number(intent.arg) || 10));
        const key = botId;
        const prev = petSnoozeTimers.get(key);
        if (prev) clearTimeout(prev);
        hidePetWindow(botId);
        const timer = setTimeout(() => {
          petSnoozeTimers.delete(key);
          showPetWindow(botId);
          pushPetEvent(botId, { type: "say", title: "回来啦", text: `隐身 ${mins} 分钟结束，我回来继续陪你啦 ✨` });
        }, mins * 60_000);
        timer.unref?.();
        petSnoozeTimers.set(key, timer);
        return { handled: true, message: intent.note };
      }
      pushPetEvent(botId, { type: "ui-cmd", cmd: intent.cmd, arg: intent.arg });
      return { handled: true, message: intent.note };
    }
    case "script": {
      schedulePetScript(botId, intent.beats);
      return { handled: true, message: intent.note };
    }
    case "fx": {
      const beats = expandPhraseToBeats(intent.phrase);
      if (beats && beats.length > 1) {
        schedulePetScript(botId, beats);
        return { handled: true, message: `好，来一段「${intent.phrase.slice(0, 16)}」～` };
      }
      const { message } = await resolveAndPlayFx(botId, intent.phrase);
      return { handled: true, message };
    }
    case "visit": {
      if (!readPetPrefs(botId).petVisit) return { handled: true, message: "多宠互访还没打开，去设置里开一下。" };
      const peer = store.listBots().find((b) => b.name === intent.peerName || b.name.includes(intent.peerName));
      if (!peer) return { handled: true, message: `找不到伙伴「${intent.peerName}」。` };
      const rec = await runPetVisit(botId, peer.id, true);
      if (!rec) return { handled: true, message: "现在去不了，稍后再试。" };
      return { handled: true, message: rec.lineFrom };
    }
    default:
      return { handled: false, chat: true };
  }
}

async function resolvePetIntents(botId: string, text: string): Promise<{ intents: PetIntent[]; via: "rule" | "model" | "chat" }> {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const ctx = {
    text: String(text || "").trim(),
    skins: petSkins.list().map((s) => ({ id: s.id, name: s.name })),
    skinId: bot.skinId,
    prevSkinId: bot.prevSkinId,
    peers: store.listBots().filter((b) => b.id !== botId && b.petEnabled).map((b) => ({ id: b.id, name: b.name })),
    hasPendingEvolve: petEvolve.listPending(botId).length > 0,
  };
  if (!ctx.text) return { intents: [{ type: "chat", text: "" }], via: "chat" };

  const rule = parsePetIntentsRule(ctx);
  if (rule?.length) return { intents: rule, via: "rule" };

  if (shouldUseDirectorModel(ctx.text, rule)) {
    const provider = providers.get(bot.providerId) || providers.getDefault();
    if (provider) {
      try {
        const r = await providers.complete(provider, {
          model: providers.get(bot.providerId) ? bot.model : undefined,
          system: directorSystemPrompt(ctx),
          user: directorUserPrompt(ctx.text),
          signal: AbortSignal.timeout(18_000),
        });
        const parsed = parseDirectorIntents(r.text || "", ctx);
        if (parsed?.length) {
          const actions = parsed.filter((i) => i.type !== "chat");
          if (actions.length) return { intents: actions, via: "model" };
          return { intents: [{ type: "chat", text: ctx.text }], via: "chat" };
        }
      } catch (e) {
        console.error("[pet.direct.model]", e);
      }
    }
  }

  const one = parsePetIntent(ctx);
  return { intents: [one], via: one.type === "chat" ? "chat" : "rule" };
}

async function executePetIntents(botId: string, intents: PetIntent[]): Promise<{ handled: boolean; message?: string; chat?: boolean; intent: string }> {
  const actionable = intents.filter((i) => i.type !== "chat");
  if (!actionable.length) {
    return { handled: false, chat: true, intent: "chat" };
  }
  const notes: string[] = [];
  let anyHandled = false;
  for (const intent of actionable) {
    const r = await executePetIntent(botId, intent);
    if (r.handled) {
      anyHandled = true;
      if (r.message) notes.push(r.message);
    } else if (r.chat && actionable.length === 1) {
      return { handled: false, chat: true, intent: intent.type };
    }
  }
  return {
    handled: anyHandled,
    message: notes.join(" ") || "好的。",
    intent: actionable.map((i) => i.type).join("+"),
  };
}

ipcMain.handle("pet:direct", async (_e, botId: string, text: string) => {
  const { intents, via } = await resolvePetIntents(botId, text);
  const r = await executePetIntents(botId, intents);
  if (r.handled || via !== "chat") touchUserActivity();
  return { ...r, via };
});
ipcMain.handle("persona:generate", async (_e, id: string, desc: string, style?: "default" | "pixel" | "cute") => {
  if (!store.getBot(id)) throw new Error("bot 不存在");
  return resolveAppearance(id, desc, style);
});
ipcMain.handle("chat:send", async (_e, botId: string, text: string, sessionId?: string) => {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  return bus.chat(bot, text, sessionId);
});
/** 流式对话；地图 @section 对 running 线程走 sendWhenIdle，不打断当前轮 */
async function handleSendStream(_e: Electron.IpcMainInvokeEvent, botId: string, content: string | import("../core/types").ContentBlock[], sessionId?: string, opts?: { think?: boolean; projectId?: string | null }) {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const sid = sessionId || `s-${Date.now()}`;
  if (!store.getSession(sid)) store.ensureSession(sid, botId, typeof content === "string" ? content.slice(0, 24) || "新对话" : "新对话");
  const gate = threadGate.tryBegin(botId, sid, "running");
  if (!gate.ok) throw new Error(gate.error);
  const projectId = opts?.projectId !== undefined ? opts.projectId : store.getSession(sid)?.projectId ?? null;
  const text = typeof content === "string" ? content : (content.filter((b) => b.type === "text").map((b) => (b as any).text ?? "").join(""));

  // Pre-LLM Witness 确定性进度秒回（< 100ms、0 LLM 调用、0 bot.ask，无论主控空闲还是忙碌均直接聚合唯一真相源）
  if (typeof content === "string" && isProgressQueryText(text)) {
    const mission = runtime.getMissionStore()?.get(sid, bot.agentCwd) ?? null;
    const todo = runtime.getTodoLedger().get(sid);
    const activeDels = delegationHub.list(sid);
    const relatedIssues = issueBoard
      .list()
      .filter((x) => x.originSessionId === sid || x.assigneeBotId === botId || x.createdByBotId === botId)
      .slice(0, 12);
    const hasRealState = Boolean(mission || (todo && todo.steps.length > 0) || activeDels.length > 0 || relatedIssues.length > 0);
    if (hasRealState) {
      const roi = runtime.getSessionRoi(sid);
      const sections: string[] = ["### ⚡ 实时进度快照（零模型开销秒回）"];
      if (mission) {
        sections.push(formatMissionAnchor(mission));
      } else if (todo && todo.steps.length > 0) {
        const doneN = todo.steps.filter((s) => s.status === "done").length;
        const stepLines = todo.steps.map((s) => `  ${s.status === "done" ? "✅" : s.status === "in_progress" ? "🔄" : s.status === "failed" ? "❌" : "⬜"} ${s.title}${s.note ? `（${s.note.slice(0, 60)}）` : ""}`);
        sections.push(`**进度账本**（${doneN}/${todo.steps.length} 已完成）：\n${stepLines.join("\n")}`);
      }
      if (activeDels.length > 0) {
        const now = Date.now();
        sections.push(
          `**后台协作中（${activeDels.length} 个）**：\n` +
            activeDels
              .map((d) => {
                const sec = Math.max(1, Math.floor((now - d.startedAt) / 1000));
                return `- @${d.toBotName}（已跑 ${sec}s${d.currentTool ? ` · \`${d.currentTool}\`` : ""}）${d.lastActivityPreview ? `：${d.lastActivityPreview.slice(0, 90)}` : ""}`;
              })
              .join("\n"),
        );
      }
      if (relatedIssues.length > 0) {
        const doneI = relatedIssues.filter((i) => i.status === "done").length;
        const activeI = relatedIssues.filter((i) => i.status === "in_progress" || i.status === "in_review");
        sections.push(
          `**关联看板单**（${doneI}/${relatedIssues.length} 已完成${activeI.length ? ` · 活跃：${activeI.map((i) => `${i.id}(${i.status})`).join("、")}` : ""}）`,
        );
      }
      sections.push(`**ROI 效能**：实质产出占比 **${roi.productivePct}%**（实质调用 ${roi.productiveCalls} 次 / 协调 ${roi.coordCalls} 次）`);
      const snapText = sections.join("\n\n");
      const nowMs = Date.now();
      store.addMessage({ sessionId: sid, from: "user", to: botId, role: "user", content: text, kind: "chat", createdAt: nowMs });
      store.addMessage({ sessionId: sid, from: botId, to: "user", role: "assistant", content: snapText, kind: "chat", createdAt: nowMs + 1, meta: { latencyMs: 1 } });
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send("chat:stream", { type: "text", text: snapText, sessionId: sid, botId });
        mainWin.webContents.send("chat:stream", { type: "stream_end", sessionId: sid, botId });
      }
      sendUi("messages:new", { sessionId: sid, from: botId, to: "user", kind: "chat" });
      threadGate.setState(sid, "idle");
      return { ok: true, sessionId: sid, result: { text: snapText, toolCalls: [], usedSkills: [], content: [{ type: "text", text: snapText }] } };
    }
  }
  statuses.set(botId, { botId, state: "running", lastRunAt: Date.now(), currentTask: text.slice(0, 60), sessionId: sid });
  const jRun = extremeRunJournal?.startRun({ kind: "chat", botId, sessionId: sid, prompt: text }) ?? null;
  let lastMasterStatusUpdateAt = 0;
  const push = (b: import("../core/types").ContentBlock) => {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("chat:stream", { ...b, sessionId: sid, botId });
    const qb = quickBarHost.getWindow();
    if (qb && !qb.isDestroyed()) qb.webContents.send("chat:stream", { ...b, sessionId: sid, botId });
    if (b.type === "tool_call") {
      if (b.status === "running") {
        lastMasterStatusUpdateAt = Date.now();
        statuses.set(botId, {
          botId,
          state: "running",
          lastRunAt: lastMasterStatusUpdateAt,
          currentTask: humanizeLiveToolStatus(b.tool, b.args, b.result),
          sessionId: sid,
        });
      }
      if (jRun) {
        extremeRunJournal?.recordStep(jRun.runId, {
          phase: "tool",
          tool: b.tool,
          callId: b.callId,
          status: b.status,
          summary: b.summary,
        });
      }
      const ev = runInspector.fromToolBlock(sid, botId, b);
      if (ev) sendUi("inspector:event", ev);
    } else if ((b.type === "thinking" || b.type === "text") && Date.now() - lastMasterStatusUpdateAt > 1500) {
      lastMasterStatusUpdateAt = Date.now();
      statuses.set(botId, {
        botId,
        state: "running",
        lastRunAt: lastMasterStatusUpdateAt,
        currentTask: b.type === "thinking" ? "🧠 深度思考规划中" : "✍️ 正在生成回答",
        sessionId: sid,
      });
    }
  };
  const pushDiag = (d: { kind: "reconnect" | "engine" | "error"; title: string; detail?: string }) => {
    const ev = runInspector.push({ sessionId: sid, botId, kind: d.kind, title: d.title, detail: d.detail });
    sendUi("inspector:event", ev);
  };
  const ctrl = new AbortController();
  const prev = inflight.get(sid);
  if (prev && prev !== ctrl) prev.abort("superseded");
  inflight.set(sid, ctrl);
  activeSession.set(botId, sid);
  consentNotes.set(sid, []);
  sendUi("threads:changed", { botId });
  // G4：上一条助手消息上尚未送达的反应，随本条用户消息作为反馈
  let reactNote = "";
  const lastAsst = [...store.listMessages(sid)].reverse().find((m) => m.role === "assistant" && m.kind === "chat");
  if (lastAsst?.meta?.reaction && !lastAsst.meta.reactionDelivered && lastAsst.id != null) {
    reactNote = `\n【用户反馈】用户对你上一条回复点了 ${lastAsst.meta.reaction}。`;
    store.updateMessage(sid, lastAsst.id, (m) => ({ ...m, meta: { ...m.meta, reactionDelivered: true } }));
  }
  try {
    const r = await runtime.handleStream(
      { bot, from: "user", text, content: content as any, sessionId: sid, history: store.listMessages(sid).slice(-200) },
      {
        onBlock: push,
        onDiag: pushDiag,
        onSteerApplied: (steers) => {
          const userFacing = steers.filter((s) => !s.startsWith("[同步记录]"));
          if (!userFacing.length) return;
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send("chat:stream", {
              type: "text",
              text: `\n> ✅ **主控已读取实时纠偏并按新指令调整**：${userFacing.map((s) => s.slice(0, 80)).join("；")}\n`,
              sessionId: sid,
              botId,
            });
          }
        },
        signal: ctrl.signal,
        think: !!opts?.think,
        extraSystem: `${instructionsFor(sid, projectId)}${reactNote}`,
      },
    );
    if (opts?.projectId !== undefined) store.setSessionProject(sid, projectId);
    settleBotStatus(botId, r.content, sid);
    if (jRun) extremeRunJournal?.finishRun(jRun.runId, ctrl.signal.aborted ? "cancelled" : "completed");
    if (!ctrl.signal.aborted) {
      void suggestFollowUps(sid, botId, text, r.text);
      void autoTitleSession(sid, botId, text, r.text);
    }
    if (bot.petEnabled) {
      const xp = grantPetXp(botId, 10);
      pushPetEvent(botId, { type: "reply", text: r.text.slice(0, 120), rich: r.content, sessionId: sid, model: bot.model || providers.get(bot.providerId)?.model || providers.getDefault()?.model, xp, xpGain: 10 });
    } else {
      pushPetEvent(botId, { type: "reply", text: r.text.slice(0, 120), rich: r.content, sessionId: sid });
    }
    return { ok: true, sessionId: sid, result: r };
  } catch (e) {
    if (jRun) extremeRunJournal?.finishRun(jRun.runId, ctrl.signal.aborted ? "cancelled" : "failed", e instanceof Error ? e.message : String(e));
    statuses.set(botId, { botId, state: "error", lastRunAt: Date.now(), lastError: e instanceof Error ? e.message : String(e) });
    const err = e instanceof Error ? e.message : String(e);
    const liveTerm = codingPresence.snapshot(botId);
    const termNote = liveTerm && liveTerm.phase !== "exited"
      ? `\n编码终端还开着（${liveTerm.cwd}），这轮只是对话断了，终端没有关掉。`
      : "";
    if (!runtime.failLive(botId, sid, `❌ 回复失败：${err}${termNote}`)) {
      store.addMessage({ sessionId: sid, from: "user", to: botId, role: "user", content: content as any, kind: "chat", createdAt: Date.now() });
      store.addMessage({ sessionId: sid, from: botId, to: "user", role: "assistant", content: `❌ 回复失败：${err}${termNote}`, kind: "chat", createdAt: Date.now() });
    }
    throw e;
  } finally {
    flushConsentNotes(sid);
    hostLock.release({ botId });
    if (activeSession.get(botId) === sid) activeSession.delete(botId);
    if (inflight.get(sid) === ctrl) inflight.delete(sid);
    flushDeferredSessionPosts(sid);
    if (threadGate.stateOf(sid) !== "waiting") threadGate.end(sid);
    sendUi("chat:stream", { type: "stream_end", sessionId: sid, botId });
    sendUi("threads:changed", { botId });
    refreshInboxBadge();
  }
}
ipcMain.handle("chat:sendStream", handleSendStream);
/** G13：等该会话当前轮结束后再发，不 abort inflight（地图 @ 喊话） */
ipcMain.handle("chat:sendWhenIdle", async (e, botId: string, content: string | import("../core/types").ContentBlock[], sessionId?: string, opts?: { think?: boolean; projectId?: string | null }) => {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const sid = sessionId || `s-${Date.now()}`;
  if (!store.getSession(sid)) store.ensureSession(sid, botId, typeof content === "string" ? content.slice(0, 24) || "新对话" : "新对话");
  let result: Awaited<ReturnType<typeof handleSendStream>> | undefined;
  await enqueueIdleSend(sid, async () => {
    result = await handleSendStream(e, botId, content, sid, opts);
  });
  return result ?? { ok: true, sessionId: sid };
});
ipcMain.handle("chat:cancel", (_e, sessionId: string, opts?: { cascade?: boolean }) => {
  const hadInflight = inflight.has(sessionId);
  inflight.get(sessionId)?.abort("user_cancel");
  // M4：默认仅停止主会话，保留已委派出的子 Bot 继续完成；仅 cascade: true 时级联停止全部子委派
  const cancelledChildren = opts?.cascade ? delegationHub.cancelByParent(sessionId, "user_cancel_cascade") : 0;
  const botId = store.getSession(sessionId)?.botId;
  threadGate.setState(sessionId, "stopped");
  resourceLock.releaseSession(sessionId);
  if (!hadInflight) {
    sendUi("chat:stream", { type: "stream_end", sessionId, botId: botId ?? "" });
  }
  if (botId) sendUi("threads:changed", { botId });
  flushDeferredSessionPosts(sessionId);
  return { ok: true, cancelledChildren };
});
ipcMain.handle("chat:listDelegations", (_e, sessionId?: string) => delegationHub.list(sessionId));
ipcMain.handle("chat:cancelDelegation", (_e, runId: string) => {
  const snap = delegationHub.list().find((d) => d.runId === runId);
  const ok = delegationHub.cancelOne(runId);
  if (ok && snap?.parentSessionId) {
    sendUi("messages:new", { sessionId: snap.parentSessionId, from: "system", to: "user", kind: "event" });
  }
  return { ok };
});

/** 自动生成会话标题（避免聊了几十轮仍停在「新对话」；优先走分层路由快速模型，离线/CLI 也有确定性兜底） */
async function autoTitleSession(sid: string, botId: string, question: string, answer: string) {
  if (sid.startsWith("group-") || sid.startsWith("b2b-") || sid.startsWith("sched-")) return;
  const sess = store.getSession(sid);
  if (!sess) return;
  const curTitle = (sess.title || "").trim();
  const isDefaultTitle = !curTitle || curTitle === "新对话" || curTitle === "新会话" || /^新对话\s*\d*$/.test(curTitle);
  if (!isDefaultTitle) return;
  const cleanQ = question.replace(/```[\s\S]*?```/g, " ").replace(/[#>*`\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleanQ) return;
  // 先立即落一个干净的确定性首句标题，保证离线/CLI 场景也不会残留「新对话」
  const fallback = cleanQ.length > 20 ? `${cleanQ.slice(0, 19)}…` : cleanQ;
  store.renameSession(sid, fallback);
  sendUi("threads:changed", { botId });
  // 计费额度严格对齐：当该 Bot 绑定本机 CLI 订阅额度（kind === "cli"）时，绝不偷扣其他第三方 API Key 精炼标题
  const botObj = store.getBot(botId);
  const botEffectiveProvider = (botObj?.providerId ? providers.get(botObj.providerId) : undefined) ?? providers.getDefault();
  if (botEffectiveProvider?.kind === "cli") return;
  // 若存在可用模型（且启用分层路由时优先走 title 快速模型），再精炼为简短标题
  const allProviders = providers.list().filter((x) => x.kind === "openai-compat");
  if (!allProviders.length) return;
  const routed = budgetGovernor.get().autoRouteFastModel
    ? budgetGovernor.routeProvider("title", allProviders, botObj?.providerId).provider
    : (providers.get(botObj?.providerId ?? "") ?? allProviders.find((x) => x.isDefault) ?? allProviders[0]);
  if (!routed || routed.kind !== "openai-compat") return;
  try {
    const r = await providers.complete(routed, {
      system: "根据首轮对话生成一个极简中文或同语种会话标题（6～16字），不要引号、不要句号、不要前缀解释，只输出标题文本。",
      user: `用户：${cleanQ.slice(0, 400)}\n助手：${answer.replace(/```[\s\S]*?```/g, "").trim().slice(0, 400)}`,
      model: routed.model,
      temperature: 0.2,
      signal: AbortSignal.timeout(12_000),
    });
    const refined = r.text.trim().replace(/^["'「『《【]+|["'」』》】。.!！?？]+$/g, "").replace(/\s+/g, " ").slice(0, 28);
    if (refined.length >= 2 && refined !== curTitle) {
      store.renameSession(sid, refined);
      sendUi("threads:changed", { botId });
    }
  } catch { /* 保留确定性标题即可 */ }
}

/** 回复结束后挂软选项 / 追问建议。优先用正文里已写清的方案列表，避免和硬卡重复 */
async function suggestFollowUps(sid: string, botId: string, question: string, answer: string) {
  if ((store.readConfig().prefs as { suggestions?: boolean } | undefined)?.suggestions === false) return;
  if (sid.startsWith("group-") || sid.startsWith("b2b-")) return;
  const reply = answer.replace(/```tool[\s\S]*?```/g, "").trim();
  if (reply.length < 12 || reply.startsWith("❌") || /（已(?:停止生成|手动停止|由新消息插话接管|由外部入站事件接管)|（请求超时已中断）/.test(reply)) return;
  const msg = store.listMessages(sid).findLast((m) => m.from === botId && m.role === "assistant");
  if (!msg?.id || (Array.isArray(msg.content) && msg.content.some((b) => b.type === "choice" || b.type === "secret" || b.type === "form"))) return;
  // runtime 层 2 已写入方案芯片：只补推 UI，不再用模型另造追问盖掉
  const existing = msg.meta?.suggestions?.filter(Boolean) ?? [];
  if (existing.length >= 2) {
    sendUi("chat:suggestions", { sessionId: sid, msgId: msg.id, suggestions: existing.slice(0, 4) });
    return;
  }
  const offer = detectChoiceOffer(reply);
  if (offer?.kind === "soft") {
    const suggestions = offer.options;
    store.updateMessage(sid, msg.id, (m) => ({ ...m, meta: { ...m.meta, suggestions } }));
    sendUi("chat:suggestions", { sessionId: sid, msgId: msg.id, suggestions });
    return;
  }
  if (offer?.kind === "hard") return; // 应已走 ui.ask；勿再挂软条干扰
  const bound = providers.get(store.getBot(botId)?.providerId ?? "");
  const effectiveBound = bound ?? providers.getDefault();
  // 计费额度严格对齐：当该 Bot 使用本机 CLI 订阅额度时，不跨界调用付费 API Key 生成追问建议
  if (effectiveBound?.kind === "cli") return;
  const isLocalP = (x?: { baseUrl?: string }) =>
    /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i.test(x?.baseUrl || "");
  const candidates = providers.list().filter((x) => x.kind === "openai-compat" && (!budgetGovernor.get().airGapMode || isLocalP(x)));
  const p =
    bound?.kind === "openai-compat" && (!budgetGovernor.get().airGapMode || isLocalP(bound))
      ? bound
      : candidates.find((x) => x.isDefault) ?? candidates[0];
  if (!p) return; // CLI-only 或飞行模式下无本地模型：不外发云端追问请求
  try {
    const r = await providers.complete(p, {
      system: "根据这轮对话，站在用户角度写 3 个最可能的下一步追问，每个不超过 22 个字，具体、不重复、不要客套。用对话的语言。只输出 JSON 字符串数组。不要复述回答里已经列过的方案选项。",
      user: `用户：${question.slice(0, 1500)}\n\n回答：${reply.slice(0, 3000)}`,
      temperature: 0.6,
    });
    const arr = JSON.parse(r.text.match(/\[[\s\S]*\]/)?.[0] ?? "[]");
    const suggestions = (Array.isArray(arr) ? arr : []).map((s) => String(s).trim()).filter(Boolean).slice(0, 3);
    if (!suggestions.length) return;
    // 仍以最新消息为准，避免异步到达时盖掉用户已点选后的新回复
    const latest = store.listMessages(sid).findLast((m) => m.from === botId && m.role === "assistant");
    if (!latest?.id || latest.id !== msg.id) return;
    if (latest.meta?.suggestions?.length) return;
    store.updateMessage(sid, msg.id, (m) => ({ ...m, meta: { ...m.meta, suggestions } }));
    sendUi("chat:suggestions", { sessionId: sid, msgId: msg.id, suggestions });
  } catch {
    // 追问建议只是锦上添花，失败不提示
  }
}

/* ================= 附件 / 工作台 / 项目 / 自定义指令 / 分享 ================= */
const attachDir = join(workspace, "attachments");
ipcMain.handle("files:ingest", (_e, paths: string[]) => ingestFiles(paths, attachDir));
ipcMain.handle("files:pickAttachments", async () => {
  const r = await dialog.showOpenDialog(mainWin!, {
    title: "添加附件",
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "支持的文件", extensions: ["png", "jpg", "jpeg", "gif", "webp", "heic", "pdf", "doc", "docx", "rtf", "odt", "xlsx", "xlsm", "csv", "tsv", "pptx", "md", "txt", "json", "yaml", "yml", "html", "xml", "js", "ts", "tsx", "jsx", "py", "swift", "go", "rs", "java", "kt", "c", "cpp", "h", "rb", "php", "sh", "sql", "log"] },
      { name: "所有文件", extensions: ["*"] },
    ],
  });
  return r.canceled ? [] : ingestFiles(r.filePaths, attachDir);
});
/** 工作台只能改 bot 工作区和附件里的文件 */
ipcMain.handle("files:save", (_e, path: string, content: string) => {
  const abs = join(path);
  if (!abs.startsWith(workspace + "/")) throw new Error("只能编辑 bot 工作区里的文件");
  writeFileSync(abs, content, "utf8");
  return { ok: true, size: Buffer.byteLength(content) };
});
const watchers = new Map<string, import("node:fs").FSWatcher>();
ipcMain.handle("files:watch", (_e, path: string, on: boolean) => {
  watchers.get(path)?.close();
  watchers.delete(path);
  if (!on || !existsSync(path)) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  watchers.set(path, watch(path, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => sendUi("files:changed", path), 150);
  }));
});

ipcMain.handle("projects:list", () => projects.list());
ipcMain.handle("projects:create", (_e, name: string, instructions?: string) => projects.create(name, instructions));
ipcMain.handle("projects:update", (_e, id: string, patch: { name?: string; instructions?: string }) => projects.update(id, patch));
ipcMain.handle("projects:remove", (_e, id: string) => {
  projects.remove(id);
  for (const s of store.listSessionsPage({ limit: 10000 }).sessions) if (s.projectId === id) store.setSessionProject(s.id, null);
});
ipcMain.handle("projects:addFiles", async (_e, id: string) => {
  const r = await dialog.showOpenDialog(mainWin!, { title: "添加项目资料", properties: ["openFile", "multiSelections"] });
  return r.canceled ? projects.get(id) : projects.addFiles(id, r.filePaths);
});
ipcMain.handle("projects:removeFile", (_e, id: string, path: string) => projects.removeFile(id, path));
ipcMain.handle("sessions:setProject", (_e, sid: string, projectId: string | null) => store.setSessionProject(sid, projectId));

const UI_CONFIG_KEYS = new Set(["instructions", "imageGen", "prefs"]);
ipcMain.handle("config:get", (_e, key: "instructions" | "imageGen" | "prefs") => {
  if (!UI_CONFIG_KEYS.has(key)) throw new Error(`不支持的配置项：${key}`);
  const v = store.readConfig()[key] as Record<string, unknown> | undefined;
  return key === "imageGen" && v ? { ...v, apiKey: v.apiKey ? "***" : "" } : v ?? null;
});
ipcMain.handle("config:set", (_e, key: "instructions" | "imageGen" | "prefs", value: Record<string, unknown>) => {
  if (!UI_CONFIG_KEYS.has(key)) throw new Error(`不支持的配置项：${key}`);
  const all = store.readConfig();
  const prev = all[key] as Record<string, unknown> | undefined;
  let next: Record<string, unknown>;
  if (key === "prefs") next = mergePrefs(prev, value || {});
  else if (key === "imageGen" && value) {
    next = { ...value, apiKey: value.apiKey === "__keep__" ? prev?.apiKey ?? "" : value.apiKey ? keyCipher.encrypt(String(value.apiKey)) : "" };
  } else next = value;
  store.writeConfig({ ...all, [key]: next });
  if (key === "prefs") {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "pet-prefs");
    for (const w of petWins.values()) if (!w.isDestroyed()) w.webContents.send("app:changed", "pet-prefs");
  }
  return key === "prefs" ? next : undefined;
});

ipcMain.handle("pet:prefs", (_e, botId?: string) => readPetPrefs(botId));
ipcMain.handle("pet:setPrefs", (_e, patch: Partial<PetPrefs>, botId?: string) => {
  const all = store.readConfig();
  const prev = (all.prefs as Record<string, unknown> | undefined) || {};
  const next = botId
    ? patchPetBotPrefs(prev, botId, patch)
    : mergePrefs(prev, { pet: patch });
  store.writeConfig({ ...all, prefs: next });
  sendUi("app:changed", "pet-prefs");
  return readPetPrefs(botId);
});
ipcMain.handle("pet:clearBotPrefs", (_e, botId: string) => {
  const all = store.readConfig();
  const prev = (all.prefs as Record<string, unknown> | undefined) || {};
  store.writeConfig({ ...all, prefs: clearPetBotPrefs(prev, botId) });
  sendUi("app:changed", "pet-prefs");
  return readPetPrefs(botId);
});
ipcMain.handle("pets:setScale", (_e, botId: string, scale: number) => {
  const win = petWins.get(botId);
  if (!win || win.isDestroyed()) return false;
  const s = scale === 0.8 || scale === 1.2 ? scale : 1;
  const nextW = s > 1 ? Math.round(PET_WIN_W * s) : PET_WIN_W;
  const nextH = s > 1 ? Math.round(PET_WIN_H + 56 * (s - 1)) : PET_WIN_H;
  const [curW, curH] = win.getSize();
  if (curW === nextW && curH === nextH) return true;
  const [cx, cy] = win.getPosition();
  // 以窗口底部中心为锚点缩放，并夹紧到当前显示器工作区内，避免桌宠脚底跳位或越界裁切
  const disp = screen.getDisplayNearestPoint({ x: cx + Math.round(curW / 2), y: cy + Math.round(curH / 2) });
  const wa = disp.workArea;
  const rawX = Math.round(cx - (nextW - curW) / 2);
  const rawY = getPetAnchor(botId) === "top" ? cy : Math.round(cy - (nextH - curH));
  const nx = Math.min(Math.max(rawX, wa.x), wa.x + wa.width - nextW);
  const maxY = getPetAnchor(botId) === "top" ? Math.max(wa.y, wa.y + wa.height - 280) : Math.max(wa.y, wa.y + wa.height - nextH);
  const ny = Math.min(Math.max(rawY, wa.y), maxY);
  programmaticMoveBots.add(botId);
  try {
    win.setBounds({ x: nx, y: ny, width: nextW, height: nextH });
  } finally {
    setTimeout(() => programmaticMoveBots.delete(botId), 50);
  }
  return true;
});
ipcMain.handle("pets:act", (_e, botId: string, action: string, holdSec?: number) => petHost.act?.(botId, action, holdSec));
ipcMain.handle("pets:fx", (_e, botId: string, phrase?: string) => petHost.fx?.(botId, { action: "play", phrase }));

/** 记忆最近一次前台外部 App，避免用户点击桌宠窗口时把活跃 App 覆盖为 Electron */
let lastExternalApp: { name: string; at: number } | null = null;
const petSnoozeTimers = new Map<string, ReturnType<typeof setTimeout>>();

async function resolveExternalActiveApp(): Promise<string | null> {
  try {
    const info = await observeFrontmostAsync();
    if (info?.name && !isSelfAppName(info.name)) {
      lastExternalApp = { name: info.name, at: Date.now() };
      return info.name;
    }
  } catch { /* ignore */ }
  if (lastExternalApp && Date.now() - lastExternalApp.at < 5 * 60_000) {
    return lastExternalApp.name;
  }
  return null;
}

async function summonPetQuickChat() {
  const appName = await resolveExternalActiveApp();
  let targetBotId: string | undefined;
  for (const [id, w] of petWins.entries()) {
    if (!w.isDestroyed() && w.isVisible()) { targetBotId = id; break; }
  }
  if (!targetBotId) {
    const enabled = store.listBots().find((b) => b.petEnabled);
    const fallback = enabled ?? store.listBots().find((b) => b.isMaster) ?? store.listBots()[0];
    if (!fallback) return;
    if (!fallback.petEnabled) {
      store.saveBot({ ...fallback, petEnabled: true });
      sendUi("app:changed", "bots");
    }
    showPetWindow(fallback.id);
    targetBotId = fallback.id;
  }
  const win = petWins.get(targetBotId);
  if (win && !win.isDestroyed()) {
    if (!win.isVisible()) win.show();
    try { win.setIgnoreMouseEvents(false); } catch { /* ignore */ }
    win.focus();
    const profile = profileActiveApp(appName);
    pushPetEvent(targetBotId, { type: "open-chat", appName: profile.appName || undefined });
  }
}

ipcMain.handle("pets:activeApp", async () => {
  const appName = await resolveExternalActiveApp();
  return profileActiveApp(appName);
});

ipcMain.handle("pets:captureScreen", async (_e, botId?: string) => {
  const appName = await resolveExternalActiveApp();
  const prevOpacities: Array<{ win: BrowserWindow; opacity: number }> = [];
  for (const w of petWins.values()) {
    if (!w.isDestroyed() && w.isVisible()) {
      prevOpacities.push({ win: w, opacity: w.getOpacity() });
      try { w.setOpacity(0); } catch { /* ignore */ }
    }
  }
  try {
    if (prevOpacities.length) await new Promise((r) => setTimeout(r, 65));
    let targetDisplayId: string | null = null;
    const ownerWin = botId ? petWins.get(botId) : null;
    if (ownerWin && !ownerWin.isDestroyed()) {
      const [x, y] = ownerWin.getPosition();
      targetDisplayId = String(screen.getDisplayNearestPoint({ x, y }).id);
    }
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 1280, height: 800 },
    });
    const picked = (targetDisplayId && sources.find((s) => String(s.display_id) === targetDisplayId)) || sources[0];
    if (!picked) {
      return { ok: false, error: "未获取到屏幕画面，请检查 macOS 屏幕录制权限。" };
    }
    const dataUrl = picked.thumbnail.toDataURL();
    if (!dataUrl || dataUrl.length < 120) {
      return { ok: false, error: "截屏为空，请在系统设置 → 隐私与安全性 → 屏幕录制中允许本应用。" };
    }
    return {
      ok: true,
      dataUrl,
      displayName: picked.name || "当前屏幕",
      appName,
      profile: profileActiveApp(appName),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    for (const item of prevOpacities) {
      if (!item.win.isDestroyed()) {
        try { item.win.setOpacity(item.opacity); } catch { /* ignore */ }
      }
    }
  }
});

ipcMain.handle("pets:readClipboard", () => {
  try {
    const rawText = clipboard.readText() || "";
    const img = clipboard.readImage();
    let imageDataUrl: string | undefined;
    let imageSize: { width: number; height: number } | undefined;
    if (img && !img.isEmpty()) {
      const sz = img.getSize();
      const resized = sz.width > 1280 ? img.resize({ width: 1280 }) : img;
      const outSz = resized.getSize();
      imageDataUrl = resized.toDataURL();
      imageSize = { width: outSz.width, height: outSz.height };
    }
    const summary = classifyClipboardText(rawText, !!imageDataUrl);
    return {
      ok: true,
      ...summary,
      text: rawText.slice(0, 6000),
      imageDataUrl,
      imageSize,
    };
  } catch (err) {
    return { ok: false, kind: "empty", label: "读取失败", preview: "", suggestedPrompt: "", charCount: 0, text: "", error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle("pets:snooze", (_e, botId?: string, minutes = 10) => {
  const mins = Math.max(1, Math.min(120, Math.round(Number(minutes) || 10)));
  const key = botId || "__all__";
  const prev = petSnoozeTimers.get(key);
  if (prev) clearTimeout(prev);
  hidePetWindow(botId);
  const timer = setTimeout(() => {
    petSnoozeTimers.delete(key);
    showPetWindow(botId);
    if (botId) {
      pushPetEvent(botId, { type: "say", title: "回来啦", text: `隐身 ${mins} 分钟结束，我回来继续陪你啦 ✨` });
    }
  }, mins * 60_000);
  timer.unref?.();
  petSnoozeTimers.set(key, timer);
  return { ok: true, minutes: mins, resumeAt: Date.now() + mins * 60_000 };
});

ipcMain.handle("pets:move", (_e, botId: string, to: string, distancePx?: number) =>
  movePetWindow(botId, to as import("../core/pet-script").PetMoveTarget, { distancePx }));

ipcMain.handle("pets:roam", (_e, botId: string, mode: "on" | "off" | "follow-cursor", durationSec?: number) =>
  setPetRoam(botId, mode, durationSec));

ipcMain.handle("pets:roamStatus", (_e, botId: string) => ({
  roaming: roamingPets.has(botId),
  following: followCursorPets.has(botId),
  fullscreenDodge: fullscreenDodgeEnabled,
}));

ipcMain.handle("pets:fullscreenDodge", (_e, enabled?: boolean) => {
  if (typeof enabled === "boolean") fullscreenDodgeEnabled = enabled;
  if (!fullscreenDodgeEnabled && fullscreenDodgedNow) {
    fullscreenDodgedNow = false;
    for (const w of petWins.values()) {
      if (!w.isDestroyed()) { try { w.setOpacity(1); } catch { /* ignore */ } }
    }
  }
  return { enabled: fullscreenDodgeEnabled };
});

ipcMain.handle("pets:captureRegion", async (_e, _botId?: string) => {
  if (process.platform !== "darwin") {
    return { ok: false, error: "当前系统暂不支持交互框选截屏，请使用整屏截图。" };
  }
  const appName = await resolveExternalActiveApp();
  const prevOpacities: Array<{ win: BrowserWindow; opacity: number }> = [];
  for (const w of petWins.values()) {
    if (!w.isDestroyed() && w.isVisible()) {
      prevOpacities.push({ win: w, opacity: w.getOpacity() });
      try { w.setOpacity(0); } catch { /* ignore */ }
    }
  }
  const tmpFile = join(tmpdir(), `harness-pet-region-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`);
  try {
    if (prevOpacities.length) await new Promise((r) => setTimeout(r, 50));
    await new Promise<void>((resolveOk, rejectErr) => {
      execFileCb("screencapture", ["-i", "-x", tmpFile], { timeout: 60_000 }, (err) => {
        if (err) rejectErr(err);
        else resolveOk();
      });
    });
    if (!existsSync(tmpFile)) {
      return { ok: false, cancelled: true };
    }
    const img = nativeImage.createFromPath(tmpFile);
    if (!img || img.isEmpty()) {
      return { ok: false, error: "框选截图为空，请检查屏幕录制权限。" };
    }
    const sz = img.getSize();
    const resized = sz.width > 1440 ? img.resize({ width: 1440 }) : img;
    const outSz = resized.getSize();
    return {
      ok: true,
      dataUrl: resized.toDataURL(),
      width: outSz.width,
      height: outSz.height,
      appName,
      profile: profileActiveApp(appName),
    };
  } catch (err) {
    if (!existsSync(tmpFile)) return { ok: false, cancelled: true };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    try { if (existsSync(tmpFile)) unlinkSync(tmpFile); } catch { /* ignore */ }
    for (const item of prevOpacities) {
      if (!item.win.isDestroyed()) {
        try { item.win.setOpacity(item.opacity); } catch { /* ignore */ }
      }
    }
  }
});
ipcMain.handle("pet:activity", (_e, botId?: string, limit?: number) =>
  listPetActivity(home, { botId: botId || undefined, limit: limit ?? 30 }));
ipcMain.handle("pet:mind", (_e, botId: string) => {
  const mind = loadPetMindFor(botId);
  return mind ? { ...mind, prompt: formatMindForPrompt(mind, { peers: listPetPeersOf(botId) }) } : null;
});
/** 设置页「立即试跑」：忽略空闲/间隔，按已开开关跑一轮陪伴或互访 */
ipcMain.handle("pet:trial", async (_e, kind?: string) => {
  const k = kind || "auto";
  if (k === "visit" || (k === "auto" && readPetPrefs().petVisit)) {
    const pets = store.listBots().filter((b) => b.petEnabled && isPetShown(b.id));
    if (pets.length >= 2) {
      const rec = await runPetVisit(pets[0].id, pets[1].id, true);
      if (rec) return { ok: true, kind: "visit", message: `${rec.fromName} → ${rec.toName}` };
    }
    if (k === "visit") return { ok: false, message: "需要至少两只可见桌宠才能互访" };
  }
  if (k === "evolve" || (k === "auto" && readPetPrefs().selfEvolve)) {
    const p = await petEvolve.tick();
    if (p) return { ok: true, kind: "evolve", message: p.title };
    if (k === "evolve") return { ok: false, message: "暂无合适进化提议（可能今天已提过或缺少聊天）" };
  }
  const id = await companion.tick({ force: true });
  if (id) {
    const b = store.getBot(id);
    return { ok: true, kind: "companion", message: `${b?.name || id} 已行动` };
  }
  return { ok: false, message: "没有可行动的宠（需上台可见，且至少开一项：搭话/做事/换装）" };
});

registerShareIpc({ appRoot: APP_ROOT, store, groups });

/* ================= 群聊（逻辑在 core/group-session，这里只做宿主桥接） ================= */
ipcMain.handle("groups:chat", async (_e, groupId: string, content: string | ContentBlock[], sessionId?: string) => {
  const sid = sessionId || `group-${groupId}`;
  if (groupSessions.isLive(sid)) {
    const joined = await groupSessions.interject(groupId, sid, content);
    return { ok: joined.ok, sessionId: sid, joined: true, turns: 0, rounds: 0, reason: joined.ok ? "插进正在进行的接力" : "这段对话没有正在进行的接力" };
  }
  const ctrl = new AbortController();
  inflight.set(sid, ctrl);
  try {
    const r = await groupSessions.chat(groupId, content, sid, groupHooks(sid, ctrl));
    if (mainWin && !mainWin.isDestroyed() && !mainWin.isFocused()) {
      const body = r.conclusion && r.conclusion.type === "conclusion" ? r.conclusion.summary : contentText(r.lastText).replace(/\s+/g, " ").slice(0, 80);
      void deliverNotification({
        title: `群聊「${r.groupName}」讨论结束 · ${r.turns} 次发言`,
        body: body || r.reasonText,
        sessionId: sid,
        onClick: () => focusMainPanel(sid),
      });
    }
    return { ok: true, sessionId: r.sessionId, turns: r.turns, rounds: r.rounds, reason: r.reason };
  } finally {
    if (inflight.get(sid) === ctrl) inflight.delete(sid);
  }
});

ipcMain.handle("groups:interject", (_e, groupId: string, sessionId: string, content: string | ContentBlock[]) =>
  groupSessions.interject(groupId, sessionId, content));
ipcMain.handle("groups:gaze", (_e, groupId: string, sessionId: string | null) => {
  if (sessionId) groupGaze.set(groupId, sessionId);
  else groupGaze.delete(groupId);
});
ipcMain.handle("groups:peek", (_e, sessionId: string) => groupSessions.peek(sessionId));
ipcMain.handle("groups:board", (_e, sessionId: string) => groupSessions.boardOf(sessionId));
ipcMain.handle("groups:boardUpdate", (_e, sessionId: string, patch: { add?: string; remove?: string; clear?: boolean }) =>
  groupSessions.updateBoard(String(sessionId || ""), patch || {}));

ipcMain.handle("groups:update", (_e, groupId: string, patch: { name?: string; members?: string[]; settings?: import("../core/group-registry").GroupSettings }) => groups.update(groupId, patch));

ipcMain.handle("groups:taskDone", (_e, sessionId: string, msgId: number, index: number, done: boolean) =>
  store.updateMessage(sessionId, msgId, (m) => ({
    ...m,
    content: Array.isArray(m.content) ? m.content.map((b) => (b.type === "conclusion" ? { ...b, tasks: b.tasks.map((t, i) => (i === index ? { ...t, done } : t)) } : b)) : m.content,
  })));

ipcMain.handle("groups:dispatch", async (_e, groupId: string, sessionId: string, msgId: number, indexes: number[]) => {
  if (groupSessions.isLive(sessionId)) return { ok: false as const, error: "这段对话还在接力，等它结束再执行分派" };
  const ctrl = new AbortController();
  inflight.set(sessionId, ctrl);
  try {
    return await groupSessions.dispatch(groupId, sessionId, msgId, indexes, groupHooks(sessionId, ctrl));
  } finally {
    if (inflight.get(sessionId) === ctrl) inflight.delete(sessionId);
  }
});

ipcMain.handle("bus:send", async (_e, fromId: string, toId: string, text: string) => {
  const from = store.getBot(fromId), to = store.getBot(toId);
  if (!from || !to) throw new Error("bot 不存在");
  return bus.send(from, to, text);
});
// G4：群组
ipcMain.handle("groups:list", (_e, botId?: string) => groups.list(botId));
ipcMain.handle("groups:create", (_e, name: string, members: string[], opts?: { settings?: import("../core/group-registry").GroupSettings; starterId?: string }) => {
  let g = groups.create(name, "user", members);
  if (opts?.settings) g = groups.update(g.id, { settings: opts.settings }) ?? g;
  const names = g.members.map((id) => store.getBot(id)?.name).filter((n): n is string => !!n);
  const welcomeSessionId = seedGroupWelcome(store, g, names, { starterId: opts?.starterId });
  return { ...g, welcomeSessionId };
});
ipcMain.handle("groups:join", (_e, groupId: string, botId: string) => groups.join(groupId, botId));
ipcMain.handle("groups:leave", (_e, groupId: string, botId: string) => groups.leave(groupId, botId));
ipcMain.handle("groups:remove", (_e, groupId: string) => {
  groupGaze.delete(groupId);
  return groups.remove(groupId);
});
ipcMain.handle("groups:broadcast", async (_e, groupId: string, fromId: string, text: string) => {
  const from = store.getBot(fromId);
  if (!from) throw new Error("发起 bot 不存在");
  return bus.broadcast(groupId, from, text);
});
let syncDlpSecretsFn: (() => void) | null = null;
// G5：授权 + 审计 + TCC
registerSecurityIpc({
  store, consent, audit, secrets, env, scheduler,
  gatewayInfo: () => gatewaySnapshot(),
  permissionEnv: () => currentPermissionEnv(),
  onBotsChanged: () => sendUi("app:changed", "bots"),
  onSecretsChanged: () => { syncDlpSecretsFn?.(); },
});
ipcMain.handle("system:tcc", () => tccStatus());

const observeIconCache = new Map<string, string>();
async function fileIconDataUrl(path?: string | null): Promise<string | undefined> {
  if (!path || !existsSync(path)) return undefined;
  const hit = observeIconCache.get(path);
  if (hit) return hit;
  try {
    const img = await app.getFileIcon(path, { size: "normal" });
    if (img.isEmpty()) return undefined;
    const url = img.resize({ width: 64, height: 64 }).toDataURL();
    if (observeIconCache.size > 80) observeIconCache.clear();
    observeIconCache.set(path, url);
    return url;
  } catch {
    return undefined;
  }
}
async function decorateIdentityIcon(id: AppIdentity): Promise<AppIdentity & { iconDataUrl?: string }> {
  const iconDataUrl = await fileIconDataUrl(id.iconPath || id.bundlePath);
  return iconDataUrl ? { ...id, iconDataUrl } : id;
}

async function decorateProcessList(procs: ProcessHit[], lim = 16): Promise<ProcessHit[]> {
  const out: ProcessHit[] = [];
  for (const p of procs.slice(0, lim)) {
    const id = await decorateIdentityIcon(p.identity);
    out.push({ ...p, identity: id, iconDataUrl: id.iconDataUrl });
  }
  return out;
}

/** 全局快照（设置页备用）；bot 侧栏用 systemWatch:status */
ipcMain.handle("systemObserve:status", async () => {
  const snap = observeSystem(home, { includeCoding: true });
  const tcc = tccStatus();
  const servers = ((store.readConfig().mcpServers as Array<{ id?: string; enabled?: boolean }> | undefined) || []);
  const computerOn = servers.some((s) => s.id === COMPUTER_MCP_ID && s.enabled !== false);
  if (snap.frontmost.identity) {
    const id = await decorateIdentityIcon(snap.frontmost.identity);
    snap.frontmost.identity = id;
    snap.frontmost.iconDataUrl = id.iconDataUrl;
  }
  snap.processes = await decorateProcessList(snap.processes, 12);
  return {
    snap,
    text: formatObserveText(snap),
    caps: {
      observe: true,
      accessibility: !!tcc.accessibility,
      screen: !!tcc.screen,
      computerUse: computerOn,
    },
    tcc,
    tools: ["sys.observe", "sys.processes", "sys.disk", "sys.activity", "sys.scan", "sys.purge", "task.create"],
    hint: "在 bot 详情里勾选要听的 App；这里只看全局权限与磁盘。",
  };
});

ipcMain.handle("systemWatch:get", (_e, botId: string) => readBotWatch(store.readConfig(), String(botId || "")));
ipcMain.handle("systemWatch:set", (_e, botId: string, patch: Partial<BotSystemWatch>) => {
  const id = String(botId || "");
  if (!id || !store.getBot(id)) throw new Error("bot 不存在");
  const all = store.readConfig();
  const prev = (all.prefs as Record<string, unknown> | undefined) || {};
  const prefs = writeBotWatch(prev, id, patch || {});
  store.writeConfig({ ...all, prefs });
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "system-watch");
  return readBotWatch(store.readConfig(), id);
});
ipcMain.handle("systemWatch:installedApps", async () => {
  const rows = listInstalledApps(100);
  const out = [];
  for (const r of rows) {
    const id = await decorateIdentityIcon(r.identity);
    out.push({ name: r.name, path: r.path, brand: r.brand, mark: r.mark, iconDataUrl: id.iconDataUrl });
  }
  return out;
});
/** bot 详情：监听名单 + 轻量状态（不刷全机进程）。短缓存，切 bot 时不重复扫 ps / 前台应用 */
const watchStatusCache = new Map<string, { at: number; pending: Promise<unknown> }>();
async function buildWatchStatus(botId: string) {
  const id = String(botId || "");
  const watch = readBotWatch(store.readConfig(), id);
  const tcc = tccStatus();
  const keys = watchKeywords(watch);
  const [front, diskAll, procs] = await Promise.all([
    observeFrontmostAsync(),
    observeDiskAsync(),
    keys.length ? observeProcessesAsync(keys) : Promise.resolve([] as ProcessHit[]),
  ]);
  if (front.identity) {
    const di = await decorateIdentityIcon(front.identity);
    front.identity = di;
    front.iconDataUrl = di.iconDataUrl;
  }
  const disk = diskAll.filter((d) => d.mount === "/" || d.mount.includes("Data") || d.mount.startsWith("/Volumes/")).slice(0, 4);
  const watchedLive = keys.length ? await decorateProcessList(procs, 20) : [];
  // 名单里的 App：有没有在跑
  const apps = [];
  for (const name of watch.apps) {
    const live = watchedLive.filter((p) => {
      const hay = `${p.identity?.label || ""} ${p.command}`.toLowerCase();
      return hay.includes(name.toLowerCase()) || (p.identity?.brand && name.toLowerCase().includes(p.identity.brand));
    });
    const sample = live[0];
    const decorated = sample?.identity ? null : await decorateIdentityIcon(resolveAppIdentity({ command: name, displayHint: name }));
    const idn = sample?.identity || decorated;
    apps.push({
      name,
      running: live.length > 0,
      cpu: live.reduce((n, p) => n + (p.cpu || 0), 0),
      rssMb: Math.round(live.reduce((n, p) => n + (p.rssKb || 0), 0) / 1024),
      identity: idn,
      iconDataUrl: sample?.iconDataUrl || decorated?.iconDataUrl,
    });
  }
  const frontName = front.identity?.label || front.name || "";
  const watchingFront = !!(frontName && watch.apps.some((a) => frontName.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase().includes(frontName.toLowerCase())));
  return {
    watch,
    front,
    disk,
    apps,
    caps: { accessibility: !!tcc.accessibility, screen: !!tcc.screen },
    summary: !watch.enabled
      ? "监听已关"
      : !watch.apps.length
        ? "未选 App"
        : `${apps.filter((a) => a.running).length}/${watch.apps.length} 在跑${watchingFront && frontName ? ` · 前台 ${frontName}` : ""}`,
  };
}
ipcMain.handle("systemWatch:status", (_e, botId: string) => {
  const id = String(botId || "");
  const hit = watchStatusCache.get(id);
  if (hit && Date.now() - hit.at < 3000) return hit.pending;
  const pending = buildWatchStatus(id).catch((err) => {
    watchStatusCache.delete(id);
    throw err;
  });
  watchStatusCache.set(id, { at: Date.now(), pending });
  return pending;
});

const PREF_PANES: Record<string, string> = {
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  camera: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
  automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
  notifications: "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
};
ipcMain.handle("system:notifyState", async () => {
  if (!notifyMuted && notifyProbePending) {
    notifyProbePending = false;
    await probeNotify(true);
  }
  return { state: notifyState, muted: notifyMuted, appLabel: notifyAppLabel() };
});
ipcMain.handle("system:notifyRecheck", async () => {
  notifyProbePending = false;
  notifyProbedThisSession = false;
  notifyMuted = false;
  store.writeConfig({ ...store.readConfig(), notifyMuted: false });
  const state = await probeNotify(true);
  return {
    state,
    muted: notifyMuted,
    appLabel: notifyAppLabel(),
    reason: state === "ok" ? "已弹出测试通知" : "Electron 与系统通知都失败了",
  };
});
ipcMain.handle("system:notifyMute", () => {
  notifyMuted = true;
  store.writeConfig({ ...store.readConfig(), notifyMuted: true });
  sendUi("notify:state", { state: notifyState, muted: true, appLabel: notifyAppLabel() });
  return { state: notifyState, muted: true, appLabel: notifyAppLabel() };
});
ipcMain.handle("system:openPrefs", (_e, pane: string) => {
  if (pane === "notifications") notifyProbePending = true; // 用户去系统设置改完回来再测
  // 辅助功能：先 prompt=true，把「当前这份」Electron 登记进 TCC（避免勾到同名另一份）
  if (pane === "accessibility" && process.platform === "darwin") {
    computerPrefsPending = true;
    try { systemPreferences.isTrustedAccessibilityClient(true); } catch { /* ignore */ }
  }
  if (pane === "screen") computerPrefsPending = true;
  return shell.openExternal(PREF_PANES[pane] ?? PREF_PANES.accessibility);
});
ipcMain.handle("system:revealElectronApp", () => {
  if (process.platform !== "darwin" || !ELECTRON_APP_PATH || !existsSync(ELECTRON_APP_PATH)) {
    return { ok: false, error: "找不到 Electron.app" };
  }
  shell.showItemInFolder(ELECTRON_APP_PATH);
  return { ok: true, path: ELECTRON_APP_PATH };
});
ipcMain.handle(
  "system:pickFile",
  async (
    _e,
    opts: {
      save?: boolean;
      defaultPath?: string;
      title?: string;
      filters?: Array<{ name: string; extensions: string[] }>;
      allFiles?: boolean;
    },
  ) => {
    const filters = opts.filters?.length
      ? opts.filters
      : opts.allFiles
      ? [{ name: "所有文件", extensions: ["*"] }]
      : [{ name: "JSON", extensions: ["json"] }];
    if (opts.save) {
      const r = await dialog.showSaveDialog(mainWin as BrowserWindow, {
        title: opts.title,
        defaultPath: opts.defaultPath,
        filters,
      });
      return r.canceled ? null : r.filePath ?? null;
    }
    const r = await dialog.showOpenDialog(mainWin as BrowserWindow, {
      title: opts.title,
      defaultPath: opts.defaultPath,
      filters,
      properties: ["openFile"],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  },
);
/** 关于页 / 更新：版本与渠道；自动更新源尚未配置时明确返回不可用 */
ipcMain.handle("system:appInfo", () => {
  const cfg = store.readConfig() as { updateChannel?: string };
  const channel = cfg.updateChannel === "beta" ? "beta" : "stable";
  return {
    version: app.getVersion(),
    channel,
    schema: SCHEMA_VERSION,
    home,
    update: { available: false, message: "点击「检查更新」实时查询 GitHub Releases 最新版本" },
  };
});
ipcMain.handle("system:checkUpdate", async () => checkGithubReleaseUpdate(app.getVersion()));
ipcMain.handle("providers:list", () => providers.list());
ipcMain.handle("providers:add", (_e, input: any) => providers.addProvider(input));
ipcMain.handle("providers:test", (_e, id: string) => providers.test(id));
ipcMain.handle("providers:testConfig", (_e, input: any) => providers.testConfig(input));
ipcMain.handle("providers:update", (_e, id: string, patch: any) => providers.update(id, patch));
ipcMain.handle("providers:delete", (_e, id: string) => providers.delete(id));
ipcMain.handle("providers:setDefault", (_e, id: string) => {
  const p = providers.get(id);
  if (!p) throw new Error("provider 不存在");
  store.saveProvider({ ...p, isDefault: true });
});
ipcMain.handle("providers:capabilities", (_e, force?: boolean) => providers.capabilities(!!force));

/* ================= Coding CLI 生态中心（15 大主流 + 自定义 CLI 配置与一键接入） ================= */
function saveCodingCliPrefs(next: CodingCliPrefs) {
  const all = store.readConfig();
  store.writeConfig({ ...all, codingCliPrefs: next });
  applyCodingCliPrefs(next);
  invalidateCodingAgentsCache();
  sendUi("app:changed", "coding-cli");
}

ipcMain.handle("codingCli:list", async (_e, force?: boolean) => {
  const items = await probeCodingAgents(force ? { force: true } : undefined);
  const linkedCliIds = providers
    .list()
    .filter((p) => p.kind === "cli" && p.cliName)
    .map((p) => String(p.cliName));
  return {
    items,
    defaultAgentCli: getCodingCliPrefs().defaultAgentCli ?? null,
    linkedCliIds,
  };
});

ipcMain.handle("codingCli:test", async (_e, id: string) => {
  return testSingleCodingAgent(String(id ?? "").trim().toLowerCase());
});

ipcMain.handle("codingCli:saveConfig", (_e, id: string, patch: CodingCliOverride & { setDefault?: boolean }) => {
  const cleanId = String(id ?? "").trim().toLowerCase();
  if (!cleanId) throw new Error("CLI ID 不能为空");
  const cur = getCodingCliPrefs();
  const overrides = { ...(cur.overrides ?? {}) };
  const prev = overrides[cleanId] ?? {};
  const nextOv: CodingCliOverride = {
    ...prev,
    ...(patch.binOverride !== undefined ? { binOverride: patch.binOverride.trim() || undefined } : {}),
    ...(patch.extraArgs !== undefined ? { extraArgs: patch.extraArgs.trim() || undefined } : {}),
    ...(patch.disabled !== undefined ? { disabled: Boolean(patch.disabled) } : {}),
    ...(patch.order !== undefined ? { order: Number(patch.order) } : {}),
  };
  if (!nextOv.binOverride && !nextOv.extraArgs && !nextOv.disabled && nextOv.order === undefined) {
    delete overrides[cleanId];
  } else {
    overrides[cleanId] = nextOv;
  }
  saveCodingCliPrefs({
    ...cur,
    overrides,
    ...(patch.setDefault !== undefined ? { defaultAgentCli: patch.setDefault ? cleanId : cur.defaultAgentCli === cleanId ? undefined : cur.defaultAgentCli } : {}),
  });
  return { ok: true };
});

ipcMain.handle("codingCli:setDefault", (_e, id: string | null) => {
  const cur = getCodingCliPrefs();
  const clean = id ? String(id).trim().toLowerCase() : undefined;
  saveCodingCliPrefs({ ...cur, defaultAgentCli: clean || undefined });
  return { ok: true, defaultAgentCli: clean || null };
});

ipcMain.handle("codingCli:addCustom", (_e, spec: CustomCodingCliSpec) => {
  const id = String(spec?.id ?? "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  const bin = String(spec?.bin ?? "").trim();
  const label = String(spec?.label ?? "").trim() || id;
  if (!id || id.length < 2) throw new Error("CLI ID 需至少 2 位字母/数字/短横线");
  if (!bin) throw new Error("可执行命令或路径不能为空");
  const cur = getCodingCliPrefs();
  const list = [...(cur.customClis ?? [])].filter((x) => x.id !== id);
  list.push({
    id,
    label,
    bin,
    vendor: spec?.vendor?.trim() || "自定义 CLI",
    tagline: spec?.tagline?.trim() || "用户自定义的本地 Coding CLI",
    argsTemplate: spec?.argsTemplate?.trim() || "{prompt}",
    chat: spec?.chat !== false,
    installCmd: spec?.installCmd?.trim() || undefined,
    docsUrl: spec?.docsUrl?.trim() || undefined,
  });
  saveCodingCliPrefs({ ...cur, customClis: list });
  return { ok: true, id };
});

ipcMain.handle("codingCli:removeCustom", (_e, id: string) => {
  const cleanId = String(id ?? "").trim().toLowerCase();
  const cur = getCodingCliPrefs();
  const list = (cur.customClis ?? []).filter((x) => x.id !== cleanId);
  const overrides = { ...(cur.overrides ?? {}) };
  delete overrides[cleanId];
  saveCodingCliPrefs({
    ...cur,
    customClis: list,
    overrides,
    defaultAgentCli: cur.defaultAgentCli === cleanId ? undefined : cur.defaultAgentCli,
  });
  return { ok: true };
});

ipcMain.handle("codingCli:linkProvider", (_e, id: string, opts?: { model?: string; baseUrl?: string; apiKey?: string; setDefault?: boolean }) => {
  const cleanId = String(id ?? "").trim().toLowerCase();
  const backend = getCodingAgent(cleanId);
  if (!backend) throw new Error(`未找到 Coding CLI：${cleanId}`);
  const existing = providers.list().find((p) => p.kind === "cli" && p.cliName === cleanId);
  if (existing) {
    const updated = providers.update(existing.id, {
      model: opts?.model?.trim() || existing.model,
      baseUrl: opts?.baseUrl?.trim() || existing.baseUrl,
      ...(opts?.apiKey?.trim() ? { apiKey: opts.apiKey.trim() } : {}),
      ...(opts?.setDefault ? { isDefault: true } : {}),
    });
    return { ok: true, provider: updated, existed: true };
  }
  const created = providers.addProvider({
    kind: "cli",
    cliName: cleanId,
    name: `${backend.label} (CLI)`,
    model: opts?.model?.trim() || undefined,
    baseUrl: opts?.baseUrl?.trim() || undefined,
    apiKey: opts?.apiKey?.trim() || undefined,
    isDefault: Boolean(opts?.setDefault),
  });
  return { ok: true, provider: created, existed: false };
});

ipcMain.handle("codingCli:pickBin", async () => {
  const r = await dialog.showOpenDialog(mainWin!, {
    title: "选择本机 Coding CLI 可执行文件",
    properties: ["openFile", "showHiddenFiles"],
  });
  return r.canceled ? null : (r.filePaths[0] ?? null);
});

ipcMain.handle("codingCli:runInTerminal", async (_e, command: string) => {
  const clean = String(command ?? "").replace(/[\r\n]/g, " ").trim();
  if (!clean || clean.length > 260) return { ok: false, error: "命令无效" };
  if (process.platform !== "darwin") {
    system.copy(clean);
    return { ok: true, copied: true };
  }
  const escaped = clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "Terminal"\nactivate\ndo script "${escaped}"\nend tell`;
  const { spawn } = await import("node:child_process");
  return new Promise<{ ok: boolean; error?: string }>((resolve) => {
    const p = spawn("osascript", ["-e", script], { stdio: "ignore" });
    p.on("error", (err) => resolve({ ok: false, error: err.message }));
    p.on("close", (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: `Terminal 唤起失败 (${code})` }));
  });
});
ipcMain.handle("system:notify", (_e, title: string, body: string) => system.notify(title, body));
ipcMain.handle("system:copy", (_e, text: string) => system.copy(text));
ipcMain.handle("system:openPath", (_e, target: string) => {
  const s = String(target ?? "").trim();
  if (/^https?:\/\//i.test(s)) return shell.openExternal(s);
  return shell.openPath(s);
});
ipcMain.handle("system:reveal", (_e, path: string) => { if (existsSync(path)) shell.showItemInFolder(path); });
const PREVIEW_MAX = 512 * 1024;
ipcMain.handle("files:preview", (_e, path: string) => {
  if (!path || !existsSync(path)) return { ok: false, error: "文件不存在" };
  let st;
  try {
    st = statSync(path);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "无法读取文件信息" };
  }
  if (st.isDirectory()) return { ok: false, isDirectory: true, error: "这是一个文件夹" };
  if (!st.isFile()) return { ok: false, error: "不支持的文件类型" };
  const size = st.size;
  const buf = Buffer.alloc(Math.min(size, PREVIEW_MAX));
  const fd = openSync(path, "r");
  try { readSync(fd, buf, 0, buf.length, 0); } finally { closeSync(fd); }
  if (buf.includes(0)) return { ok: false, binary: true, size, error: "二进制文件，无法直接按文本预览" };
  return { ok: true, text: buf.toString("utf8"), truncated: size > PREVIEW_MAX, size };
});
ipcMain.handle("system:readFile", (_e, path: string) => system.readFile(path));
ipcMain.handle("system:writeFile", (_e, path: string, content: string) => system.writeFile(path, content));
ipcMain.handle("migration:export", (_e, filePath: string, mask?: boolean) => migration.exportToFile(filePath, { maskKeys: mask }));
ipcMain.handle("migration:import", (_e, filePath: string) => { const r = migration.importFromFile(filePath); registerAll(); return r; });
ipcMain.handle("window:openSession", (_e, sessionId?: string) => {
  focusMainPanel(sessionId ?? null);
  return true;
});
ipcMain.handle("pets:list", () => store.listPets());
ipcMain.handle("pets:getLastSession", (_e, botId: string) => {
  const s = store.listSessions(botId).filter((x) => !/^(plan|sched|group|b2b)-/.test(x.id));
  return s.length ? s[s.length - 1].id : null;
});
/** 只把主窗叠加上的语音/接管告诉这只宠物，不写进 liveStatus，也不改其他宠物。 */
ipcMain.handle("pets:showStatus", (_e, botId: string, state: string) => {
  const pet = petWins.get(String(botId || ""));
  if (!pet || pet.isDestroyed()) return false;
  const next = state && isDisplayState(state) ? state : "";
  pet.webContents.send("status:changed", { botId, state: next, overlay: true, lastRunAt: Date.now() });
  return true;
});
ipcMain.handle("pets:save", (_e, p: { botId: string; x: number; y: number; visible: boolean }) => store.savePet(p));
ipcMain.handle("pets:addXp", (_e, botId: string, n: number) => grantPetXp(botId, n));
ipcMain.handle("sessions:list", (_e, botId?: string) => store.listSessions(botId));
ipcMain.handle("sessions:page", (_e, opts?: { botId?: string; archived?: boolean; offset?: number; limit?: number }) => store.listSessionsPage(opts));
ipcMain.handle("sessions:archive", (_e, sessionId: string, archived: boolean) => {
  if (archived) forgetGaze(sessionId);
  return store.archiveSession(sessionId, archived);
});
ipcMain.handle("sessions:delete", (_e, sessionId: string) => {
  forgetGaze(sessionId);
  return store.deleteSession(sessionId);
});
ipcMain.handle("sessions:get", (_e, sessionId: string) => store.getSession(sessionId));
ipcMain.handle("sessions:rename", (_e, sessionId: string, title: string) => store.renameSession(sessionId, title));
/** G12 K：本线程落盘用量合计 */
ipcMain.handle("sessions:usage", (_e, sessionId: string) => {
  const u = sumThreadUsage(store.listMessages(sessionId));
  return { ...u, tip: formatThreadUsageTip(u) };
});
/** G12 I：本线程模型解析 + 可选引擎列表（不可用标灰） */
ipcMain.handle("sessions:models", (_e, sessionId: string) => {
  const s = store.getSession(sessionId);
  const bot = s ? store.getBot(s.botId) : null;
  if (!s || !bot) return { resolved: null, options: [] as any[] };
  const resolved = resolveThreadModel({
    bot,
    session: s,
    getProvider: (id) => providers.get(id),
  });
  const options = providers.list().map((p) => {
    const usable = p.kind === "cli" || !!(p.apiKey && p.baseUrl);
    let reason = "";
    if (!usable) reason = p.kind === "cli" ? "CLI 未就绪" : "未登录或缺少接口地址";
    return { id: p.id, name: p.name, model: p.model, usable, reason };
  });
  return {
    resolved,
    botModel: { providerId: bot.providerId, model: bot.model },
    permissionMode: s.permissionMode ?? null,
    botPermissionMode: consent.botPermissionMode(bot.id),
    options,
  };
});
ipcMain.handle("threads:list", (_e, botId: string) => {
  const activeDels = delegationHub.list().filter((d) => d.toBotId === botId);
  const userThreads = store.listUserThreads(botId).map((s) => ({
    ...s,
    runState: threadGate.stateOf(s.id),
    live: threadGate.stateOf(s.id) === "running" || threadGate.stateOf(s.id) === "waiting",
  }));
  const seen = new Set(userThreads.map((t) => t.id));
  const b2bThreads = store
    .listSessionsPage({ botId, limit: 200 })
    .sessions.filter((s) => !s.archived && isB2bSession(s.id) && s.id.endsWith(`-${botId}`) && !seen.has(s.id))
    .map((s) => {
      const fromBotId = s.id.slice(4, -(botId.length + 1));
      const fromBot = fromBotId ? store.getBot(fromBotId) : null;
      const fromBotName = fromBot?.name || fromBotId || "协作成员";
      const isLiveB2b = activeDels.some((d) => d.fromBotId === fromBotId && d.toBotId === botId);
      const runState = isLiveB2b ? "running" : threadGate.stateOf(s.id);
      return {
        ...s,
        title: s.title && s.title !== "新会话" ? s.title : `协作 · 来自 ${fromBotName}`,
        isCollaboration: true,
        fromBotId,
        fromBotName,
        runState,
        live: isLiveB2b || runState === "running" || runState === "waiting",
      };
    });
  const threads = [...userThreads, ...b2bThreads].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
  return {
    threads,
    folders: store.listThreadFolders(botId),
    liveCount: threadGate.liveCount(botId) + activeDels.length,
  };
});
ipcMain.handle("threads:create", (_e, botId: string, opts?: { title?: string; folderId?: string | null }) => {
  if (!store.getBot(botId)) throw new Error("bot 不存在");
  const s = store.createUserThread(botId, opts);
  sendUi("threads:changed", { botId });
  return s;
});
/** G12 H：从某条用户消息分叉；旧会话保留，不续旧引擎/CLI */
ipcMain.handle("threads:branch", (_e, sessionId: string, rootMsgId: number, newText: string) => {
  const parent = store.getSession(sessionId);
  if (!parent) throw new Error("会话不存在");
  const msgs = store.listMessages(sessionId);
  const { before, root, index } = branchMessagesBefore(msgs, rootMsgId);
  if (index < 0 || !root) throw new Error("找不到要编辑的消息");
  const rootMsg = msgs[index]!;
  if (rootMsg.role !== "user" || rootMsg.from !== "user") throw new Error("只能从用户消息分叉");
  const text = newText.trim();
  if (!text) throw new Error("新内容不能为空");
  // H3：停掉旧会话进行中的回复 / 不恢复作废 CLI
  inflight.get(sessionId)?.abort();
  threadGate.setState(sessionId, "stopped");
  const newId = `s-${Date.now()}`;
  store.ensureSession(newId, parent.botId, branchSessionTitle(text));
  store.patchSession(newId, {
    branchOf: sessionId,
    branchRootMsgId: rootMsgId,
    userThread: true,
    folderId: parent.folderId ?? null,
    modelOverride: (parent.id.startsWith("s-opinion-") || (parent.title ?? "").includes("第二意见"))
      ? (parent.modelOverride ?? null)
      : null,
    permissionMode: parent.permissionMode ?? null,
  });
  if (parent.projectId) store.setSessionProject(newId, parent.projectId);
  for (const m of before) {
    const src = msgs.find((x) => x.id === m.id);
    if (!src) continue;
    const { id: _id, ...rest } = src;
    store.addMessage({ ...rest, sessionId: newId });
  }
  sendUi("threads:changed", { botId: parent.botId });
  return { id: newId, botId: parent.botId, text };
});

/** 从任意消息节点（用户或助手）分叉出新分支线程，保留截至该节点（含）的完整对话 */
ipcMain.handle("threads:forkFrom", (_e, sessionId: string, msgId: number) => {
  const parent = store.getSession(sessionId);
  if (!parent) throw new Error("会话不存在");
  const msgs = store.listMessages(sessionId);
  const idx = msgs.findIndex((m) => m.id === msgId);
  if (idx < 0) throw new Error("找不到要分叉的消息");
  const slice = msgs.slice(0, idx + 1);
  const anchorText = contentText(slice[idx]!.content).replace(/\s+/g, " ").trim().slice(0, 24);
  const title = `分叉 · ${anchorText || parent.title || "新分支"}`;
  const newId = `s-${Date.now()}`;
  store.ensureSession(newId, parent.botId, title);
  store.patchSession(newId, {
    branchOf: sessionId,
    branchRootMsgId: msgId,
    userThread: true,
    folderId: parent.folderId ?? null,
    modelOverride: parent.modelOverride ?? null,
    permissionMode: parent.permissionMode ?? null,
  });
  if (parent.projectId) store.setSessionProject(newId, parent.projectId);
  for (const src of slice) {
    const { id: _id, ...rest } = src;
    store.addMessage({ ...rest, sessionId: newId });
  }
  sendUi("threads:changed", { botId: parent.botId });
  return { id: newId, botId: parent.botId, title, count: slice.length };
});
ipcMain.handle("threads:patch", (_e, sessionId: string, patch: Record<string, unknown>) => {
  const s = store.patchSession(sessionId, patch as any);
  if (s) sendUi("threads:changed", { botId: s.botId });
  return s;
});
ipcMain.handle("threads:folders:create", (_e, botId: string, name: string) => {
  const f = store.createThreadFolder(botId, name);
  sendUi("threads:changed", { botId });
  return f;
});
ipcMain.handle("threads:folders:rename", (_e, id: string, name: string) => {
  const f = store.renameThreadFolder(id, name);
  if (f) sendUi("threads:changed", { botId: f.botId });
  return f;
});
ipcMain.handle("threads:folders:delete", (_e, id: string) => {
  const f = store.listThreadFolders().find((x) => x.id === id);
  store.deleteThreadFolder(id);
  if (f) sendUi("threads:changed", { botId: f.botId });
});
ipcMain.handle("inbox:list", () => collectInbox());
ipcMain.handle("inbox:markDone", (_e, id: string) => {
  inboxDone.mark(id);
  refreshInboxBadge();
  return collectInbox();
});

/** G12 P2：Composio / 配对 / 部门 / 地点 + resource 列表 */
g12p2Api = registerG12P2Ipc({
  home,
  store,
  secrets,
  threadGate,
  resources: resourceLock,
  memory,
  consent,
  inboxList: () => collectInbox(),
  consentRespond: (id, decision) => {
    const wait = pendingConsent.get(id);
    if (!wait) return { ok: false, error: "此同意已失效或不在当前进程（重启后需 bot 重新申请）" };
    const risk = pendingConsentRisk.get(id);
    if (decision !== "deny" && risk?.strong && budgetGovernor.get().requireTouchIdHighRisk) {
      audit.append({
        botId: "user",
        cap: "touchid",
        action: "pair:consentRespond",
        args: id,
        granted: false,
        ok: false,
        detail: "已开启高危操作 Touch ID 保护，拒绝远程绕过放行",
      });
      return { ok: false, error: "此高危操作受 Mac Touch ID 保护，请在本机桌面指纹确认" };
    }
    wait(decision as ConsentDecision);
    return { ok: true };
  },
  sendChat: async (botId, sessionId, text) => {
    const bot = store.getBot(botId);
    if (!bot) throw new Error("bot 不存在");
    const sess = store.getSession(sessionId);
    if (!sess || sess.botId !== botId) throw new Error("会话与 bot 不匹配");
    // 与桌面同源：走 bus.chat（非流式）；手机端随后刷新消息列表
    const res = await bus.chat(bot, text, sessionId);
    sendUi("app:changed", "messages");
    return res;
  },
  createThread: (botId, title) => {
    const bot = store.getBot(botId);
    if (!bot) throw new Error("bot 不存在");
    const s = store.createUserThread(botId, { title: title?.trim() || "手机远程对话" });
    sendUi("threads:changed", { botId });
    return { id: s.id, title: s.title };
  },
  listBoard: () => ({
    issues: issueBoard.list().map((iss) => {
      const bot = iss.assigneeBotId ? store.getBot(iss.assigneeBotId) : null;
      const lastLog = [...(iss.comments || [])].reverse().find((c) => c.kind === "run_log" || c.kind === "review" || c.kind === "comment");
      return {
        id: iss.id,
        title: iss.title,
        status: iss.status,
        priority: iss.priority,
        assigneeBotId: iss.assigneeBotId || "",
        assigneeName: bot?.name || "",
        lastSummary: lastLog ? String(lastLog.body || "").replace(/```[\s\S]*?```/g, "").trim().slice(0, 140) : (iss.description || "").slice(0, 120),
        updatedAt: iss.updatedAt,
      };
    }),
  }),
  reviewIssue: (id, decision, note) => {
    const r = issueBoard.review(String(id || ""), { decision, note });
    if (r.ok && decision === "request_changes" && r.issue.assigneeBotId) {
      const bot = store.getBot(r.issue.assigneeBotId);
      if (bot) {
        const sid = r.issue.sessionId || store.createUserThread(bot.id, { title: `${r.issue.id} 返工` }).id;
        void bus.chat(bot, `手机伴侣审阅打回（${r.issue.id} · ${r.issue.title}），请按以下意见修改：\n${note || "请完善实现"}`, sid).then(() => {
          sendUi("app:changed", "issues");
        });
      }
    }
    refreshInboxBadge();
    sendUi("app:changed", "issues");
    return r;
  },
  transcribeAudio: async (audioBase64, mime) => {
    const { transcribeAudioBuffer } = await import("../core/local-voice");
    const asr = store.readConfig().asr as { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string } | undefined;
    const buf = Buffer.from(audioBase64, "base64");
    return transcribeAudioBuffer(buf, mime || "audio/wav", asr ? { ...asr, apiKey: asr.apiKey ? openStoredKey(asr.apiKey) : "" } : { mode: "local" });
  },
  synthesizeSpeech: async (text) => {
    const { synthesizeSpeechDataUrl } = await import("../core/local-voice");
    const tts = store.readConfig().tts as
      | { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }
      | undefined;
    return synthesizeSpeechDataUrl(text, tts ? { ...tts, apiKey: tts.apiKey ? openStoredKey(tts.apiKey) : "" } : { mode: "local" });
  },
  answerChoice: (sessionId, msgId, choiceId, answer) => {
    const msg = store.updateMessage(sessionId, msgId, (m) => ({
      ...m,
      content: Array.isArray(m.content)
        ? m.content.map((b) =>
            ((b.type === "choice" || b.type === "takeover") && b.id === choiceId) ? { ...b, answer } : b,
          )
        : m.content,
    }));
    if (!msg) throw new Error("消息不存在");
    refreshInboxBadge();
    sendUi("messages:new", msg);
    return { ok: true };
  },
  markDone: (id) => {
    inboxDone.mark(id);
    refreshInboxBadge();
    return collectInbox();
  },
  mcpAdd: (input) => mcpManage.add(input),
  sendUi,
});
ipcMain.handle("messages:delete", (_e, sessionId: string, ids: number[]) => store.deleteMessages(sessionId, ids));

/** 问题卡片 / 浏览器接管卡：记下用户点了哪个选项（卡片变成已答状态） */
ipcMain.handle("messages:answer", (_e, sessionId: string, id: number, choiceId: string, answer: string) => {
  const msg = store.updateMessage(sessionId, id, (m) => ({
    ...m,
    content: Array.isArray(m.content)
      ? m.content.map((b) =>
          ((b.type === "choice" || b.type === "takeover") && b.id === choiceId) ? { ...b, answer } : b,
        )
      : m.content,
  }));
  const botId = store.getSession(sessionId)?.botId;
  if (botId && statuses.get(botId)?.state === "waiting") {
    settleBotStatus(botId, Array.isArray(msg?.content) ? msg.content : undefined, sessionId);
  }
  refreshInboxBadge();
  return msg;
});

/** G12 G：助手消息反应；👍/👎 可答 choice / 同意卡 */
ipcMain.handle("messages:react", (_e, sessionId: string, id: number, emoji: string) => {
  const msgs = store.listMessages(sessionId);
  const msg = msgs.find((m) => m.id === id);
  if (!msg) return { ok: false as const, error: "消息不存在" };
  if (msg.role !== "assistant" || msg.kind === "event") return { ok: false as const, error: "只能给助手消息加反应" };
  const prev = msg.meta?.reaction;
  const next = toggleReaction(prev, emoji);
  const choice = pendingChoice(msg.content);
  const hasPendingConsent = [...pendingConsentMeta.values()].some((c) => c.sessionId === sessionId);
  const effect = reactionEffect({
    next,
    prev,
    choice,
    hasPendingConsent: hasPendingConsent && !choice,
    alreadyDelivered: !!msg.meta?.reactionDelivered,
  });

  if (effect.kind === "cancel-queued") {
    const q = queuedReactions.get(sessionId);
    if (q?.msgId === id) queuedReactions.delete(sessionId);
  }

  let delivered = !!msg.meta?.reactionDelivered;
  let sendText: string | undefined;
  let queued = false;

  if (effect.kind === "choice") {
    store.updateMessage(sessionId, id, (m) => ({
      ...m,
      content: Array.isArray(m.content)
        ? m.content.map((b) => (b.type === "choice" && b.id === effect.choiceId ? { ...b, answer: effect.answer } : b))
        : m.content,
      meta: { ...m.meta, reaction: next, reactionDelivered: true },
    }));
    delivered = true;
    sendText = effect.sendText;
  } else if (effect.kind === "consent") {
    const hit = [...pendingConsentMeta.entries()].find(([, c]) => c.sessionId === sessionId);
    if (hit) pendingConsent.get(hit[0])?.(effect.decision);
    store.updateMessage(sessionId, id, (m) => ({
      ...m,
      meta: { ...m.meta, reaction: next, reactionDelivered: true },
    }));
    delivered = true;
  } else {
    store.updateMessage(sessionId, id, (m) => ({
      ...m,
      meta: { ...m.meta, reaction: next, ...(next ? {} : { reactionDelivered: undefined }) },
    }));
  }

  const botId = store.getSession(sessionId)?.botId;
  if (botId && statuses.get(botId)?.state === "waiting" && effect.kind === "choice") {
    const updated = store.listMessages(sessionId).find((m) => m.id === id);
    settleBotStatus(botId, Array.isArray(updated?.content) ? updated.content : undefined, sessionId);
  }

  if (sendText && botId) {
    if (inflight.has(sessionId)) {
      queuedReactions.set(sessionId, { msgId: id, botId, text: sendText, emoji: next || emoji });
      queued = true;
      sendText = undefined;
    } else {
      // 立刻交给渲染进程发成用户消息
    }
  }

  refreshInboxBadge();
  return { ok: true as const, reaction: next, sendText, queued, cancelled: effect.kind === "cancel-queued" };
});
ipcMain.handle("messages:formAnswer", (_e, sessionId: string, id: number, formId: string, answer: Record<string, string>) => {
  const msg = store.updateMessage(sessionId, id, (m) => ({
    ...m,
    content: Array.isArray(m.content) ? m.content.map((b) => (b.type === "form" && b.id === formId ? { ...b, answer } : b)) : m.content,
  }));
  const botId = store.getSession(sessionId)?.botId;
  if (botId && statuses.get(botId)?.state === "waiting") {
    settleBotStatus(botId, Array.isArray(msg?.content) ? msg.content : undefined, sessionId);
  }
  return msg;
});

registerConnectIpc({
  appRoot: APP_ROOT,
  vault,
  contacts,
  logins,
  connectors,
  gatewaySnapshot,
  applyGatewaySettings,
  copyGatewayMsgToken,
  rotateGatewayMsgToken,
});

ipcMain.handle("demo:status", (_e, botId: string) => {
  const s = demoSkills.status(botId);
  if (!s) return null;
  return {
    ...s,
    recording: true,
    stepCount: s.steps.length,
  };
});
ipcMain.handle("demo:start", (_e, botId: string, opts?: { title?: string; sessionId?: string }) => {
  if (!store.getBot(botId)) throw new Error("bot 不存在");
  const s = demoSkills.start(botId, opts);
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "demo");
  return s;
});
ipcMain.handle("demo:cancel", (_e, botId: string) => {
  const s = demoSkills.cancel(botId);
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "demo");
  return s;
});
ipcMain.handle("demo:removeStep", (_e, botId: string, index: number) => {
  const s = demoSkills.removeStep(String(botId || ""), Number(index));
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "demo");
  return s ? { ...s, recording: true, stepCount: s.steps.length } : null;
});
ipcMain.handle("demo:finish", async (_e, botId: string, opts?: {
  name?: string; description?: string; cron?: string; in?: string | number; at?: string; keep?: boolean; testNow?: boolean; webhook?: boolean; prompt?: string; taskName?: string; sessionId?: string;
}) => {
  const bot = store.getBot(botId);
  if (!bot) throw new Error("bot 不存在");
  const finished = demoSkills.finish(botId, { name: opts?.name, description: opts?.description });
  if (!finished.ok) throw new Error(finished.error);
  const { draft, session } = finished;
  let skill;
  try {
    skill = skills.save({ name: draft.name, description: draft.description, body: draft.body, owner: bot.id });
  } catch (e) {
    demoSkills.reopen(botId, session);
    throw e;
  }
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "skills");
  const link = `[${skill.name}](app:skill/${skill.key})`;
  let task = null as ReturnType<typeof scheduler.create> | null;
  const cron = opts?.cron?.trim();
  const runAt = parseRunAt({ in: opts?.in, at: opts?.at });
  const taskName = opts?.taskName || `重跑：${skill.name}`;
  const prompt = opts?.prompt || `请按技能 ${link} 的步骤执行一遍，按当前环境调整路径与参数，完成后汇报结果。`;
  const wantHook = !!opts?.webhook;
  if (cron || runAt) {
    if (runAt) {
      task = scheduler.create({
        botId: bot.id, name: taskName, prompt, cron: "* * * * *", kind: "once", alarmAt: runAt,
        runPrompt: true, notifyPet: false, deleteAfterRun: opts?.keep !== true,
        sessionId: opts?.sessionId, skillKey: skill.key, source: "demo", webhook: wantHook,
      });
    } else if (cron) {
      task = scheduler.create({
        botId: bot.id, name: taskName, prompt, cron, sessionId: opts?.sessionId,
        skillKey: skill.key, source: "demo", webhook: wantHook,
      });
    }
  }
  // 立刻试跑：不落 once 闹钟，避免与 tick 双触发；有例行则试跑例行，否则直接 onRun
  if (opts?.testNow) {
    if (task) void scheduler.runNow(task.id).catch(() => {});
    else if (scheduler.onRun) {
      void scheduler.onRun({
        id: `demo-test-${skill.key}`,
        botId: bot.id,
        name: `试跑：${skill.name}`,
        prompt,
        cron: "* * * * *",
        enabled: false,
        runCount: 0,
        createdAt: Date.now(),
        skillKey: skill.key,
        source: "demo",
        sessionId: opts?.sessionId,
      }).catch(() => {});
    }
  }
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "demo");
  return { skill, task, steps: draft.steps, webhookReady: !!task?.webhookToken };
});

/** 导出会话为 Markdown */
ipcMain.handle("sessions:export", async (_e, sessionId: string) => {
  const s = store.getSession(sessionId);
  const nameOf = (id: string) => (id === "user" ? "我" : store.getBot(id)?.name ?? id);
  const lines: string[] = [`# ${s?.title || "会话"}`, "", `导出时间：${new Date().toLocaleString("zh-CN")}`, ""];
  for (const m of store.listMessages(sessionId)) {
    const blocks: ContentBlock[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    lines.push(`### ${nameOf(m.from)} · ${new Date(m.createdAt).toLocaleString("zh-CN")}`, "");
    for (const b of blocks) {
      if (b.type === "text") lines.push(b.text.replace(/```tool[\s\S]*?```/g, "").trim());
      else if (b.type === "image") lines.push(b.path ? `![${b.alt ?? "图片"}](${pathToFileURL(b.path).toString()})` : `（图片：${b.alt ?? ""}）`);
      else if (b.type === "file") lines.push(`📎 [${b.name}](${pathToFileURL(b.path).toString()})`);
      else if (b.type === "tool_call") lines.push(`> 🛠 ${b.tool}${b.result ? `：${b.result.split("\n")[0].slice(0, 120)}` : ""}`);
      else if (b.type === "choice") lines.push(`> ❓ ${b.question}${b.mode === "confirm" ? "" : `（${b.options.join(" / ")}）`}${b.answer ? ` → ${b.answer}` : ""}`);
      else if (b.type === "secret") lines.push(`> 🔑 ${b.label}${b.saved ? "（已保存）" : ""}`);
    }
    lines.push("");
  }
  const safe = (s?.title || "会话").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
  const r = await dialog.showSaveDialog(mainWin!, { defaultPath: join(app.getPath("downloads"), `${safe}.md`), filters: [{ name: "Markdown", extensions: ["md"] }] });
  if (r.canceled || !r.filePath) return null;
  writeFileSync(r.filePath, lines.join("\n"), "utf8");
  return r.filePath;
});

/** 产出物库：bot 在所有会话里交付过的图片和文件，新的在前 */
/** 产出库：某个 bot 发出的所有图片/文件；传 groupId 时是这个群所有会话里成员发出的 */
ipcMain.handle("library:list", (_e, botId: string | null, groupId?: string) => {
  const items: (ContentBlock & { sessionId: string; createdAt: number; from: string })[] = [];
  const seen = new Set<string>();
  const sessions = [...store.listSessionsPage({ limit: 5000, botId: groupId }).sessions, ...store.listSessionsPage({ limit: 5000, archived: true, botId: groupId }).sessions]
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 300);
  for (const s of sessions) {
    for (const m of store.listMessages(s.id)) {
      if ((groupId ? m.from === "user" : m.from !== botId) || !Array.isArray(m.content)) continue;
      for (const b of m.content) {
        if (b.type !== "image" && b.type !== "file") continue;
        const key = (b as any).path ?? (b as any).url ?? `${s.id}-${m.createdAt}-${items.length}`;
        if (seen.has(key)) continue;
        if ((b as any).path && !existsSync((b as any).path)) continue;
        seen.add(key);
        items.push({ ...b, sessionId: s.id, createdAt: m.createdAt, from: m.from });
      }
    }
  }
  return items.sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);
});

/** 工作区：bot 的工作目录文件 + 最近的工具活动 + 当前状态 */
ipcMain.handle("workspace:info", (_e, botId: string) => {
  const bot = store.getBot(botId);
  const dir = bot ? runtime.workspaceOf(bot) : null;
  const files: { path: string; rel: string; size: number; mtime: number; dir: boolean }[] = [];
  const walk = (d: string, depth: number) => {
    if (files.length >= 300 || depth > 3) return;
    for (const name of readdirSync(d)) {
      if (name.startsWith(".")) continue;
      const p = join(d, name);
      const st = statSync(p);
      files.push({ path: p, rel: p.slice(dir!.length + 1), size: st.size, mtime: st.mtimeMs, dir: st.isDirectory() });
      if (st.isDirectory()) walk(p, depth + 1);
    }
  };
  if (dir) walk(dir, 0);
  const activity: { tool: string; args?: Record<string, unknown>; status?: string; result?: string; at: number; sessionId: string }[] = [];
  const sessions = store.listSessionsPage({ limit: 5000 }).sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 40);
  for (const s of sessions) {
    for (const m of store.listMessages(s.id)) {
      if (m.from !== botId || !Array.isArray(m.content)) continue;
      for (const b of m.content) if (b.type === "tool_call") activity.push({ tool: b.tool, args: b.args, status: b.status, result: b.result?.slice(0, 200), at: m.createdAt, sessionId: s.id });
    }
  }
  return {
    dir,
    files: files.sort((a, b) => b.mtime - a.mtime),
    activity: activity.sort((a, b) => b.at - a.at).slice(0, 30),
    status: statuses.get(botId) ?? null,
    secrets: secrets.list(botId),
    env: env.visibleTo(botId),
  };
});

registerVoiceIpc({ store, keyCipher, openStoredKey });
registerRealmIpc({
  home,
  store,
  providers,
  keyCipher,
  openStoredKey,
  getMainWin: () => mainWin,
  getAllWindows: () => BrowserWindow.getAllWindows(),
  botRuntime: runtime,
  memory,
  issueBoard,
  budgetGovernor,
  canvasDocs: realmCanvasDocs,
  mediaPipeAssets,
  petSkins,
});
ipcMain.handle("messages:list", (_e, sessionId: string) => store.listMessages(sessionId));
ipcMain.handle("messages:page", (_e, sessionId: string, opts?: { limit?: number; beforeId?: number }) => store.listMessagesPage(sessionId, opts));
ipcMain.handle("messages:search", (_e, opts?: { q?: string; botId?: string; from?: number; to?: number; limit?: number }) => store.searchMessages(opts));
registerKnowledgeIpc({
  store,
  memory,
  skills,
  scheduler,
  mcp,
  providers,
  executor,
  statuses,
  home,
  onMcpRemoved: (id) => {
    try { mcpOAuth.revoke(id); } catch { /* ignore */ }
  },
});
ipcMain.handle("computerUse:status", () => computerUseStatus());
ipcMain.handle("computerUse:doctor", async () => {
  if (!computerUseStatus().enabled) return computerUseStatus();
  await probeComputerDoctor();
  return computerUseStatus();
});
ipcMain.handle("computerUse:setEnabled", async (_e, on: boolean) => {
  const st = await setComputerUseEnabled(!!on, (msg) => {
    try { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("computerUse:progress", msg); } catch { /* */ }
  });
  if (on && st.needsPermission) {
    if (!st.permissions.accessibility) void shell.openExternal(PREF_PANES.accessibility);
    else if (!st.permissions.screen) void shell.openExternal(PREF_PANES.screen);
  }
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("app:changed", "mcp");
  return st;
});

let activeBoardLiveRunCount = 0;
let activePowerSaveBlockerId: number | null = null;

/** 无人值守防休眠协调器：只要有在途对话、子委派、看板任务、构建 Shell 或定时例行在跑，自动阻止 macOS App Nap / 空闲挂起；空闲后立即释放 */
function reconcilePowerSaveBlocker(forceRelease = false) {
  try {
    const shouldHold =
      !forceRelease &&
      (inflight.size > 0 ||
        delegationHub.list().length > 0 ||
        activeBoardLiveRunCount > 0 ||
        getActiveShellCount() > 0 ||
        scheduler.hasInFlight());
    if (shouldHold && (activePowerSaveBlockerId === null || !powerSaveBlocker.isStarted(activePowerSaveBlockerId))) {
      activePowerSaveBlockerId = powerSaveBlocker.start("prevent-app-suspension");
    } else if (!shouldHold && activePowerSaveBlockerId !== null) {
      if (powerSaveBlocker.isStarted(activePowerSaveBlockerId)) {
        powerSaveBlocker.stop(activePowerSaveBlockerId);
      }
      activePowerSaveBlockerId = null;
    }
  } catch {
    /* 测试或无 GUI 宿主环境安全忽略 */
  }
}

const powerGuardInterval = setInterval(() => reconcilePowerSaveBlocker(false), 4000);
powerGuardInterval.unref?.();

let forceQuitting = false;
process.on("SIGTERM", () => { forceQuitting = true; });
process.on("SIGINT", () => { forceQuitting = true; });

app.on("window-all-closed", () => {});
app.on("before-quit", (event) => {
  const activeDelegations = delegationHub.list();
  const activeRunCount = inflight.size + activeDelegations.length + activeBoardLiveRunCount;
  if (
    !forceQuitting &&
    process.env.HARNESS_FORCE_QUIT !== "1" &&
    activeRunCount > 0 &&
    mainWin &&
    !mainWin.isDestroyed()
  ) {
    event.preventDefault();
    const detailLines = [
      inflight.size > 0 ? `• 正在流式运行的对话：${inflight.size} 个` : "",
      activeDelegations.length > 0
        ? `• 后台协作子 Bot：${activeDelegations.map((d) => `@${d.toBotName}`).join("、")}`
        : "",
      activeBoardLiveRunCount > 0 ? `• 看板自动执行任务：${activeBoardLiveRunCount} 个` : "",
    ]
      .filter(Boolean)
      .join("\n");
    void dialog
      .showMessageBox(mainWin, {
        type: "warning",
        buttons: ["隐藏到后台继续跑", "仍要停止并退出", "取消"],
        defaultId: 0,
        cancelId: 2,
        title: "仍有 Bot 协作任务正在运行",
        message: "现在退出会中断正在施工的 Bot 与外部编码任务。",
        detail: `${detailLines}\n\n推荐「隐藏到后台继续跑」，可在菜单栏托盘随时切回查看进度。`,
      })
      .then(({ response }) => {
        if (response === 0) {
          if (mainWin && !mainWin.isDestroyed()) mainWin.hide();
        } else if (response === 1) {
          forceQuitting = true;
          app.quit();
        }
      });
    return;
  }
  clearInterval(powerGuardInterval);
  reconcilePowerSaveBlocker(true);
  try { globalShortcut.unregisterAll(); } catch { /* */ }
  for (const d of activeDelegations) {
    delegationHub.cancelOne(d.runId, "app_quit");
  }
  killAllActiveShells();
  codingPresence.stopAll();
  browserPresence.stopAll();
  browserHost.stopAll();
  runtime.flushInflight();
  try { store.clearStalePartialMessages(); } catch { /* */ }
});
registerBrowserCodingIpc({
  home,
  codingPresence,
  browserPresence,
  browserHost,
  getMainWin: () => mainWin,
});

let extremeRunJournal: import("../core/run-journal").DurableRunJournal | null = null;
let extremeSelfEvolve: import("../core/self-evolve-loop").SelfEvolveLoop | null = null;
const issueBoundSessions = new Map<string, string>();
const { dispatchIssue, dispatchIssueReview } = registerBoardDiscoveryIpc({
  home,
  board: issueBoard,
  store,
  providers,
  getRuntime: () => runtime,
  getRunJournal: () => extremeRunJournal,
  getSelfEvolve: () => extremeSelfEvolve,
  getTimeoutConfig: () => {
    const govCfg = budgetGovernor.get();
    return {
      idleTimeoutMs: Math.max(60, govCfg.delegationIdleTimeoutSec || 180) * 1000,
      maxTimeoutMs: Math.max(5, govCfg.delegationMaxTimeoutMin || 60) * 60_000,
    };
  },
  isBotPaused: (botId, sid) => {
    if (delegationHub.hasActiveFrom(botId)) return true;
    if (hasActiveShellForBot(botId)) return true;
    if (hasActiveCliAgentForBot(botId) || hasActiveUpstreamSdkForBot(botId)) return true;
    if (statuses.get(botId)?.state === "waiting") return true;
    for (const c of pendingConsentMeta.values()) {
      if (c.botId === botId || c.sessionId === sid) return true;
    }
    if (browserPresence.snapshot(botId)?.takeover) return true;
    const idleMs = Math.max(60, budgetGovernor.get().delegationIdleTimeoutSec || 180) * 1000;
    const liveCoding = codingPresence.groundingSnapshot(botId);
    if (
      liveCoding &&
      (liveCoding.phase === "starting" || liveCoding.phase === "busy") &&
      Date.now() - liveCoding.lastActiveAt < idleMs
    ) {
      return true;
    }
    return false;
  },
  onLiveRunCountChanged: (cnt) => {
    activeBoardLiveRunCount = cnt;
    reconcilePowerSaveBlocker(false);
  },
  listDelegations: (parentSid) => delegationHub.list(parentSid),
  getCodingSnapshot: (bId) => codingPresence.groundingSnapshot(bId) ?? codingPresence.snapshot(bId),
  isSessionRunning: (sid) => inflight.has(sid),
  inheritWorktreeTrust: (bId, repoPath, worktreePath) => {
    if (consent.isTrusted(bId) || consent.hasCliAgentPath(bId, repoPath)) {
      consent.grantCliAgentPath(bId, worktreePath);
    }
  },
  bindIssueExecutionContext: (botId, sid, creatorBotId) => {
    if (sid) {
      issueBoundSessions.set(botId, sid);
      // 仅当该 Bot 当前未占用前台流式会话时写入 activeSession，确保后台审批卡精确关联 issue 会话
      if (!activeSession.has(botId)) {
        activeSession.set(botId, sid);
      }
      if (creatorBotId && creatorBotId !== botId && !delegatedBy.has(botId)) {
        delegatedBy.set(botId, creatorBotId);
      }
    } else {
      const prevSid = issueBoundSessions.get(botId);
      issueBoundSessions.delete(botId);
      if (prevSid && activeSession.get(botId) === prevSid) {
        activeSession.delete(botId);
      }
      if (creatorBotId && delegatedBy.get(botId) === creatorBotId) {
        delegatedBy.delete(botId);
      }
    }
  },
  shouldAutoApproveIssue: (issue) => {
    // 看板默认不拦截流水线：在 Ask / Auto / Always 三种权限模式下，只要任务单未显式勾选 requireReview（需人工验收），跑完一律直接进 done 并解锁下游；
    // 若主控或负责人处于 Always（全自动信任），即便旧单标记了审阅也自动直通，确保会话绝不被看板卡住。
    if (!issue.requireReview) return true;
    if (issue.assigneeBotId && consent.botPermissionMode(issue.assigneeBotId) === "always") return true;
    if (issue.createdByBotId && consent.botPermissionMode(issue.createdByBotId) === "always") return true;
    return false;
  },
  onIssueMilestone: ({ kind, issue, botName }) => {
    if (kind === "all_children_done" && issue.originSessionId && store.getSession(issue.originSessionId)) {
      const doneSiblings = issueBoard
        .list()
        .filter((x) => x.originSessionId === issue.originSessionId && x.status === "done");
      store.addMessage({
        sessionId: issue.originSessionId,
        from: "system",
        to: "user",
        role: "assistant",
        content: `✅ 看板协同流水线已全部收口（共完成 ${doneSiblings.length} 项任务，最后交付：${issue.id} · @${botName}）`,
        kind: "event",
        createdAt: Date.now(),
      });
      sendUi("messages:new", { sessionId: issue.originSessionId, from: "system", to: "user" });
    }
  },
  setBotStatus: (botId, state, task, sid) => {
    statuses.set(botId, { botId, state, lastRunAt: Date.now(), currentTask: task, sessionId: sid });
    sendUi("status:changed", { botId, state, currentTask: task });
    refreshTray();
  },
  onIssueBlocked: ({ issueId, title, botName, sessionId, error }) => {
    if (!mainWin || mainWin.isDestroyed() || !mainWin.isFocused()) {
      attention();
      void deliverNotification({
        title: `${botName} · 看板任务阻塞`,
        body: `[${issueId}] ${title}：${error.replace(/\s+/g, " ").trim().slice(0, 90)}`,
        sessionId,
      });
    }
  },
  sendUi,
});
dispatchIssueFn = (id: string) => { void dispatchIssue(id); };
dispatchIssueReviewFn = (id: string) => { void dispatchIssueReview(id); };

const extremeCtx = registerExtremeIpc({
  home,
  distDir: DIST_DIR,
  store,
  board: issueBoard,
  memory,
  secrets,
  checkpoints,
  governor: budgetGovernor,
  dlp: dlpGuard,
  dryRunStage,
  decisions: decisionInbox,
  consent,
  notifyUser: (title, body) => {
    void notifyCheck(title, body).catch(() => {});
  },
  getRuntime: () => runtime,
  getGroupDecisions: (groupIdOrName: string) => {
    const all = groups.list();
    const g =
      all.find((x) => x.id === groupIdOrName || x.name === groupIdOrName) ??
      all.find((x) => x.name.includes(groupIdOrName) || groupIdOrName.includes(x.name));
    if (!g) return null;
    const gSid = pickGroupSession(g.id, {
      gazed: groupGaze.get(g.id),
      live: groupSessions.liveSession(g.id),
      sessions: store.listSessions().map((s) => ({ id: s.id, updatedAt: s.updatedAt })),
    });
    return { groupId: g.id, groupName: g.name, decisions: groupSessions.boardOf(gSid) };
  },
  getPipelines: () => eventPipelinesRef,
  dispatchIssue,
  getInspectorEvents: (sid) => runInspector.list(sid),
  getUsageSummary: () => usage.summary(),
  sendUi,
});
extremeRunJournal = extremeCtx.runJournal;
extremeSelfEvolve = extremeCtx.selfEvolve;
syncDlpSecretsFn = extremeCtx.syncDlpSecrets;

const { channelBridges } = registerPowerToolsIpc({
  home,
  store,
  providers,
  runtime,
  checkpoints,
  knowledgeBase,
  sessionPlans,
  getSelfEvolve: () => extremeSelfEvolve,
  getMainWin: () => mainWin,
  sendUi,
});
channelBridgesRef = channelBridges;
// 出站消息渠道桥 & 云端 LLM Prompt 全部走主链路 DLP 脱敏
channelBridges.setOutboundScrubber((text) => dlpGuard.scrub(text).text);
providers.setOutboundScrubber((text) => dlpGuard.scrub(text).text);
// 手机端渠道远程审批闭环：在 Telegram/Slack/Discord/飞书/钉钉 回复「允许/拒绝」直接放行待拍板审批
channelBridges.setRemoteConsentHandler((decision, shortId) => {
  const metas = [...pendingConsentMeta.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  if (metas.length === 0) return { ok: false, message: "当前没有待处理的审批请求" };
  const target = shortId
    ? metas.find((m) => m.id.toLowerCase().startsWith(shortId.toLowerCase()))
    : metas[0];
  if (!target) return { ok: true, message: `未找到编号为 ${shortId} 的待审批项（当前有 ${metas.length} 条待审批）` };
  const fn = pendingConsent.get(target.id);
  if (!fn) return { ok: true, message: "该审批项已处理或已过期" };
  fn(decision);
  sendUi("consent:resolved", { id: target.id, decision });
  return {
    ok: true,
    message:
      decision === "allow"
        ? `✅ 已远程批准「${target.botName}」的 ${target.capLabel}，智能体继续执行！`
        : `🛑 已远程拒绝「${target.botName}」的 ${target.capLabel}。`,
  };
});

const { pipelines: eventPipelines } = registerIntegrationsAndPipelinesIpc({
  home,
  store,
  board: issueBoard,
  secrets,
  mcp,
  allMcpServers,
  runtime,
  channelBridges,
  sendUi,
  notifyDesktop: async ({ title, body }) => { await deliverNotification({ title, body }); },
});
eventPipelinesRef = eventPipelines;

const mcpOAuth = new McpOAuthManager({
  homeDir: home,
  secrets: {
    get: (k) => secrets.get(k),
    set: (k, v, label) => secrets.set(k, v, label, { note: "MCP OAuth 2.1 访问令牌" }),
    remove: (k) => secrets.remove(k),
  },
});
mcp.setAuthTokenProvider((serverId) => mcpOAuth.getValidAccessToken(serverId));
{
  const rootDirs = new Set<string>([home, workspace]);
  for (const b of store.listBots()) {
    const dir = (b as { workspace?: string; cwd?: string }).workspace || (b as { cwd?: string }).cwd;
    if (dir) rootDirs.add(dir);
  }
  mcp.setRoots(
    [...rootDirs].map((dir) => ({
      uri: pathToFileURL(dir).href,
      name: dir === home ? "Harness Home" : dir.split("/").pop() || dir,
    })),
  );
}
mcp.setBidirectionalHandlers({
  onListChanged: () => sendUi("app:changed", "mcp"),
  onSampling: async (_serverId, req) => {
    const p = providers.getDefault();
    if (!p) throw new Error("未配置默认模型 Provider，无法响应 MCP sampling 请求");
    const userText = (req.messages ?? [])
      .map((m) => `${m.role}: ${m.content?.text ?? ""}`)
      .join("\n")
      .slice(0, 8000);
    const out = await providers.complete(p, {
      system: req.systemPrompt || "请简明准确地完成 MCP 服务端发起的辅助推理请求。",
      user: userText || "请确认",
      signal: AbortSignal.timeout(30_000),
    });
    return {
      role: "assistant",
      content: { type: "text", text: (out.text || "").slice(0, 8000) },
      model: p.model || p.name || "harness-default",
      stopReason: "endTurn",
    };
  },
});

registerPluginsIpc({
  home,
  store,
  kernel: pluginKernel,
  marketplace: pluginMarketplace,
  providers,
  skills,
  secrets,
  mcp,
  mcpOAuth,
  allMcpServers,
  governor: budgetGovernor,
  getMainWin: () => mainWin,
  sendUi,
});

registerOrgArchitectIpc({
  workspace,
  store,
  providers,
  skills,
  consent,
  groups,
  scheduler,
  pipelines: eventPipelines,
  pluginKernel,
  allMcpServers,
  governor: budgetGovernor,
  getTelemetry: () => runtime.getBotTelemetry(),
  sendUi,
});

const quickBarHost = registerQuickBarHost({
  distDir: DIST_DIR,
  workspace,
  store,
  getMainWin: () => mainWin,
  openMainPanel: () => openMainPanelFromShell(),
  sendUi,
});
const { toggleQuickBar, startClipboardWatcher } = quickBarHost;

ipcMain.on("theme:set", (e, rawMode: unknown) => {
  const mode = rawMode === "dark" || rawMode === "light" ? rawMode : "auto";
  try {
    nativeTheme.themeSource = mode === "auto" ? "system" : mode;
    const isDark = mode === "dark" || (mode === "auto" && nativeTheme.shouldUseDarkColors);
    if (mainWin && !mainWin.isDestroyed()) mainWin.setBackgroundColor(isDark ? "#0e1015" : "#ffffff");
  } catch { /* ignore */ }
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || w.webContents === e.sender) continue;
    w.webContents.send("theme:changed", mode);
  }
});
