import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Square,
  Sparkles,
  ShieldAlert,
  Loader2,
  FileDiff,
  Globe,
  Code2,
  History,
  CircleDot,
  CheckCircle2,
  Clapperboard,
  X,
  Compass,
  Paperclip,
  Users,
  SlidersHorizontal,
  ArrowDown,
  ArrowUp,
  Clock,
  Download,
  PanelLeft,
  Search,
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
  Upload,
  ListTree,
  MoreHorizontal,
  FlaskConical,
  Scissors,
  GitFork,
  ListOrdered,
  Monitor,
  Mic,
  FileAudio,
  Camera,
} from "lucide-react";
import { startMicRecording, type ActiveMicRecording } from "../lib/voiceRecorder";
import { useAppStore, type BotItem, type ChatMsg, type StreamDraft } from "../store/appStore";
import {
  DelegateTrailGroup,
  handleRichContentClick,
  isDelegateEventMsg,
  MessageBlocksView,
  MessageItem,
  resolveImageBlock,
  summarizeToolArgs,
  type DelegateTrailItemEntry,
} from "./MessageItem";
import { ImageLightbox, type LightboxImageItem } from "./ImageLightbox";
import { ContextXRayModal } from "./ContextXRayModal";
import { ExplainableTrustCard } from "./ExplainableTrustCard";
import { GroupRoundTableBar } from "./GroupRoundTableBar";
import { ComposerAttachmentTray, type ComposerAttachment } from "./ComposerAttachmentTray";
import { playSound } from "../lib/soundscape";
import { ContextMeterBar, LiveTeamTopology } from "./Visualizations";
import { getBridge, formatError } from "../lib/bridge";
import { collectSessionArtifacts } from "../lib/canvasArtifacts";
import { detectScenarioArchitectIntent } from "@core/org-architect";

interface SlashCmdItem {
  cmd: string;
  desc: string;
  badge: string;
}

const SLASH_COMMANDS: SlashCmdItem[] = [
  { cmd: "/org ", desc: "描述业务场景，智能生成多部门编制、工具搭配并确认权限边界", badge: "架构师" },
  { cmd: "/compact", desc: "压缩早期上下文，释放模型窗口并降低成本", badge: "上下文" },
  { cmd: "/new", desc: "新建一条空白对话线程", badge: "会话" },
  { cmd: "/issue ", desc: "直接新建一条任务看板单（后接任务标题）", badge: "看板" },
  { cmd: "/diff", desc: "打开右侧 Diff 审阅与回滚舞台", badge: "舞台" },
  { cmd: "/browser", desc: "打开右侧活体浏览器与接管舞台", badge: "舞台" },
  { cmd: "/board", desc: "切换到任务看板与 DAG 依赖图", badge: "导航" },
];

const QUICK_STARTERS = [
  { label: "分析工程与风险", prompt: "帮我巡检当前工作目录的代码结构，列出最值得优先修复的 3 个架构或安全风险。" },
  { label: "打开网页协同办事", prompt: "用内置浏览器打开网页，帮我查看最新动态；遇到需要登录或验证码时停下来叫我接管。" },
  { label: "拆解任务并派工", prompt: "把接下来的需求拆成明确步骤，能并行的交给其他成员协作，每步更新进度清单。" },
];

function extractMsgPlainText(msg: ChatMsg): string {
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((b: any) => {
        if (b?.type === "text") return String(b.text ?? "");
        if (b?.type === "tool_call") return `${b.tool ?? ""} ${summarizeToolArgs(String(b.tool ?? ""), b.args)}`;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return String(msg.content ?? "");
}

function formatDayDivider(ts: number): string {
  if (!ts || ts <= 0) return "";
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `今天 ${time}`;
  if (isYesterday) return `昨天 ${time}`;
  const dateStr =
    d.getFullYear() === now.getFullYear()
      ? `${d.getMonth() + 1}月${d.getDate()}日`
      : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${dateStr} ${time}`;
}

function shouldShowDivider(prev: ChatMsg | undefined, curr: ChatMsg): boolean {
  if (!curr.createdAt || curr.createdAt <= 0) return false;
  if (!prev || !prev.createdAt) return true;
  const p = new Date(prev.createdAt);
  const c = new Date(curr.createdAt);
  if (p.getFullYear() !== c.getFullYear() || p.getMonth() !== c.getMonth() || p.getDate() !== c.getDate()) {
    return true;
  }
  return curr.createdAt - prev.createdAt > 30 * 60 * 1000;
}

const LiveStreamBubble = React.memo(function LiveStreamBubble({
  live,
  speakerBot,
  onAppRef,
  onPreviewImage,
}: {
  live: StreamDraft;
  speakerBot?: BotItem | null;
  onAppRef?: (type: string, id: string) => void;
  onPreviewImage?: (img: { src: string; alt: string; path?: string }) => void;
}) {
  const pushToast = useAppStore((s) => s.pushToast);
  const isChatActive = useAppStore((s) => s.space === "chat");
  const deferredBlocks = useDeferredValue(live.blocks);
  const [elapsedSec, setElapsedSec] = useState(() => Math.max(0, (Date.now() - live.startedAt) / 1000));

  useEffect(() => {
    if (!isChatActive) return;
    setElapsedSec(Math.max(0, (Date.now() - live.startedAt) / 1000));
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, (Date.now() - live.startedAt) / 1000));
    }, 200);
    return () => clearInterval(timer);
  }, [live.startedAt, isChatActive]);

  const toolBlocks = live.blocks.filter((b) => b?.type === "tool_call");
  const runningTools = toolBlocks.filter((t) => t.status === "running");
  const hasThinking = live.thinkingLen > 0;
  const hasText = live.textLen > 0;
  const lastBlock = live.blocks[live.blocks.length - 1];
  const isActivelyThinking = lastBlock?.type === "thinking" && !lastBlock?.ms;

  const stageSteps: string[] = [];
  const humanToolName = (rawTool: string) => {
    switch (rawTool) {
      case "cli.agent":
        return "⚡ 编码引擎施工中";
      case "subagent.parallel":
        return "🔀 并行分身施工中";
      case "subagent.spawn":
        return "🔍 瞬态分身执行中";
      case "bot.ask":
        return "🤝 团队协作委派中";
      case "bot.broadcast":
        return "📡 部门并发会诊中";
      case "bash.run":
        return "💻 运行终端命令";
      default:
        return `执行 ${rawTool}`;
    }
  };
  if (toolBlocks.length > 0) {
    if (hasThinking && !hasText) stageSteps.push("深度思考");
    stageSteps.push(
      runningTools.length > 0
        ? humanToolName(String(runningTools[runningTools.length - 1]!.tool || ""))
        : `已调 ${toolBlocks.length} 工具`,
    );
    if (runningTools.length === 0) {
      stageSteps.push(isActivelyThinking ? "深度思考中" : hasText ? "生成回答" : "整理结果");
    }
  } else if (isActivelyThinking) {
    stageSteps.push("深度思考中");
  } else if (hasThinking && !hasText) {
    stageSteps.push("深度思考");
    stageSteps.push("整理结果");
  } else {
    stageSteps.push(hasText ? "生成回答" : "准备中");
  }

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    handleRichContentClick(e, {
      onAppRef,
      onCopied: () => pushToast({ tone: "success", title: "已复制代码块" }),
    });
  };

  return (
    <article className="flex w-full flex-col items-start">
      {/* 统一发送者行：与落盘后的 MessageItem 保持完全一致的头部骨架 */}
      <div className="mb-1.5 flex items-center gap-2 px-1 text-xs">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white shadow-xs"
          style={{ backgroundColor: speakerBot?.avatar?.color || "#4f46e5" }}
        >
          {(speakerBot?.name || live.botId || "A").slice(0, 1)}
        </span>
        <span className="font-semibold text-[var(--fg-primary)]">{speakerBot?.name || live.botId || "智能体"}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          {stageSteps.join(" → ")}
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
          <Clock className="h-3 w-3" />
          {elapsedSec.toFixed(1)}s
        </span>
      </div>

      {/* 共用 MessageBlocksView，确保流式顺序、卡片样式与落盘后 100% 一致、无跳变 */}
      <div
        onClick={handleClick}
        className="craft-card ds-reading running-bar w-full max-w-[94%] rounded-2xl px-4 py-3 text-sm sm:max-w-[90%]"
      >
        {deferredBlocks.length > 0 ? (
          <MessageBlocksView
            blocks={deferredBlocks}
            sessionId={live.sessionId}
            isStreaming
            onPreviewImage={onPreviewImage}
          />
        ) : (
          <div className="flex items-center gap-2 py-0.5 text-xs text-[var(--fg-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            <span>正在思考并组织回答…</span>
          </div>
        )}
      </div>
    </article>
  );
});

export function ChatWorkspace() {
  const isChatActive = useAppStore((s) => s.space === "chat");
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const threads = useAppStore((s) => s.threads);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const messages = useAppStore((s) => s.messages);
  const loadingMessages = useAppStore((s) => s.loadingMessages);
  const streaming = useAppStore((s) => s.streaming);
  const groupProgress = useAppStore((s) => s.groupProgress);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const consents = useAppStore((s) => s.consents);
  const issues = useAppStore((s) => s.issues);
  const liveIssueRuns = useAppStore((s) => s.liveIssueRuns);
  const planBySession = useAppStore((s) => s.planBySession);
  const contextStats = useAppStore((s) => s.contextStats);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const browserState = useAppStore((s) => s.browserState);
  const demoStatus = useAppStore((s) => s.demoStatus);
  const stageOpen = useAppStore((s) => s.stageOpen);
  const stageTab = useAppStore((s) => s.stageTab);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const zenMode = useAppStore((s) => s.zenMode);
  const setZenMode = useAppStore((s) => s.setZenMode);

  const sendMessage = useAppStore((s) => s.sendMessage);
  const steerActiveSession = useAppStore((s) => s.steerActiveSession);
  const cancelStream = useAppStore((s) => s.cancelStream);
  const compactActiveSession = useAppStore((s) => s.compactActiveSession);
  const newThread = useAppStore((s) => s.newThread);
  const deleteMessage = useAppStore((s) => s.deleteMessage);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const openStage = useAppStore((s) => s.openStage);
  const closeStage = useAppStore((s) => s.closeStage);
  const refreshDemoStatus = useAppStore((s) => s.refreshDemoStatus);
  const setSpace = useAppStore((s) => s.setSpace);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const selectSession = useAppStore((s) => s.selectSession);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const pushToast = useAppStore((s) => s.pushToast);

  const [input, setInput] = useState("");
  const [dismissedOrgDraft, setDismissedOrgDraft] = useState<string | null>(null);
  const [savingReasoning, setSavingReasoning] = useState(false);
  const [providerList, setProviderList] = useState<
    Array<{ id: string; name?: string; model?: string; kind?: string; cliName?: string; isDefault?: boolean }>
  >([]);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [micRecording, setMicRecording] = useState(false);
  const [micSec, setMicSec] = useState(0);
  const activeMicRef = useRef<ActiveMicRecording | null>(null);

  useEffect(() => {
    let alive = true;
    const loadProviders = async () => {
      try {
        const res = await getBridge()?.providers.list();
        if (alive && Array.isArray(res)) {
          setProviderList(
            res as Array<{ id: string; name?: string; model?: string; kind?: string; cliName?: string; isDefault?: boolean }>,
          );
        }
      } catch {}
    };
    void loadProviders();
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "providers") void loadProviders();
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (!micRecording) {
      setMicSec(0);
      return;
    }
    const timer = window.setInterval(() => setMicSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [micRecording]);

  useEffect(() => {
    const consumePrefill = (text?: string | null) => {
      const val = (text ?? "").trim();
      if (!val) return;
      setInput((prev) => (prev.trim() ? `${prev}\n\n${val}` : val));
      try { sessionStorage.removeItem("harness_prefill_prompt"); } catch {}
      requestAnimationFrame(() => textareaRef.current?.focus());
    };
    try {
      const pending = sessionStorage.getItem("harness_prefill_prompt");
      if (pending) consumePrefill(pending);
    } catch {}
    const onPrefill = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      consumePrefill(detail);
    };
    window.addEventListener("harness:prefill-composer", onPrefill);
    return () => window.removeEventListener("harness:prefill-composer", onPrefill);
  }, []);

  useEffect(() => {
    return () => {
      activeMicRef.current?.cancel();
      activeMicRef.current = null;
    };
  }, []);
  const [demoCron, setDemoCron] = useState("");
  const [demoTestNow, setDemoTestNow] = useState(false);
  const [demoBarCollapsed, setDemoBarCollapsed] = useState(false);
  const [confirmCancelDemo, setConfirmCancelDemo] = useState(false);
  const [demoSaveName, setDemoSaveName] = useState("");
  const [savingDemo, setSavingDemo] = useState(false);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [capturingShot, setCapturingShot] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [stickToBottom, setStickToBottom] = useState(true);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [suggestIdx, setSuggestIdx] = useState(0);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [visibleMsgLimit, setVisibleMsgLimit] = useState(80);
  const [planCollapsed, setPlanCollapsed] = useState(false);
  const [dryRunItems, setDryRunItems] = useState<Array<{ id: string; sessionId: string; botId: string; tool: string; summary: string; path?: string; previewDiff?: string; added?: number; removed?: number; status: "pending" | "applied" | "rejected" }>>([]);
  const [dryRunBusyId, setDryRunBusyId] = useState<string | null>(null);

  // 订阅并加载当前会话的影子演练（Dry-Run）暂存提案
  useEffect(() => {
    const api = getBridge();
    if (!api?.extreme?.dryRunList) return;
    let alive = true;
    const refresh = () => {
      void api.extreme.dryRunList(activeSessionId || undefined).then((rows) => {
        if (alive) setDryRunItems((rows ?? []).filter((r) => r.status === "pending"));
      }).catch(() => {});
    };
    refresh();
    const unsub = api.onDryRunChanged?.(() => refresh());
    return () => { alive = false; unsub?.(); };
  }, [activeSessionId]);

  // 会话内快捷搜索（⌘F）
  const [findOpen, setFindOpen] = useState(false);
  const [xrayOpen, setXrayOpen] = useState(false);
  const [stopMenuOpen, setStopMenuOpen] = useState(false);
  const [steerTarget, setSteerTarget] = useState<"auto" | "master">("auto");
  const [delegationTick, setDelegationTick] = useState(0);
  const [activeDelegations, setActiveDelegations] = useState<
    Array<{
      runId: string;
      childSessionId?: string;
      toBotId: string;
      toBotName: string;
      preview: string;
      startedAt: number;
      lastActivityAt: number;
      currentTool?: string;
      currentToolSummary?: string;
      lastActivityPreview?: string;
      stepCount: number;
    }>
  >([]);
  const queuedBySession = useAppStore((s) => s.queuedBySession);
  const enqueuePrompt = useAppStore((s) => s.enqueuePrompt);
  const removeQueuedPrompt = useAppStore((s) => s.removeQueuedPrompt);
  const drainQueuedPrompt = useAppStore((s) => s.drainQueuedPrompt);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const sessionQueue = activeSessionId ? queuedBySession[activeSessionId] || [] : [];
  const [findQuery, setFindQuery] = useState("");
  const [findCursor, setFindCursor] = useState(0);

  // 图片放大 Lightbox（支持整会话多图左右切换 + 底部缩略图条 + 缩放）
  const [lightboxState, setLightboxState] = useState<{ items: LightboxImageItem[]; index: number } | null>(null);
  const sessionImagesRef = useRef<LightboxImageItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const outlineWrapRef = useRef<HTMLDivElement | null>(null);
  const moreWrapRef = useRef<HTMLDivElement | null>(null);
  const stopWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);

  // 滚动状态机 refs（避免流式输出抢焦 / 历史加载跳动）
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const lastTouchYRef = useRef<number | null>(null);
  const loadMoreAnchorRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
  const prevMsgCountRef = useRef(messages.length);
  const lastScrolledSessionRef = useRef<string | null>(null);

  const setStick = useCallback((next: boolean) => {
    stickToBottomRef.current = next;
    setStickToBottom((prev) => (prev === next ? prev : next));
    if (next) setUnreadCount(0);
  }, []);

  const scrollToBottom = useCallback((behavior: "auto" | "smooth" = "auto") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (behavior === "smooth") {
      programmaticScrollRef.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 420);
      return;
    }
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const target = scrollContainerRef.current;
      if (!target || !stickToBottomRef.current) return;
      programmaticScrollRef.current = true;
      target.scrollTop = target.scrollHeight;
      requestAnimationFrame(() => {
        programmaticScrollRef.current = false;
      });
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  // 自动伸缩输入框高度
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(42, el.scrollHeight))}px`;
  }, [input]);

  // 点击外部关闭导出菜单、提问目录、更多菜单与停止范围浮层
  useEffect(() => {
    if (!exportMenuOpen && !outlineOpen && !moreMenuOpen && !stopMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (exportMenuOpen && exportWrapRef.current && !exportWrapRef.current.contains(target)) setExportMenuOpen(false);
      if (outlineOpen && outlineWrapRef.current && !outlineWrapRef.current.contains(target)) setOutlineOpen(false);
      if (moreMenuOpen && moreWrapRef.current && !moreWrapRef.current.contains(target)) setMoreMenuOpen(false);
      if (stopMenuOpen && stopWrapRef.current && !stopWrapRef.current.contains(target)) setStopMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [exportMenuOpen, outlineOpen, moreMenuOpen, stopMenuOpen]);

  // ⌘F 打开当前会话内查找，Esc 关闭 Lightbox / 查找栏 / 停止菜单（保活隐藏期间不拦截全局按键）
  useEffect(() => {
    if (!isChatActive) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if (e.key === "Escape") {
        if (stopMenuOpen) {
          setStopMenuOpen(false);
        } else if (lightboxState) {
          setLightboxState(null);
        } else if (findOpen) {
          setFindOpen(false);
          setFindQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isChatActive, findOpen, lightboxState, stopMenuOpen]);

  const activeGroup = activeGroupId ? groups.find((g) => g.id === activeGroupId) : null;
  const bot = bots.find((b) => b.id === activeBotId);
  const effectiveBotReasoning: "off" | "auto" | "always" = bot ? (bot.reasoning ?? (bot.isMaster ? "auto" : "off")) : "off";
  const activeBotModelName = useMemo(() => {
    if (!bot) return "";
    const bound = bot.providerId ? providerList.find((p) => p.id === bot.providerId) : undefined;
    const fallback = providerList.find((p) => p.isDefault) ?? providerList[0];
    return (bot.model || bound?.model || fallback?.model || "").trim();
  }, [bot, providerList]);
  const activeBotHasNativeReasoning = useMemo(
    () => /reasoner|\br1\b|qwq|o1\b|o3\b|o4\b|claude-(3-7|sonnet-4|opus-4)|gemini-(2\.5|3|4)|grok-(3-mini|4)|thinking/i.test(activeBotModelName),
    [activeBotModelName],
  );
  const activeThread = useMemo(() => threads.find((t) => t.id === activeSessionId) ?? null, [threads, activeSessionId]);
  const b2bCollabOrigin = useMemo(() => {
    if (!activeSessionId || !activeSessionId.startsWith("b2b-") || !bot) return null;
    const suffix = `-${bot.id}`;
    const fromId = activeSessionId.endsWith(suffix)
      ? activeSessionId.slice(4, -suffix.length)
      : (activeThread?.fromBotId || "");
    const fromBot = fromId ? bots.find((b) => b.id === fromId) ?? null : null;
    return {
      fromBotId: fromId,
      fromBotName: fromBot?.name || activeThread?.fromBotName || fromId || "协作成员",
      fromBot,
    };
  }, [activeSessionId, bot, bots, activeThread?.fromBotId, activeThread?.fromBotName]);
  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const botColorByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bots) {
      if (b.avatar?.color) map.set(b.name, b.avatar.color);
    }
    return map;
  }, [bots]);
  const live = activeSessionId ? streaming[activeSessionId] : undefined;
  const gp = activeSessionId ? groupProgress[activeSessionId] : undefined;
  const relays = activeSessionId ? Object.values(b2bRelays[activeSessionId] ?? {}) : [];
  const plan = activeSessionId ? planBySession[activeSessionId] : undefined;
  const isBusy = !!live;
  const activeDiffCount = checkpoints.filter((c) => !c.undone).length;

  // 切换会话时重置视图状态
  useEffect(() => {
    setStick(true);
    setVisibleMsgLimit(80);
    setUnreadCount(0);
    setShowBackToTop(false);
    setFindOpen(false);
    setFindQuery("");
    setFindCursor(0);
    setOutlineOpen(false);
    lastScrolledSessionRef.current = null;
    prevMsgCountRef.current = 0;
  }, [activeSessionId, setStick]);

  // 会话加载完成后立即定位到底部（无慢速动画闪烁；隐藏期间延后到切回可见时再定位）
  useLayoutEffect(() => {
    if (!isChatActive || !activeSessionId || loadingMessages) return;
    if (lastScrolledSessionRef.current !== activeSessionId) {
      lastScrolledSessionRef.current = activeSessionId;
      const el = scrollContainerRef.current;
      if (el) {
        programmaticScrollRef.current = true;
        el.scrollTop = el.scrollHeight;
        requestAnimationFrame(() => {
          programmaticScrollRef.current = false;
        });
      }
      prevMsgCountRef.current = messages.length;
    }
  }, [isChatActive, activeSessionId, loadingMessages, messages.length]);

  // 「加载更早历史消息」后精准保持原滚动锚点，彻底杜绝跳屏
  useLayoutEffect(() => {
    const anchor = loadMoreAnchorRef.current;
    const el = scrollContainerRef.current;
    if (!anchor || !el) return;
    loadMoreAnchorRef.current = null;
    const delta = el.scrollHeight - anchor.prevHeight;
    programmaticScrollRef.current = true;
    el.scrollTop = anchor.prevTop + delta;
    requestAnimationFrame(() => {
      programmaticScrollRef.current = false;
    });
  }, [visibleMsgLimit]);

  // 流式输出或新消息到来：仅在用户处于贴底模式时无动画同步跟随；若用户已上翻则记录未读数，绝不抢焦
  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    if (messages.length > prevCount && !stickToBottomRef.current) {
      setUnreadCount((c) => c + (messages.length - prevCount));
    }
    prevMsgCountRef.current = messages.length;
    if (stickToBottomRef.current) {
      scrollToBottom("auto");
    }
  }, [messages.length, live?.textLen, live?.thinkingLen, live?.toolCount, live?.blocks.length, relays.length, scrollToBottom]);

  // 会话内搜索匹配索引（针对完整 messages 数组）
  const searchMatchIndices = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!findOpen || !q) return [] as number[];
    const hits: number[] = [];
    for (let i = 0; i < messages.length; i++) {
      if (extractMsgPlainText(messages[i]!).toLowerCase().includes(q)) {
        hits.push(i);
      }
    }
    return hits;
  }, [findOpen, findQuery, messages]);

  const searchMatchSet = useMemo(() => new Set(searchMatchIndices), [searchMatchIndices]);
  const activeSearchMsgIdx = searchMatchIndices.length > 0 ? searchMatchIndices[Math.min(findCursor, searchMatchIndices.length - 1)]! : -1;

  useEffect(() => {
    setFindCursor(searchMatchIndices.length > 0 ? searchMatchIndices.length - 1 : 0);
  }, [findQuery, searchMatchIndices.length]);

  // 跳转到当前命中的搜索消息（如果它在未展开的早期历史中，先自动扩容显示）
  useEffect(() => {
    if (!findOpen || activeSearchMsgIdx < 0) return;
    const neededLimit = messages.length - activeSearchMsgIdx + 10;
    if (neededLimit > visibleMsgLimit) {
      setVisibleMsgLimit(neededLimit);
      return;
    }
    setStick(false);
    requestAnimationFrame(() => {
      const node = document.getElementById(`chat-msg-${activeSearchMsgIdx}`);
      node?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [findOpen, activeSearchMsgIdx, messages.length, visibleMsgLimit, setStick]);

  // G23：动态聚合已装插件斜杠命令、MCP Prompt 模板、主界面声明式状态条与输入框快捷胶囊
  const [pluginSlashCmds, setPluginSlashCmds] = useState<Array<{ pluginId: string; pluginName: string; id: string; slash: string; title: string }>>([]);
  const [mcpPromptItems, setMcpPromptItems] = useState<Array<{ serverId: string; name: string; description?: string }>>([]);
  const [pluginStatusBars, setPluginStatusBars] = useState<Array<{ pluginId: string; pluginName: string; id: string; text: string; badge?: string; tooltip?: string; tone?: string; commandId?: string; panelId?: string }>>([]);
  const [pluginComposerActs, setPluginComposerActs] = useState<Array<{ pluginId: string; pluginName: string; id: string; label: string; description?: string; commandId?: string; panelId?: string; prompt?: string }>>([]);

  useEffect(() => {
    const api = getBridge();
    if (!api) return;
    const loadExt = async () => {
      try {
        const snap = await api.plugins?.snapshot?.();
        const cmds: Array<{ pluginId: string; pluginName: string; id: string; slash: string; title: string }> = [];
        for (const p of snap?.installed ?? []) {
          if (!p.enabled) continue;
          for (const c of p.registeredCommands ?? []) {
            const rawSlash = c.slash ? (c.slash.startsWith("/") ? c.slash : `/${c.slash}`) : `/${p.id.replace(/^@harness\//, "")}:${c.id}`;
            cmds.push({ pluginId: p.id, pluginName: p.manifest?.name || p.id, id: c.id, slash: rawSlash, title: c.title || c.description || c.id });
          }
        }
        setPluginSlashCmds(cmds);
        setPluginStatusBars(Array.isArray(snap?.statusBarItems) ? snap.statusBarItems : []);
        setPluginComposerActs(Array.isArray(snap?.composerActions) ? snap.composerActions : []);
      } catch { /* ignore */ }
      try {
        const prompts = await api.mcp?.prompts?.();
        setMcpPromptItems(Array.isArray(prompts) ? prompts : []);
      } catch { /* ignore */ }
    };
    void loadExt();
    const off = api.onAppChanged?.((what) => {
      if (what === "plugins" || what === "mcp") void loadExt();
    });
    return () => { off?.(); };
  }, []);

  const activeBot = activeBotId ? botMap.get(activeBotId) : undefined;
  const [interruptedRun, setInterruptedRun] = useState<{
    runId: string;
    prompt: string;
    steps: Array<{ phase: string; tool?: string; summary?: string }>;
  } | null>(null);
  const [resumingInterrupted, setResumingInterrupted] = useState(false);
  const [missionState, setMissionState] = useState<{
    contract: {
      missionId: string;
      title: string;
      goal: string;
      domain: string;
      deliverables: Array<{ id: string; title: string; kind: string; passes: boolean; evidence?: string; lastError?: string; awaitingDecisionId?: string }>;
      latestVerify?: { level: string; ok: boolean; summary: string; screenshots?: string[]; at: number };
    } | null;
    roi: { coordCalls: number; productiveCalls: number; productivePct: number; rollupProductiveMs?: number };
    autopilot?: {
      missionId: string;
      status: string;
      waveIndex: number;
      maxWaves: number;
      activeWaveDeliverableIds: string[];
      parkReason?: string;
      lastHandoffPath?: string;
    } | null;
    pendingDecisionsCount?: number;
  } | null>(null);
  const [missionDrawerOpen, setMissionDrawerOpen] = useState(false);
  const [verifyingMission, setVerifyingMission] = useState(false);
  const [pendingDecisions, setPendingDecisions] = useState<Array<{
    id: string;
    botName: string;
    deliverableId?: string;
    title: string;
    context: string;
    options: Array<{ id: string; label: string; impact?: string }>;
  }>>([]);
  const [decisionInboxOpen, setDecisionInboxOpen] = useState(false);

  // 实时加载全局异步待拍板收件箱（human.decision）
  useEffect(() => {
    let alive = true;
    const loadDecisions = () => {
      void getBridge()
        ?.extreme.decisionsList({ status: "pending" })
        .then((rows) => {
          if (alive && Array.isArray(rows)) setPendingDecisions(rows);
        })
        .catch(() => {});
    };
    loadDecisions();
    const offDec = getBridge()?.onDecisionsChanged?.(() => loadDecisions());
    return () => {
      alive = false;
      offDec?.();
    };
  }, []);

  // 实时加载通用交付契约、Autopilot 巡航态与全树 ROI 效能遥测
  useEffect(() => {
    if (!activeSessionId) {
      setMissionState(null);
      return;
    }
    let alive = true;
    const loadMission = () => {
      void getBridge()
        ?.extreme.missionStatus(activeSessionId)
        .then((res) => {
          if (alive && res) setMissionState(res);
        })
        .catch(() => {});
    };
    loadMission();
    const off = getBridge()?.onAppChanged?.((what) => {
      if (what === "mission") loadMission();
    });
    const offAp = getBridge()?.onAutopilotChanged?.(() => loadMission());
    const timer = isBusy ? setInterval(loadMission, 4000) : null;
    return () => {
      alive = false;
      off?.();
      offAp?.();
      if (timer) clearInterval(timer);
    };
  }, [activeSessionId, isBusy]);

  // 会话内断点续跑闭环：打开曾因重启/崩溃中断的会话时，直接在输入框上方呈现一键续跑横幅
  useEffect(() => {
    if (!activeSessionId || isBusy) {
      setInterruptedRun(null);
      return;
    }
    let alive = true;
    void getBridge()
      ?.extreme.journalInterrupted()
      .then((list) => {
        if (!alive) return;
        const hit = (Array.isArray(list) ? list : []).find((r) => r.sessionId === activeSessionId);
        setInterruptedRun(hit ? { runId: hit.runId, prompt: hit.prompt, steps: hit.steps ?? [] } : null);
      })
      .catch(() => {
        if (alive) setInterruptedRun(null);
      });
    return () => {
      alive = false;
    };
  }, [activeSessionId, isBusy]);

  const visibleStatusBars = useMemo(() => {
    const blocked = new Set(activeBot?.disabledPlugins ?? []);
    return pluginStatusBars.filter((x) => !blocked.has(x.pluginId));
  }, [pluginStatusBars, activeBot?.disabledPlugins]);

  const visibleComposerActs = useMemo(() => {
    const blocked = new Set(activeBot?.disabledPlugins ?? []);
    return pluginComposerActs.filter((x) => !blocked.has(x.pluginId));
  }, [pluginComposerActs, activeBot?.disabledPlugins]);

  // 斜杠命令（/）与 @成员 自动补全候选（自动聚合内置命令 + 插件斜杠命令 + MCP Prompt 模板）
  const suggestionMenu = useMemo(() => {
    if (isBusy) return null;
    if (input.startsWith("/") && !input.includes(" ")) {
      const kw = input.toLowerCase();
      const blockedPlugins = new Set(activeBot?.disabledPlugins ?? []);
      const blockedMcps = new Set(activeBot?.disabledMcpServers ?? []);
      const dynamicSlash: Array<{ key: string; label: string; sub: string; badge: string; insert: string }> = [
        ...SLASH_COMMANDS.map((c) => ({ key: c.cmd, label: c.cmd.trim(), sub: c.desc, badge: c.badge, insert: c.cmd })),
        ...pluginSlashCmds
          .filter((c) => !blockedPlugins.has(c.pluginId))
          .map((c) => ({
            key: `plg:${c.pluginId}:${c.id}`,
            label: c.slash,
            sub: `${c.title} · ${c.pluginName}`,
            badge: "插件命令",
            insert: c.slash,
          })),
        ...mcpPromptItems
          .filter((p) => !blockedMcps.has(p.serverId))
          .map((p) => ({
            key: `mcpp:${p.serverId}:${p.name}`,
            label: `/mcp:${p.serverId}/${p.name}`,
            sub: p.description || `加载 ${p.serverId} 的 MCP Prompt 模板`,
            badge: "MCP 模板",
            insert: `/mcp:${p.serverId}/${p.name}`,
          })),
      ];
      const matched = dynamicSlash.filter(
        (c) => c.label.toLowerCase().startsWith(kw) || c.label.toLowerCase().includes(kw.slice(1)),
      );
      if (!matched.length) return null;
      return {
        kind: "slash" as const,
        items: matched.slice(0, 10),
      };
    }
    const atMatch = input.match(/(?:^|\s)@([^\s@]*)$/);
    if (atMatch) {
      const kw = (atMatch[1] ?? "").toLowerCase();
      const pool = activeGroup
        ? activeGroup.members.map((id) => botMap.get(id)).filter((b): b is BotItem => !!b)
        : bots;
      const matched = pool.filter((b) => !kw || b.name.toLowerCase().includes(kw) || b.role.toLowerCase().includes(kw));
      if (!matched.length) return null;
      return {
        kind: "mention" as const,
        prefixLen: (atMatch[1] ?? "").length + 1,
        items: matched.slice(0, 6).map((b) => ({
          key: b.id,
          label: `@${b.name}`,
          sub: b.role || "智能体",
          badge: b.isMaster ? "主控" : "成员",
          insert: `@${b.name} `,
        })),
      };
    }
    return null;
  }, [input, isBusy, activeGroup, botMap, bots, pluginSlashCmds, mcpPromptItems, activeBot?.disabledPlugins, activeBot?.disabledMcpServers]);

  useEffect(() => {
    setSuggestIdx(0);
  }, [suggestionMenu?.kind, suggestionMenu?.items.length]);

  const flashNotice = useCallback(
    (msg: string) => {
      pushToast({ tone: "info", title: msg });
    },
    [pushToast],
  );

  const handleSendRef = useRef<(override?: string) => Promise<void>>(async () => {});

  // M4：实时同步当前会话正在运行的独立子委派列表（即使“仅停主控”后子 Bot 仍在跑，也继续显示其进度并支持单独取消）
  useEffect(() => {
    if (!activeSessionId) {
      setActiveDelegations([]);
      setStopMenuOpen(false);
      return;
    }
    if (!isBusy) setStopMenuOpen(false);
    if (!isChatActive) return;
    let cancelled = false;
    const poll = async () => {
      const list = await getBridge()?.chat?.listDelegations?.(activeSessionId).catch(() => []);
      if (!cancelled && Array.isArray(list)) {
        setActiveDelegations(list);
        if (list.length > 0) setDelegationTick((t) => (t + 1) % 10000);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), isBusy ? 1500 : 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeSessionId, isBusy, isChatActive]);

  const formatElapsedLabel = (ms: number) => {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const min = Math.floor(sec / 60);
    const rem = sec % 60;
    return min < 60 ? `${min}m${rem > 0 ? `${rem}s` : ""}` : `${Math.floor(min / 60)}h${min % 60}m`;
  };

  const handleSteerNow = async (overrideText?: string, overrideTarget?: "auto" | "master" | "children" | string) => {
    const text = (overrideText ?? input).trim();
    if (!text) return;
    const target = overrideTarget ?? steerTarget;
    const res = await steerActiveSession(text, { target });
    if (res?.ok) {
      if (!overrideText) setInput("");
      playSound("dispatch", soundEnabled);
      flashNotice(res.message || "已提交实时纠偏（将在当前步骤完成后生效）");
    } else {
      flashNotice(res?.error || "当前会话未在运行，请直接发送消息");
    }
    textareaRef.current?.focus();
  };

  const handleForkParallel = async () => {
    const text = input.trim();
    if (!text) return;
    setInput("");
    const lastMsg = messages[messages.length - 1];
    if (activeSessionId && lastMsg?.id != null && !activeGroup) {
      const forked = await getBridge()?.threads?.forkFrom?.(activeSessionId, lastMsg.id).catch(() => null);
      if (forked?.id) {
        await selectSession(forked.id);
        await sendMessage(text);
        playSound("dispatch", soundEnabled);
        flashNotice("已分叉新分支并行执行，原任务继续不受干扰");
        return;
      }
    }
    await newThread();
    await sendMessage(text);
  };

  const handleSend = async (override?: string) => {
    const text = (override ?? input).trim();
    if (text === "/org" || text.startsWith("/org ")) {
      const orgDesc = text.slice(4).trim();
      setInput("");
      useAppStore.getState().openOrgArchitect(
        orgDesc ? { scenario: orgDesc, autoGenerate: true } : undefined,
      );
      return;
    }
    if (isBusy && !override) {
      if ((!text && attachments.length === 0) || !activeSessionId) return;
      if (activeGroup) {
        // 群聊进行中直接走真实 groups.interject 动态插话，精准插入圆桌队列！
        const pendingAtts = attachments.map((a) => ({
          type: a.type,
          path: a.path,
          name: a.name,
          dataUrl: a.dataUrl,
          size: a.size,
        }));
        setInput("");
        setAttachments([]);
        playSound("tick", soundEnabled);
        flashNotice("已向正在进行的圆桌接力注入实时插话");
        await sendMessage(text, { attachments: pendingAtts });
        textareaRef.current?.focus();
        return;
      }
      // M4 四态默认：运行中 Enter 安全入队，零打断（⌘Enter 或点按钮走实时纠偏），同时保留附件与目标会话绑定
      const pendingAtts = attachments.map((a) => ({
        type: a.type,
        path: a.path,
        name: a.name,
        dataUrl: a.dataUrl,
        size: a.size,
      }));
      enqueuePrompt(activeSessionId, text, pendingAtts.length ? pendingAtts : undefined, {
        botId: activeBotId,
        groupId: activeGroupId,
      });
      setInput("");
      setAttachments([]);
      playSound("tick", soundEnabled);
      flashNotice("已加入待办队列（本轮结束后自动执行，切走会话也会按序执行）");
      textareaRef.current?.focus();
      return;
    }
    if (!text && attachments.length === 0) return;
    if (text === "/compact") {
      setInput("");
      flashNotice(await compactActiveSession());
      return;
    }
    if (text === "/new") {
      setInput("");
      await newThread();
      flashNotice("已开启新对话线程");
      textareaRef.current?.focus();
      return;
    }
    if (text === "/diff") {
      setInput("");
      openStage("diffs");
      return;
    }
    if (text === "/browser") {
      setInput("");
      openStage("browser");
      return;
    }
    if (text === "/board") {
      setInput("");
      setSpace("board");
      return;
    }
    if (text.startsWith("/issue ")) {
      const issueTitle = text.slice(7).trim();
      if (issueTitle) {
        setInput("");
        await getBridge()?.issues.create({
          title: issueTitle,
          priority: "medium",
          assigneeBotId: activeBotId || undefined,
          autoStart: false,
        });
        await refreshIssues();
        pushToast({ tone: "success", title: `已创建任务单：${issueTitle}` });
        return;
      }
    }
    // G23：执行 MCP Prompt 模板（/mcp:<server>/<prompt>）→ 渲染后填入输入框供确认发送
    if (text.startsWith("/mcp:")) {
      const rest = text.slice(5).trim();
      const slashIdx = rest.indexOf("/");
      if (slashIdx > 0) {
        const srvId = rest.slice(0, slashIdx);
        const promptName = rest.slice(slashIdx + 1).split(/\s+/)[0]!;
        setInput("");
        try {
          const rendered = await getBridge()?.mcp?.getPrompt?.(srvId, promptName, {});
          if (rendered) {
            setInput(String(rendered));
            pushToast({ tone: "success", title: `已载入 MCP 模板「${promptName}」`, detail: "已填入输入框，可微调后发送" });
            requestAnimationFrame(() => textareaRef.current?.focus());
          }
        } catch (err) {
          pushToast({ tone: "error", title: "加载 MCP 模板失败", detail: formatError(err) });
        }
        return;
      }
    }
    // G23：执行已注册的插件斜杠命令
    if (text.startsWith("/")) {
      const [cmdToken, ...argParts] = text.split(/\s+/);
      const hitPluginCmd = pluginSlashCmds.find((c) => c.slash.toLowerCase() === cmdToken?.toLowerCase());
      if (hitPluginCmd) {
        setInput("");
        try {
          const r = await getBridge()?.plugins?.executeCommand?.(hitPluginCmd.pluginId, hitPluginCmd.id, {
            input: argParts.join(" "),
          });
          pushToast({ tone: "success", title: `${hitPluginCmd.pluginName} · ${hitPluginCmd.title}`, detail: r?.output || "命令已执行" });
        } catch (err) {
          pushToast({ tone: "error", title: "插件命令执行失败", detail: formatError(err) });
        }
        return;
      }
    }
    const atts = [...attachments];
    if (!override) {
      setInput("");
      setAttachments([]);
    }
    setStick(true);
    scrollToBottom("auto");
    await sendMessage(text, { attachments: atts });
  };
  handleSendRef.current = handleSend;

  const applySuggestion = (item: { insert: string }) => {
    if (!suggestionMenu) return;
    if (suggestionMenu.kind === "slash") {
      if (item.insert.endsWith(" ")) {
        setInput(item.insert);
        textareaRef.current?.focus();
      } else {
        setInput("");
        void handleSend(item.insert);
      }
      return;
    }
    setInput((prev) => prev.slice(0, prev.length - suggestionMenu.prefixLen) + item.insert);
    textareaRef.current?.focus();
  };

  // 原地干净重试：先删掉报错/旧助手气泡及上一条重复用户气泡，再重新发送原指令，彻底杜绝消息重复堆叠与报错残留污染上下文
  const handleCleanRetry = useCallback(
    async (sessionId: string, assistantMsgId: number | undefined, prevUserMsgId: number | undefined, prompt: string) => {
      if (!prompt.trim()) return;
      if (assistantMsgId != null) {
        await deleteMessage(sessionId, assistantMsgId).catch(() => {});
      }
      if (prevUserMsgId != null) {
        await deleteMessage(sessionId, prevUserMsgId).catch(() => {});
      }
      void handleSendRef.current(prompt);
    },
    [deleteMessage],
  );

  // 一键从断点继续：若当前气泡是纯报错气泡则先清理该报错气泡，再发送结构化接力指令，无需用户手打「继续」
  const handleContinueBreakpoint = useCallback(
    async (sessionId: string, assistantMsgId: number | undefined, isErrorBubble: boolean) => {
      if (isErrorBubble && assistantMsgId != null) {
        await deleteMessage(sessionId, assistantMsgId).catch(() => {});
      }
      void handleSendRef.current("请基于上文已完成并落盘的进度，从刚才中断处直接继续推进剩余步骤，切勿重复已完成的工作。");
    },
    [deleteMessage],
  );

  // 稳定回调，保障 React.memo(MessageItem) 在打字时不重渲染整条消息列表
  const handleRegenerate = useCallback((prompt: string) => {
    if (!prompt.trim()) return;
    void handleSendRef.current(prompt);
  }, []);

  const handleReusePrompt = useCallback((prompt: string) => {
    setInput(prompt);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(prompt.length, prompt.length);
      }
    });
  }, []);

  const handleQuote = useCallback((text: string) => {
    const snippet = text
      .trim()
      .split(/\r?\n/)
      .slice(0, 4)
      .map((line) => `> ${line}`)
      .join("\n");
    const clipped = snippet.length > 260 ? `${snippet.slice(0, 260)}…` : snippet;
    setInput((prev) => `${clipped}\n\n${prev}`);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, []);

  const handlePreviewImage = useCallback((img: { src: string; alt: string; path?: string; caption?: string }) => {
    const gallery = sessionImagesRef.current;
    const hitIdx = gallery.findIndex(
      (x) => (img.path && x.path === img.path) || x.src === img.src,
    );
    if (hitIdx >= 0 && gallery.length > 0) {
      setLightboxState({ items: gallery, index: hitIdx });
    } else {
      setLightboxState({ items: [img], index: 0 });
    }
  }, []);

  const handleSelectSuggestion = useCallback((text: string) => {
    if (!text.trim()) return;
    void handleSendRef.current(text);
  }, []);

  const handleDeleteMessage = useCallback(
    (sessionId: string, msgId: number) => {
      void deleteMessage(sessionId, msgId);
    },
    [deleteMessage],
  );

  // 提问目录（长会话按用户轮次快速跳转）
  const userTurns = useMemo(() => {
    const out: Array<{ idx: number; label: string; time: string }> = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]!;
      const isInbound = m.from === "webhook" || m.from === "inbound" || (!!m.meta?.webhook && m.role === "user");
      if (m.role !== "user" || isInbound) continue;
      const raw = extractMsgPlainText(m).replace(/\s+/g, " ").trim();
      const label = raw ? (raw.length > 36 ? `${raw.slice(0, 35)}…` : raw) : "[附件消息]";
      const time = m.createdAt > 0 ? new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
      out.push({ idx: i, label, time });
    }
    return out;
  }, [messages]);

  const jumpToMessageIndex = useCallback(
    (idx: number) => {
      setOutlineOpen(false);
      setStick(false);
      const neededLimit = messages.length - idx + 10;
      if (neededLimit > visibleMsgLimit) {
        setVisibleMsgLimit(neededLimit);
        setTimeout(() => {
          document.getElementById(`chat-msg-${idx}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
      } else {
        requestAnimationFrame(() => {
          document.getElementById(`chat-msg-${idx}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    },
    [messages.length, visibleMsgLimit, setStick],
  );

  const probeImageDimensions = (id: string, dataUrl: string) => {
    const img = new Image();
    img.onload = () => {
      setAttachments((prev) =>
        prev.map((x) => (x.id === id ? { ...x, width: img.naturalWidth, height: img.naturalHeight } : x)),
      );
    };
    img.src = dataUrl;
  };

  const ingestFiles = (files: FileList | null) => {
    if (!files?.length) return;
    Array.from(files)
      .slice(0, 12)
      .forEach((f) => {
        let nativePath = f.name;
        try {
          nativePath = getBridge()?.files.pathOf(f) || f.name;
        } catch {
          nativePath = f.name;
        }
        const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        const isImg = f.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name);
        if (isImg) {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || "");
            setAttachments((prev) => [
              ...prev,
              { id, type: "image", name: f.name, path: nativePath, dataUrl, size: f.size, mime: f.type },
            ]);
            if (dataUrl) probeImageDimensions(id, dataUrl);
          };
          reader.readAsDataURL(f);
        } else {
          setAttachments((prev) => [
            ...prev,
            { id, type: "file", name: f.name, path: nativePath, size: f.size, mime: f.type },
          ]);
        }
      });
  };

  const handleCaptureRegion = async () => {
    const api = getBridge();
    if (!api?.quickbar?.captureRegion || capturingShot) return;
    setCapturingShot(true);
    try {
      const res = await api.quickbar.captureRegion();
      if (res && !res.cancelled && res.dataUrl) {
        const id = `shot-${Date.now().toString(36)}`;
        const name = res.path?.split("/").pop() || `框选截屏-${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).replace(/:/g, "")}.png`;
        const approxBytes = Math.round((res.dataUrl.length * 3) / 4);
        setAttachments((prev) => [
          ...prev,
          { id, type: "image", name, path: res.path, dataUrl: res.dataUrl, size: approxBytes, mime: "image/png" },
        ]);
        probeImageDimensions(id, res.dataUrl);
        pushToast({ tone: "success", title: "框选截屏已加入附件托盘" });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "截屏失败", detail: formatError(e) });
    } finally {
      setCapturingShot(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items?.length) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.kind === "file") {
        const f = it.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (!pastedFiles.length) return;
    e.preventDefault();
    pastedFiles.slice(0, 8).forEach((f, idx) => {
      const id = `paste-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
      if (f.type.startsWith("image/")) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          const ext = (f.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "");
          const name =
            f.name && f.name !== "image.png"
              ? f.name
              : `剪贴板截图-${Date.now().toString(36).slice(-4)}${idx ? `-${idx}` : ""}.${ext}`;
          setAttachments((prev) => [...prev, { id, type: "image", name, dataUrl, size: f.size, mime: f.type }]);
          if (dataUrl) probeImageDimensions(id, dataUrl);
        };
        reader.readAsDataURL(f);
      } else {
        let nativePath = f.name;
        try { nativePath = getBridge()?.files.pathOf(f) || f.name; } catch { /* ignore */ }
        setAttachments((prev) => [...prev, { id, type: "file", name: f.name, path: nativePath, size: f.size, mime: f.type }]);
      }
    });
    pushToast({ tone: "info", title: `已从剪贴板附带 ${pastedFiles.length} 个文件` });
  };

  const handleExport = async (fmt: "md" | "html" | "png" | "trace") => {
    const api = getBridge();
    if (!api || !activeSessionId || exporting) return;
    setExportMenuOpen(false);
    setExporting(true);
    try {
      let savedPath: string | null = null;
      let extraDetail = "";
      if (fmt === "md") {
        savedPath = (await api.sessions.export(activeSessionId)) as string | null;
      } else if (fmt === "trace") {
        const r = await api.extreme.exportTimeCapsule(activeSessionId);
        savedPath = r?.ok ? (r.path ?? null) : null;
        if (r?.redactedSecretsCount) extraDetail = `（DLP 已自动脱敏 ${r.redactedSecretsCount} 处敏感凭证）`;
      } else {
        const r = (await api.share.export(activeSessionId, fmt)) as { path?: string } | null;
        savedPath = r?.path ?? null;
      }
      if (savedPath) {
        pushToast({
          tone: "success",
          title: fmt === "trace" ? `已导出脱敏时间胶囊${extraDetail}` : `已导出对话（${fmt.toUpperCase()}）`,
          detail: savedPath,
          action: {
            label: "在 Finder 中显示",
            onClick: () => {
              void api.system.reveal(savedPath!);
            },
          },
        });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "导出失败", detail: formatError(err) });
    } finally {
      setExporting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestionMenu && suggestionMenu.items.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSuggestIdx((i) => (i + 1) % suggestionMenu.items.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSuggestIdx((i) => (i - 1 + suggestionMenu.items.length) % suggestionMenu.items.length);
        return;
      }
      if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && !e.nativeEvent.isComposing) {
        e.preventDefault();
        const chosen = suggestionMenu.items[suggestIdx] ?? suggestionMenu.items[0];
        if (chosen) applySuggestion(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setInput((prev) => (suggestionMenu.kind === "slash" ? "" : `${prev} `));
        return;
      }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && isBusy && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSteerNow();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleAppRef = useCallback(
    (type: string, id: string) => {
      const decodeSafe = (v: string) => {
        try { return decodeURIComponent(v); } catch { return v; }
      };
      const routeHubTarget = (raw: string) => {
        const key = raw.trim().toLowerCase();
        if (key === "notifications" || key === "notification" || key === "general" || key === "appearance") {
          setSpace("settings", "general");
        } else if (key === "vault" || key === "security" || key === "access" || key === "consent") {
          setSpace("settings", "security");
        } else if (key === "voice" || key === "image" || key === "projects" || key === "project" || key === "instructions") {
          setSpace("settings", "voice");
        } else if (key === "mobile" || key === "share") {
          setSpace("settings", "mobile");
        } else if (key === "env") {
          setSpace("settings", "env");
        } else if (key === "about") {
          setSpace("settings", "about");
        } else if (key === "task" || key === "tasks") {
          setSpace("automation", "tasks");
        } else if (key === "webhooks" || key === "webhook" || key === "gateway" || key === "channels") {
          setSpace("automation", "channels");
        } else if (key === "pipelines" || key === "pipeline") {
          setSpace("automation", "pipelines");
        } else if (key === "skill" || key === "skills") {
          setSpace("capabilities", "skills");
        } else if (key === "mcp") {
          setSpace("capabilities", "mcp");
        } else if (key === "integrations") {
          setSpace("capabilities", "integrations");
        } else if (key === "cli") {
          setSpace("settings", "cli");
        } else if (key === "playbooks") {
          setSpace("capabilities", "playbooks");
        } else if (key === "compute") {
          setSpace("capabilities", "compute");
        } else if (key === "memory") {
          setSpace("assets", "memory");
        } else if (key === "kb") {
          setSpace("assets", "kb");
        } else {
          setSpace("settings", "models");
        }
      };

      if (type === "file" && id) {
        const targetPath = decodeSafe(id);
        useAppStore.getState().openFileInCanvas({ path: targetPath });
      } else if (type === "bot" && id) {
        const decoded = decodeSafe(id);
        const target = bots.find((b) => b.id === id || b.id === decoded || b.name === decoded);
        void selectBot(target ? target.id : decoded);
      } else if (type === "group" && id) {
        const decoded = decodeSafe(id);
        const target = groups.find((g) => g.id === id || g.id === decoded || g.name === decoded);
        if (target) void selectGroup(target.id);
      } else if (type === "session" && id) {
        void selectSession(decodeSafe(id));
      } else if (type === "org") {
        const sc = id ? decodeSafe(id) : "";
        useAppStore.getState().openOrgArchitect(sc ? { scenario: sc, autoGenerate: true } : undefined);
      } else if (type === "settings") {
        routeHubTarget(id || "models");
      } else {
        routeHubTarget(type);
      }
    },
    [bots, groups, setSpace, selectBot, selectGroup, selectSession],
  );

  const toggleStageTab = (tab: "diffs" | "browser" | "artifact" | "timeline") => {
    if (stageOpen && stageTab === tab) closeStage();
    else openStage(tab);
  };

  const startDemoRecord = async () => {
    if (!activeBotId) return;
    try {
      await getBridge()?.demo.start(activeBotId, { sessionId: activeSessionId ?? undefined });
      setDemoBarCollapsed(false);
      setConfirmCancelDemo(false);
      await refreshDemoStatus(activeBotId);
      requestAnimationFrame(() => textareaRef.current?.focus());
      flashNotice("已开启「教一遍」录制：直接发指令走一遍流程，随时可再次点击顶栏按钮收起或退出。");
    } catch (e) {
      flashNotice(formatError(e));
    }
  };

  const cancelDemoRecord = async (force = false) => {
    if (!activeBotId) return;
    const stepsCnt = demoStatus?.stepCount ?? 0;
    if (stepsCnt > 0 && !force) {
      setConfirmCancelDemo(true);
      return;
    }
    setConfirmCancelDemo(false);
    setDemoBarCollapsed(false);
    await getBridge()?.demo.cancel(activeBotId);
    await refreshDemoStatus(activeBotId);
    flashNotice("已退出「教一遍」录制");
  };

  const handleHeaderDemoClick = () => {
    if (!demoStatus?.recording) {
      void startDemoRecord();
      return;
    }
    // 0 步时再次点击顶栏按钮直接干净退出（符合「点一下开、再点一下关」直觉）
    if (demoStatus.stepCount === 0 && !demoBarCollapsed) {
      void cancelDemoRecord(true);
      return;
    }
    // 已录步骤时点击顶栏按钮收起/展开控制台，防误删已录成果
    setDemoBarCollapsed((v) => !v);
    setConfirmCancelDemo(false);
  };

  const finishDemoRecord = async () => {
    if (!activeBotId || savingDemo) return;
    if (!demoStatus?.stepCount) {
      flashNotice("当前已录 0 步：请先发指令让智能体执行至少 1 个工具步骤（文件/终端/浏览器/MCP），再点完成编译。");
      return;
    }
    setSavingDemo(true);
    try {
      await getBridge()?.demo.finish(activeBotId, {
        name: demoSaveName.trim() || undefined,
        cron: demoCron || undefined,
        testNow: demoTestNow || undefined,
      });
      setDemoSaveName("");
      setDemoCron("");
      setDemoTestNow(false);
      await refreshDemoStatus(activeBotId);
      pushToast({
        tone: "success",
        title: "已将演示步骤编译为永久可复用技能",
        detail: demoCron ? "已同步挂载定时例行重跑，可在「能力 → 技能管理」查看" : "可在「能力 → 技能管理」查看或直接呼唤执行",
      });
    } catch (e) {
      flashNotice(formatError(e));
    } finally {
      setSavingDemo(false);
    }
  };

  // 全域无闪烁拖拽上传处理
  const handleMainDragEnter = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };
  const handleMainDragOver = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
  };
  const handleMainDragLeave = (e: React.DragEvent<HTMLElement>) => {
    if (!dragOver) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };
  const handleMainDrop = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.files?.length) {
      dragDepthRef.current = 0;
      setDragOver(false);
      return;
    }
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    ingestFiles(e.dataTransfer.files);
    textareaRef.current?.focus();
  };

  // 加载更早历史前保存滚动锚点
  const handleLoadOlderMessages = () => {
    const el = scrollContainerRef.current;
    if (el) {
      loadMoreAnchorRef.current = { prevHeight: el.scrollHeight, prevTop: el.scrollTop };
    }
    setVisibleMsgLimit((n) => n + 100);
  };

  const pendingConsents = consents.filter((c) => !activeSessionId || !c.sessionId || c.sessionId === activeSessionId);
  // 严格按当前会话作用域隔离：仅展示由当前会话（originSessionId === activeSessionId）派生的后台子任务/子委派状态，绝不让其他无关看板旧工单串进新对话干扰用户
  const sessionOwnedIssues = useMemo(
    () =>
      activeSessionId
        ? issues.filter((i) => i.originSessionId === activeSessionId || i.sessionId === activeSessionId)
        : [],
    [issues, activeSessionId],
  );
  const sessionChildSessionIds = useMemo(() => {
    const set = new Set<string>();
    for (const it of sessionOwnedIssues) {
      if (it.sessionId) set.add(it.sessionId);
    }
    for (const d of activeDelegations) {
      if (bot?.id) {
        set.add(`b2b-${bot.id}-${d.toBotId}`);
      }
    }
    return set;
  }, [sessionOwnedIssues, activeDelegations, bot?.id]);
  const sessionDelegatedBotIds = useMemo(() => {
    const set = new Set<string>();
    for (const it of sessionOwnedIssues) {
      if (it.assigneeBotId) set.add(it.assigneeBotId);
      if (it.reviewerBotId) set.add(it.reviewerBotId);
    }
    for (const d of activeDelegations) {
      set.add(d.toBotId);
    }
    return set;
  }, [sessionOwnedIssues, activeDelegations]);
  const backgroundConsents = useMemo(
    () =>
      consents.filter(
        (c) =>
          Boolean(activeSessionId && c.sessionId && c.sessionId !== activeSessionId) &&
          (sessionChildSessionIds.has(c.sessionId!) || sessionDelegatedBotIds.has(c.botId)),
      ),
    [consents, activeSessionId, sessionChildSessionIds, sessionDelegatedBotIds],
  );
  // 正在由 AI 独立审阅官后台自动核查中（liveIssueRuns 活跃）的子任务绝不假报成「待人工验收」
  const reviewGateIssues = useMemo(
    () => sessionOwnedIssues.filter((i) => i.status === "in_review" && !liveIssueRuns[i.id]),
    [sessionOwnedIssues, liveIssueRuns],
  );
  const blockedByReviewCount = useMemo(() => {
    if (reviewGateIssues.length === 0) return 0;
    const revIds = new Set(reviewGateIssues.map((r) => r.id));
    return sessionOwnedIssues.filter((i) => i.status !== "done" && i.blockedBy.some((b) => revIds.has(b))).length;
  }, [sessionOwnedIssues, reviewGateIssues]);
  const backgroundLiveIssues = useMemo(() => {
    if (!activeSessionId) return [];
    const ownedIds = new Set(sessionOwnedIssues.map((i) => i.id));
    return Object.values(liveIssueRuns).filter(
      (r) => r.sessionId !== activeSessionId && ownedIds.has(r.issueId),
    );
  }, [liveIssueRuns, activeSessionId, sessionOwnedIssues]);
  // 若当前会话存在活跃流式草稿，过滤掉可能来自数据库 400ms 崩溃保护的尾部 partial 草稿，杜绝同条消息双份显示
  const displayMessages = useMemo(() => {
    if (!live || messages.length === 0) return messages;
    const last = messages[messages.length - 1];
    if (last?.meta?.partial && last.role === "assistant" && (!live.botId || last.from === live.botId)) {
      return messages.slice(0, -1);
    }
    return messages;
  }, [messages, live]);
  const sliceStart = Math.max(0, displayMessages.length - visibleMsgLimit);
  const visibleMessages = useMemo(() => displayMessages.slice(sliceStart), [displayMessages, sliceStart]);
  const renderSegments = useMemo(() => {
    type Segment =
      | {
          kind: "delegate-group";
          key: string;
          showDivider: boolean;
          createdAt: number;
          entries: Array<{ idx: number; msg: ChatMsg }>;
        }
      | {
          kind: "message";
          key: string;
          showDivider: boolean;
          idx: number;
          msg: ChatMsg;
        };
    const out: Segment[] = [];
    for (let sliceIdx = 0; sliceIdx < visibleMessages.length; sliceIdx++) {
      const m = visibleMessages[sliceIdx];
      const idx = sliceStart + sliceIdx;
      const prevMsg = sliceIdx > 0 ? visibleMessages[sliceIdx - 1] : undefined;
      const showDivider = shouldShowDivider(prevMsg, m);
      if (isDelegateEventMsg(m)) {
        const last = out[out.length - 1];
        if (!showDivider && last && last.kind === "delegate-group") {
          last.entries.push({ idx, msg: m });
          continue;
        }
        out.push({
          kind: "delegate-group",
          key: `del-${m.id ?? `${m.createdAt}-${idx}`}`,
          showDivider,
          createdAt: m.createdAt,
          entries: [{ idx, msg: m }],
        });
      } else {
        out.push({
          kind: "message",
          key: String(m.id ?? `${m.createdAt}-${idx}`),
          showDivider,
          idx,
          msg: m,
        });
      }
    }
    return out;
  }, [visibleMessages, sliceStart]);

  // 收集当前会话（含实时流式输出）的全部图片，供 Lightbox 上下张切换与底部缩略图条浏览
  const sessionImages = useMemo(() => {
    const list: LightboxImageItem[] = [];
    for (const m of displayMessages) {
      if (!Array.isArray(m.content)) continue;
      for (const b of m.content) {
        const img = resolveImageBlock(b);
        if (img) list.push(img);
      }
    }
    if (live?.blocks?.length) {
      for (const b of live.blocks) {
        const img = resolveImageBlock(b);
        if (img) list.push(img);
      }
    }
    return list;
  }, [displayMessages, live?.blocks]);
  sessionImagesRef.current = sessionImages;

  // 预先为每条助手消息计算上一条用户指令及消息 ID（支持零重复原地干净重试）
  const prevUserByIndex = useMemo(() => {
    const out = new Map<number, { text: string; msgId?: number }>();
    let lastUser = "";
    let lastUserId: number | undefined;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]!;
      if (m.role === "user") {
        lastUser = Array.isArray(m.content)
          ? m.content.filter((b: any) => b.type === "text").map((b: any) => String(b.text ?? "")).join("\n")
          : String(m.content ?? "");
        lastUserId = m.id;
      } else if (m.role === "assistant" && lastUser.trim()) {
        out.set(i, { text: lastUser, msgId: lastUserId });
      }
    }
    return out;
  }, [messages]);

  const planDoneCount = plan ? plan.steps.filter((s) => s.status === "done").length : 0;
  const sessionArtifactCount = useMemo(
    () => collectSessionArtifacts(displayMessages, checkpoints, live?.blocks).length,
    [displayMessages, checkpoints, live?.blocks],
  );

  return (
    <main
      onDragEnter={handleMainDragEnter}
      onDragOver={handleMainDragOver}
      onDragLeave={handleMainDragLeave}
      onDrop={handleMainDrop}
      className="@container/chat relative flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]"
    >
      {/* 全区拖拽上传提示覆盖层 */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-canvas)]/88 backdrop-blur-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Upload className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">松开鼠标即可附带图片或文件</p>
          <p className="mt-1 text-xs text-[var(--fg-muted)]">单次最多支持 6 个文件，图片将自动生成预览</p>
        </div>
      )}

      {/* 顶栏：容器宽度自适应（@container/chat），强制单行不折行、不重叠、分屏时自动隐藏重复舞台按钮 */}
      <header className="relative flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 titlebar-drag">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <button
            type="button"
            onClick={() => {
              if (zenMode) {
                setZenMode(false);
                setSidebarOpen(true);
              } else {
                setSidebarOpen(!sidebarOpen);
              }
            }}
            title={zenMode ? "退出纯净模式并展开左侧智能体列表" : sidebarOpen ? "收起左侧智能体列表" : "展开左侧智能体列表"}
            aria-label={zenMode ? "退出纯净模式并展开左侧智能体列表" : sidebarOpen ? "收起左侧智能体列表" : "展开左侧智能体列表"}
            className="titlebar-no-drag shrink-0 cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          {zenMode && (
            <button
              type="button"
              onClick={() => {
                setZenMode(false);
                setSidebarOpen(true);
              }}
              className="titlebar-no-drag shrink-0 cursor-pointer rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:opacity-85"
            >
              纯净模式 · 退出
            </button>
          )}
          {activeGroup ? (
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <Users className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <h1 className="min-w-0 truncate text-sm font-semibold text-[var(--fg-primary)]"># {activeGroup.name}</h1>
              <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] @[480px]/chat:inline-block">
                {activeGroup.members.length} 人协作
              </span>
              <button
                type="button"
                title="将群公告板中已敲定的【已定】决议一键编译为通用交付契约（MissionContract）"
                onClick={async () => {
                  const res = await getBridge()?.extreme.groupCompileMission(activeGroup.id, activeSessionId ?? undefined);
                  if (res?.ok) {
                    pushToast({ tone: "success", title: `已将 ${res.count} 项群决议编译为交付契约` });
                  } else {
                    pushToast({ tone: "info", title: res?.error || "当前暂无可编译的群决议" });
                  }
                }}
                className="titlebar-no-drag hidden shrink-0 cursor-pointer whitespace-nowrap rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium leading-none text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-white @[640px]/chat:inline-flex"
              >
                决议转契约
              </button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <h1
                className="min-w-[4.5rem] max-w-44 truncate text-sm font-semibold text-[var(--fg-primary)]"
                title={bot ? bot.name : "Harness Bot"}
              >
                {bot ? bot.name : "Harness Bot"}
              </h1>
              {activeThread?.title && activeThread.title !== "新会话" ? (
                <span className="hidden max-w-36 min-w-0 truncate text-xs text-[var(--fg-muted)] @[760px]/chat:inline" title={activeThread.title}>
                  / {activeThread.title}
                </span>
              ) : bot?.role ? (
                <span className="hidden max-w-28 shrink-0 truncate rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] @[680px]/chat:inline-block">
                  {bot.role}
                </span>
              ) : null}
              {bot &&
                (() => {
                  const effProv =
                    (bot.providerId ? providerList.find((p) => p.id === bot.providerId) : undefined) ??
                    providerList.find((p) => p.isDefault) ??
                    providerList[0];
                  if (!effProv) return null;
                  const isCli = effProv.kind === "cli";
                  const cliTag = effProv.cliName || effProv.name || effProv.id;
                  const sdkOverride =
                    bot.agentCli === "opencode-sdk" || bot.agentCli === "codex-sdk" || bot.agentCli === "claude-sdk"
                      ? bot.agentCli
                      : null;
                  const badgeText = sdkOverride
                    ? `⚡ ${sdkOverride}`
                    : isCli
                      ? `🟢 CLI 额度 · ${cliTag}`
                      : `⚡ OpenCode SDK · ${bot.model || effProv.model || effProv.name || "API"}`;
                  const badgeTitle = sdkOverride
                    ? `该智能体已显式锁定编码引擎：${sdkOverride}`
                    : isCli
                      ? `当前对话与写代码均直接驱动本机「${cliTag}」CLI，100% 走该软件 CLI 订阅额度（不扣第三方 API Key）`
                      : `当前走「${effProv.name || effProv.id}」API / Base URL 额度，工程开发默认由内置官方 OpenCode SDK 驱动`;
                  return (
                    <button
                      type="button"
                      onClick={() => setEditingBotId(bot.id)}
                      title={badgeTitle}
                      className={`titlebar-no-drag hidden max-w-44 shrink-0 cursor-pointer truncate rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors @[880px]/chat:inline-block ${
                        isCli && !sdkOverride
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 hover:border-emerald-500 dark:text-emerald-400"
                          : "border-indigo-500/30 bg-indigo-500/10 text-indigo-600 hover:border-indigo-500 dark:text-indigo-400"
                      }`}
                    >
                      {badgeText}
                    </button>
                  );
                })()}
              {missionState &&
                (missionState.contract || missionState.roi.coordCalls + missionState.roi.productiveCalls >= 2) &&
                (() => {
                  const totalCalls = missionState.roi.productiveCalls + missionState.roi.coordCalls;
                  const toneClass =
                    totalCalls < 4
                      ? "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:border-[var(--accent)]/50"
                      : missionState.roi.productivePct >= 60
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : missionState.roi.productivePct >= 35
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400";
                  return (
                    <button
                      type="button"
                      onClick={() => setMissionDrawerOpen((v) => !v)}
                      title={`实质产出占比 ${missionState.roi.productivePct}%（实质 ${missionState.roi.productiveCalls} 次 / 协调 ${missionState.roi.coordCalls} 次）· 点击查看交付契约与分级验证`}
                      className={`titlebar-no-drag hidden shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] leading-tight transition-colors @[820px]/chat:inline-flex ${toneClass}`}
                    >
                      {missionState.contract
                        ? `契约 ${missionState.contract.deliverables.filter((d) => d.passes).length}/${missionState.contract.deliverables.length} · ROI ${missionState.roi.productivePct}%${missionState.autopilot?.status === "running" ? ` · W${missionState.autopilot.waveIndex}` : ""}`
                        : `ROI ${missionState.roi.productivePct}%`}
                    </button>
                  );
                })()}
              {pendingDecisions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMissionDrawerOpen(false);
                    setDecisionInboxOpen((v) => !v);
                  }}
                  title="全局异步拍板收件箱：点击选项后将自动唤醒挂起的任务分支继续执行"
                  className="titlebar-no-drag inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium leading-tight text-amber-600 transition-colors hover:bg-amber-500/25 dark:text-amber-300"
                >
                  🔔 待拍板 {pendingDecisions.length}
                </button>
              )}
            </div>
          )}
        </div>

        {decisionInboxOpen && pendingDecisions.length > 0 && (
          <div className="titlebar-no-drag absolute left-3 top-full z-50 mt-1.5 w-96 rounded-2xl border border-amber-500/35 bg-[var(--bg-surface)] p-3 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <span className="font-semibold text-[var(--fg-primary)]">🔔 异步拍板收件箱（{pendingDecisions.length}）</span>
              <button
                type="button"
                onClick={() => setDecisionInboxOpen(false)}
                className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                关闭
              </button>
            </div>
            <div className="mt-2 max-h-80 space-y-2.5 overflow-y-auto">
              {pendingDecisions.map((dec) => (
                <div key={dec.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--fg-primary)]">{dec.title}</span>
                    <span className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                      @{dec.botName}{dec.deliverableId ? ` · ${dec.deliverableId}` : ""}
                    </span>
                  </div>
                  {dec.context && (
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-[11px] text-[var(--fg-secondary)]">{dec.context}</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {dec.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.impact || opt.label}
                        onClick={async () => {
                          const r = await getBridge()?.extreme.decisionResolve(dec.id, opt.id);
                          if (r?.ok) {
                            setPendingDecisions((prev) => prev.filter((x) => x.id !== dec.id));
                            pushToast({ tone: "success", title: `已拍板 [${opt.id}] ${opt.label}`, detail: "挂起分支已解除阻塞并自动续跑" });
                          }
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-white"
                      >
                        [{opt.id}] {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {missionDrawerOpen && missionState && (
          <div className="titlebar-no-drag absolute left-3 top-full z-50 mt-1.5 w-80 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
              <span className="truncate font-semibold text-[var(--fg-primary)]">
                {missionState.contract ? missionState.contract.title : "实时 ROI 效能监控"}
              </span>
              <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)]">
                产出 {missionState.roi.productivePct}%
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
              <span>实质调用：{missionState.roi.productiveCalls} 次</span>
              <span>协调通信：{missionState.roi.coordCalls} 次</span>
            </div>
            {missionState.contract && (
              <div className="mt-2.5 max-h-56 space-y-1.5 overflow-y-auto">
                {missionState.contract.deliverables.map((d) => (
                  <div key={d.id} className="rounded-lg bg-[var(--bg-canvas)] px-2 py-1.5">
                    <div className="flex items-center gap-1.5">
                      <span>{d.passes ? "✅" : d.lastError ? "❌" : "⬜"}</span>
                      <span className="truncate font-medium text-[var(--fg-primary)]">[{d.id}] {d.title}</span>
                    </div>
                    {d.lastError && <div className="mt-0.5 truncate text-[10px] text-rose-500">{d.lastError}</div>}
                    {d.passes && d.evidence && <div className="mt-0.5 truncate text-[10px] text-emerald-600 dark:text-emerald-400">{d.evidence}</div>}
                  </div>
                ))}
              </div>
            )}
            {missionState.contract?.latestVerify && (
              <div className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-2 py-1.5 text-[10.5px] text-[var(--fg-secondary)]">
                {missionState.contract.latestVerify.ok ? "✅" : "❌"} {missionState.contract.latestVerify.level}：{missionState.contract.latestVerify.summary}
              </div>
            )}
            {missionState.autopilot && (
              <div className="mt-2 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2 py-1.5 text-[10.5px] text-indigo-700 dark:text-indigo-300">
                🚀 Autopilot 巡航：{missionState.autopilot.status} · Wave #{missionState.autopilot.waveIndex}/{missionState.autopilot.maxWaves}
                {missionState.autopilot.parkReason ? `（${missionState.autopilot.parkReason.slice(0, 60)}）` : ""}
              </div>
            )}
            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
              {activeSessionId && missionState.contract && (
                <button
                  type="button"
                  onClick={async () => {
                    if (missionState.autopilot?.status === "running") {
                      await getBridge()?.extreme.autopilotStop(missionState.contract!.missionId);
                      pushToast({ tone: "info", title: "已停止 Autopilot 长程巡航" });
                    } else {
                      const r = await getBridge()?.extreme.autopilotStart({ sessionId: activeSessionId, botId: activeBotId ?? undefined });
                      pushToast({
                        tone: r?.ok ? "success" : "error",
                        title: r?.ok ? "已启动 Clean-Room 长程巡航" : (r?.error || "启动巡航失败"),
                        detail: r?.ok ? "每波次自动切清爽上下文、防休眠并受客观增量看门狗保护" : undefined,
                      });
                    }
                  }}
                  className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium ${
                    missionState.autopilot?.status === "running"
                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      : "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                  }`}
                >
                  {missionState.autopilot?.status === "running" ? "停止巡航" : "开启长程巡航"}
                </button>
              )}
              {activeSessionId && (
                <button
                  type="button"
                  disabled={verifyingMission}
                  onClick={async () => {
                    setVerifyingMission(true);
                    try {
                      const r = await getBridge()?.extreme.missionVerify(activeSessionId, "L2");
                      if (r?.contract) setMissionState((prev) => (prev ? { ...prev, contract: r.contract } : prev));
                      pushToast({
                        tone: r?.ok ? "success" : "error",
                        title: r?.ok ? "分级验证通过" : "分级验证发现待修项",
                      });
                    } finally {
                      setVerifyingMission(false);
                    }
                  }}
                  className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                >
                  {verifyingMission ? "验证中…" : "一键分级验证"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setMissionDrawerOpen(false)}
                className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                关闭
              </button>
            </div>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1 titlebar-no-drag">
          {!activeGroup && activeBotId && (
            <button
              type="button"
              onClick={() => {
                void newThread().then(() => textareaRef.current?.focus());
              }}
              title="新建空白会话（/new）"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden @[960px]/chat:inline">新对话</span>
            </button>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFindOpen((v) => {
                  const next = !v;
                  if (next) requestAnimationFrame(() => findInputRef.current?.focus());
                  else setFindQuery("");
                  return next;
                });
              }}
              title="在当前会话中查找（⌘F）"
              aria-label="在当前会话中查找"
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg p-1.5 text-[11px] font-medium transition-colors ${
                findOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Search className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}

          {/* 宽容器直接展开：目录 / 导出 / 配置 / 教一遍 */}
          {userTurns.length >= 2 && (
            <div ref={outlineWrapRef} className="relative hidden @[820px]/chat:block">
              <button
                type="button"
                onClick={() => setOutlineOpen((v) => !v)}
                title="会话提问目录（快速跳转到任意轮次）"
                aria-label="会话提问目录"
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                  outlineOpen
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <ListTree className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[1040px]/chat:inline">目录</span>
              </button>
              {outlineOpen && (
                <div className="craft-float anim-enter absolute right-0 top-8 z-40 max-h-80 w-72 overflow-y-auto rounded-xl p-1.5 text-xs">
                  <div className="flex items-center justify-between px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                    <span>会话轮次目录</span>
                    <span className="font-mono tabular-nums">{userTurns.length} 轮</span>
                  </div>
                  {userTurns.map((t, ti) => (
                    <button
                      key={t.idx}
                      type="button"
                      onClick={() => jumpToMessageIndex(t.idx)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                    >
                      <span className="min-w-0 truncate text-[var(--fg-primary)]">
                        <span className="mr-1.5 font-mono text-[10px] text-[var(--fg-muted)]">{ti + 1}.</span>
                        {t.label}
                      </span>
                      {t.time && <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">{t.time}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeSessionId && messages.length > 0 && (
            <div ref={exportWrapRef} className="relative hidden @[820px]/chat:block">
              <button
                type="button"
                disabled={exporting}
                onClick={() => setExportMenuOpen((v) => !v)}
                title="导出当前会话（Markdown / HTML / 长图 PNG / 时间胶囊）"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[1040px]/chat:inline">{exporting ? "导出中" : "导出"}</span>
              </button>
              {exportMenuOpen && (
                <div className="craft-float anim-enter absolute right-0 top-8 z-40 w-44 rounded-xl p-1 text-xs">
                  <button type="button" onClick={() => void handleExport("md")} className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]">
                    <span>导出 Markdown</span>
                    <span className="font-mono text-[10px] text-[var(--fg-muted)]">.md</span>
                  </button>
                  <button type="button" onClick={() => void handleExport("html")} className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]">
                    <span>导出精美网页</span>
                    <span className="font-mono text-[10px] text-[var(--fg-muted)]">.html</span>
                  </button>
                  <button type="button" onClick={() => void handleExport("png")} className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]">
                    <span>导出高清长图</span>
                    <span className="font-mono text-[10px] text-[var(--fg-muted)]">.png</span>
                  </button>
                  <button type="button" onClick={() => void handleExport("trace")} className="flex w-full cursor-pointer items-center justify-between rounded-lg border-t border-[var(--border-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]">
                    <span>脱敏时间胶囊</span>
                    <span className="font-mono text-[10px] text-emerald-500">.json</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {!activeGroup && bot && (
            <button
              type="button"
              onClick={() => setEditingBotId(bot.id)}
              title={`配置 ${bot.name}（模型、人设、权限与工作目录）`}
              className="hidden shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] @[820px]/chat:inline-flex"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden @[960px]/chat:inline">配置</span>
            </button>
          )}

          {/* 教一遍：仅单聊智能体可见；0步再点直接关闭，已录步骤点击收起/展开控制台 */}
          {!activeGroup && activeBotId && (
            <button
              type="button"
              onClick={handleHeaderDemoClick}
              title={
                !demoStatus?.recording
                  ? "开启「教一遍」：正常对话让智能体走一遍流程，自动记录工具轨迹并编译成永久技能"
                  : demoStatus.stepCount === 0 && !demoBarCollapsed
                    ? "当前 0 步，再次点击直接关闭录制"
                    : demoBarCollapsed
                      ? `点击展开录制控制台（已采集 ${demoStatus.stepCount} 步）`
                      : `点击收起录制控制台（不丢弃已录的 ${demoStatus.stepCount} 步）`
              }
              className={`shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium transition-all ${
                demoStatus?.recording
                  ? "inline-flex bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/45 hover:bg-rose-500/30"
                  : "hidden text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] @[820px]/chat:inline-flex"
              }`}
            >
              {demoStatus?.recording ? (
                <CircleDot className="h-3.5 w-3.5 shrink-0 animate-pulse text-rose-400" />
              ) : (
                <Clapperboard className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className={demoStatus?.recording ? "inline" : "hidden @[960px]/chat:inline"}>
                {demoStatus?.recording
                  ? demoBarCollapsed
                    ? `录制中 · ${demoStatus.stepCount} 步（展开）`
                    : `录制中 · ${demoStatus.stepCount} 步`
                  : "教一遍"}
              </span>
            </button>
          )}

          {/* 窄容器（如打开分屏舞台时）收纳更多操作菜单，杜绝顶栏拥挤折行 */}
          <div ref={moreWrapRef} className="relative @[820px]/chat:hidden">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              title="更多会话操作（目录、导出、配置、教一遍）"
              aria-label="更多会话操作"
              className={`inline-flex shrink-0 cursor-pointer items-center rounded-lg p-1.5 transition-colors ${
                moreMenuOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {moreMenuOpen && (
              <div className="craft-float anim-enter absolute right-0 top-8 z-40 w-52 rounded-xl p-1.5 text-xs">
                {!activeGroup && bot && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setEditingBotId(bot.id);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <span>智能体配置</span>
                  </button>
                )}
                {!activeGroup && !demoStatus?.recording && activeBotId && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void startDemoRecord();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <Clapperboard className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <span>教一遍（录制技能）</span>
                  </button>
                )}
                {activeSessionId && messages.length > 0 && (
                  <>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                      导出会话
                    </div>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); void handleExport("md"); }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <span>Markdown 文档</span>
                      <span className="font-mono text-[10px] text-[var(--fg-muted)]">.md</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); void handleExport("html"); }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <span>精美网页</span>
                      <span className="font-mono text-[10px] text-[var(--fg-muted)]">.html</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); void handleExport("png"); }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <span>高清长图</span>
                      <span className="font-mono text-[10px] text-[var(--fg-muted)]">.png</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); void handleExport("trace"); }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <span>脱敏时间胶囊</span>
                      <span className="font-mono text-[10px] text-emerald-500">.json</span>
                    </button>
                  </>
                )}
                {userTurns.length >= 2 && (
                  <>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                      轮次目录 ({userTurns.length})
                    </div>
                    <div className="max-h-40 overflow-y-auto">
                      {userTurns.map((t, ti) => (
                        <button
                          key={t.idx}
                          type="button"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            jumpToMessageIndex(t.idx);
                          }}
                          className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-left hover:bg-[var(--bg-elevated)]"
                        >
                          <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">{ti + 1}.</span>
                          <span className="min-w-0 truncate">{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 仅在右侧舞台收起时展示舞台快捷入口；舞台已展开时由舞台自身顶栏切换，杜绝重复按钮挤压标题 */}
          {!stageOpen && (
            <>
              <div className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => toggleStageTab("diffs")}
                title="打开 Diff 审阅与回滚"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <FileDiff className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[640px]/chat:inline">Diff</span>
                {activeDiffCount > 0 && (
                  <span className="rounded-full bg-emerald-500/15 px-1.5 font-mono text-[10px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {activeDiffCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => toggleStageTab("browser")}
                title="打开 Bot 专属活体浏览器"
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                  browserState?.takeover
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Globe className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[640px]/chat:inline">{browserState?.takeover ? "需接管" : "浏览器"}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleStageTab("artifact")}
                title="打开实时预览与编辑画布"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <Code2 className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[640px]/chat:inline">画布</span>
                {sessionArtifactCount > 0 && (
                  <span className="rounded-full bg-[var(--accent-soft)] px-1.5 font-mono text-[10px] text-[var(--accent)] tabular-nums">
                    {sessionArtifactCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => toggleStageTab("timeline")}
                title="打开行动时间轴与安全审计"
                aria-label="行动时间轴与安全审计"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <History className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden @[780px]/chat:inline">时间轴</span>
              </button>
            </>
          )}

          {contextStats && typeof contextStats.ratio === "number" && (
            <div className="flex items-center gap-1">
              <ContextMeterBar
                sessionId={activeSessionId}
                ratio={contextStats.ratio}
                liveTokens={contextStats.liveTokens}
                summaryTokens={contextStats.summaryTokens}
                budgetTokens={contextStats.budgetTokens}
                compact={stageOpen}
                onCompact={async () => flashNotice(await compactActiveSession())}
              />
              <button
                type="button"
                onClick={() => setXrayOpen(true)}
                title="打开上下文 X 光手术刀（精准透视与剪裁高占用消息）"
                aria-label="上下文 X 光手术刀"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Scissors className="h-3 w-3" />
                <span className="hidden @[860px]/chat:inline">X光</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 会话内查找栏（⌘F） */}
      {findOpen && (
        <div className="anim-enter flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs">
          <div className="mx-auto flex w-full max-w-4xl items-center gap-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
            <input
              ref={findInputRef}
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchMatchIndices.length > 0) {
                  e.preventDefault();
                  setFindCursor((c) =>
                    e.shiftKey
                      ? (c - 1 + searchMatchIndices.length) % searchMatchIndices.length
                      : (c + 1) % searchMatchIndices.length,
                  );
                } else if (e.key === "Escape") {
                  setFindOpen(false);
                  setFindQuery("");
                }
              }}
              placeholder="在当前会话中搜索消息内容或工具名…（Enter 下一条，Shift+Enter 上一条）"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
            />
            {findQuery.trim() && (
              <span className="shrink-0 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
                {searchMatchIndices.length > 0 ? `${findCursor + 1} / ${searchMatchIndices.length}` : "无匹配"}
              </span>
            )}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={searchMatchIndices.length === 0}
                onClick={() =>
                  setFindCursor((c) => (c - 1 + searchMatchIndices.length) % searchMatchIndices.length)
                }
                title="上一处匹配"
                aria-label="上一处匹配"
                className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-35"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={searchMatchIndices.length === 0}
                onClick={() => setFindCursor((c) => (c + 1) % searchMatchIndices.length)}
                title="下一处匹配"
                aria-label="下一处匹配"
                className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-35"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFindOpen(false);
                  setFindQuery("");
                }}
                title="关闭查找（Esc）"
                aria-label="关闭查找"
                className="ml-1 cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 教一遍 · 实时工具轨迹录制控制台（支持收起、单步剔除、0步秒关、已录步骤防误删二次确认） */}
      {!activeGroup && demoStatus?.recording && !demoBarCollapsed && (
        <div className="shrink-0 border-b border-rose-400/35 bg-gradient-to-r from-rose-500/15 via-[var(--bg-surface)]/95 to-rose-500/10 px-5 py-2.5 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <div className="mx-auto max-w-4xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-rose-300">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/25 px-2 py-0.5 text-[10.5px] ring-1 ring-rose-400/45">
                  <CircleDot className="h-3 w-3 animate-pulse text-rose-400" />
                  REC 教一遍录制中
                </span>
                <span className="font-mono text-[11px] text-[var(--fg-primary)]">
                  已捕获 {demoStatus.stepCount} 步工具轨迹
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {confirmCancelDemo ? (
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200">
                    <span>确定丢弃已录的 {demoStatus.stepCount} 步？</span>
                    <button
                      type="button"
                      onClick={() => void cancelDemoRecord(true)}
                      className="cursor-pointer rounded-md bg-rose-600 px-2 py-0.5 font-semibold text-white hover:bg-rose-500"
                    >
                      确认丢弃
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCancelDemo(false)}
                      className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 text-[var(--fg-primary)] hover:opacity-90"
                    >
                      继续录制
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      value={demoSaveName}
                      onChange={(e) => setDemoSaveName(e.target.value)}
                      placeholder="给技能起个名字（可选）"
                      className="w-36 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)] focus:border-rose-400"
                    />
                    <select
                      value={demoCron}
                      onChange={(e) => setDemoCron(e.target.value)}
                      title="可选：编译技能后自动挂载定时重跑"
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
                    >
                      <option value="">仅保存为技能</option>
                      <option value="0 9 * * *">附挂：每天 09:00</option>
                      <option value="0 * * * *">附挂：每小时</option>
                      <option value="0 9 * * 1">附挂：每周一 09:00</option>
                    </select>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-2 py-1 text-[11px] text-[var(--fg-secondary)]">
                      <input
                        type="checkbox"
                        checked={demoTestNow}
                        onChange={(e) => setDemoTestNow(e.target.checked)}
                        className="accent-rose-500"
                      />
                      试跑
                    </label>
                    <button
                      type="button"
                      disabled={savingDemo || demoStatus.stepCount === 0}
                      onClick={() => void finishDemoRecord()}
                      title={demoStatus.stepCount === 0 ? "请先发指令让智能体执行至少 1 步工具调用" : "将已捕获的工具轨迹编译为永久可复用技能"}
                      className="cursor-pointer rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white shadow-xs transition-all hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {savingDemo ? "编译中…" : `完成并编译${demoStatus.stepCount > 0 ? ` (${demoStatus.stepCount}步)` : ""}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDemoBarCollapsed(true)}
                      title="暂时收起面板（保持后台继续录制，点顶栏红标随时展开）"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                    >
                      收起
                    </button>
                    <button
                      type="button"
                      onClick={() => void cancelDemoRecord(false)}
                      aria-label="取消录制"
                      title={demoStatus.stepCount > 0 ? "放弃本次录制（将二次确认防误删）" : "直接退出录制"}
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-rose-400/50 hover:text-rose-300"
                    >
                      退出录制
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* 实时步骤轨迹条 / 零步操作指引（支持点击 × 单独剔除误录步骤） */}
            {demoStatus.steps.length === 0 ? (
              <div className="rounded-xl border border-dashed border-rose-400/30 bg-[var(--bg-canvas)]/60 px-3 py-1.5 text-[11px] text-[var(--fg-secondary)]">
                操作指引：现在直接发指令让智能体走一遍流程（文件 / 终端 / 浏览器 / MCP / macOS 原生工具均自动捕获并自动打码密钥）；不想录了直接点「退出录制」或再点一次顶栏「录制中」即可关闭。
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {demoStatus.steps.map((st, idx) => (
                  <span
                    key={`${st.tool}-${st.at}-${idx}`}
                    title={`${st.resultSummary}\n点击 × 可剔除此误录步骤`}
                    className={`inline-flex items-center gap-1 rounded-lg border py-0.5 pl-2 pr-1 font-mono text-[10.5px] ${
                      st.ok
                        ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                        : "border-rose-500/35 bg-rose-500/12 text-rose-300"
                    }`}
                  >
                    <span className="opacity-70">{idx + 1}.</span>
                    <span>{st.tool}</span>
                    <button
                      type="button"
                      aria-label={`剔除第 ${idx + 1} 步 ${st.tool}`}
                      onClick={async () => {
                        if (!activeBotId) return;
                        await getBridge()?.demo?.removeStep?.(activeBotId, idx);
                        await refreshDemoStatus(activeBotId);
                      }}
                      className="ml-0.5 cursor-pointer rounded p-0.5 opacity-60 hover:bg-black/25 hover:text-rose-300 hover:opacity-100"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 零打扰单行后台协同胶囊：仅当后台看板有静默挂起的权限审批、人工待验收或活跃子任务时显示单行微条，绝不刷屏干扰会话 */}
      {(backgroundConsents.length > 0 || reviewGateIssues.length > 0 || backgroundLiveIssues.length > 0) && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 px-5 py-1.5 text-[11px]">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
            {backgroundConsents.length > 0 ? (
              (() => {
                const bg = backgroundConsents[0]!;
                const bgBotName = bg.botName || bots.find((b) => b.id === bg.botId)?.name || "后台成员";
                return (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-amber-600 dark:text-amber-300">
                      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500" />
                      <span className="truncate font-medium">
                        后台协同等待权限 · @{bgBotName}（{bg.capLabel || bg.cap}）：
                        <span className="ml-1 font-normal text-[var(--fg-secondary)]">
                          {(bg.description || "").replace(/\s+/g, " ").slice(0, 64)}
                        </span>
                      </span>
                      {backgroundConsents.length > 1 && (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px]">
                          +{backgroundConsents.length - 1}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          playSound("tick", soundEnabled);
                          void respondConsent(bg.id, "deny");
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--fg-muted)] hover:text-rose-500"
                      >
                        拒绝
                      </button>
                      {!bg.onceOnly && (Boolean(bg.rememberPath) || !bg.requiresStrongConsent) && (
                        <button
                          type="button"
                          onClick={() => {
                            playSound("approve", soundEnabled);
                            void respondConsent(bg.id, bg.rememberPath ? "allow-command" : "allow");
                          }}
                          className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                        >
                          {bg.rememberPath ? "始终允许目录" : "始终允许"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          playSound("approve", soundEnabled);
                          void respondConsent(bg.id, "allow-once");
                        }}
                        className="cursor-pointer rounded-lg bg-amber-500 px-2.5 py-0.5 text-[10.5px] font-semibold text-black hover:bg-amber-400"
                      >
                        允许本次
                      </button>
                    </div>
                  </>
                );
              })()
            ) : reviewGateIssues.length > 0 ? (
              (() => {
                const firstRev = reviewGateIssues[0]!;
                const revAssignee = bots.find((b) => b.id === firstRev.assigneeBotId)?.name || "智能体";
                return (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[var(--fg-secondary)]">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                      <span className="truncate">
                        <strong className="text-[var(--fg-primary)]">看板待验收（{reviewGateIssues.length}）</strong>
                        {" · "}
                        {firstRev.id} {firstRev.title}（@{revAssignee}
                        {blockedByReviewCount > 0 ? ` · 解锁后唤醒下游 ${blockedByReviewCount} 项` : ""}）
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const api = getBridge();
                          if (!api?.issues?.review) return;
                          for (const it of reviewGateIssues) {
                            await api.issues.review(it.id, "approve");
                          }
                          await refreshIssues();
                          playSound("chime", soundEnabled);
                          pushToast({
                            tone: "success",
                            title:
                              reviewGateIssues.length > 1
                                ? `已一键通过 ${reviewGateIssues.length} 项待验收任务并唤醒下游`
                                : `${firstRev.id} 已验收通过并唤醒下游依赖`,
                          });
                        }}
                        className="cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-0.5 text-[10.5px] font-semibold text-white hover:bg-emerald-500"
                      >
                        {reviewGateIssues.length > 1 ? "全部放行并继续" : "✓ 通过并解锁下游"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpace("board")}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                      >
                        查看看板
                      </button>
                    </div>
                  </>
                );
              })()
            ) : (
              (() => {
                const run = backgroundLiveIssues[0]!;
                const runBotName = bots.find((b) => b.id === run.botId)?.name || "成员";
                return (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[var(--fg-muted)]">
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky-400" />
                      <span className="truncate">
                        后台看板 {backgroundLiveIssues.length} 项并行执行中 · {run.issueId} @{runBotName}
                        {run.currentTool ? ` · ${run.currentTool}` : ""}
                        {run.stepCount > 0 ? `（${run.stepCount} 步）` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSpace("board")}
                      className="shrink-0 cursor-pointer text-[10.5px] text-[var(--accent)] hover:underline"
                    >
                      任务板 ↗
                    </button>
                  </>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* 爆炸半径可解释信任审批卡 */}
      {pendingConsents.length > 0 && (
        <div className="shrink-0 space-y-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 px-5 py-3">
          <div className="mx-auto max-w-4xl space-y-2">
            {pendingConsents.map((c) => (
              <ExplainableTrustCard
                key={c.id}
                consent={c}
                onDeny={() => {
                  playSound("tick", soundEnabled);
                  void respondConsent(c.id, "deny");
                }}
                onAllowOnce={() => {
                  playSound("approve", soundEnabled);
                  void respondConsent(c.id, "allow-once");
                }}
                onAllowAlways={
                  !c.onceOnly && (Boolean(c.rememberPath) || !c.requiresStrongConsent)
                    ? () => {
                        playSound("approve", soundEnabled);
                        void respondConsent(c.id, c.rememberPath ? "allow-command" : "allow");
                      }
                    : undefined
                }
                allowAlwaysLabel={c.rememberPath ? "始终允许此目录" : "始终允许"}
              />
            ))}
          </div>
        </div>
      )}

      {/* 影子演练（Dry-Run）暂存变更预览与一键批准执行卡 */}
      {dryRunItems.length > 0 && (
        <div className="shrink-0 space-y-2 border-b border-amber-500/35 bg-amber-500/10 px-5 py-2.5">
          <div className="mx-auto flex max-w-4xl items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
            <span className="inline-flex items-center gap-1.5">
              <FlaskConical className="h-3.5 w-3.5" />
              影子演练暂存提案（{dryRunItems.length} 项待审阅）
            </span>
            <button
              type="button"
              onClick={() => void getBridge()?.extreme.dryRunClear(activeSessionId || undefined)}
              className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-normal text-[var(--fg-muted)] hover:bg-[var(--bg-surface)]"
            >
              全部丢弃
            </button>
          </div>
          {dryRunItems.slice(0, 4).map((item) => (
            <div key={item.id} className="mx-auto max-w-4xl rounded-xl border border-amber-500/35 bg-[var(--bg-surface)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                    {item.tool}
                  </span>
                  <span className="ml-2 truncate font-medium text-[var(--fg-primary)]">{item.summary}</span>
                  {(item.added || item.removed) ? (
                    <span className="ml-2 font-mono text-[10.5px]">
                      <span className="text-emerald-600">+{item.added ?? 0}</span>{" "}
                      <span className="text-rose-500">-{item.removed ?? 0}</span>
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={dryRunBusyId === item.id}
                    onClick={async () => {
                      await getBridge()?.extreme.dryRunReject(item.id);
                      pushToast({ tone: "info", title: `已丢弃提案：${item.tool}` });
                    }}
                    className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                  >
                    丢弃
                  </button>
                  <button
                    type="button"
                    disabled={dryRunBusyId === item.id}
                    onClick={async () => {
                      setDryRunBusyId(item.id);
                      try {
                        const r = await getBridge()?.extreme.dryRunApprove(item.id);
                        if (r?.ok) {
                          pushToast({ tone: "success", title: `已真实执行：${item.tool}`, detail: r.output?.slice(0, 120) });
                        } else {
                          pushToast({ tone: "error", title: r?.error || "执行失败" });
                        }
                      } finally {
                        setDryRunBusyId(null);
                      }
                    }}
                    className="cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {dryRunBusyId === item.id ? "执行中…" : "批准并真实执行"}
                  </button>
                </div>
              </div>
              {item.previewDiff && (
                <pre className="mt-2 max-h-36 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] leading-relaxed text-[var(--fg-secondary)]">
                  {item.previewDiff.slice(0, 2000)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Bot 间协作会话上下文横幅：从协作 Bot 查看委派实时进展与历史记录 */}
      {b2bCollabOrigin && bot && (
        <div className="shrink-0 border-b border-blue-500/25 bg-blue-500/[0.06] px-5 py-2">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <GitFork className="h-3.5 w-3.5 shrink-0 text-blue-500" />
              <span className="font-semibold text-[var(--fg-primary)]">
                协作委派会话 · 来自 @{b2bCollabOrigin.fromBotName}
              </span>
              <span className="truncate text-[11px] text-[var(--fg-muted)]">
                这里实时同步并留存 @{b2bCollabOrigin.fromBotName} 委派给 @{bot.name} 的全部执行记录
              </span>
            </div>
            {b2bCollabOrigin.fromBot && (
              <button
                type="button"
                onClick={() => void selectBot(b2bCollabOrigin.fromBot!.id)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-blue-500/30 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-blue-600 transition-colors hover:bg-blue-500/10 dark:text-blue-400"
              >
                返回 @{b2bCollabOrigin.fromBot.name}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Live Plan Stepper Bar（可折叠，不长期挤压阅读视口） */}
      {plan && plan.steps.length > 0 && (
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-5 py-2">
          <div className="mx-auto max-w-4xl text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-semibold text-[var(--fg-secondary)]">{plan.title || "任务进度"}</span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                  {planDoneCount}/{plan.steps.length}
                </span>
              </div>
              {plan.steps.length > 3 && (
                <button
                  type="button"
                  onClick={() => setPlanCollapsed((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <span>{planCollapsed ? "展开步骤" : "收起"}</span>
                  {planCollapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
                </button>
              )}
            </div>
            {!planCollapsed && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {plan.steps.map((st, idx) => (
                  <span
                    key={idx}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${
                      st.status === "done"
                        ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                        : st.status === "in_progress"
                        ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                        : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                    }`}
                  >
                    {st.status === "done" ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : st.status === "in_progress" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    <span>{st.title}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 全息圆桌议事台：3D 成员席位 + 三模式切换 + 共识白板 + 群配置弹窗 + 实时接力遥测 */}
      {activeGroup && (
        <GroupRoundTableBar
          group={activeGroup}
          sessionId={activeSessionId}
          progress={gp}
          onMention={(name) => {
            setInput((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${name} `);
            textareaRef.current?.focus();
          }}
        />
      )}

      {/* 消息时间线（零抢焦滚动控制 + 历史加载防跳动 + 日期分割） */}
      <div
        ref={scrollContainerRef}
        data-keepalive-scroll-stick={stickToBottom ? "bottom" : "preserve"}
        onWheel={(e) => {
          // 用户向上滚轮时立即打断一切自动滚动并交出滚动权，绝不被流式输出拽回底部
          if (e.deltaY < 0) {
            programmaticScrollRef.current = false;
            if (scrollRafRef.current !== null) {
              cancelAnimationFrame(scrollRafRef.current);
              scrollRafRef.current = null;
            }
            if (stickToBottomRef.current) setStick(false);
          }
        }}
        onPointerDown={(e) => {
          // 用户点击/拖动右侧原生滚动条轨道时，立即停止自动贴底避免抢夺拖拽
          const rect = e.currentTarget.getBoundingClientRect();
          if (e.clientX >= rect.right - 18 && stickToBottomRef.current) {
            programmaticScrollRef.current = false;
            setStick(false);
          }
        }}
        onTouchStart={(e) => {
          lastTouchYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchMove={(e) => {
          const y = e.touches[0]?.clientY;
          if (typeof y === "number" && lastTouchYRef.current !== null) {
            if (y > lastTouchYRef.current + 6 && stickToBottomRef.current) {
              setStick(false);
            }
            lastTouchYRef.current = y;
          }
        }}
        onTouchEnd={() => {
          lastTouchYRef.current = null;
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          const farFromTop = el.scrollTop > 640;
          setShowBackToTop((prev) => (prev === farFromTop ? prev : farFromTop));

          if (programmaticScrollRef.current) return;
          if (distFromBottom <= 36) {
            if (!stickToBottomRef.current) setStick(true);
          } else if (distFromBottom > 80) {
            if (stickToBottomRef.current) setStick(false);
          }
        }}
        className="chat-scroll-area relative flex-1 overflow-y-auto px-5 pb-10 pt-5 sm:px-6"
      >
        <div className="mx-auto flex max-w-4xl flex-col gap-5">
          {loadingMessages ? (
            <div className="space-y-4 py-4">
              <div className="ml-auto h-11 w-2/5 rounded-2xl skeleton-shimmer" />
              <div className="h-24 w-4/5 rounded-2xl skeleton-shimmer" />
              <div className="h-16 w-3/5 rounded-2xl skeleton-shimmer" />
            </div>
          ) : messages.length === 0 && !live ? (
            <div className="mt-14 flex flex-col items-center text-center">
              <div
                className="flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold text-white shadow-sm"
                style={{ backgroundColor: bot?.avatar?.color || "#2563eb" }}
              >
                {bot?.name.slice(0, 1) || "H"}
              </div>
              <h2 className="mt-4 text-base font-semibold tracking-tight text-[var(--fg-primary)]">
                {bot ? `向「${bot.name}」下达任务` : "选择一名智能体开始协作"}
              </h2>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--fg-muted)]">
                改文件自动右侧出 Diff 且可一键回滚；开网页自动停靠可随时接管；复杂任务可并行委派团队成员。
              </p>
              <div className="mt-6 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-3">
                {QUICK_STARTERS.map((st, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={!activeBotId}
                    onClick={() => void handleSend(st.prompt)}
                    className="craft-card cursor-pointer rounded-xl p-3 text-left transition-all hover:border-[var(--accent)] disabled:opacity-40"
                  >
                    <div className="text-xs font-semibold text-[var(--fg-primary)]">{st.label}</div>
                    <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">{st.prompt}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {displayMessages.length > visibleMsgLimit && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={handleLoadOlderMessages}
                    className="cursor-pointer rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs text-[var(--fg-secondary)] shadow-xs transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    加载更早的 {Math.min(100, displayMessages.length - visibleMsgLimit)} 条历史消息（共 {displayMessages.length} 条）
                  </button>
                </div>
              )}

              {renderSegments.map((seg) => {
                const dividerEl = seg.showDivider ? (
                  <div className="flex items-center gap-3 py-1">
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                    <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
                      {formatDayDivider(seg.kind === "delegate-group" ? seg.createdAt : seg.msg.createdAt)}
                    </span>
                    <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                  </div>
                ) : null;

                if (seg.kind === "delegate-group") {
                  const groupItems: DelegateTrailItemEntry[] = seg.entries.map(({ idx, msg }) => {
                    const searchState: "none" | "match" | "active" =
                      findOpen && findQuery.trim()
                        ? idx === activeSearchMsgIdx
                          ? "active"
                          : searchMatchSet.has(idx)
                          ? "match"
                          : "none"
                        : "none";
                    return {
                      idx,
                      msg,
                      searchState,
                      highlightQuery: searchState !== "none" ? findQuery : undefined,
                    };
                  });
                  return (
                    <React.Fragment key={seg.key}>
                      {dividerEl}
                      <DelegateTrailGroup items={groupItems} botColorByName={botColorByName} />
                    </React.Fragment>
                  );
                }

                const { idx, msg: m } = seg;
                const senderBot = m.role !== "user" ? botMap.get(m.from) ?? null : null;
                const prevUserEntry = prevUserByIndex.get(idx);
                const prevUserText = prevUserEntry?.text;
                const prevUserMsgId = prevUserEntry?.msgId;
                const isLatest = idx === displayMessages.length - 1 && !live;
                const searchState =
                  findOpen && findQuery.trim()
                    ? idx === activeSearchMsgIdx
                      ? "active"
                      : searchMatchSet.has(idx)
                      ? "match"
                      : "none"
                    : "none";

                return (
                  <React.Fragment key={seg.key}>
                    {dividerEl}
                    <MessageItem
                      domId={`chat-msg-${idx}`}
                      msg={m}
                      onAppRef={handleAppRef}
                      senderBot={senderBot}
                      fallbackBot={bot}
                      prevUserText={!isBusy ? prevUserText : undefined}
                      prevUserMsgId={!isBusy ? prevUserMsgId : undefined}
                      onRegenerate={!isBusy ? handleRegenerate : undefined}
                      onCleanRetry={!isBusy ? handleCleanRetry : undefined}
                      onContinueBreakpoint={!isBusy ? handleContinueBreakpoint : undefined}
                      onReusePrompt={handleReusePrompt}
                      onQuote={handleQuote}
                      onPreviewImage={handlePreviewImage}
                      onSelectSuggestion={!isBusy ? handleSelectSuggestion : undefined}
                      onDeleteMessage={!isBusy ? handleDeleteMessage : undefined}
                      isLatest={isLatest}
                      searchState={searchState}
                      highlightQuery={searchState !== "none" ? findQuery : undefined}
                    />
                  </React.Fragment>
                );
              })}
            </>
          )}

          {/* 实时并行多 Bot 协作 SVG 拓扑图（点击节点可直达成员实时执行现场） */}
          {relays.length > 0 && live && (
            <LiveTeamTopology
              leaderName={bot?.name || "主控"}
              leaderColor={bot?.avatar?.color}
              onSelectWorker={(workerId) => {
                if (bot && workerId !== bot.id) {
                  void selectSession(`b2b-${bot.id}-${workerId}`);
                }
              }}
              workers={relays.map((r) => {
                const member = botMap.get(r.botId);
                return {
                  id: r.botId,
                  name: member?.name || r.botId,
                  color: member?.avatar?.color,
                  tools: r.tools,
                  currentTool: r.currentTool,
                  thinkingPreview: r.thinkingPreview,
                  text: r.text,
                  active: true,
                };
              })}
            />
          )}

          {/* 实时流式主气泡 */}
          {live && (
            <LiveStreamBubble
              live={live}
              speakerBot={botMap.get(live.botId) ?? bot ?? null}
              onAppRef={handleAppRef}
              onPreviewImage={handlePreviewImage}
            />
          )}
        </div>
      </div>

      {/* 底部输入器（支持 / 斜杠与 @ 补全 + 忙时实时纠偏 Live Steering） */}
      <div className="relative shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
        {/* 离开底部时的浮动快捷滚动胶囊（不与补全浮层或停止菜单重叠） */}
        {!stickToBottom && !stopMenuOpen && !(suggestionMenu && suggestionMenu.items.length > 0) && (
          <div className="anim-enter pointer-events-none absolute -top-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2">
            {showBackToTop && (
              <button
                type="button"
                onClick={() => {
                  setStick(false);
                  scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                title="回到会话顶部"
                aria-label="回到会话顶部"
                className="craft-float pointer-events-auto inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">顶部</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setStick(true);
                scrollToBottom("smooth");
              }}
              className="craft-float pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              {isBusy && <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />}
              <ArrowDown className="h-3.5 w-3.5" />
              <span>
                {isBusy
                  ? "回到底部 · 实时输出中"
                  : unreadCount > 0
                  ? `回到底部 · ${unreadCount} 条新消息`
                  : "回到底部"}
              </span>
            </button>
          </div>
        )}

        {/* 斜杠命令（/）与 @ 成员自动补全浮层 */}
        {suggestionMenu && suggestionMenu.items.length > 0 && (
          <div className="craft-float anim-enter absolute bottom-full left-5 right-5 z-30 mx-auto mb-2 max-w-4xl overflow-hidden rounded-2xl p-1.5 sm:left-6 sm:right-6">
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
              {suggestionMenu.kind === "slash"
                ? "斜杠快捷命令（↑↓ 选择 · Tab / Enter 执行）"
                : "点名智能体成员（↑↓ 选择 · Tab / Enter 插入）"}
            </div>
            {suggestionMenu.items.map((it, idx) => (
              <button
                key={it.key}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySuggestion(it);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-xs transition-colors ${
                  idx === suggestIdx
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="font-mono font-semibold">{it.label}</span>
                  <span className="truncate text-[11px] text-[var(--fg-muted)]">{it.sub}</span>
                </div>
                <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                  {it.badge}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* G23：受控声明式主界面插件扩展槽位（statusbar 状态条 + composer-action 快捷胶囊，停用/卸载自动零残留撤除） */}
        {(visibleStatusBars.length > 0 || visibleComposerActs.length > 0) && (
          <div className="mx-auto mb-1.5 flex max-w-4xl flex-wrap items-center justify-between gap-2 px-1 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleStatusBars.map((sb) => (
                <button
                  key={`${sb.pluginId}:${sb.id}`}
                  type="button"
                  title={sb.tooltip || `${sb.pluginName} 状态条`}
                  onClick={() => {
                    if (sb.panelId) {
                      useAppStore.getState().setActivePluginPanel({ pluginId: sb.pluginId, panelId: sb.panelId });
                    } else if (sb.commandId) {
                      void getBridge()?.plugins?.executeCommand?.(sb.pluginId, sb.commandId, {}).then((r) => {
                        pushToast({ tone: "info", title: sb.pluginName, detail: r?.output || "已执行" });
                      });
                    }
                  }}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors hover:opacity-90 ${
                    sb.tone === "success"
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                      : sb.tone === "warn"
                        ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                        : sb.tone === "accent"
                          ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]"
                  }`}
                >
                  <span className="max-w-52 truncate font-medium">{sb.text}</span>
                  {sb.badge && (
                    <span className="rounded-full bg-black/15 px-1.5 py-0.2 font-mono text-[9.5px] opacity-90">
                      {sb.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {visibleComposerActs.map((act) => (
                <button
                  key={`${act.pluginId}:${act.id}`}
                  type="button"
                  title={act.description || `${act.pluginName} 快捷动作`}
                  onClick={() => {
                    if (act.panelId) {
                      useAppStore.getState().setActivePluginPanel({ pluginId: act.pluginId, panelId: act.panelId });
                    } else if (act.prompt) {
                      setInput((prev) => (prev ? `${prev}\n${act.prompt}` : act.prompt!));
                      textareaRef.current?.focus();
                    } else if (act.commandId) {
                      void getBridge()?.plugins?.executeCommand?.(act.pluginId, act.commandId, {}).then((r) => {
                        pushToast({ tone: "info", title: act.label, detail: r?.output || "已执行" });
                      });
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>⚡</span>
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 对话输入态联动：检测到用户描述多部门/新场景团队需求时，内联唤起部门与边界搭配确认卡 */}
        {!isBusy &&
          input.trim() !== dismissedOrgDraft &&
          detectScenarioArchitectIntent(input).matched && (
            <div className="mx-auto mb-2 flex max-w-4xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 px-3.5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-[var(--fg-primary)]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="truncate">
                  检测到多角色/部门协作场景：可先生成<strong>多梯度部门与工具搭配</strong>，确认职责红线与沙箱边界后再一键组建
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const draftScenario = input.trim();
                    setInput("");
                    useAppStore.getState().openOrgArchitect({ scenario: draftScenario, autoGenerate: true });
                  }}
                  className="cursor-pointer rounded-xl bg-[var(--accent)] px-3 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                >
                  智能生成部门与边界
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedOrgDraft(input.trim())}
                  title="暂不唤起，直接按普通消息发送"
                  className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

        <div
          className={`mx-auto max-w-4xl rounded-2xl border p-2.5 transition-all ${
            dragOver
              ? "border-[var(--accent)] bg-[var(--accent-soft)]/40 shadow-[0_0_24px_-4px_var(--accent-glow)]"
              : isBusy
              ? "border-[var(--accent)]/55 bg-[var(--bg-surface)] shadow-[0_1px_0_var(--specular-edge)_inset,0_0_0_1px_var(--accent-soft),0_12px_30px_-10px_rgba(0,0,0,0.4)] focus-within:border-[var(--accent)]"
              : "border-[var(--border-strong)]/80 bg-[var(--bg-surface)] shadow-[0_1px_0_var(--specular-edge)_inset,0_14px_34px_-10px_rgba(0,0,0,0.42)] focus-within:border-[var(--holo-cyan)] focus-within:shadow-[0_1px_0_var(--specular-edge)_inset,0_0_0_2px_rgba(56,189,248,0.22),0_14px_34px_-8px_rgba(56,189,248,0.24)]"
          }`}
        >
          {activeGroup && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-[var(--fg-muted)]">点名：</span>
              {activeGroup.members.map((mid) => {
                const m = bots.find((b) => b.id === mid);
                if (!m) return null;
                return (
                  <button
                    key={mid}
                    type="button"
                    onClick={() => {
                      setInput((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${m.name} `);
                      textareaRef.current?.focus();
                    }}
                    className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-secondary)] hover:text-[var(--accent)]"
                  >
                    @{m.name}
                  </button>
                );
              })}
            </div>
          )}

          <ComposerAttachmentTray
            attachments={attachments}
            onRemove={(id) => setAttachments((prev) => prev.filter((x) => x.id !== id))}
            onClearAll={() => setAttachments([])}
            onAddMore={() => fileInputRef.current?.click()}
            onCaptureRegion={() => void handleCaptureRegion()}
            onPreviewImage={(att) => {
              const attImgs: LightboxImageItem[] = attachments
                .filter((x) => x.type === "image" && x.dataUrl)
                .map((x) => ({ src: x.dataUrl!, alt: x.name, path: x.path, caption: x.name }));
              const idxInAtt = attImgs.findIndex((x) => x.src === att.dataUrl);
              setLightboxState({
                items: attImgs.length ? attImgs : [{ src: att.dataUrl!, alt: att.name, path: att.path }],
                index: Math.max(0, idxInAtt),
              });
            }}
          />

          {/* 断点续跑会话内闭环恢复横幅：无需跳去任务总台即可直接从断点继续 */}
          {interruptedRun && !isBusy && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px]">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-amber-700 dark:text-amber-300">
                  检测到上次任务在第 {interruptedRun.steps.length} 步意外中断
                </div>
                <div className="truncate text-[10.5px] text-[var(--fg-muted)]" title={interruptedRun.prompt}>
                  {interruptedRun.prompt}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={resumingInterrupted}
                  onClick={async () => {
                    setResumingInterrupted(true);
                    try {
                      const res = await getBridge()?.extreme.journalResume(interruptedRun.runId);
                      setInterruptedRun(null);
                      if (res?.ok) {
                        pushToast({ tone: "success", title: "已从断点恢复任务执行" });
                      } else if (res?.error) {
                        pushToast({ tone: "error", title: "续跑失败", detail: res.error });
                      }
                    } finally {
                      setResumingInterrupted(false);
                    }
                  }}
                  className="cursor-pointer rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-amber-500 disabled:opacity-50"
                >
                  {resumingInterrupted ? "恢复中…" : "从断点续跑"}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.extreme.journalDismiss(interruptedRun.runId);
                    setInterruptedRun(null);
                  }}
                  className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                >
                  忽略
                </button>
              </div>
            </div>
          )}

          {/* M4：进行中的独立子 Bot 委派实况条（显示实时耗时/步数/工具、一键查进度、直达协作会话、单独取消） */}
          {activeDelegations.length > 0 && (
            <div
              data-tick={delegationTick}
              className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] pb-2"
            >
              <span className="shrink-0 text-[11px] font-medium text-[var(--fg-muted)]">后台协作中：</span>
              {activeDelegations.map((del) => {
                const nowMs = Date.now();
                const elapsedText = formatElapsedLabel(nowMs - del.startedAt);
                const idleSec = Math.max(0, Math.floor((nowMs - (del.lastActivityAt || del.startedAt)) / 1000));
                const activityLabel = del.currentTool
                  ? del.currentTool
                  : del.stepCount > 0
                    ? `${del.stepCount}步`
                    : "推进中";
                const hoverDetail = [
                  `@${del.toBotName} · 已运行 ${elapsedText}`,
                  del.stepCount > 0 ? `已完成 ${del.stepCount} 步` : null,
                  del.currentTool ? `当前工具：${del.currentTool}` : "模型思考/整理中",
                  `最近活跃：${idleSec}s 前`,
                  del.lastActivityPreview ? `最新动态：${del.lastActivityPreview}` : `任务：${del.preview}`,
                ]
                  .filter(Boolean)
                  .join("\n");
                return (
                  <div
                    key={del.runId}
                    title={hoverDetail}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/90 px-2.5 py-0.5 text-[11px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)]/45"
                  >
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        idleSec < 25 ? "bg-emerald-500 animate-pulse" : "bg-amber-400 animate-pulse"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (del.childSessionId) {
                          void selectSession(del.childSessionId);
                        } else {
                          void selectBot(del.toBotId);
                        }
                      }}
                      className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left hover:text-[var(--accent)]"
                    >
                      <span className="shrink-0 font-semibold text-[var(--fg-primary)]">{del.toBotName}</span>
                      <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--fg-muted)]">
                        {elapsedText} · {activityLabel}
                      </span>
                      <span className="hidden max-w-[150px] truncate text-[var(--fg-muted)] @[760px]/chat:inline">
                        {del.lastActivityPreview || del.preview}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (del.childSessionId) {
                          void selectSession(del.childSessionId);
                        } else {
                          void selectBot(del.toBotId);
                        }
                      }}
                      title={`打开 @${del.toBotName} 的实时协作对话`}
                      className="shrink-0 cursor-pointer rounded-full p-0.5 text-[var(--fg-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                    >
                      <Monitor className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.chat?.cancelDelegation?.(del.runId);
                        setActiveDelegations((prev) => prev.filter((x) => x.runId !== del.runId));
                        flashNotice(`已单独取消 ${del.toBotName} 的子任务，主控与其他协作者不受影响`);
                      }}
                      title={`仅取消 ${del.toBotName} 的子任务`}
                      className="shrink-0 cursor-pointer rounded-full p-0.5 text-[var(--fg-muted)] transition-colors hover:bg-[var(--rose-soft)] hover:text-rose-500 dark:hover:text-rose-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                {isBusy && (
                  <button
                    type="button"
                    onClick={() => void handleSteerNow("进度")}
                    title="无需等待子 Bot 完工，立即在对话中输出当前所有子任务的实时进度快照"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    查进度
                  </button>
                )}
                {isBusy && (
                  <button
                    type="button"
                    onClick={() => setSteerTarget((t) => (t === "auto" ? "master" : "auto"))}
                    title={
                      steerTarget === "auto"
                        ? "当前纠偏将直达正在运行的子 Bot（并同步给主控），点击切换为「仅留给主控」"
                        : "当前纠偏仅暂存给主控（待子 Bot 返回后注入），点击切换为「纠偏直达子 Bot」"
                    }
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      steerTarget === "auto"
                        ? "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                    }`}
                  >
                    {steerTarget === "auto" ? "纠偏→子Bot" : "纠偏→仅主控"}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* M4：可视化可编辑待办队列条 */}
          {sessionQueue.length > 0 && (
            <div className="mb-2 space-y-1 border-b border-[var(--border-subtle)] pb-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] font-medium text-[var(--fg-muted)]">
                <div className="flex items-center gap-1.5">
                  <ListOrdered className="h-3 w-3 text-[var(--accent)]" />
                  <span>
                    待执行队列（{sessionQueue.length} 条 ·{" "}
                    {isBusy ? "本轮结束后自动顺序执行，切走会话也有效" : "当前已空闲，可一键立即发送"}）
                  </span>
                </div>
                {!isBusy && activeSessionId && (
                  <button
                    type="button"
                    onClick={() => void drainQueuedPrompt(activeSessionId)}
                    className="cursor-pointer rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] hover:opacity-90"
                  >
                    立即发送下一条
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sessionQueue.map((q, idx) => (
                  <div
                    key={q.id}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                  >
                    <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">#{idx + 1}</span>
                    <span className="max-w-[220px] truncate text-[var(--fg-primary)]">{q.text || "（附带文件/图片）"}</span>
                    {isBusy ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeSessionId) return;
                          removeQueuedPrompt(activeSessionId, q.id);
                          void handleSteerNow(q.text);
                        }}
                        title="升格为实时纠偏立即排队注入（不打断运行）"
                        className="shrink-0 cursor-pointer rounded px-1 py-0.5 text-[10px] font-medium text-amber-600 hover:bg-amber-500/15 dark:text-amber-400"
                      >
                        纠偏
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeSessionId) return;
                          removeQueuedPrompt(activeSessionId, q.id);
                          void sendMessage(q.text, {
                            attachments: q.attachments,
                            targetSessionId: activeSessionId,
                            targetBotId: q.botId ?? activeBotId,
                            targetGroupId: q.groupId ?? activeGroupId,
                          });
                        }}
                        title="立即发送这条排队消息"
                        className="shrink-0 cursor-pointer rounded px-1 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        发送
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => activeSessionId && removeQueuedPrompt(activeSessionId, q.id)}
                      aria-label="移除队列消息"
                      className="shrink-0 cursor-pointer text-[var(--fg-muted)] hover:text-rose-500"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              isBusy
                ? activeDelegations.length > 0
                  ? "协作执行中… Enter 安全入队 · ⌘Enter 实时纠偏（发“进度”秒查子任务实况）"
                  : "执行中… Enter 安全入队（不打断）· ⌘Enter 实时纠偏（发“进度”查当前步骤）"
                : activeGroup
                ? `在 #${activeGroup.name} 发言（可 @成员 接力协作，支持 ⌘V 粘贴截图）…`
                : bot
                ? `指挥 ${bot.name}…（/ 命令，@ 点名，拖拽或 ⌘V 粘贴截图）`
                : "请先选择智能体"
            }
            className="max-h-44 w-full resize-none overflow-y-auto bg-transparent px-1.5 text-sm leading-relaxed text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              ingestFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex max-w-full flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="附带图片或文件（也支持直接拖入或 ⌘V 粘贴）"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0" />
                <span className={isBusy ? "hidden @[1040px]/chat:inline" : ""}>附件</span>
              </button>
              <button
                type="button"
                disabled={capturingShot}
                onClick={() => void handleCaptureRegion()}
                title="框选屏幕任意区域截图并直接附带到对话"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-45"
              >
                {capturingShot ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" /> : <Camera className="h-3.5 w-3.5 shrink-0" />}
                <span className={isBusy ? "hidden @[1040px]/chat:inline" : ""}>截屏</span>
              </button>
              {!activeGroup && bot && (
                <button
                  type="button"
                  disabled={savingReasoning}
                  onClick={async () => {
                    if (savingReasoning) return;
                    const next: "off" | "auto" | "always" =
                      effectiveBotReasoning === "off"
                        ? "auto"
                        : effectiveBotReasoning === "auto"
                          ? "always"
                          : "off";
                    const labelMap = {
                      off: "关闭主动思考",
                      auto: "复杂任务自动",
                      always: "始终开启",
                    } as const;
                    setSavingReasoning(true);
                    useAppStore.setState((s) => ({
                      bots: s.bots.map((item) => (item.id === bot.id ? { ...item, reasoning: next } : item)),
                    }));
                    try {
                      await getBridge()?.bots.update(bot.id, { reasoning: next });
                      await refreshBots();
                      flashNotice(
                        next === "off" && activeBotHasNativeReasoning
                          ? `已将「${bot.name}」深度思考设为关闭（当前模型自带原生推理，仍可能输出思考过程）`
                          : `已将「${bot.name}」深度思考切换为：${labelMap[next]}`,
                      );
                    } catch (e) {
                      await refreshBots();
                      flashNotice(`切换深度思考失败：${formatError(e)}`);
                    } finally {
                      setSavingReasoning(false);
                    }
                  }}
                  title={
                    effectiveBotReasoning === "always"
                      ? `当前 Bot（${bot.name}）深度思考：始终开启（点击切换为关闭）`
                      : effectiveBotReasoning === "auto"
                        ? `当前 Bot（${bot.name}）深度思考：复杂任务自动触发（点击切换为始终开启）`
                        : activeBotHasNativeReasoning
                          ? `当前 Bot（${bot.name}）已关闭主动预思考；但所选模型（${activeBotModelName}）自带原生推理，仍可能输出思考过程（点击切换为自动）`
                          : `当前 Bot（${bot.name}）深度思考：关闭（点击切换为复杂任务自动）`
                  }
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${
                    effectiveBotReasoning === "always"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35"
                      : effectiveBotReasoning === "auto"
                        ? "bg-[var(--accent-soft)]/70 text-[var(--accent)]"
                        : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span className={isBusy ? "hidden @[920px]/chat:inline" : ""}>
                    {effectiveBotReasoning === "always"
                      ? "深度思考·始终"
                      : effectiveBotReasoning === "auto"
                        ? "深度思考·自动"
                        : activeBotHasNativeReasoning
                          ? "深度思考·原生"
                          : "深度思考·关"}
                  </span>
                </button>
              )}
              {micRecording ? (
                <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/14 px-2 py-0.5 text-xs text-rose-400">
                  <button
                    type="button"
                    onClick={async () => {
                      const rec = activeMicRef.current;
                      activeMicRef.current = null;
                      setMicRecording(false);
                      if (!rec) return;
                      setVoiceBusy(true);
                      try {
                        const { buffer, mime } = await rec.stop();
                        const text = await getBridge()?.voice?.transcribe(buffer, mime);
                        if (text && text.trim()) {
                          setInput((prev) => (prev.trim() ? `${prev} ${text.trim()}` : text.trim()));
                          flashNotice("语音已离线转写并填入输入框");
                          requestAnimationFrame(() => textareaRef.current?.focus());
                        } else {
                          flashNotice("未识别到清晰语音，请靠近麦克风重试");
                        }
                      } catch (e) {
                        flashNotice(`语音识别失败：${formatError(e)}`);
                      } finally {
                        setVoiceBusy(false);
                      }
                    }}
                    title="点击结束录音并自动转文字"
                    className="inline-flex cursor-pointer items-center gap-1.5 font-medium"
                  >
                    <span className="h-2 w-2 animate-pulse rounded-full bg-rose-500" />
                    <span className="font-mono tabular-nums">
                      {Math.floor(micSec / 60)}:{String(micSec % 60).padStart(2, "0")}
                    </span>
                    <span>完成转写</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      activeMicRef.current?.cancel();
                      activeMicRef.current = null;
                      setMicRecording(false);
                    }}
                    title="放弃本次录音"
                    aria-label="放弃本次录音"
                    className="ml-0.5 cursor-pointer rounded p-0.5 text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={voiceBusy}
                    onClick={async () => {
                      if (voiceBusy) return;
                      try {
                        const rec = await startMicRecording();
                        activeMicRef.current = rec;
                        setMicRecording(true);
                      } catch (e) {
                        flashNotice(`无法启动麦克风：${formatError(e)}`);
                      }
                    }}
                    title="点击开始实时麦克风说话输入（本机离线 Whisper 识别，无需 API Key）"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-45"
                  >
                    {voiceBusy ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                    ) : (
                      <Mic className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className={isBusy ? "hidden @[1100px]/chat:inline" : ""}>{voiceBusy ? "识别中…" : "语音输入"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={voiceBusy}
                    onClick={async () => {
                      const api = getBridge();
                      if (!api?.voice) return;
                      setVoiceBusy(true);
                      try {
                        const fp = await api.voice.pickAudio();
                        if (!fp) return;
                        const r = await api.voice.transcribeFile(fp);
                        if (r?.ok && r.text) {
                          setInput((prev) => (prev.trim() ? `${prev}\n${r.text}` : r.text));
                          flashNotice(`已转写音频「${r.fileName}」并填入输入框`);
                          requestAnimationFrame(() => textareaRef.current?.focus());
                        } else {
                          flashNotice("音频中未识别出有效人声内容");
                        }
                      } catch (e) {
                        flashNotice(`音频转写失败：${formatError(e)}`);
                      } finally {
                        setVoiceBusy(false);
                      }
                    }}
                    title="选择本地录音或会议音频文件（mp3/m4a/wav）离线转成文字"
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-45"
                  >
                    <FileAudio className="h-3.5 w-3.5 shrink-0" />
                    <span className={isBusy ? "hidden @[1180px]/chat:inline" : "hidden @[640px]/chat:inline"}>音频转字</span>
                  </button>
                </>
              )}
              {!isBusy && (
                <span className="ml-1 hidden truncate whitespace-nowrap text-[10.5px] text-[var(--fg-muted)]/75 @[640px]/chat:inline">
                  Enter 发送 · Shift+Enter 换行
                </span>
              )}
            </div>

            {isBusy ? (
              <div ref={stopWrapRef} className="relative ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={!input.trim() && attachments.length === 0}
                  onClick={() => void handleSend()}
                  title="排入队列，当前轮完成后顺序执行（Enter，切走会话也会自动执行）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
                >
                  <ListOrdered className="h-3.5 w-3.5 shrink-0" />
                  入队
                </button>
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void handleSteerNow()}
                  title={
                    activeDelegations.length > 0 && steerTarget === "auto"
                      ? "实时纠偏直达运行中的子 Bot 并同步主控（不打断运行；发“进度”秒查实况 · ⌘Enter）"
                      : "向主控注入软纠偏（不打断子 Bot；发“进度”秒查实况 · ⌘Enter）"
                  }
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-amber-500/40 bg-[var(--amber-soft)] px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/25 disabled:opacity-40 dark:text-amber-300"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  {activeDelegations.length > 0 && steerTarget === "auto" ? "纠偏子Bot" : "纠偏主控"}
                </button>
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void handleForkParallel()}
                  title="不打断主线，分叉新分支并行处理"
                  className="hidden shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] disabled:opacity-40 @[640px]/chat:inline-flex"
                >
                  <GitFork className="h-3.5 w-3.5 shrink-0" />
                  分叉
                </button>
                <div className="relative inline-flex shrink-0 overflow-hidden rounded-xl bg-rose-600 text-white">
                  <button
                    type="button"
                    onClick={() => {
                      setStopMenuOpen(false);
                      void cancelStream(undefined, { cascade: false });
                    }}
                    title="默认仅停当前主控，保留已委派的子 Bot 继续完成"
                    className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 text-xs font-medium hover:bg-rose-700"
                  >
                    <Square className="h-3 w-3 shrink-0 fill-current" />
                    仅停主控
                  </button>
                  <button
                    type="button"
                    onClick={() => setStopMenuOpen((v) => !v)}
                    aria-label="选择停止范围"
                    className="cursor-pointer border-l border-white/20 px-1.5 py-1.5 hover:bg-rose-700"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>

                {stopMenuOpen && (
                  <div className="craft-float anim-enter absolute bottom-full right-0 z-40 mb-2 w-56 rounded-2xl p-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setStopMenuOpen(false);
                        void cancelStream(undefined, { cascade: false });
                      }}
                      className="flex w-full cursor-pointer flex-col rounded-xl px-3 py-2 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <span className="font-semibold text-[var(--fg-primary)]">仅停止当前主控</span>
                      <span className="text-[10.5px] text-[var(--fg-muted)]">已委派的子 Bot 继续跑完并回传</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStopMenuOpen(false);
                        void cancelStream(undefined, { cascade: true });
                      }}
                      className="mt-0.5 flex w-full cursor-pointer flex-col rounded-xl px-3 py-2 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                    >
                      <span className="font-semibold">级联停止全部（含子 Bot）</span>
                      <span className="text-[10.5px] opacity-80">同时中止整条委派链中的所有任务</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={(!input.trim() && attachments.length === 0) || (!activeBotId && !activeGroupId)}
                className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                发送
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 上下文 X 光手术刀 */}
      <ContextXRayModal
        open={xrayOpen}
        onClose={() => setXrayOpen(false)}
        onCompact={async () => {
          flashNotice(await compactActiveSession());
        }}
      />

      {/* 图片放大 Lightbox（支持左右切换、键盘 ←/→、缩放与底部缩略图切换条） */}
      {lightboxState && (
        <ImageLightbox
          items={lightboxState.items}
          initialIndex={lightboxState.index}
          onClose={() => setLightboxState(null)}
        />
      )}
    </main>
  );
}
