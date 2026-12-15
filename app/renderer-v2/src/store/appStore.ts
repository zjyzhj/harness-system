import { create } from "zustand";
import { createFileArtifact } from "../lib/canvasArtifacts";
import { getBridge, formatError } from "../lib/bridge";
import { applyStreamBlockToDraft, createEmptyStreamDraft, type StreamDraft } from "../lib/streamDraft";
import type { StreamBlock } from "@shared/ipc-contract";

export type { StreamDraft };
export { applyStreamBlockToDraft, createEmptyStreamDraft };

export type SpaceId = "mission" | "inbox" | "board" | "chat" | "realm" | "automation" | "assets" | "capabilities" | "settings";
export type StageTab = "diffs" | "browser" | "terminal" | "artifact" | "timeline" | "plugins";
export type ThemeMode = "auto" | "light" | "dark";
export type PaletteId = "default" | "titanium" | "aurora" | "forest" | "midnight";
export type DensityMode = "comfortable" | "standard" | "compact";
export type HoloViewMode = "org" | "constellation" | "studio" | "fleet";

// rAF 高频流式合帧缓冲：100 tok/s 爆发时每帧最多触发一次状态合并，且严格保留 text/thinking 到达顺序
const rafPending = new Map<
  string,
  { botId: string; chunks: Array<{ type: "text" | "thinking"; text: string; ms?: number }> }
>();
let rafHandle: number | null = null;
// 记录正在由本渲染进程发起 sendStream 的单聊会话，防止 400ms 崩溃保护草稿（meta.partial）或 status:idle 抢先清掉流式气泡
const activeSendSessions = new Set<string>();
// 去重：同一条已完成助手回复（或短时间内同会话重复刷新事件）只计 1 次未读
const recentUnreadMark = new Map<string, number>();

export interface UnreadSessionEntry {
  count: number;
  botId?: string;
  groupId?: string;
}
// 防止快速连续点击切换智能体或会话时，先发后至的旧 IPC 响应反向覆盖最新选中态
let selectBotSeq = 0;
let selectSessionSeq = 0;
let notifyBlockedWarnedThisSession = false;

export interface NotifyStatusSnapshot {
  state: "unknown" | "ok" | "blocked";
  reason?: string;
  muted?: boolean;
  appLabel?: string;
}

export interface MissionDispatchItem {
  botId: string;
  sessionId: string;
  status: "running" | "done" | "error";
  preview?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface MissionDispatchBatch {
  id: string;
  prompt: string;
  items: MissionDispatchItem[];
}

export interface IssueCardItem {
  id: string;
  title: string;
  description: string;
  status: "backlog" | "todo" | "in_progress" | "in_review" | "done" | "blocked";
  priority: "urgent" | "high" | "medium" | "low";
  assigneeBotId?: string;
  reviewerBotId?: string;
  createdByBotId?: string;
  originSessionId?: string;
  requireReview?: boolean;
  parentId?: string;
  blockedBy: string[];
  repoPath?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  sessionId?: string;
  labels: string[];
  comments: Array<{ id: string; authorId: string; authorName: string; kind: string; body: string; createdAt: number }>;
  createdAt: number;
  updatedAt: number;
}

export interface IssueLiveRunItem {
  issueId: string;
  botId: string;
  sessionId: string;
  startedAt: number;
  lastEventAt: number;
  currentTool?: string;
  stepCount: number;
  preview?: string;
}

export interface GroupItem {
  id: string;
  name: string;
  members: string[];
  admin?: string;
  settings?: {
    goal?: string;
    mode?: "relay" | "parallel" | "debate";
    relay?: boolean;
    maxTurns?: number;
    moderator?: string;
    heldBotIds?: string[];
  };
}

export interface BotItem {
  id: string;
  name: string;
  role: string;
  persona: string;
  systemPrompt?: string;
  providerId?: string;
  model?: string;
  reasoning?: "auto" | "always" | "off";
  agentCwd?: string;
  agentCli?: string;
  agentResume?: "auto" | "always" | "once";
  isMaster?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  section?: string;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  computer?: "off" | "host" | "desktop-local" | "desktop-cloud";
  readOnlyBoundary?: boolean;
  order?: number;
  disabledSkills?: string[];
  disabledPlugins?: string[];
  disabledMcpServers?: string[];
  avatar?: { shape: string; color: string };
  avatarPath?: string;
  petEnabled?: boolean;
  skinId?: string;
  prevSkinId?: string;
  untrustedTemplate?: boolean;
}

export interface GroupProgressState {
  sessionId: string;
  groupId: string;
  state: string;
  turn?: number;
  max?: number;
  total?: number;
  speaker?: string;
  next?: string[];
  round?: number;
  reason?: string;
}

export interface ThreadItem {
  id: string;
  title: string;
  updatedAt: number;
  folderId?: string | null;
  runState: string;
  live: boolean;
  isCollaboration?: boolean;
  fromBotId?: string;
  fromBotName?: string;
}

export interface ChatMsg {
  id?: number;
  sessionId: string;
  from: string;
  to: string;
  role: "user" | "assistant" | "system";
  kind?: string;
  content: string | any[];
  createdAt: number;
  meta?: Record<string, any>;
}

export interface ConsentPrompt {
  id: string;
  botId: string;
  botName?: string;
  sessionId?: string;
  cap: string;
  capLabel?: string;
  description: string;
  requiresStrongConsent?: boolean;
  onceOnly?: boolean;
  rememberPath?: string;
  suggestAllowRule?: string;
  reasons?: string[];
}

export interface CheckpointItem {
  id: string;
  path: string;
  tool?: string;
  botId?: string;
  sessionId?: string;
  existed: boolean;
  added: number;
  removed: number;
  diffLines: string[];
  truncated?: boolean;
  createdAt?: number;
  undone?: boolean;
}

export interface ArtifactItem {
  id?: string;
  title: string;
  language: string;
  code: string;
  filePath?: string;
  imageSrc?: string;
  textPath?: string;
  size?: number;
  source?: string;
}

export interface B2bRelayEntry {
  botId: string;
  text: string;
  tools: string[];
  thinkingLen?: number;
  thinkingPreview?: string;
  currentTool?: string;
  updatedAt: number;
}

export interface BrowserSnapshot {
  botId: string;
  open?: boolean;
  url?: string;
  title?: string;
  loading?: boolean;
  takeover?: boolean;
  takeoverReason?: string;
  lastAction?: string;
}

export interface PlanState {
  title?: string;
  steps: Array<{ title: string; status: string }>;
}

export interface ToastItem {
  id: string;
  title: string;
  detail?: string;
  tone: "info" | "success" | "warn" | "error";
  action?: { label: string; onClick: () => void };
}

interface AppState {
  ready: boolean;
  bridgeAvailable: boolean;
  space: SpaceId;
  hubSection: string;
  theme: ThemeMode;
  palette: PaletteId;
  density: DensityMode;
  holoViewMode: HoloViewMode;
  zenMode: boolean;
  warRoomMode: boolean;
  soundEnabled: boolean;
  sidebarOpen: boolean;
  dark: boolean;
  cmdOpen: boolean;
  shortcutsOpen: boolean;
  editingBotId: string | null;
  orgArchitectOpen: boolean;
  orgArchitectSeed: { scenario: string; autoGenerate?: boolean; nonce: number } | null;
  toasts: ToastItem[];
  errorBanner: string | null;

  // Live Stage（右侧实时舞台）
  stageOpen: boolean;
  stageTab: StageTab;
  stageWidth: number;
  activeArtifact: ArtifactItem | null;
  activePluginPanel: { pluginId: string; panelId: string } | null;
  checkpoints: CheckpointItem[];
  browserState: BrowserSnapshot | null;

  // 核心实体
  bots: BotItem[];
  groups: GroupItem[];
  issues: IssueCardItem[];
  liveIssueRuns: Record<string, IssueLiveRunItem>;
  activeBotId: string | null;
  activeGroupId: string | null;
  threads: ThreadItem[];
  activeSessionId: string | null;
  messages: ChatMsg[];
  loadingMessages: boolean;
  streaming: Record<string, StreamDraft>;
  unreadSessions: Record<string, UnreadSessionEntry>;
  groupProgress: Record<string, GroupProgressState>;
  b2bRelays: Record<string, Record<string, B2bRelayEntry>>;
  botStatuses: Record<string, { state: string; currentTask?: string; lastRunAt?: number }>;
  consents: ConsentPrompt[];
  planBySession: Record<string, PlanState>;
  queuedBySession: Record<
    string,
    Array<{
      id: string;
      text: string;
      createdAt: number;
      botId?: string | null;
      groupId?: string | null;
      attachments?: Array<{
        type: "image" | "file";
        path?: string;
        name?: string;
        dataUrl?: string;
        size?: number;
        textPath?: string;
        chars?: number;
        error?: string;
      }>;
    }>
  >;
  inbox: { needs: any[]; info: any[]; done: any[] };
  notifyStatus: NotifyStatusSnapshot | null;
  missionDispatch: MissionDispatchBatch | null;
  demoStatus: {
    recording: boolean;
    id?: string;
    title?: string;
    startedAt?: number;
    stepCount: number;
    steps: Array<{ tool: string; resultSummary: string; ok: boolean; at: number }>;
  } | null;
  contextStats: { ratio?: number; liveTokens?: number; summaryTokens?: number; budgetTokens?: number; totalMessages?: number; canCompact?: boolean } | null;

  init: () => Promise<void>;
  setSpace: (space: SpaceId, section?: string) => void;
  markSessionRead: (sessionId: string) => void;
  setTheme: (mode: ThemeMode) => void;
  setPalette: (palette: PaletteId) => void;
  setDensity: (density: DensityMode) => void;
  setHoloViewMode: (mode: HoloViewMode) => void;
  setZenMode: (on: boolean) => void;
  setWarRoomMode: (on: boolean) => void;
  setSoundEnabled: (on: boolean) => void;
  moveBotToSection: (botId: string, section: string | null) => Promise<void>;
  renameSection: (from: string, to: string) => Promise<void>;
  deleteSection: (name: string) => Promise<void>;
  setSidebarOpen: (open: boolean) => void;
  setCmdOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setEditingBotId: (botId: string | null) => void;
  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
  clearError: () => void;

  openStage: (tab: StageTab) => void;
  closeStage: () => void;
  setStageWidth: (w: number) => void;
  setActiveArtifact: (artifact: ArtifactItem | null) => void;
  openFileInCanvas: (file: { path: string; name?: string; textPath?: string; size?: number }) => void;
  setActivePluginPanel: (target: { pluginId: string; panelId: string } | null) => void;
  refreshCheckpoints: (sessionId?: string) => Promise<void>;
  refreshInbox: () => Promise<void>;
  refreshNotifyStatus: () => Promise<void>;
  refreshDemoStatus: (botId?: string) => Promise<void>;
  refreshIssues: () => Promise<void>;
  refreshGroups: () => Promise<void>;

  refreshBots: () => Promise<void>;
  selectBot: (botId: string) => Promise<void>;
  selectGroup: (groupId: string) => Promise<void>;
  createBot: (prompt: string) => Promise<BotItem | null>;
  deleteBot: (botId: string) => Promise<boolean>;
  createGroup: (name: string, members: string[], goal?: string) => Promise<void>;
  refreshThreads: (botId?: string) => Promise<void>;
  renameThread: (sessionId: string, title: string) => Promise<void>;
  deleteThread: (sessionId: string) => Promise<void>;
  selectSession: (sessionId: string) => Promise<void>;
  refreshActiveMessages: (sessionId: string, opts?: { clearStreaming?: boolean; clearBotId?: string }) => Promise<void>;
  deleteMessage: (sessionId: string, msgId: number) => Promise<boolean>;
  newThread: () => Promise<void>;
  sendMessage: (
    text: string,
    opts?: {
      think?: boolean;
      targetSessionId?: string;
      targetBotId?: string | null;
      targetGroupId?: string | null;
      attachments?: Array<{
        type: "image" | "file";
        path?: string;
        name?: string;
        dataUrl?: string;
        size?: number;
        textPath?: string;
        chars?: number;
        error?: string;
      }>;
    },
  ) => Promise<void>;
  dispatchMissionCommand: (botIds: string[], text: string) => Promise<Array<{ botId: string; sessionId: string }>>;
  clearMissionDispatch: () => void;
  steerActiveSession: (
    text: string,
    opts?: { target?: "auto" | "master" | "children" | string },
  ) => Promise<{
    ok: boolean;
    queued?: number;
    mode?: "status_snapshot" | "steered_children" | "steered_master" | "steered_both";
    deliveredTo?: string[];
    message?: string;
    error?: string;
  }>;
  cancelStream: (sessionId?: string, opts?: { cascade?: boolean }) => Promise<void>;
  enqueuePrompt: (
    sessionId: string,
    text: string,
    attachments?: Array<{
      type: "image" | "file";
      path?: string;
      name?: string;
      dataUrl?: string;
      size?: number;
      textPath?: string;
      chars?: number;
      error?: string;
    }>,
    meta?: { botId?: string | null; groupId?: string | null },
  ) => void;
  removeQueuedPrompt: (sessionId: string, id: string) => void;
  shiftQueuedPrompt: (sessionId: string) => {
    id: string;
    text: string;
    createdAt: number;
    botId?: string | null;
    groupId?: string | null;
    attachments?: Array<{
      type: "image" | "file";
      path?: string;
      name?: string;
      dataUrl?: string;
      size?: number;
      textPath?: string;
      chars?: number;
      error?: string;
    }>;
  } | null;
  drainQueuedPrompt: (sessionId: string) => Promise<boolean>;
  compactActiveSession: () => Promise<string>;
  respondConsent: (id: string, decision: string) => Promise<void>;
  undoCheckpoint: (id: string, opts?: { force?: boolean }) => Promise<{ ok: boolean; conflict?: boolean; error?: string; action?: string; path?: string }>;
  redoCheckpoint: (id: string, opts?: { force?: boolean }) => Promise<{ ok: boolean; conflict?: boolean; error?: string; action?: string; path?: string }>;
  revertHunk: (id: string, hunkIndex: number, opts?: { force?: boolean }) => Promise<{ ok: boolean; conflict?: boolean; error?: string }>;
  undoAllSessionCheckpoints: (opts?: { force?: boolean }) => Promise<{ ok: boolean; count: number; hasConflict?: boolean }>;
  handleStreamChunk: (chunk: StreamBlock & { sessionId?: string; botId?: string }) => void;
  openOrgArchitect: (opts?: { scenario?: string; autoGenerate?: boolean }) => void;
  closeOrgArchitect: () => void;
}

function applyThemeClass(mode: ThemeMode): boolean {
  const prefersDark = typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const dark = mode === "dark" || (mode === "auto" && prefersDark);
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", dark);
  }
  return dark;
}

const DEFAULT_SECTION: Record<Exclude<SpaceId, "chat" | "mission" | "inbox" | "board" | "realm">, string> = {
  automation: "pipelines",
  assets: "kb",
  capabilities: "integrations",
  settings: "models",
};

/** 从消息内容自动提取可预览的 Artifact（HTML / SVG / 长代码块） */
export function extractLatestArtifact(messages: ChatMsg[]): ArtifactItem | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.role !== "assistant") continue;
    const rawText = Array.isArray(m.content)
      ? m.content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n")
      : String(m.content ?? "");
    const re = /```(html|svg|mermaid|json|csv|tsx|jsx|ts|js|python|css)\s*\n([\s\S]*?)```/gi;
    let match: RegExpExecArray | null;
    let best: ArtifactItem | null = null;
    while ((match = re.exec(rawText)) !== null) {
      const lang = (match[1] || "text").toLowerCase();
      const code = (match[2] || "").trim();
      if (["html", "svg", "mermaid", "json", "csv"].includes(lang) || code.split("\n").length >= 8) {
        best = {
          title:
            lang === "html"
              ? "HTML 实时预览"
              : lang === "svg"
              ? "SVG 矢量预览"
              : lang === "mermaid"
              ? "Mermaid 架构图"
              : lang === "json"
              ? "JSON 结构树"
              : lang === "csv"
              ? "CSV 数据表"
              : `代码产物 (${lang.toUpperCase()})`,
          language: lang,
          code,
        };
      }
    }
    if (best) return best;
  }
  return null;
}

let appStoreInitPromise: Promise<void> | null = null;
let inboxRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let inboxRefreshInflight: Promise<void> | null = null;
/** 防重复消费同一个会话的待执行队列 */
const drainingQueueSessions = new Set<string>();
/** 记录用户手动点击停止的会话，避免刚停掉就意外自动放出排队消息 */
const manuallyCancelledSessions = new Set<string>();

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  bridgeAvailable: !!getBridge(),
  space: "mission",
  hubSection: "models",
  theme: (() => {
    if (typeof localStorage === "undefined") return "dark" as ThemeMode;
    // v5.5 空间黑曜全息升级：首次进入默认启用最具视觉张力的曜石空间玻璃主题（用户仍可随时一键切换浅色/跟随系统）
    if (!localStorage.getItem("harness_v55_holo_theme_boot")) {
      try {
        localStorage.setItem("harness_v55_holo_theme_boot", "1");
        localStorage.setItem("harness_theme", "dark");
      } catch { /* ignore */ }
      return "dark" as ThemeMode;
    }
    return ((localStorage.getItem("harness_theme") as ThemeMode) || "dark");
  })(),
  palette: (typeof localStorage !== "undefined" ? (localStorage.getItem("harness_palette") as PaletteId) : null) || "default",
  density: (typeof localStorage !== "undefined" ? (localStorage.getItem("harness_density") as DensityMode) : null) || "standard",
  holoViewMode: (typeof localStorage !== "undefined" ? (localStorage.getItem("harness_holo_view") as HoloViewMode) : null) || "org",
  zenMode: typeof localStorage !== "undefined" ? localStorage.getItem("harness_zen_mode") === "1" : false,
  warRoomMode: false,
  soundEnabled: typeof localStorage !== "undefined" ? localStorage.getItem("harness_sound") !== "0" : true,
  sidebarOpen: typeof window !== "undefined" ? window.innerWidth >= 920 : true,
  dark: false,
  cmdOpen: false,
  shortcutsOpen: false,
  editingBotId: null,
  orgArchitectOpen: false,
  orgArchitectSeed: null,
  toasts: [],
  errorBanner: null,

  stageOpen: false,
  stageTab: "diffs",
  stageWidth: (typeof localStorage !== "undefined" ? Math.min(760, Math.max(360, Number(localStorage.getItem("harness_stage_w")) || 460)) : 460),
  activeArtifact: null,
  activePluginPanel: null,
  checkpoints: [],
  browserState: null,

  bots: [],
  groups: [],
  issues: [],
  liveIssueRuns: {},
  activeBotId: null,
  activeGroupId: null,
  threads: [],
  activeSessionId: null,
  messages: [],
  loadingMessages: false,
  streaming: {},
  unreadSessions: {},
  groupProgress: {},
  b2bRelays: {},
  botStatuses: {},
  consents: [],
  planBySession: {},
  queuedBySession: {},
  inbox: { needs: [], info: [], done: [] },
  notifyStatus: null,
  missionDispatch: null,
  demoStatus: null,
  contextStats: null,

  init: async () => {
    const dark = applyThemeClass(get().theme);
    const pal = get().palette;
    const den = get().density;
    if (typeof document !== "undefined") {
      if (pal === "default") document.documentElement.removeAttribute("data-palette");
      else document.documentElement.setAttribute("data-palette", pal);
      document.documentElement.setAttribute("data-density", den);
    }
    set({ dark });

    const api = getBridge();
    if (!api) {
      set({ ready: true, bridgeAvailable: false });
      return;
    }

    // 防止 React.StrictMode 双重挂载重复注册 IPC 监听器导致流式增量翻倍与音效重放
    if (appStoreInitPromise) return appStoreInitPromise;
    appStoreInitPromise = (async () => {
      api.onChatStream?.((chunk) => get().handleStreamChunk(chunk as any));
    api.onGroupProgress?.((ev: GroupProgressState) => {
      if (!ev?.sessionId) return;
      set((s) => {
        if (ev.state === "done" || ev.state === "idle" || ev.state === "stopped") {
          const next = { ...s.groupProgress };
          delete next[ev.sessionId];
          return { groupProgress: next };
        }
        return { groupProgress: { ...s.groupProgress, [ev.sessionId]: ev } };
      });
    });
    api.onB2bStream?.((ev) => {
      const sid = ev.parentSessionId;
      if (!sid || !ev.botId) return;
      set((s) => {
        const sess = { ...(s.b2bRelays[sid] ?? {}) };
        const prev = sess[ev.botId] ?? { botId: ev.botId, text: "", tools: [], updatedAt: Date.now() };
        const next: B2bRelayEntry = { ...prev, tools: [...prev.tools], updatedAt: Date.now() };
        if (ev.block.type === "text" && ev.block.text) {
          next.text += ev.block.text;
        } else if (ev.block.type === "thinking" && ev.block.text) {
          const piece = String(ev.block.text);
          next.thinkingLen = (prev.thinkingLen ?? 0) + piece.length;
          next.thinkingPreview = `${prev.thinkingPreview ?? ""}${piece}`.slice(-400);
        } else if (ev.block.type === "tool_call" && ev.block.tool) {
          if (!next.tools.includes(ev.block.tool)) next.tools.push(ev.block.tool);
          next.currentTool = ev.block.status === "running" ? ev.block.tool : undefined;
        }
        sess[ev.botId] = next;
        return { b2bRelays: { ...s.b2bRelays, [sid]: sess } };
      });
    });
    api.onStatus?.((st) => {
      set((s) => {
        const prev = s.botStatuses[st.botId];
        const incomingLastRunAt = typeof (st as any).lastRunAt === "number" ? (st as any).lastRunAt : undefined;
        const nextStatuses = {
          ...s.botStatuses,
          [st.botId]: {
            state: st.state,
            currentTask: st.currentTask,
            lastRunAt: incomingLastRunAt ?? (st.state === "running" ? Date.now() : prev?.lastRunAt),
          },
        };
        // 若某个后台运行的智能体已回到 idle/error，清理其残留流式草稿；
        // 但正在由 sendMessage 管理的会话交由其 finally 原子切换，避免出现空白闪烁
        if (st.state === "idle" || st.state === "error") {
          let changed = false;
          const nextStreaming = { ...s.streaming };
          for (const [sid, draft] of Object.entries(nextStreaming)) {
            if (draft.botId === st.botId && !activeSendSessions.has(sid)) {
              rafPending.delete(sid);
              delete nextStreaming[sid];
              changed = true;
            }
          }
          // 同时清理尚在 rAF 队列中未提交的残留块，防止下一帧复活僵尸流式气泡
          for (const [entrySid, pendingBuf] of rafPending.entries()) {
            if (pendingBuf.botId === st.botId && !activeSendSessions.has(entrySid)) {
              rafPending.delete(entrySid);
            }
          }
          if (changed) return { botStatuses: nextStatuses, streaming: nextStreaming };
        }
        return { botStatuses: nextStatuses };
      });
    });
    api.onNewMessage?.((ev: any) => {
      const sid = ev?.sessionId as string | undefined;
      const isPartial = Boolean(ev?.meta?.partial);
      const isActiveSend = !!sid && activeSendSessions.has(sid);

      // 后端每 400ms 落盘的崩溃保护草稿（meta.partial === true）：
      // 若当前会话正在流式输出，必须忽略它，绝不能删除 streaming 或把半成品刷进列表造成跳变与双份气泡！
      if (isPartial && sid && (isActiveSend || get().streaming[sid])) {
        return;
      }

      const isSystemEvent = ev?.from === "system" || ev?.kind === "event";

      // 正在由本页 sendMessage 管理的单聊会话：普通助手草稿由其 finally 一次性原子替换避免闪动；
      // 但系统级委派留痕事件（协作委派 sent -> replied/failed/cancelled）必须实时同步刷新列表，且不清除主会话流式气泡！
      if (isActiveSend) {
        if (isSystemEvent && sid && sid === get().activeSessionId) {
          void get().refreshActiveMessages(sid, { clearStreaming: false });
        }
        return;
      }

      const { activeSessionId, activeBotId, space, groups, bots } = get();
      const viewingThisSession = space === "chat" && !!sid && sid === activeSessionId;
      const isAssistantReply =
        !isPartial &&
        !isSystemEvent &&
        ev?.role !== "user" &&
        Boolean(ev?.from) &&
        ev.from !== "user";

      if (sid && isAssistantReply && !viewingThisSession) {
        const dedupeKey = ev?.id != null ? `id:${sid}:${ev.id}` : `sig:${sid}:${ev.from}`;
        const now = Date.now();
        const prevAt = recentUnreadMark.get(dedupeKey) ?? 0;
        if (now - prevAt > 1500) {
          recentUnreadMark.set(dedupeKey, now);
          if (recentUnreadMark.size > 200) {
            const firstKey = recentUnreadMark.keys().next().value;
            if (firstKey) recentUnreadMark.delete(firstKey);
          }
          const isGroupSess = sid.startsWith("group-");
          const matchedGroup = isGroupSess
            ? groups
                .filter((g) => sid === `group-${g.id}` || sid.startsWith(`group-${g.id}-`))
                .sort((a, b) => b.id.length - a.id.length)[0]
            : undefined;
          const groupId = matchedGroup ? matchedGroup.id : isGroupSess ? sid.slice("group-".length) : undefined;
          let botId: string | undefined;
          if (!isGroupSess) {
            if (bots.some((b) => b.id === ev.from)) botId = String(ev.from);
            else if (sid.startsWith("b2b-")) {
              const matchedBot = bots.find((b) => sid.endsWith(`-${b.id}`));
              if (matchedBot) botId = matchedBot.id;
            }
          }
          if (botId || groupId) {
            set((s) => {
              const prev = s.unreadSessions[sid];
              return {
                unreadSessions: {
                  ...s.unreadSessions,
                  [sid]: {
                    count: (prev?.count ?? 0) + 1,
                    botId: botId ?? prev?.botId,
                    groupId: groupId ?? prev?.groupId,
                  },
                },
              };
            });
          }
        }
      }

      if (sid && sid === activeSessionId) {
        // 先拉取落盘消息再原子移除对应流式草稿（系统事件消息不清除 Bot 的活跃流式草稿）
        void get().refreshActiveMessages(sid, {
          clearStreaming: !isPartial && !isSystemEvent && !!ev?.from && ev.from !== "user",
          clearBotId: ev?.from,
        });
      } else if (sid && !isPartial && ev?.from && ev.from !== "user") {
        rafPending.delete(sid);
        set((s) => {
          const cur = s.streaming[sid];
          if (!cur) return s;
          if (!cur.botId || cur.botId === ev.from) {
            const next = { ...s.streaming };
            delete next[sid];
            return { streaming: next };
          }
          return s;
        });
      }
      if (activeBotId) void get().refreshThreads(activeBotId);
      void get().refreshInbox();
    });
    api.onThreadsChanged?.((ev: { botId?: string }) => {
      const { activeBotId } = get();
      if (!ev?.botId || ev.botId === activeBotId) void get().refreshThreads(activeBotId ?? undefined);
    });
    api.onInboxChanged?.(() => { void get().refreshInbox(); });
    api.onAppChanged?.((what?: string) => {
      if (what === "checkpoints") {
        void get().refreshCheckpoints();
        return;
      }
      void get().refreshBots();
      void get().refreshGroups();
      void get().refreshDemoStatus();
    });
    api.onIssuesChanged?.(() => {
      void get().refreshIssues();
    });
    api.onIssuesLive?.((list: IssueLiveRunItem[]) => {
      const map: Record<string, IssueLiveRunItem> = {};
      if (Array.isArray(list)) {
        for (const r of list) if (r?.issueId) map[r.issueId] = r;
      }
      set({ liveIssueRuns: map });
    });
    api.onPlanState?.((ev: { sessionId?: string; title?: string; steps?: Array<{ title: string; status: string }> }) => {
      if (!ev?.sessionId) return;
      set((s) => ({
        planBySession: {
          ...s.planBySession,
          [ev.sessionId!]: { title: ev.title, steps: ev.steps ?? [] },
        },
      }));
    });
    api.onBrowserState?.((st: BrowserSnapshot & { phase?: string }) => {
      const curBot = get().activeBotId;
      if (!st) return;
      const isOpen = st.open !== undefined ? Boolean(st.open) : Boolean(st.phase && st.phase !== "closed");
      const normalized: BrowserSnapshot = { ...st, open: isOpen };
      if (!curBot || st.botId === curBot) {
        set({ browserState: normalized });
        // 当 Bot 打开浏览器或请求人工接管时，自动打开右侧活体浏览器舞台
        if (isOpen && (normalized.takeover || !get().stageOpen)) {
          set({ stageOpen: true, stageTab: "browser" });
        }
      }
    });
    api.onConsentRequest?.((req: ConsentPrompt) => {
      set((s) => ({ consents: [...s.consents.filter((c) => c.id !== req.id), req] }));
      void get().refreshInbox();
    });
    api.onConsentResolved?.((ev: { id: string }) => {
      set((s) => ({ consents: s.consents.filter((c) => c.id !== ev.id) }));
      void get().refreshInbox();
    });
    api.onOpenSession?.((sid) => {
      if (sid) {
        set({ space: "chat", warRoomMode: false });
        void get().selectSession(sid);
      }
    });
    api.onInboxOpenNeeds?.(() => {
      set({ space: "inbox" });
      void get().refreshInbox();
    });
    api.onNotifyState?.((st: NotifyStatusSnapshot) => {
      if (!st) return;
      set({ notifyStatus: st });
      if (st.state === "blocked" && !st.muted && !notifyBlockedWarnedThisSession) {
        notifyBlockedWarnedThisSession = true;
        get().pushToast({
          tone: "warn",
          title: "系统通知权限被拦截",
          detail: `窗口在后台时无法弹出提醒（设置中查找「${st.appLabel || "harness-bot"}」）`,
          action: {
            label: "去开启",
            onClick: () => get().setSpace("settings", "general"),
          },
        });
      }
    });
    api.onNotifyChip?.((ev: { title?: string; body?: string; sessionId?: string | null }) => {
      if (!ev) return;
      const targetSid = ev.sessionId;
      get().pushToast({
        tone: "info",
        title: ev.title || "新通知",
        detail: ev.body ? String(ev.body).slice(0, 120) : undefined,
        ...(targetSid
          ? {
              action: {
                label: "查看对话",
                onClick: () => {
                  set({ space: "chat" });
                  void get().selectSession(targetSid);
                },
              },
            }
          : {}),
      });
    });
    api.onSuggestions?.((ev: { sessionId?: string; msgId?: number; suggestions?: string[] }) => {
      if (!ev?.sessionId || !ev?.msgId || !Array.isArray(ev.suggestions) || ev.suggestions.length === 0) return;
      if (get().activeSessionId !== ev.sessionId) return;
      set((s) => ({
        messages: s.messages.map((m) =>
          m.id === ev.msgId ? { ...m, meta: { ...m.meta, suggestions: ev.suggestions } } : m,
        ),
      }));
    });
    api.onOpenAbout?.(() => set({ space: "settings", hubSection: "about" }));
    api.onPluginOpenPanel?.((ev: { pluginId: string; panelId: string }) => {
      if (ev?.pluginId && ev?.panelId) {
        const botId = get().activeBotId;
        if (botId) void getBridge()?.browser.show(botId, false);
        set({ space: "chat", stageOpen: true, stageTab: "plugins", activePluginPanel: ev });
      }
    });
    api.onOpenOrgArchitect?.((ev: { scenario?: string }) => {
      const scenario = String(ev?.scenario || "").trim();
      get().openOrgArchitect({ scenario, autoGenerate: Boolean(scenario) });
    });
    api.onThemeChanged?.((mode: string) => {
      if (mode === "auto" || mode === "light" || mode === "dark") {
        set({ theme: mode, dark: applyThemeClass(mode) });
      }
    });
    api.onImportLink?.((raw: string) => {
      if (!raw) return;
      void (async () => {
        try {
          const parsed = await api.bots?.parseTemplate?.(raw);
          if (!parsed?.ok && !parsed?.template && !parsed) return;
          const tpl = (parsed as any)?.template ?? parsed;
          const imported = await api.bots?.importTemplate?.(tpl);
          if (imported) {
            await get().refreshBots();
            get().pushToast({ tone: "success", title: `已导入智能体「${(imported as any).name || "新智能体"}」` });
          }
        } catch (e) {
          get().pushToast({ tone: "error", title: "导入智能体失败", detail: formatError(e) });
        }
      })();
    });

    await Promise.all([
      get().refreshBots(),
      get().refreshGroups(),
      get().refreshIssues(),
      get().refreshInbox(),
      get().refreshNotifyStatus(),
    ]);
    const bots = get().bots;
    const initial = bots.find((b) => b.isMaster) ?? bots[0];
    if (initial) {
      set({ activeBotId: initial.id });
      await get().refreshThreads(initial.id);
      const firstThread = get().threads[0];
      if (firstThread) {
        await get().selectSession(firstThread.id);
      }
      await get().refreshDemoStatus(initial.id);
    }
    set({ ready: true, bridgeAvailable: true });
    })();
    return appStoreInitPromise;
  },

  setSpace: (space, section) => {
    const prevBot = get().activeBotId;
    // 离开对话舞台时立即隐藏原生 WebContentsView，避免原生浏览器悬浮遮挡 Hub/总控台
    if (space !== "chat" && prevBot) {
      void getBridge()?.browser.show(prevBot, false);
    }
    if (space === "chat" || space === "mission" || space === "inbox" || space === "board" || space === "realm") {
      set((s) => {
        if (space === "chat" && s.activeSessionId && s.unreadSessions[s.activeSessionId]) {
          const nextUnread = { ...s.unreadSessions };
          delete nextUnread[s.activeSessionId];
          return { space, unreadSessions: nextUnread };
        }
        return { space };
      });
      if (space === "mission" || space === "inbox") void get().refreshInbox();
      if (space === "board" || space === "inbox") void get().refreshIssues();
    } else if (space === "capabilities" && section === "cli") {
      set({ space: "settings", hubSection: "cli" });
    } else {
      set({ space, hubSection: section || DEFAULT_SECTION[space] });
    }
  },

  markSessionRead: (sessionId) => {
    if (!sessionId) return;
    set((s) => {
      if (!s.unreadSessions[sessionId]) return s;
      const nextUnread = { ...s.unreadSessions };
      delete nextUnread[sessionId];
      return { unreadSessions: nextUnread };
    });
  },

  setTheme: (mode) => {
    try { localStorage.setItem("harness_theme", mode); } catch { /* ignore */ }
    const dark = applyThemeClass(mode);
    getBridge()?.theme?.set(mode);
    set({ theme: mode, dark });
  },

  setPalette: (palette) => {
    try { localStorage.setItem("harness_palette", palette); } catch { /* ignore */ }
    if (typeof document !== "undefined") {
      if (palette === "default") document.documentElement.removeAttribute("data-palette");
      else document.documentElement.setAttribute("data-palette", palette);
    }
    set({ palette });
  },

  setDensity: (density) => {
    try { localStorage.setItem("harness_density", density); } catch { /* ignore */ }
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-density", density);
    }
    set({ density });
  },

  setHoloViewMode: (mode) => {
    try { localStorage.setItem("harness_holo_view", mode); } catch { /* ignore */ }
    set({ holoViewMode: mode });
  },

  setZenMode: (on) => {
    try { localStorage.setItem("harness_zen_mode", on ? "1" : "0"); } catch { /* ignore */ }
    set({ zenMode: on });
    if (on && get().space !== "chat") {
      set({ space: "chat", warRoomMode: false });
    }
  },

  setWarRoomMode: (on) => {
    set({ warRoomMode: on });
    if (on) set({ space: "mission", zenMode: false });
  },

  setSoundEnabled: (on) => {
    try { localStorage.setItem("harness_sound", on ? "1" : "0"); } catch { /* ignore */ }
    set({ soundEnabled: on });
  },

  moveBotToSection: async (botId, section) => {
    const api = getBridge();
    if (!api) return;
    const clean = section?.trim() || null;
    set((s) => ({
      bots: s.bots.map((b) => (b.id === botId ? { ...b, section: clean || undefined } : b)),
    }));
    try {
      await api.bots.update(botId, { section: clean });
      await get().refreshBots();
    } catch (e) {
      get().pushToast({ tone: "error", title: "调整部门失败", detail: formatError(e) });
      await get().refreshBots();
    }
  },

  renameSection: async (from, to) => {
    const api = getBridge();
    const next = to.trim();
    if (!api || !from.trim() || !next || from.trim() === next) return;
    try {
      await api.sections?.rename?.(from.trim(), next);
      await get().refreshBots();
      get().pushToast({ tone: "success", title: `已将部门重命名为「${next}」` });
    } catch (e) {
      get().pushToast({ tone: "error", title: "重命名部门失败", detail: formatError(e) });
    }
  },

  deleteSection: async (name) => {
    const api = getBridge();
    if (!api || !name.trim()) return;
    try {
      await api.sections?.remove?.(name.trim());
      await get().refreshBots();
      get().pushToast({ tone: "info", title: `已解散部门「${name}」`, detail: "成员已保留在未分组中" });
    } catch (e) {
      get().pushToast({ tone: "error", title: "解散部门失败", detail: formatError(e) });
    }
  },

  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  setCmdOpen: (open) => {
    const botId = get().activeBotId;
    if (open && botId) void getBridge()?.browser.show(botId, false);
    set({ cmdOpen: open });
  },

  setShortcutsOpen: (open) => {
    const botId = get().activeBotId;
    if (open && botId) void getBridge()?.browser.show(botId, false);
    set({ shortcutsOpen: open });
  },

  setEditingBotId: (botId) => {
    const curBot = get().activeBotId;
    if (botId && curBot) void getBridge()?.browser.show(curBot, false);
    set({ editingBotId: botId });
  },

  openOrgArchitect: (opts) => {
    const curBot = get().activeBotId;
    if (curBot) void getBridge()?.browser.show(curBot, false);
    const scenario = String(opts?.scenario ?? "").trim();
    set({
      orgArchitectOpen: true,
      orgArchitectSeed: scenario
        ? { scenario, autoGenerate: opts?.autoGenerate ?? true, nonce: Date.now() }
        : opts?.autoGenerate !== undefined
          ? { scenario: "", autoGenerate: opts.autoGenerate, nonce: Date.now() }
          : get().orgArchitectSeed,
    });
  },

  closeOrgArchitect: () => {
    set({ orgArchitectOpen: false });
  },

  pushToast: (toast) => {
    const id = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, toast.action ? 6000 : 3800);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  clearError: () => set({ errorBanner: null }),

  openStage: (tab) => {
    const botId = get().activeBotId;
    if (tab !== "browser" && botId) void getBridge()?.browser.show(botId, false);
    set({ stageOpen: true, stageTab: tab });
    if (tab === "diffs") void get().refreshCheckpoints();
  },

  closeStage: () => {
    const botId = get().activeBotId;
    if (botId) void getBridge()?.browser.show(botId, false);
    set({ stageOpen: false });
  },

  setStageWidth: (w) => {
    const maxW = typeof window !== "undefined" ? Math.max(520, Math.min(1100, Math.round(window.innerWidth * 0.72))) : 960;
    const clamped = Math.round(Math.min(maxW, Math.max(360, w)));
    try { localStorage.setItem("harness_stage_w", String(clamped)); } catch { /* ignore */ }
    set({ stageWidth: clamped });
  },

  setActivePluginPanel: (target) => {
    const botId = get().activeBotId;
    if (botId) void getBridge()?.browser.show(botId, false);
    set({ activePluginPanel: target, ...(target ? { stageOpen: true, stageTab: "plugins" as StageTab } : {}) });
  },

  setActiveArtifact: (artifact) => {
    const botId = get().activeBotId;
    if (artifact && botId) void getBridge()?.browser.show(botId, false);
    set({ activeArtifact: artifact, ...(artifact ? { stageOpen: true, stageTab: "artifact" as const } : {}) });
  },

  openFileInCanvas: (file) => {
    if (!file?.path || !String(file.path).trim()) return;
    const art = createFileArtifact({
      path: file.path,
      name: file.name,
      textPath: file.textPath,
      size: file.size,
    });
    get().setActiveArtifact({
      id: art.id,
      title: art.title,
      language: art.language,
      code: art.code,
      filePath: art.filePath,
      imageSrc: art.imageSrc,
      textPath: art.textPath,
      size: art.size,
      source: art.source,
    });
  },

  refreshCheckpoints: async (sessionId) => {
    const api = getBridge();
    const sid = sessionId ?? get().activeSessionId;
    if (!api) return;
    try {
      const list = (await api.checkpoints.list(sid ?? undefined)) as CheckpointItem[];
      set({ checkpoints: list ?? [] });
    } catch { /* ignore */ }
  },

  refreshInbox: async () => {
    const api = getBridge();
    if (!api) return;
    if (inboxRefreshInflight) return inboxRefreshInflight;
    // 合并 180ms 内的并发收件箱刷新（如 @everyone 触发多路授权请求时避免连续扫 SQLite 卡住主进程）
    if (inboxRefreshTimer) return;
    inboxRefreshTimer = setTimeout(() => {
      inboxRefreshTimer = null;
      inboxRefreshInflight = (async () => {
        try {
          const res = await api.inbox.list();
          if (res) set({ inbox: res });
        } catch { /* ignore */ }
        finally {
          inboxRefreshInflight = null;
        }
      })();
    }, 150);
  },

  refreshNotifyStatus: async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const res = (await api.system.notifyState()) as NotifyStatusSnapshot | null;
      if (res) {
        set({ notifyStatus: res });
        if (res.state === "blocked" && !res.muted && !notifyBlockedWarnedThisSession) {
          notifyBlockedWarnedThisSession = true;
          get().pushToast({
            tone: "warn",
            title: "系统通知权限被拦截",
            detail: `窗口在后台时无法弹出提醒（设置中查找「${res.appLabel || "harness-bot"}」）`,
            action: {
              label: "去开启",
              onClick: () => get().setSpace("settings", "general"),
            },
          });
        }
      }
    } catch { /* ignore */ }
  },

  refreshDemoStatus: async (botId) => {
    const api = getBridge();
    const id = botId ?? get().activeBotId;
    if (!api || !id) return;
    try {
      const st = (await api.demo.status(id)) as any;
      if (!st) {
        set({ demoStatus: null });
        return;
      }
      const steps = Array.isArray(st.steps) ? st.steps : [];
      set({
        demoStatus: {
          recording: st.recording !== false,
          id: st.id,
          title: st.title,
          startedAt: st.startedAt,
          stepCount: typeof st.stepCount === "number" ? st.stepCount : steps.length,
          steps,
        },
      });
    } catch { /* ignore */ }
  },

  refreshIssues: async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const [list, liveList] = await Promise.all([
        api.issues.list() as Promise<IssueCardItem[]>,
        api.issues.liveRuns().catch(() => []) as Promise<IssueLiveRunItem[]>,
      ]);
      const liveMap: Record<string, IssueLiveRunItem> = {};
      for (const r of liveList ?? []) if (r?.issueId) liveMap[r.issueId] = r;
      set({ issues: list ?? [], liveIssueRuns: liveMap });
    } catch { /* ignore */ }
  },

  refreshGroups: async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const list = (await api.groups.list()) as GroupItem[];
      set({ groups: list ?? [] });
    } catch { /* ignore */ }
  },

  refreshBots: async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const list = (await api.bots.list()) as BotItem[];
      const sorted = [...list]
        .filter((b) => !b.hidden)
        .sort((a, b) => Number(!!b.isMaster) - Number(!!a.isMaster) || Number(!!b.pinned) - Number(!!a.pinned));
      set({ bots: sorted });
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  selectBot: async (botId) => {
    const reqSeq = ++selectBotSeq;
    const prevBot = get().activeBotId;
    if (prevBot && prevBot !== botId) void getBridge()?.browser.show(prevBot, false);
    set({ activeBotId: botId, activeGroupId: null, space: "chat", warRoomMode: false });
    await Promise.all([
      get().refreshThreads(botId),
      get().refreshDemoStatus(botId),
      getBridge()?.browser.state(botId).then((st) => {
        if (selectBotSeq === reqSeq && get().activeBotId === botId) {
          set({ browserState: st ?? null });
        }
      }).catch(() => {}),
    ]);
    if (selectBotSeq !== reqSeq || get().activeBotId !== botId) return;
    const threads = get().threads;
    if (threads.length > 0) {
      const unreadMap = get().unreadSessions;
      const target =
        threads.find((t) => t.live) ??
        threads.find((t) => (unreadMap[t.id]?.count ?? 0) > 0) ??
        threads[0]!;
      await get().selectSession(target.id);
    } else {
      await get().newThread();
    }
  },

  selectGroup: async (groupId) => {
    selectBotSeq++;
    const prevBot = get().activeBotId;
    if (prevBot) void getBridge()?.browser.show(prevBot, false);
    const prefix = `group-${groupId}`;
    set({ activeGroupId: groupId, space: "chat", warRoomMode: false });
    const api = getBridge();
    let groupThreads: ThreadItem[] = [];
    if (api?.sessions?.list) {
      try {
        const all = (await api.sessions.list()) as Array<{ id: string; title?: string; updatedAt?: number }>;
        groupThreads = (all ?? [])
          .filter((s) => s.id === prefix || s.id.startsWith(`${prefix}-`))
          .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
          .map((s) => ({
            id: s.id,
            title: s.title || (s.id === prefix ? "主议题频道" : "新话题"),
            updatedAt: s.updatedAt ?? Date.now(),
            runState: get().groupProgress[s.id] ? "running" : "idle",
            live: !!get().groupProgress[s.id],
          }));
      } catch { /* ignore */ }
    }
    if (groupThreads.length === 0) {
      groupThreads = [{ id: prefix, title: "主议题频道", updatedAt: Date.now(), runState: "idle", live: false }];
    }
    set({ threads: groupThreads });
    await get().selectSession(groupThreads[0]!.id);
  },

  createGroup: async (name, members, goal) => {
    const api = getBridge();
    if (!api || !name.trim() || members.length < 2) return;
    try {
      const g = (await api.groups.create(name.trim(), members, { settings: { goal, relay: true, maxTurns: 6 } })) as GroupItem;
      await get().refreshGroups();
      if (g?.id) await get().selectGroup(g.id);
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  createBot: async (prompt) => {
    const api = getBridge();
    if (!api || !prompt.trim()) return null;
    try {
      const created = (await api.bots.create(prompt.trim())) as BotItem;
      await get().refreshBots();
      return created;
    } catch (e) {
      set({ errorBanner: formatError(e) });
      return null;
    }
  },

  deleteBot: async (botId) => {
    const api = getBridge();
    if (!api || !botId) return false;
    try {
      await api.bots.remove(botId);
      await get().refreshBots();
      if (get().activeBotId === botId) {
        const nextBot = get().bots[0];
        if (nextBot) await get().selectBot(nextBot.id);
        else set({ activeBotId: null, activeSessionId: null, threads: [], messages: [] });
      }
      if (get().editingBotId === botId) set({ editingBotId: null });
      set((s) => {
        let changed = false;
        const nextUnread: Record<string, UnreadSessionEntry> = {};
        for (const [sid, entry] of Object.entries(s.unreadSessions)) {
          if (entry.botId === botId) {
            changed = true;
            continue;
          }
          nextUnread[sid] = entry;
        }
        return changed ? { unreadSessions: nextUnread } : s;
      });
      return true;
    } catch (e) {
      set({ errorBanner: formatError(e) });
      return false;
    }
  },

  refreshThreads: async (botId) => {
    const api = getBridge();
    const id = botId ?? get().activeBotId;
    if (!api || !id) return;
    try {
      const res = await api.threads.list(id);
      if (get().activeBotId === id && !get().activeGroupId) {
        set({ threads: res?.threads ?? [] });
      }
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  renameThread: async (sessionId, title) => {
    const api = getBridge();
    const clean = title.trim();
    if (!api || !sessionId || !clean) return;
    try {
      await api.sessions.rename(sessionId, clean);
      if (get().activeGroupId) {
        set((s) => ({
          threads: s.threads.map((t) => (t.id === sessionId ? { ...t, title: clean } : t)),
        }));
      } else {
        await get().refreshThreads();
      }
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  deleteThread: async (sessionId) => {
    const api = getBridge();
    if (!api || !sessionId) return;
    try {
      await api.sessions.remove(sessionId);
      get().markSessionRead(sessionId);
      if (get().activeGroupId) {
        set((s) => ({ threads: s.threads.filter((t) => t.id !== sessionId) }));
      } else {
        await get().refreshThreads();
      }
      if (get().activeSessionId === sessionId) {
        const first = get().threads[0];
        if (first) await get().selectSession(first.id);
        else set({ activeSessionId: null, messages: [] });
      }
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  refreshActiveMessages: async (sessionId, opts) => {
    const api = getBridge();
    if (!api || get().activeSessionId !== sessionId) return;
    try {
      const [msgs, stats, cps] = await Promise.all([
        api.messages.list(sessionId) as Promise<ChatMsg[]>,
        api.sessions.contextStats(sessionId).catch(() => null),
        api.checkpoints.list(sessionId).catch(() => []) as Promise<CheckpointItem[]>,
      ]);
      if (get().activeSessionId === sessionId) {
        const artifact = extractLatestArtifact(msgs ?? []);
        if (opts?.clearStreaming) rafPending.delete(sessionId);
        set((s) => {
          let nextStreaming = s.streaming;
          const curDraft = s.streaming[sessionId];
          const lastMsg = (msgs ?? [])[(msgs ?? []).length - 1];
          // 防御性清理：若该会话不在前端主动流式中，且最后一条非 partial 回复已落盘且时间不早于草稿起点，自动回收僵尸草稿
          const looksAlreadyFinished =
            !!curDraft &&
            !activeSendSessions.has(sessionId) &&
            !!lastMsg &&
            lastMsg.role === "assistant" &&
            !lastMsg.meta?.partial &&
            lastMsg.createdAt >= curDraft.startedAt - 2000 &&
            (!curDraft.botId || lastMsg.from === curDraft.botId) &&
            (s.botStatuses[curDraft.botId]?.state ?? "idle") !== "running";
          if ((opts?.clearStreaming || looksAlreadyFinished) && curDraft) {
            if (!opts?.clearBotId || !curDraft.botId || curDraft.botId === opts.clearBotId || looksAlreadyFinished) {
              rafPending.delete(sessionId);
              nextStreaming = { ...s.streaming };
              delete nextStreaming[sessionId];
            }
          }
          return {
            messages: msgs ?? [],
            contextStats: stats,
            checkpoints: cps ?? [],
            activeArtifact: s.activeArtifact ?? artifact,
            ...(nextStreaming !== s.streaming ? { streaming: nextStreaming } : {}),
          };
        });
      }
    } catch { /* ignore */ }
  },

  deleteMessage: async (sessionId, msgId) => {
    const api = getBridge();
    if (!api || !sessionId || !msgId) return false;
    try {
      await api.messages.remove(sessionId, [msgId]);
      if (get().activeSessionId === sessionId) {
        set((s) => ({ messages: s.messages.filter((m) => m.id !== msgId) }));
        const stats = await api.sessions.contextStats(sessionId).catch(() => null);
        if (get().activeSessionId === sessionId && stats) set({ contextStats: stats });
      }
      get().pushToast({ tone: "info", title: "已删除该条消息" });
      return true;
    } catch (e) {
      get().pushToast({ tone: "error", title: "删除消息失败", detail: formatError(e) });
      return false;
    }
  },

  selectSession: async (sessionId) => {
    const api = getBridge();
    if (!api) return;
    const reqSeq = ++selectSessionSeq;
    const isSameSession = get().activeSessionId === sessionId && get().messages.length > 0;
    set((s) => {
      const hasUnread = !!s.unreadSessions[sessionId];
      const nextUnread = hasUnread ? { ...s.unreadSessions } : s.unreadSessions;
      if (hasUnread) delete nextUnread[sessionId];
      return {
        activeSessionId: sessionId,
        ...(isSameSession ? {} : { loadingMessages: true }),
        ...(hasUnread ? { unreadSessions: nextUnread } : {}),
      };
    });
    try {
      const [msgs, stats, cps, plan, sessInfo] = await Promise.all([
        api.messages.list(sessionId) as Promise<ChatMsg[]>,
        api.sessions.contextStats(sessionId).catch(() => null),
        api.checkpoints.list(sessionId).catch(() => []) as Promise<CheckpointItem[]>,
        api.plan.get(sessionId).catch(() => null) as Promise<PlanState | null>,
        api.sessions.get(sessionId).catch(() => null) as Promise<{ botId?: string } | null>,
      ]);
      if (selectSessionSeq === reqSeq && get().activeSessionId === sessionId) {
        const artifact = extractLatestArtifact(msgs ?? []);
        const isGroupSess = sessionId.startsWith("group-");
        const matchedGroup = isGroupSess
          ? get()
              .groups.filter((g) => sessionId === `group-${g.id}` || sessionId.startsWith(`group-${g.id}-`))
              .sort((a, b) => b.id.length - a.id.length)[0]
          : undefined;
        const groupId = matchedGroup ? matchedGroup.id : isGroupSess ? sessionId.slice("group-".length) : null;
        const needSwitchGroup = isGroupSess && !!groupId && groupId !== get().activeGroupId;
        const ownerBotId = !isGroupSess && sessInfo?.botId ? sessInfo.botId : null;
        const needSwitchBot = !isGroupSess && (!!ownerBotId && (ownerBotId !== get().activeBotId || !!get().activeGroupId));
        if (needSwitchGroup && get().activeBotId) {
          void getBridge()?.browser.show(get().activeBotId!, false);
        }
        set((s) => ({
          ...(needSwitchGroup ? { activeGroupId: groupId, threads: [] } : {}),
          ...(needSwitchBot ? { activeBotId: ownerBotId, activeGroupId: null } : {}),
          messages: msgs ?? [],
          contextStats: stats,
          checkpoints: cps ?? [],
          activeArtifact: isSameSession ? (s.activeArtifact ?? artifact) : artifact,
          planBySession: plan ? { ...s.planBySession, [sessionId]: plan } : s.planBySession,
          loadingMessages: false,
        }));
        if (needSwitchBot && ownerBotId) {
          void get().refreshThreads(ownerBotId);
        }
      }
    } catch (e) {
      if (selectSessionSeq === reqSeq) {
        set({ loadingMessages: false, errorBanner: formatError(e) });
      }
    }
  },

  newThread: async () => {
    const api = getBridge();
    const activeGroupId = get().activeGroupId;
    if (activeGroupId) {
      const sid = `group-${activeGroupId}-${Date.now().toString(36)}`;
      const nextItem: ThreadItem = {
        id: sid,
        title: `新议题 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
        updatedAt: Date.now(),
        runState: "idle",
        live: false,
      };
      set((s) => ({ threads: [nextItem, ...s.threads], activeSessionId: sid, messages: [] }));
      return;
    }
    const botId = get().activeBotId;
    if (!api || !botId) return;
    try {
      const s = (await api.threads.create(botId)) as { id: string };
      await get().refreshThreads(botId);
      if (s?.id) await get().selectSession(s.id);
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  sendMessage: async (text, opts) => {
    const api = getBridge();
    const stateNow = get();
    const targetGroupId = opts?.targetGroupId !== undefined ? opts.targetGroupId : (opts?.targetSessionId ? null : stateNow.activeGroupId);
    const targetBotId = opts?.targetBotId !== undefined ? opts.targetBotId : (opts?.targetSessionId ? null : stateNow.activeBotId);
    const initialSid = opts?.targetSessionId ?? stateNow.activeSessionId;
    const trimmed = text.trim();
    const attachments = opts?.attachments ?? [];
    if (!api || (!trimmed && attachments.length === 0)) return;

    let payload: unknown = trimmed;
    if (attachments.length) {
      const blocks: unknown[] = [];
      if (trimmed) blocks.push({ type: "text", text: trimmed });
      for (const a of attachments) {
        // 非图片文件（PDF/DOCX/XLSX/PPTX/代码）或无 dataUrl 的拖入图片统一走 files.ingest 拷贝并抽取 textPath
        if (a.path && ((a.type === "file" && !a.textPath && !a.error) || (a.type === "image" && !a.dataUrl)) && api.files?.ingest) {
          try {
            const ingested = (await api.files.ingest([a.path])) as Array<Record<string, unknown>> | null;
            if (ingested?.[0]) {
              blocks.push(ingested[0]);
              continue;
            }
          } catch { /* fallback below */ }
        }
        if (a.type === "image") {
          blocks.push({ type: "image", dataUrl: a.dataUrl, path: a.path, alt: a.name });
        } else {
          blocks.push({
            type: "file",
            path: a.path,
            name: a.name,
            ...(a.size != null ? { size: a.size } : {}),
            ...(a.textPath ? { textPath: a.textPath } : {}),
            ...(a.chars != null ? { chars: a.chars } : {}),
            ...(a.error ? { error: a.error } : {}),
          });
        }
      }
      payload = blocks;
    }

    // 群聊模式（支持进行中实时插话 interject + 接力/并发/辩论三模式）
    if (targetGroupId) {
      const sid = initialSid || `group-${targetGroupId}`;
      manuallyCancelledSessions.delete(sid);
      const isRelayRunning = !!get().streaming[sid] || !!get().groupProgress[sid];
      const optimistic: ChatMsg = {
        sessionId: sid,
        from: "user",
        to: targetGroupId,
        role: "user",
        kind: "chat",
        content: payload as any,
        createdAt: Date.now(),
      };
      if (isRelayRunning && api.groups?.interject) {
        set((s) => ({
          ...(s.activeSessionId === sid ? { messages: [...s.messages, optimistic] } : {}),
          errorBanner: null,
        }));
        try {
          await api.groups.interject(targetGroupId, sid, payload);
        } catch (e) {
          set({ errorBanner: formatError(e) });
        }
        return;
      }
      set((s) => ({
        ...(s.activeSessionId === sid ? { messages: [...s.messages, optimistic] } : {}),
        streaming: {
          ...s.streaming,
          [sid]: createEmptyStreamDraft(sid, ""),
        },
        errorBanner: null,
      }));
      try {
        await api.groups.chat(targetGroupId, payload, sid);
      } catch (e) {
        set({ errorBanner: formatError(e) });
      } finally {
        rafPending.delete(sid);
        set((s) => {
          const nextGp = { ...s.groupProgress };
          delete nextGp[sid];
          return { groupProgress: nextGp };
        });
        if (get().activeSessionId === sid) {
          await get().refreshActiveMessages(sid, { clearStreaming: true });
        } else {
          set((s) => {
            const next = { ...s.streaming };
            delete next[sid];
            return { streaming: next };
          });
        }
        const wasCancelled = manuallyCancelledSessions.delete(sid);
        if (!wasCancelled && (get().queuedBySession[sid]?.length ?? 0) > 0) {
          setTimeout(() => void get().drainQueuedPrompt(sid), 40);
        }
      }
      return;
    }

    let resolvedBotId = targetBotId;
    let sid = initialSid;
    if (!resolvedBotId && sid) {
      const sessInfo = (await api.sessions.get(sid).catch(() => null)) as { botId?: string } | null;
      resolvedBotId = sessInfo?.botId ?? null;
    }
    if (!resolvedBotId) return;
    if (!sid) {
      await get().newThread();
      sid = get().activeSessionId;
    }
    if (!sid) return;
    manuallyCancelledSessions.delete(sid);

    const optimistic: ChatMsg = {
      sessionId: sid,
      from: "user",
      to: resolvedBotId,
      role: "user",
      kind: "chat",
      content: payload as any,
      createdAt: Date.now(),
    };

    activeSendSessions.add(sid);
    set((s) => {
      const nextRelays = { ...s.b2bRelays };
      delete nextRelays[sid!];
      return {
        ...(s.activeSessionId === sid ? { messages: [...s.messages, optimistic] } : {}),
        b2bRelays: nextRelays,
        streaming: {
          ...s.streaming,
          [sid!]: createEmptyStreamDraft(sid!, resolvedBotId!),
        },
        errorBanner: null,
      };
    });

    try {
      await api.chat.sendStream(resolvedBotId, payload, sid, { think: opts?.think });
    } catch (e) {
      set({ errorBanner: formatError(e) });
    } finally {
      rafPending.delete(sid!);
      try {
        if (get().activeSessionId === sid && get().space === "chat") {
          // 原子替换：拉齐最终落盘消息的同时移除流式气泡，彻底消除消失空窗与闪烁
          await get().refreshActiveMessages(sid, { clearStreaming: true });
        } else {
          // 发送期间用户切去了别的会话/视图：完成后点亮该 Bot 与会话的未读红点
          const dedupeKey = `sig:${sid}:${resolvedBotId}`;
          recentUnreadMark.set(dedupeKey, Date.now());
          set((s) => {
            const prev = s.unreadSessions[sid!];
            return {
              unreadSessions: {
                ...s.unreadSessions,
                [sid!]: {
                  count: (prev?.count ?? 0) + 1,
                  botId: resolvedBotId!,
                },
              },
            };
          });
        }
      } finally {
        activeSendSessions.delete(sid!);
        // 兜底：若用户中途切走了会话，仍需清理该会话的流式草稿
        set((s) => {
          if (!s.streaming[sid!]) return s;
          const next = { ...s.streaming };
          delete next[sid!];
          return { streaming: next };
        });
      }
      await Promise.all([
        get().activeBotId === resolvedBotId ? get().refreshThreads(resolvedBotId) : Promise.resolve(),
        get().refreshInbox(),
        get().activeBotId === resolvedBotId ? get().refreshDemoStatus(resolvedBotId) : Promise.resolve(),
      ]);
      // 全局按 sessionId 自动顺序消费待执行队列（即使用户已切走会话或切到看板也能可靠执行）
      const wasCancelled = manuallyCancelledSessions.delete(sid!);
      if (!wasCancelled && (get().queuedBySession[sid!]?.length ?? 0) > 0) {
        setTimeout(() => void get().drainQueuedPrompt(sid!), 40);
      }
    }
  },

  clearMissionDispatch: () => set({ missionDispatch: null }),

  dispatchMissionCommand: async (botIds, text) => {
    const api = getBridge();
    const trimmed = text.trim();
    const uniqueBotIds = [...new Set(botIds.filter(Boolean))];
    if (!api || !trimmed || uniqueBotIds.length === 0) return [];

    const batchId = `md-${Date.now().toString(36)}`;
    const now = Date.now();
    const initialTargets = uniqueBotIds.map((botId) => ({
      botId,
      sessionId: `pending-${batchId}-${botId}`,
    }));

    // 1) 零延迟乐观更新 UI：不等待 8 路 threads.list IPC，瞬间点亮总控卡片与回执条，彻底消除点击卡顿
    set((s) => {
      const nextStatuses = { ...s.botStatuses };
      for (const t of initialTargets) {
        nextStatuses[t.botId] = { state: "running", currentTask: trimmed.slice(0, 48), lastRunAt: Date.now() };
      }
      return {
        botStatuses: nextStatuses,
        errorBanner: null,
        missionDispatch: {
          id: batchId,
          prompt: trimmed,
          items: initialTargets.map((t) => ({
            botId: t.botId,
            sessionId: t.sessionId,
            status: "running" as const,
            startedAt: now,
          })),
        },
      };
    });

    // 2) 后台微错峰（65ms/个）解析会话并并发派发，让 Electron 主进程在每个 Bot 构建 Prompt 之间让出事件循环，UI 全程丝滑不卡顿
    void (async () => {
      for (let i = 0; i < initialTargets.length; i++) {
        const { botId, sessionId: placeholderSid } = initialTargets[i]!;
        if (i > 0) await new Promise((r) => setTimeout(r, 65));

        void (async () => {
          let resolvedSid = placeholderSid;
          let finalStatus: "done" | "error" = "done";
          let preview = "";
          try {
            try {
              const listRes = await api.threads.list(botId);
              const cleanThread = (listRes?.threads ?? []).find((t) => t.id.startsWith("s-"));
              if (cleanThread) {
                resolvedSid = cleanThread.id;
              } else {
                const created = (await api.threads.create(botId, { title: trimmed.slice(0, 28) })) as { id: string };
                resolvedSid = created.id;
              }
            } catch {
              resolvedSid = `s-${Date.now()}-${botId.slice(0, 5)}`;
            }

            activeSendSessions.add(resolvedSid);
            set((s) => {
              const curBatch = s.missionDispatch;
              const nextBatch =
                curBatch && curBatch.id === batchId
                  ? {
                      ...curBatch,
                      items: curBatch.items.map((it) =>
                        it.botId === botId && it.sessionId === placeholderSid ? { ...it, sessionId: resolvedSid } : it,
                      ),
                    }
                  : curBatch;
              return {
                streaming: {
                  ...s.streaming,
                  [resolvedSid]: createEmptyStreamDraft(resolvedSid, botId),
                },
                missionDispatch: nextBatch,
              };
            });

            const sendFn = api.chat.sendWhenIdle ?? api.chat.sendStream;
            await sendFn(botId, trimmed, resolvedSid);
            const msgs = (await api.messages.list(resolvedSid).catch(() => [])) as ChatMsg[];
            const lastAssistant = [...(msgs ?? [])]
              .reverse()
              .find((m) => m.role === "assistant" && m.kind !== "event" && !m.meta?.partial);
            if (lastAssistant) {
              const rawText =
                typeof lastAssistant.content === "string"
                  ? lastAssistant.content
                  : Array.isArray(lastAssistant.content)
                  ? lastAssistant.content
                      .filter((b: any) => b?.type === "text" && b.text)
                      .map((b: any) => String(b.text))
                      .join(" ")
                  : "";
              preview = rawText.replace(/\s+/g, " ").trim().slice(0, 120);
            }
          } catch (e) {
            finalStatus = "error";
            preview = formatError(e).slice(0, 120);
          } finally {
            rafPending.delete(resolvedSid);
            try {
              if (get().activeSessionId === resolvedSid) {
                await get().refreshActiveMessages(resolvedSid, { clearStreaming: true });
              }
            } finally {
              activeSendSessions.delete(resolvedSid);
              set((s) => {
                const nextStreaming = { ...s.streaming };
                delete nextStreaming[resolvedSid];
                const curBatch = s.missionDispatch;
                const nextBatch =
                  curBatch && curBatch.id === batchId
                    ? {
                        ...curBatch,
                        items: curBatch.items.map((it) =>
                          it.botId === botId
                            ? {
                                ...it,
                                sessionId: resolvedSid,
                                status: finalStatus,
                                preview: preview || (finalStatus === "done" ? "已完成响应" : "执行失败"),
                                finishedAt: Date.now(),
                              }
                            : it,
                        ),
                      }
                    : curBatch;
                return {
                  streaming: nextStreaming,
                  missionDispatch: nextBatch,
                };
              });
            }
            if (get().activeBotId === botId) void get().refreshThreads(botId);
            void get().refreshInbox();
          }
        })();
      }
    })();

    return initialTargets;
  },

  steerActiveSession: async (text, opts) => {
    const api = getBridge();
    const sid = get().activeSessionId;
    if (!api || !sid || !text.trim()) {
      return { ok: false, error: "当前没有可纠偏的活跃会话" };
    }
    try {
      const r = await api.chat.steer(sid, text.trim(), opts);
      return r ?? { ok: false, error: "纠偏请求未返回结果" };
    } catch (e) {
      const msg = formatError(e);
      set({ errorBanner: msg });
      return { ok: false, error: msg };
    }
  },

  cancelStream: async (sessionId, opts) => {
    const api = getBridge();
    const sid = sessionId ?? get().activeSessionId;
    if (!api || !sid) return;
    manuallyCancelledSessions.add(sid);
    rafPending.delete(sid);
    await api.chat.cancel(sid, opts).catch(() => {});
    // 若后端已不在运行（例如残留状态），立即清理流式草稿并同步消息
    if (!activeSendSessions.has(sid)) {
      manuallyCancelledSessions.delete(sid);
      if (get().activeSessionId === sid) {
        await get().refreshActiveMessages(sid, { clearStreaming: true });
      } else {
        set((s) => {
          if (!s.streaming[sid]) return s;
          const next = { ...s.streaming };
          delete next[sid];
          return { streaming: next };
        });
      }
      return;
    }
    // 兜底：若底层连接挂死超过 2.5s 仍未结束，强制解锁前端停止按钮与流式态
    setTimeout(() => {
      if (!activeSendSessions.has(sid)) return;
      rafPending.delete(sid);
      activeSendSessions.delete(sid);
      if (get().activeSessionId === sid) {
        void get().refreshActiveMessages(sid, { clearStreaming: true });
      } else {
        set((s) => {
          if (!s.streaming[sid]) return s;
          const next = { ...s.streaming };
          delete next[sid];
          return { streaming: next };
        });
      }
    }, 2500);
  },

  enqueuePrompt: (sessionId, text, attachments, meta) => {
    const clean = text.trim();
    if (!sessionId || (!clean && !attachments?.length)) return;
    const state = get();
    const botId = meta?.botId !== undefined ? meta.botId : state.activeBotId;
    const groupId = meta?.groupId !== undefined ? meta.groupId : state.activeGroupId;
    set((s) => {
      const cur = s.queuedBySession[sessionId] || [];
      return {
        queuedBySession: {
          ...s.queuedBySession,
          [sessionId]: [
            ...cur,
            {
              id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              text: clean,
              createdAt: Date.now(),
              botId,
              groupId,
              ...(attachments?.length ? { attachments } : {}),
            },
          ],
        },
      };
    });
  },

  removeQueuedPrompt: (sessionId, id) => {
    set((s) => {
      const cur = s.queuedBySession[sessionId] || [];
      const next = cur.filter((x) => x.id !== id);
      const map = { ...s.queuedBySession };
      if (next.length) map[sessionId] = next;
      else delete map[sessionId];
      return { queuedBySession: map };
    });
  },

  shiftQueuedPrompt: (sessionId) => {
    const cur = get().queuedBySession[sessionId] || [];
    if (!cur.length) return null;
    const [head, ...rest] = cur;
    set((s) => {
      const map = { ...s.queuedBySession };
      if (rest.length) map[sessionId] = rest;
      else delete map[sessionId];
      return { queuedBySession: map };
    });
    return head!;
  },

  drainQueuedPrompt: async (sessionId) => {
    const sid = String(sessionId || "").trim();
    if (!sid || drainingQueueSessions.has(sid)) return false;
    const st = get();
    if (st.streaming[sid] || activeSendSessions.has(sid)) return false;
    const queue = st.queuedBySession[sid];
    if (!queue?.length) return false;
    drainingQueueSessions.add(sid);
    try {
      const next = get().shiftQueuedPrompt(sid);
      if (!next || (!next.text && !next.attachments?.length)) return false;
      await get().sendMessage(next.text, {
        attachments: next.attachments,
        targetSessionId: sid,
        targetBotId: next.botId,
        targetGroupId: next.groupId,
      });
      return true;
    } finally {
      drainingQueueSessions.delete(sid);
    }
  },

  compactActiveSession: async () => {
    const api = getBridge();
    const sid = get().activeSessionId;
    if (!api || !sid) return "没有活跃会话";
    try {
      const r = (await api.sessions.compact(sid)) as {
        ok: boolean;
        reason?: string;
        error?: string;
        compactedMessages?: number;
        compactedCount?: number;
      };
      if (!r?.ok) return r?.reason || r?.error || "压缩未执行（消息数较少）";
      await get().refreshActiveMessages(sid);
      const count = r.compactedMessages ?? r.compactedCount;
      return count != null ? `已压缩 ${count} 条历史消息` : "已完成上下文压缩";
    } catch (e) {
      return formatError(e);
    }
  },

  respondConsent: async (id, decision) => {
    const api = getBridge();
    if (!api) return;
    try {
      const res = (await api.consent.respond(id, decision)) as { ok?: boolean; error?: string } | undefined;
      if (res && res.ok === false) {
        get().pushToast({ tone: "warn", title: res.error || "授权验证未通过，已保留待批请求" });
        return;
      }
      set((s) => ({ consents: s.consents.filter((c) => c.id !== id) }));
      await get().refreshInbox();
    } catch (e) {
      set({ errorBanner: formatError(e) });
    }
  },

  undoCheckpoint: async (id, opts) => {
    const api = getBridge();
    if (!api) return { ok: false, error: "桥接不可用" };
    const r = await api.checkpoints.undo(id, opts);
    if (r?.ok) {
      await get().refreshCheckpoints();
      const shortName = r.path ? r.path.split("/").pop() : id;
      get().pushToast({
        tone: "success",
        title: r.action === "deleted" ? `已撤销新建并移除文件：${shortName}` : `已恢复原内容：${shortName}`,
        detail: r.path,
        action: {
          label: "重做（恢复改动）",
          onClick: () => { void get().redoCheckpoint(id); },
        },
      });
      return r;
    }
    if (r?.conflict) {
      get().pushToast({
        tone: "warn",
        title: "检测到外部修改，已暂停撤销",
        detail: r.error,
        action: {
          label: "强制覆盖撤销",
          onClick: () => { void get().undoCheckpoint(id, { force: true }); },
        },
      });
      return r;
    }
    if (r?.error) {
      get().pushToast({ tone: "error", title: "撤销失败", detail: r.error });
    }
    return r ?? { ok: false, error: "未知错误" };
  },

  redoCheckpoint: async (id, opts) => {
    const api = getBridge();
    if (!api) return { ok: false, error: "桥接不可用" };
    const r = await api.checkpoints.redo(id, opts);
    if (r?.ok) {
      await get().refreshCheckpoints();
      const shortName = r.path ? r.path.split("/").pop() : id;
      get().pushToast({
        tone: "success",
        title: `已重做改动：${shortName}`,
        detail: r.path,
        action: {
          label: "再次撤销",
          onClick: () => { void get().undoCheckpoint(id); },
        },
      });
      return r;
    }
    if (r?.conflict) {
      get().pushToast({
        tone: "warn",
        title: "检测到外部修改，已暂停重做",
        detail: r.error,
        action: {
          label: "强制覆盖重做",
          onClick: () => { void get().redoCheckpoint(id, { force: true }); },
        },
      });
      return r;
    }
    if (r?.error) {
      get().pushToast({ tone: "error", title: "重做失败", detail: r.error });
    }
    return r ?? { ok: false, error: "未知错误" };
  },

  revertHunk: async (id, hunkIndex, opts) => {
    const api = getBridge();
    if (!api) return { ok: false, error: "桥接不可用" };
    const r = await api.checkpoints.revertHunk(id, hunkIndex, opts);
    if (r?.ok) {
      await get().refreshCheckpoints();
      get().pushToast({
        tone: "success",
        title: `已局部撤销第 ${hunkIndex + 1} 个变更块`,
        detail: r.path ? `${r.path.split("/").pop()} 剩余 +${r.remainingAdded ?? 0} / -${r.remainingRemoved ?? 0}` : undefined,
      });
      return r;
    }
    if (r?.conflict) {
      get().pushToast({
        tone: "warn",
        title: "局部块在磁盘上已变动，无法安全撤销",
        detail: r.error,
      });
    } else if (r?.error) {
      get().pushToast({ tone: "error", title: "局部撤销失败", detail: r.error });
    }
    return r ?? { ok: false, error: "未知错误" };
  },

  undoAllSessionCheckpoints: async (opts) => {
    const api = getBridge();
    const active = get().checkpoints.filter((c) => !c.undone);
    if (!api || !active.length) return { ok: false, count: 0 };
    const r = await api.checkpoints.undoBatch(active.map((c) => c.id), opts);
    await get().refreshCheckpoints();
    const okCount = r?.results?.filter((x) => x.ok).length ?? 0;
    if (r?.hasConflict && !opts?.force) {
      get().pushToast({
        tone: "warn",
        title: `整轮回滚暂停：部分文件在快照后被外部修改（已安全回滚 ${okCount}/${active.length}）`,
        action: {
          label: "强制回滚剩余文件",
          onClick: () => { void get().undoAllSessionCheckpoints({ force: true }); },
        },
      });
    } else if (r?.ok) {
      get().pushToast({
        tone: "success",
        title: `已按时间倒序整轮回滚 ${okCount} 项改动`,
      });
    }
    return { ok: !!r?.ok, count: okCount, hasConflict: !!r?.hasConflict };
  },

  handleStreamChunk: (chunk) => {
    const sid = chunk.sessionId;
    if (!sid) return;
    if (chunk.type === "stream_end") {
      rafPending.delete(sid);
      if (activeSendSessions.has(sid)) return;
      const done = sid === get().activeSessionId
        ? get().refreshActiveMessages(sid, { clearStreaming: true })
        : Promise.resolve().then(() => {
            set((s) => {
              if (!s.streaming[sid]) return s;
              const next = { ...s.streaming };
              delete next[sid];
              return { streaming: next };
            });
          });
      void done.then(() => {
        const wasCancelled = manuallyCancelledSessions.delete(sid);
        if (!wasCancelled && (get().queuedBySession[sid]?.length ?? 0) > 0) {
          setTimeout(() => void get().drainQueuedPrompt(sid), 40);
        }
      });
      return;
    }

    // 纯高频 text / thinking 增量：经 rAF 合并为一帧一次更新（严格保序）
    const curDraft = get().streaming[sid];
    const incomingBot = chunk.botId ?? "";
    const sameSpeaker = !curDraft || !incomingBot || !curDraft.botId || curDraft.botId === incomingBot;
    if (
      typeof requestAnimationFrame === "function" &&
      sameSpeaker &&
      (chunk.type === "text" || chunk.type === "thinking") &&
      chunk.text
    ) {
      const buf = rafPending.get(sid) ?? { botId: incomingBot, chunks: [] };
      if (incomingBot) buf.botId = incomingBot;
      const lastBuf = buf.chunks[buf.chunks.length - 1];
      const ms = (chunk as any).ms as number | undefined;
      const kind: "text" | "thinking" = chunk.type;
      if (lastBuf && lastBuf.type === kind && !lastBuf.ms && !ms) {
        lastBuf.text += chunk.text;
      } else {
        buf.chunks.push({ type: kind, text: chunk.text, ...(ms ? { ms } : {}) });
      }
      rafPending.set(sid, buf);
      if (rafHandle === null) {
        rafHandle = requestAnimationFrame(() => {
          rafHandle = null;
          if (!rafPending.size) return;
          const entries = Array.from(rafPending.entries());
          rafPending.clear();
          set((s) => {
            const nextStreaming = { ...s.streaming };
            for (const [entrySid, delta] of entries) {
              let draft =
                nextStreaming[entrySid] ?? createEmptyStreamDraft(entrySid, delta.botId || s.activeBotId || "");
              for (const item of delta.chunks) {
                draft = applyStreamBlockToDraft(draft, { ...item, botId: delta.botId || draft.botId });
              }
              nextStreaming[entrySid] = draft;
            }
            return { streaming: nextStreaming };
          });
        });
      }
      return;
    }

    // 非纯文本块（tool_call / retract / 富卡片 / 群聊切换发言者）先冲刷该会话缓冲再同步处理
    const flushed = rafPending.get(sid);
    if (flushed) rafPending.delete(sid);

    let speakerSwitched = false;
    set((s) => {
      const existing = s.streaming[sid];
      if (existing && incomingBot && existing.botId && existing.botId !== incomingBot) {
        speakerSwitched = true;
      }
      let draft: StreamDraft =
        !existing || speakerSwitched
          ? createEmptyStreamDraft(sid, incomingBot || s.activeBotId || "")
          : existing;

      if (flushed && !speakerSwitched) {
        for (const item of flushed.chunks) {
          draft = applyStreamBlockToDraft(draft, { ...item, botId: flushed.botId || draft.botId });
        }
      }
      draft = applyStreamBlockToDraft(draft, chunk);

      // 文件改动产生快照时自动刷新右侧 Diff 舞台
      const cp = chunk.type === "tool_call" ? (chunk as any).checkpoint : undefined;
      if (cp && sid === s.activeSessionId) {
        void get().refreshCheckpoints(sid);
        return {
          streaming: { ...s.streaming, [sid]: draft },
          stageOpen: true,
          stageTab: "diffs" as const,
        };
      }
      return { streaming: { ...s.streaming, [sid]: draft } };
    });
    if (speakerSwitched && sid === get().activeSessionId) {
      void get().refreshActiveMessages(sid);
    }
  },
}));
