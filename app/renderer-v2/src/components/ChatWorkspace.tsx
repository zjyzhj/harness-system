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
} from "lucide-react";
import { useAppStore, type BotItem, type ChatMsg, type StreamDraft } from "../store/appStore";
import { handleRichContentClick, MessageBlocksView, MessageItem, resolveImageBlock, summarizeToolArgs } from "./MessageItem";
import { ImageLightbox, type LightboxImageItem } from "./ImageLightbox";
import { ContextMeterBar, LiveTeamTopology } from "./Visualizations";
import { getBridge, formatError } from "../lib/bridge";
import { collectSessionArtifacts } from "../lib/canvasArtifacts";

interface SlashCmdItem {
  cmd: string;
  desc: string;
  badge: string;
}

const SLASH_COMMANDS: SlashCmdItem[] = [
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
  const deferredBlocks = useDeferredValue(live.blocks);
  const [elapsedSec, setElapsedSec] = useState(() => Math.max(0, (Date.now() - live.startedAt) / 1000));

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, (Date.now() - live.startedAt) / 1000));
    }, 200);
    return () => clearInterval(timer);
  }, [live.startedAt]);

  const toolBlocks = live.blocks.filter((b) => b?.type === "tool_call");
  const runningTools = toolBlocks.filter((t) => t.status === "running");
  const hasThinking = live.thinkingLen > 0;
  const hasText = live.textLen > 0;

  const stageSteps: string[] = [];
  if (hasThinking && !hasText) stageSteps.push("深度思考");
  if (toolBlocks.length > 0) {
    stageSteps.push(
      runningTools.length > 0
        ? `执行 ${runningTools[runningTools.length - 1]!.tool}`
        : `已调 ${toolBlocks.length} 工具`,
    );
  }
  stageSteps.push(hasText ? "生成回答" : "整理结果");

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
  const planBySession = useAppStore((s) => s.planBySession);
  const contextStats = useAppStore((s) => s.contextStats);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const browserState = useAppStore((s) => s.browserState);
  const demoStatus = useAppStore((s) => s.demoStatus);
  const stageOpen = useAppStore((s) => s.stageOpen);
  const stageTab = useAppStore((s) => s.stageTab);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);

  const sendMessage = useAppStore((s) => s.sendMessage);
  const steerActiveSession = useAppStore((s) => s.steerActiveSession);
  const cancelStream = useAppStore((s) => s.cancelStream);
  const compactActiveSession = useAppStore((s) => s.compactActiveSession);
  const newThread = useAppStore((s) => s.newThread);
  const deleteMessage = useAppStore((s) => s.deleteMessage);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const openStage = useAppStore((s) => s.openStage);
  const closeStage = useAppStore((s) => s.closeStage);
  const refreshDemoStatus = useAppStore((s) => s.refreshDemoStatus);
  const setSpace = useAppStore((s) => s.setSpace);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const pushToast = useAppStore((s) => s.pushToast);

  const [input, setInput] = useState("");
  const [thinkMode, setThinkMode] = useState(false);
  const [demoSaveName, setDemoSaveName] = useState("");
  const [savingDemo, setSavingDemo] = useState(false);
  const [attachments, setAttachments] = useState<Array<{ type: "image" | "file"; name: string; dataUrl?: string; path?: string }>>([]);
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

  // 会话内快捷搜索（⌘F）
  const [findOpen, setFindOpen] = useState(false);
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

  // 点击外部关闭导出菜单、提问目录与更多菜单
  useEffect(() => {
    if (!exportMenuOpen && !outlineOpen && !moreMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (exportMenuOpen && exportWrapRef.current && !exportWrapRef.current.contains(target)) setExportMenuOpen(false);
      if (outlineOpen && outlineWrapRef.current && !outlineWrapRef.current.contains(target)) setOutlineOpen(false);
      if (moreMenuOpen && moreWrapRef.current && !moreWrapRef.current.contains(target)) setMoreMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [exportMenuOpen, outlineOpen, moreMenuOpen]);

  // ⌘F 打开当前会话内查找，Esc 关闭 Lightbox / 查找栏
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      } else if (e.key === "Escape") {
        if (lightboxState) {
          setLightboxState(null);
        } else if (findOpen) {
          setFindOpen(false);
          setFindQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [findOpen, lightboxState]);

  const activeGroup = activeGroupId ? groups.find((g) => g.id === activeGroupId) : null;
  const bot = bots.find((b) => b.id === activeBotId);
  const activeThread = useMemo(() => threads.find((t) => t.id === activeSessionId) ?? null, [threads, activeSessionId]);
  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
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

  // 会话加载完成后立即定位到底部（无慢速动画闪烁）
  useLayoutEffect(() => {
    if (!activeSessionId || loadingMessages) return;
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
  }, [activeSessionId, loadingMessages, messages.length]);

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

  // 斜杠命令（/）与 @成员 自动补全候选
  const suggestionMenu = useMemo(() => {
    if (isBusy) return null;
    if (input.startsWith("/") && !input.includes(" ")) {
      const kw = input.toLowerCase();
      const matched = SLASH_COMMANDS.filter((c) => c.cmd.trim().toLowerCase().startsWith(kw));
      if (!matched.length) return null;
      return {
        kind: "slash" as const,
        items: matched.map((c) => ({ key: c.cmd, label: c.cmd.trim(), sub: c.desc, badge: c.badge, insert: c.cmd })),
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
  }, [input, isBusy, activeGroup, botMap, bots]);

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

  const handleSend = async (override?: string) => {
    const text = (override ?? input).trim();
    if (isBusy && !override) {
      if (!text) return;
      const ok = await steerActiveSession(text);
      setInput("");
      if (ok) flashNotice("已向运行中的智能体注入实时纠偏指令（无需中断）");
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
    const atts = [...attachments];
    if (!override) {
      setInput("");
      setAttachments([]);
    }
    setStick(true);
    scrollToBottom("auto");
    await sendMessage(text, { think: thinkMode, attachments: atts });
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

  const ingestFiles = (files: FileList | null) => {
    if (!files?.length) return;
    Array.from(files)
      .slice(0, 6)
      .forEach((f) => {
        let nativePath = f.name;
        try {
          nativePath = getBridge()?.files.pathOf(f) || f.name;
        } catch {
          nativePath = f.name;
        }
        const isImg = f.type.startsWith("image/");
        if (isImg) {
          const reader = new FileReader();
          reader.onload = () => {
            setAttachments((prev) => [
              ...prev,
              { type: "image", name: f.name, path: nativePath, dataUrl: String(reader.result || "") },
            ]);
          };
          reader.readAsDataURL(f);
        } else {
          setAttachments((prev) => [...prev, { type: "file", name: f.name, path: nativePath }]);
        }
      });
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items?.length) return;
    const imgFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.kind === "file" && it.type.startsWith("image/")) {
        const f = it.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (!imgFiles.length) return;
    e.preventDefault();
    imgFiles.slice(0, 4).forEach((f, idx) => {
      const reader = new FileReader();
      reader.onload = () => {
        const ext = (f.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "");
        const name =
          f.name && f.name !== "image.png"
            ? f.name
            : `粘贴截图-${Date.now().toString(36).slice(-4)}${idx ? `-${idx}` : ""}.${ext}`;
        setAttachments((prev) => [...prev, { type: "image", name, dataUrl: String(reader.result || "") }]);
      };
      reader.readAsDataURL(f);
    });
    pushToast({ tone: "info", title: `已从剪贴板粘贴 ${imgFiles.length} 张图片` });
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
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleAppRef = useCallback(
    (type: string, id: string) => {
      if (type === "file" && id) void getBridge()?.system.openPath(id);
      else if (type === "bot" && id) void selectBot(id);
      else if (type === "session" && id) void selectSession(id);
      else if (type === "settings") setSpace("settings", id || "models");
      else if (type === "models" || type === "model") setSpace("settings", "models");
      else if (type === "vault" || type === "security" || type === "access") setSpace("settings", "security");
      else if (type === "env") setSpace("settings", "env");
      else if (type === "notifications" || type === "general") setSpace("settings", "general");
      else if (type === "task" || type === "tasks") setSpace("automation", "tasks");
      else if (type === "skill" || type === "skills") setSpace("capabilities", "skills");
      else if (type === "mcp") setSpace("capabilities", "mcp");
      else if (type === "memory") setSpace("assets", "memory");
    },
    [setSpace, selectBot, selectSession],
  );

  const toggleStageTab = (tab: "diffs" | "browser" | "artifact" | "timeline") => {
    if (stageOpen && stageTab === tab) closeStage();
    else openStage(tab);
  };

  const startDemoRecord = async () => {
    if (!activeBotId) return;
    try {
      await getBridge()?.demo.start(activeBotId, { sessionId: activeSessionId ?? undefined });
      await refreshDemoStatus(activeBotId);
      flashNotice("已开启「教一遍」录制：接下来的工具与浏览器操作将被记录，完成后一键编译为永久技能。");
    } catch (e) {
      flashNotice(formatError(e));
    }
  };

  const finishDemoRecord = async () => {
    if (!activeBotId || savingDemo) return;
    setSavingDemo(true);
    try {
      await getBridge()?.demo.finish(activeBotId, { name: demoSaveName.trim() || undefined });
      setDemoSaveName("");
      await refreshDemoStatus(activeBotId);
      flashNotice("已将演示步骤编译为可复用技能！可在「能力 → 技能管理」查看。");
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

  // 预先为每条助手消息计算上一条用户指令（稳定字符串，避免破坏 React.memo）
  const prevUserTextByIndex = useMemo(() => {
    const out = new Map<number, string>();
    let lastUser = "";
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i]!;
      if (m.role === "user") {
        lastUser = Array.isArray(m.content)
          ? m.content.filter((b: any) => b.type === "text").map((b: any) => String(b.text ?? "")).join("\n")
          : String(m.content ?? "");
      } else if (m.role === "assistant" && lastUser.trim()) {
        out.set(i, lastUser);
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
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 titlebar-drag">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <button
            type="button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title={sidebarOpen ? "收起左侧智能体列表" : "展开左侧智能体列表"}
            aria-label={sidebarOpen ? "收起左侧智能体列表" : "展开左侧智能体列表"}
            className="titlebar-no-drag shrink-0 cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          {activeGroup ? (
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <Users className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <h1 className="min-w-0 truncate text-sm font-semibold text-[var(--fg-primary)]"># {activeGroup.name}</h1>
              <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] @[480px]/chat:inline-block">
                {activeGroup.members.length} 人协作
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <h1 className="min-w-0 truncate text-sm font-semibold text-[var(--fg-primary)]">
                {bot ? bot.name : "Harness Bot"}
              </h1>
              {activeThread?.title && activeThread.title !== "新会话" ? (
                <span className="hidden max-w-44 min-w-0 truncate text-xs text-[var(--fg-muted)] @[540px]/chat:inline" title={activeThread.title}>
                  / {activeThread.title}
                </span>
              ) : bot?.role ? (
                <span className="hidden max-w-28 shrink-0 truncate rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] @[480px]/chat:inline-block">
                  {bot.role}
                </span>
              ) : null}
            </div>
          )}
        </div>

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

          {/* 教一遍：录制中始终高亮可见，非录制时在宽屏直接显示、窄屏收纳到「更多」 */}
          <button
            type="button"
            onClick={() => (demoStatus?.recording ? undefined : void startDemoRecord())}
            disabled={!activeBotId}
            title="演示一次操作，自动编译成可复用的自动化技能"
            className={`shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              demoStatus?.recording
                ? "inline-flex bg-rose-500/15 text-rose-500"
                : "hidden text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] @[820px]/chat:inline-flex"
            }`}
          >
            <Clapperboard className="h-3.5 w-3.5 shrink-0" />
            <span className={demoStatus?.recording ? "inline" : "hidden @[960px]/chat:inline"}>
              {demoStatus?.recording ? "录制中" : "教一遍"}
            </span>
          </button>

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
                {!demoStatus?.recording && activeBotId && (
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
            <ContextMeterBar
              sessionId={activeSessionId}
              ratio={contextStats.ratio}
              liveTokens={contextStats.liveTokens}
              summaryTokens={contextStats.summaryTokens}
              budgetTokens={contextStats.budgetTokens}
              compact={stageOpen}
              onCompact={async () => flashNotice(await compactActiveSession())}
            />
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

      {/* Watch & Replay 录制条 */}
      {demoStatus?.recording && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 bg-[var(--rose-soft)] px-4 py-2 text-xs">
          <div className="flex items-center gap-2 font-medium text-rose-500">
            <CircleDot className="h-3.5 w-3.5 animate-pulse" />
            <span>正在录制演示技能（已采集 {demoStatus.stepCount ?? 0} 步）</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={demoSaveName}
              onChange={(e) => setDemoSaveName(e.target.value)}
              placeholder="技能名称（可选）"
              className="w-36 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs outline-none"
            />
            <button
              type="button"
              disabled={savingDemo}
              onClick={() => void finishDemoRecord()}
              className="cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {savingDemo ? "编译中…" : "完成并生成技能"}
            </button>
            <button
              type="button"
              onClick={async () => {
                if (activeBotId) await getBridge()?.demo.cancel(activeBotId);
                await refreshDemoStatus(activeBotId ?? undefined);
              }}
              aria-label="取消录制"
              className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-surface)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 权限授权内联横幅 */}
      {pendingConsents.length > 0 && (
        <div className="shrink-0 border-b border-amber-500/30 bg-[var(--amber-soft)] px-5 py-3">
          {pendingConsents.map((c) => (
            <div key={c.id} className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>请求权限：{c.cap}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--fg-primary)]">{c.description}</p>
                {c.reasons?.length ? <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{c.reasons.join("；")}</p> : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => void respondConsent(c.id, "deny")} className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium">
                  拒绝
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (c.requiresStrongConsent || c.onceOnly) {
                      const gov = await getBridge()?.extreme.governorGet().catch(() => null);
                      if (gov?.requireTouchIdHighRisk) {
                        const auth = await getBridge()?.extreme.touchIdAuth(`批准高风险操作：${c.cap}`);
                        if (auth && !auth.ok && !auth.unavailable) {
                          pushToast({ tone: "warn", title: "Touch ID 验证未通过，已取消授权" });
                          return;
                        }
                      }
                    }
                    void respondConsent(c.id, "allow-once");
                  }}
                  className="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white"
                >
                  允许本次
                </button>
                {!c.onceOnly && !c.requiresStrongConsent && (
                  <button type="button" onClick={() => void respondConsent(c.id, "allow-always")} className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white">
                    总是允许
                  </button>
                )}
              </div>
            </div>
          ))}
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

      {/* 群聊接力实时进度条 */}
      {activeGroup && gp && (
        <div className="shrink-0 border-b border-blue-500/20 bg-[var(--accent-soft)]/50 px-5 py-1.5 text-[11px]">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-[var(--accent)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>
                群聊接力中{gp.speaker ? ` · 当前发言：@${botMap.get(gp.speaker)?.name || gp.speaker}` : ""}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--fg-muted)]">
              {typeof gp.turn === "number" && typeof gp.max === "number" && (
                <span>第 {gp.turn}/{gp.max} 轮</span>
              )}
              {gp.next && gp.next.length > 0 && (
                <span>排队：{gp.next.map((id) => `@${botMap.get(id)?.name || id}`).join(" → ")}</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 消息时间线（零抢焦滚动控制 + 历史加载防跳动 + 日期分割） */}
      <div
        ref={scrollContainerRef}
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

              {visibleMessages.map((m, sliceIdx) => {
                const idx = sliceStart + sliceIdx;
                const prevMsg = sliceIdx > 0 ? visibleMessages[sliceIdx - 1] : undefined;
                const showDivider = shouldShowDivider(prevMsg, m);
                const senderBot = m.role !== "user" ? botMap.get(m.from) ?? null : null;
                const prevUserText = prevUserTextByIndex.get(idx);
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
                  <React.Fragment key={m.id ?? `${m.createdAt}-${idx}`}>
                    {showDivider && (
                      <div className="flex items-center gap-3 py-1">
                        <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                        <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
                          {formatDayDivider(m.createdAt)}
                        </span>
                        <div className="h-px flex-1 bg-[var(--border-subtle)]" />
                      </div>
                    )}
                    <MessageItem
                      domId={`chat-msg-${idx}`}
                      msg={m}
                      onAppRef={handleAppRef}
                      senderBot={senderBot}
                      fallbackBot={bot}
                      prevUserText={!isBusy ? prevUserText : undefined}
                      onRegenerate={!isBusy ? handleRegenerate : undefined}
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

          {/* 实时并行多 Bot 协作 SVG 拓扑图 */}
          {relays.length > 0 && live && (
            <LiveTeamTopology
              leaderName={bot?.name || "主控"}
              leaderColor={bot?.avatar?.color}
              workers={relays.map((r) => {
                const member = botMap.get(r.botId);
                return {
                  id: r.botId,
                  name: member?.name || r.botId,
                  color: member?.avatar?.color,
                  tools: r.tools,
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
        {/* 离开底部时的浮动快捷滚动胶囊（不与补全浮层重叠） */}
        {!stickToBottom && !(suggestionMenu && suggestionMenu.items.length > 0) && (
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

        <div
          className={`mx-auto max-w-4xl rounded-2xl border p-2.5 transition-colors ${
            dragOver
              ? "border-[var(--accent)] bg-[var(--accent-soft)]/40"
              : isBusy
              ? "border-amber-500/50 bg-[var(--amber-soft)]/30"
              : "border-[var(--border-strong)] bg-[var(--bg-canvas)] focus-within:border-[var(--accent)]"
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

          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((a, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                >
                  {a.type === "image" && a.dataUrl && (
                    <img
                      src={a.dataUrl}
                      alt={a.name}
                      onClick={() => {
                        const attImgs: LightboxImageItem[] = attachments
                          .filter((x) => x.type === "image" && x.dataUrl)
                          .map((x) => ({ src: x.dataUrl!, alt: x.name, path: x.path, caption: x.name }));
                        const idxInAtt = attImgs.findIndex((x) => x.src === a.dataUrl);
                        setLightboxState({ items: attImgs.length ? attImgs : [{ src: a.dataUrl!, alt: a.name, path: a.path }], index: Math.max(0, idxInAtt) });
                      }}
                      className="h-5 w-5 cursor-zoom-in rounded object-cover"
                    />
                  )}
                  <span className="max-w-36 truncate">{a.name}</span>
                  <button
                    type="button"
                    aria-label={`移除附件 ${a.name}`}
                    onClick={() => setAttachments(attachments.filter((_, i) => i !== idx))}
                    className="cursor-pointer text-[var(--fg-muted)] hover:text-rose-500"
                  >
                    ×
                  </button>
                </span>
              ))}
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
                ? "智能体正在执行中… 输入实时纠偏指令（Enter 注入下一轮，不中断任务）"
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

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="附带图片或文件"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <Paperclip className="h-3.5 w-3.5 shrink-0" />
                <span>附件</span>
              </button>
              <button
                type="button"
                onClick={() => setThinkMode((v) => !v)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
                  thinkMode
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>深度思考</span>
              </button>
              <span className="ml-1 hidden truncate whitespace-nowrap text-[10.5px] text-[var(--fg-muted)]/75 @[580px]/chat:inline">
                Enter 发送 · Shift+Enter 换行
              </span>
            </div>

            {isBusy ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={!input.trim()}
                  onClick={() => void handleSend()}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-40"
                >
                  <Compass className="h-3.5 w-3.5 shrink-0" />
                  实时纠偏
                </button>
                <button
                  type="button"
                  onClick={() => void cancelStream()}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                >
                  <Square className="h-3 w-3 shrink-0 fill-current" />
                  停止
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={(!input.trim() && attachments.length === 0) || (!activeBotId && !activeGroupId)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5 shrink-0" />
                发送
              </button>
            )}
          </div>
        </div>
      </div>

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
