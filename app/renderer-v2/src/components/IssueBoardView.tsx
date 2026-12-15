import React, { useEffect, useMemo, useState } from "react";
import {
  KanbanSquare,
  Plus,
  Play,
  Square,
  CheckCircle2,
  RotateCcw,
  GitBranch,
  Lock,
  MessageSquare,
  Trash2,
  X,
  ArrowRight,
  FolderGit2,
  Send,
  Network,
  GripVertical,
  Sparkles,
  ExternalLink,
  Search,
  AlertTriangle,
  ShieldAlert,
  Loader2,
  Clock,
  Pencil,
  Check,
  Zap,
  Wrench,
  Trophy,
  Waves,
} from "lucide-react";
import { useAppStore, type IssueCardItem } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { BoardDistributionBar, DependencyDagView } from "./Visualizations";
import { MissionRiverView, ShadowArenaView } from "./MissionRiverAndArena";
import { BotEmblem } from "./BotEmblem";

function cleanCardPreview(raw?: string): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, " ")
    .replace(/```(?:tool|json|tool_call)?[\s\S]*?(?:```|$)/gi, " ")
    .replace(/\{"(?:path|cmd|command|offset|limit|args|tool|query|content)"[^}]*\}?/gi, " ")
    .replace(/```+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^[\s{}[\]":,.-]+$/.test(cleaned)) return "";
  return cleaned;
}

const COLUMNS: Array<{
  id: "todo" | "in_progress" | "in_review" | "done";
  title: string;
  dot: string;
  topGlow: string;
  countClass: string;
  emptyHint: string;
}> = [
  {
    id: "todo",
    title: "待办 / 阻塞",
    dot: "bg-slate-400",
    topGlow: "from-slate-400/55 via-slate-300/20 to-transparent",
    countClass: "bg-slate-500/15 text-slate-300 ring-1 ring-slate-400/25",
    emptyHint: "暂无待办任务，可点右上角新建或从对话转单",
  },
  {
    id: "in_progress",
    title: "执行中",
    dot: "bg-sky-400 shadow-[0_0_8px_#38bdf8]",
    topGlow: "from-sky-400/80 via-blue-500/35 to-transparent",
    countClass: "bg-sky-500/18 text-sky-300 ring-1 ring-sky-400/35",
    emptyHint: "拖动卡片到此列或点「派工开干」自动启动智能体",
  },
  {
    id: "in_review",
    title: "待审阅 (Review Gate)",
    dot: "bg-amber-400 shadow-[0_0_8px_#fbbf24]",
    topGlow: "from-amber-400/80 via-orange-500/30 to-transparent",
    countClass: "bg-amber-500/18 text-amber-300 ring-1 ring-amber-400/35",
    emptyHint: "智能体完成交付后将自动流转至此等你验收",
  },
  {
    id: "done",
    title: "已完成",
    dot: "bg-emerald-400 shadow-[0_0_8px_#34d399]",
    topGlow: "from-emerald-400/80 via-teal-500/30 to-transparent",
    countClass: "bg-emerald-500/18 text-emerald-300 ring-1 ring-emerald-400/35",
    emptyHint: "验收通过后归档于此，并自动唤醒下游依赖任务",
  },
];

const PRIORITY_BADGE: Record<string, string> = {
  urgent: "bg-rose-500/18 text-rose-300 ring-1 ring-rose-400/35",
  high: "bg-amber-500/18 text-amber-300 ring-1 ring-amber-400/35",
  medium: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30",
  low: "bg-[var(--bg-elevated)] text-[var(--fg-muted)] ring-1 ring-[var(--border-subtle)]",
};

const STATUS_LABEL: Record<string, string> = {
  backlog: "待规划",
  todo: "待办",
  blocked: "阻塞中",
  in_progress: "执行中",
  in_review: "待审阅",
  done: "已完成",
};

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${s}s`;
}

function formatRelative(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

export function IssueBoardView() {
  const space = useAppStore((s) => s.space);
  const issues = useAppStore((s) => s.issues);
  const isDetachedBoard =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("detached") === "board";
  const isBoardActive = space === "board" || isDetachedBoard;
  const liveIssueRuns = useAppStore((s) => s.liveIssueRuns);
  const consents = useAppStore((s) => s.consents);
  const bots = useAppStore((s) => s.bots);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const pushToast = useAppStore((s) => s.pushToast);

  const [viewMode, setViewMode] = useState<"kanban" | "dag" | "river" | "arena">("kanban");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropCol, setDropCol] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // 顶部筛选与搜索
  const [searchQ, setSearchQ] = useState("");
  const [filterSection, setFilterSection] = useState("");
  const [filterBot, setFilterBot] = useState("");
  const [filterPriority, setFilterPriority] = useState("");
  const [quickFilter, setQuickFilter] = useState<"all" | "live" | "zombie" | "review">("all");

  // 新建表单
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [assigneeBotId, setAssigneeBotId] = useState("");
  const [reviewerBotId, setReviewerBotId] = useState("");
  const [priority, setPriority] = useState<"urgent" | "high" | "medium" | "low">("medium");
  const [blockedBy, setBlockedBy] = useState<string[]>([]);
  const [repoPath, setRepoPath] = useState("");
  const [autoWorktree, setAutoWorktree] = useState(true);
  const [autoStart, setAutoStart] = useState(true);

  // 详情抽屉与行内编辑
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingDetail, setEditingDetail] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [handoffTarget, setHandoffTarget] = useState("");
  const [handoffNote, setHandoffNote] = useState("");
  const [wtDiff, setWtDiff] = useState<string | null>(null);

  useEffect(() => {
    void refreshIssues();
  }, [refreshIssues]);

  // 存在真实在跑的任务且看板可见时每秒刷新耗时计时器（隐藏保活期间暂停避免后台空转）
  const hasLiveRuns = Object.keys(liveIssueRuns).length > 0;
  useEffect(() => {
    if (!hasLiveRuns || !isBoardActive) return;
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasLiveRuns, isBoardActive]);

  const flash = (msg: string, tone: "info" | "success" | "warn" | "error" = "info") => {
    pushToast({ title: msg, tone });
  };

  const botName = (id?: string) => bots.find((b) => b.id === id)?.name || (id ? id : "未指派");
  const botColor = (id?: string) => bots.find((b) => b.id === id)?.avatar?.color || "#64748b";

  const masterBotIds = useMemo(
    () => new Set(bots.filter((b) => b.isMaster).map((b) => b.id)),
    [bots],
  );

  const isIssueWaitingConsent = (it: IssueCardItem) =>
    consents.some(
      (c) =>
        (Boolean(it.sessionId) && c.sessionId === it.sessionId) ||
        (!c.sessionId && Boolean(it.assigneeBotId) && c.botId === it.assigneeBotId),
    );

  const isIssueCoordinating = (it: IssueCardItem) => {
    if (it.status !== "in_progress" || liveIssueRuns[it.id] || isIssueWaitingConsent(it)) {
      return false;
    }
    if (issues.some((c) => c.id !== it.id && c.parentId === it.id && c.status !== "done")) {
      return true;
    }
    if (!it.assigneeBotId) return false;
    if (
      issues.some(
        (c) =>
          c.id !== it.id &&
          c.createdByBotId === it.assigneeBotId &&
          c.assigneeBotId !== it.assigneeBotId &&
          c.status !== "done",
      )
    ) {
      return true;
    }
    if (masterBotIds.has(it.assigneeBotId)) {
      return issues.some(
        (c) => c.id !== it.id && c.assigneeBotId !== it.assigneeBotId && c.status !== "done",
      );
    }
    return false;
  };

  const isIssueZombie = (it: IssueCardItem) =>
    it.status === "in_progress" &&
    !liveIssueRuns[it.id] &&
    !isIssueWaitingConsent(it) &&
    !isIssueCoordinating(it);

  const zombieIssues = useMemo(
    () => issues.filter((it) => isIssueZombie(it)),
    [issues, liveIssueRuns, consents],
  );

  const readyTodoIssues = useMemo(
    () =>
      issues.filter(
        (it) =>
          (it.status === "todo" || it.status === "backlog") &&
          !!it.assigneeBotId &&
          !it.blockedBy.some((bid) => issues.find((x) => x.id === bid)?.status !== "done"),
      ),
    [issues],
  );

  const departmentOptions = useMemo(
    () => Array.from(new Set(bots.map((b) => (b.section || "").trim()).filter(Boolean))),
    [bots],
  );

  const filteredIssues = useMemo(() => {
    const kw = searchQ.trim().toLowerCase();
    return issues.filter((it) => {
      if (kw && !`${it.id} ${it.title} ${it.description}`.toLowerCase().includes(kw)) return false;
      if (filterSection) {
        const assigneeSec = (bots.find((b) => b.id === it.assigneeBotId)?.section || "").trim();
        const reviewerSec = (bots.find((b) => b.id === (it as any).reviewerBotId)?.section || "").trim();
        if (assigneeSec !== filterSection && reviewerSec !== filterSection) return false;
      }
      if (filterBot && it.assigneeBotId !== filterBot && (it as any).reviewerBotId !== filterBot) return false;
      if (filterPriority && it.priority !== filterPriority) return false;
      if (quickFilter === "live" && !liveIssueRuns[it.id]) return false;
      if (quickFilter === "zombie" && !isIssueZombie(it)) return false;
      if (quickFilter === "review" && it.status !== "in_review") return false;
      return true;
    });
  }, [issues, bots, searchQ, filterSection, filterBot, filterPriority, quickFilter, liveIssueRuns, consents]);

  const selected = issues.find((x) => x.id === selectedId) ?? null;

  useEffect(() => {
    setEditingDetail(false);
    setWtDiff(null);
  }, [selectedId]);

  const handleDropToColumn = async (col: "todo" | "in_progress" | "in_review" | "done") => {
    const id = draggedId;
    setDraggedId(null);
    setDropCol(null);
    if (!id) return;
    const item = issues.find((x) => x.id === id);
    if (!item || item.status === col) return;
    if (col === "done" && item.status === "in_review") {
      await getBridge()?.issues.review(id, "approve");
      await refreshIssues();
      flash(`${id} 已拖入完成并检查下游依赖唤醒`, "success");
      return;
    }
    if (item.status === "in_progress" && col !== "in_progress" && liveIssueRuns[id]) {
      await getBridge()?.issues.stop(id);
    }
    const r = await getBridge()?.issues.update(id, { status: col });
    if (r && !r.ok) {
      flash(r.error || "状态流转被拒绝", "warn");
      return;
    }
    await refreshIssues();
    if (col === "in_progress" && !item.assigneeBotId) {
      flash(`${id} 已移入执行中，但尚未指派智能体，无法自动派工——点击卡片即可在右侧指派`, "warn");
      return;
    }
    flash(
      col === "in_progress" && item.assigneeBotId
        ? `${id} 已移入执行中，自动派工给 @${botName(item.assigneeBotId)}`
        : `${id} 已移至「${COLUMNS.find((c) => c.id === col)?.title}」`,
      "success",
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await getBridge()?.issues.create({
        title: title.trim(),
        description: desc.trim(),
        priority,
        assigneeBotId: assigneeBotId || undefined,
        reviewerBotId: reviewerBotId && reviewerBotId !== assigneeBotId ? reviewerBotId : undefined,
        blockedBy,
        repoPath: repoPath.trim() || undefined,
        autoWorktree,
        autoStart: autoStart && !!assigneeBotId && blockedBy.length === 0,
      });
      setTitle("");
      setDesc("");
      setReviewerBotId("");
      setBlockedBy([]);
      setCreating(false);
      await refreshIssues();
      flash("任务单已创建", "success");
    } catch (err) {
      flash(formatError(err), "error");
    }
  };

  const pickRepo = async () => {
    const p = await getBridge()?.coding.pickDir();
    if (p) setRepoPath(p);
  };

  const seedDemoPipeline = async () => {
    const api = getBridge();
    if (!api || seedingDemo) return;
    setSeedingDemo(true);
    try {
      const b0 = bots[0]?.id;
      const b1 = bots[1]?.id || b0;
      const b2 = bots[2]?.id || b0;
      const i1 = (await api.issues.create({
        title: "设计 API 契约与类型定义",
        description: "梳理核心数据结构与错误码规范，输出 shared 类型文件。",
        priority: "high",
        assigneeBotId: b0,
        autoStart: false,
      })) as { id?: string };
      const i2 = (await api.issues.create({
        title: "实现核心业务逻辑并隔离改动",
        description: "按契约实现主流程与边界校验，提交前跑通类型检查。",
        priority: "high",
        assigneeBotId: b1,
        blockedBy: i1?.id ? [i1.id] : [],
        autoStart: false,
      })) as { id?: string };
      await api.issues.create({
        title: "编写回归单测并提交人工验收",
        description: "覆盖正常路径与异常降级，完成后进入 Review Gate 等你验收。",
        priority: "medium",
        assigneeBotId: b2,
        blockedBy: i2?.id ? [i2.id] : [],
        autoStart: false,
      });
      await refreshIssues();
      setViewMode("dag");
      flash("已生成 3 级依赖研发流水线，可切换看板拖放或直接派工体验自动唤醒", "success");
    } catch (err) {
      flash(formatError(err), "error");
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleResumeIssue = async (id: string) => {
    const r = await getBridge()?.issues.resume(id);
    if (r && !r.ok) flash(r.error || "续跑失败", "warn");
    else flash(`${id} 已从断点重新拉起执行`, "success");
    await refreshIssues();
  };

  const handleStopIssue = async (id: string) => {
    const r = await getBridge()?.issues.stop(id);
    await refreshIssues();
    flash(r?.wasLive ? `${id} 已停止执行并退回待办` : `${id} 已清理中断态并退回待办`, "info");
  };

  const handleBatchDispatch = async () => {
    if (!readyTodoIssues.length) return;
    let started = 0;
    for (const it of readyTodoIssues) {
      const r = await getBridge()?.issues.run(it.id);
      if (r?.ok) started++;
    }
    await refreshIssues();
    flash(`已批量派工 ${started} 项就绪任务`, "success");
  };

  const columnItems = (col: "todo" | "in_progress" | "in_review" | "done") => {
    if (col === "todo") return filteredIssues.filter((i) => i.status === "todo" || i.status === "backlog" || i.status === "blocked");
    return filteredIssues.filter((i) => i.status === col);
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[var(--bg-canvas)]">
      {/* 顶栏 */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-6 glass-panel titlebar-drag">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <KanbanSquare className="h-4 w-4" />
          </div>
          <h1 className="text-sm font-semibold">任务看板（Agent Board）</h1>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
            {issues.length} 任务单
          </span>
          {Object.keys(liveIssueRuns).length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-500">
              <Loader2 className="h-3 w-3 animate-spin" />
              {Object.keys(liveIssueRuns).length} 实时运行中
            </span>
          )}
          {zombieIssues.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                const api = getBridge();
                if (api?.issues?.resumeInterrupted) {
                  const res = await api.issues.resumeInterrupted();
                  await refreshIssues();
                  flash(`已一键断点续跑 ${res?.count ?? zombieIssues.length} 项中断任务`, "success");
                } else {
                  for (const z of zombieIssues) await api?.issues.resume(z.id);
                  await refreshIssues();
                  flash(`已一键断点续跑 ${zombieIssues.length} 项中断任务`, "success");
                }
              }}
              className="titlebar-no-drag inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-500/40 bg-[var(--amber-soft)] px-2.5 py-0.5 text-[11px] font-medium text-amber-600 hover:brightness-95 dark:text-amber-400"
            >
              <AlertTriangle className="h-3 w-3" />
              {zombieIssues.length} 项已中断 · 一键续跑
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 titlebar-no-drag">
          {readyTodoIssues.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBatchDispatch()}
              title="将所有已指派且无阻塞的待办任务一键并发派工"
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-emerald-600 hover:border-emerald-500/40 dark:text-emerald-400"
            >
              <Zap className="h-3.5 w-3.5" />
              批量派工 ({readyTodoIssues.length})
            </button>
          )}
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                viewMode === "kanban" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <KanbanSquare className="h-3.5 w-3.5" />
              看板
            </button>
            <button
              type="button"
              onClick={() => setViewMode("dag")}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                viewMode === "dag" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              依赖图 DAG
            </button>
            <button
              type="button"
              onClick={() => setViewMode("river")}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                viewMode === "river" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Waves className="h-3.5 w-3.5" />
              使命河流
            </button>
            <button
              type="button"
              onClick={() => setViewMode("arena")}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                viewMode === "arena" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              影子 A/B 竞技场
            </button>
          </div>
          <button
            type="button"
            onClick={() => void getBridge()?.extreme.tearOffStage("board")}
            title="拆出任务看板到独立副屏窗口"
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            副屏
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            新建任务单
          </button>
        </div>
      </header>

      {/* 分布条 + 搜索筛选工具条 */}
      {issues.length > 0 && (
        <div className="space-y-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/65 px-6 py-2.5">
          <BoardDistributionBar issues={issues} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1">
                <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="筛选任务 ID、标题或描述…"
                  className="w-44 bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
                />
                {searchQ && (
                  <button type="button" onClick={() => setSearchQ("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              {departmentOptions.length > 0 && (
                <select
                  value={filterSection}
                  onChange={(e) => setFilterSection(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
                >
                  <option value="">全部部门</option>
                  {departmentOptions.map((sec) => (
                    <option key={sec} value={sec}>部门：{sec}</option>
                  ))}
                </select>
              )}
              <select
                value={filterBot}
                onChange={(e) => setFilterBot(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
              >
                <option value="">全部智能体</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    @{b.name}{b.section ? ` [${b.section}]` : ""}
                  </option>
                ))}
              </select>
              <select
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] outline-none"
              >
                <option value="">全部优先级</option>
                <option value="urgent">紧急</option>
                <option value="high">高优</option>
                <option value="medium">常规</option>
                <option value="low">低优</option>
              </select>
            </div>
            <div className="flex items-center gap-1 text-[11px]">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "live", label: "实时在跑" },
                  { id: "review", label: "待审阅" },
                  { id: "zombie", label: `已中断${zombieIssues.length ? ` (${zombieIssues.length})` : ""}` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQuickFilter(f.id)}
                  className={`cursor-pointer rounded-lg px-2 py-1 font-medium transition-colors ${
                    quickFilter === f.id
                      ? f.id === "zombie"
                        ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
                        : "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 快捷创建任务单表单 */}
      {creating && (
        <form onSubmit={handleCreate} className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-4">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-3 md:grid-cols-12">
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="任务标题（如：重构登录鉴权中间件并补单测）"
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)] md:col-span-5"
            />
            <select
              value={assigneeBotId}
              onChange={(e) => setAssigneeBotId(e.target.value)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs outline-none md:col-span-2"
            >
              <option value="">执行负责人（可选）</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.section ? `[${b.section}] ` : ""}{b.name} · {b.role}
                </option>
              ))}
            </select>
            <select
              value={reviewerBotId}
              onChange={(e) => setReviewerBotId(e.target.value)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs outline-none md:col-span-3"
            >
              <option value="">独立审阅官（完工自动验收/打回）</option>
              {bots
                .filter((b) => b.id !== assigneeBotId)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.section ? `[${b.section}] ` : ""}{b.name} · {b.role}
                  </option>
                ))}
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as "urgent" | "high" | "medium" | "low")}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-2 text-xs outline-none md:col-span-2"
            >
              <option value="urgent">紧急 (Urgent)</option>
              <option value="high">高优 (High)</option>
              <option value="medium">常规 (Medium)</option>
              <option value="low">低优 (Low)</option>
            </select>

            <textarea
              rows={2}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="详细需求、验收标准或交付要求…"
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)] md:col-span-8"
            />
            <div className="flex flex-col justify-between gap-2 md:col-span-4">
              <div className="flex gap-1.5">
                <input
                  value={repoPath}
                  onChange={(e) => setRepoPath(e.target.value)}
                  placeholder="关联 Git 仓库路径（支持 Worktree 隔离）"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11px] outline-none"
                />
                <button type="button" onClick={() => void pickRepo()} className="cursor-pointer rounded-xl border border-[var(--border-strong)] px-2.5 py-1.5 text-xs hover:bg-[var(--bg-elevated)]">
                  选目录
                </button>
              </div>
              {issues.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v && !blockedBy.includes(v)) setBlockedBy([...blockedBy, v]);
                  }}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] outline-none"
                >
                  <option value="">+ 添加前置依赖（完成后自动唤醒本单）</option>
                  {issues.filter((x) => x.status !== "done").map((x) => (
                    <option key={x.id} value={x.id}>{x.id} · {x.title}</option>
                  ))}
                </select>
              )}
            </div>

            {blockedBy.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 md:col-span-12">
                <span className="text-[11px] text-[var(--fg-muted)]">前置依赖：</span>
                {blockedBy.map((bid) => (
                  <span key={bid} className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-500">
                    <Lock className="h-3 w-3" /> {bid}
                    <button type="button" onClick={() => setBlockedBy(blockedBy.filter((x) => x !== bid))} className="cursor-pointer">×</button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-12">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--fg-secondary)]">
                  <input type="checkbox" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} />
                  创建后立即自动派工给执行负责人
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--fg-secondary)]">
                  <input type="checkbox" checked={autoWorktree} onChange={(e) => setAutoWorktree(e.target.checked)} />
                  同仓并发自动隔离 Git Worktree 分支（防踩踏）
                </label>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setCreating(false)} className="cursor-pointer rounded-lg px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
                  取消
                </button>
                <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white">
                  创建任务单
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* 4 列拖放看板 / 依赖拓扑图 DAG / 使命河流 / 影子竞技场 + 详情抽屉 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {viewMode === "arena" ? (
          <ShadowArenaView />
        ) : issues.length === 0 && !creating ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="craft-card max-w-lg rounded-3xl p-7">
              <svg viewBox="0 0 360 66" className="mx-auto mb-4 h-16 w-full max-w-xs">
                <path d="M 98 33 C 118 33, 118 33, 138 33" fill="none" stroke="#10b981" strokeWidth="2" />
                <path d="M 222 33 C 242 33, 242 33, 262 33" fill="none" stroke="#f59e0b" strokeWidth="2" strokeDasharray="5 4" className="dash-flow" />
                <rect x="8" y="14" width="90" height="38" rx="10" fill="var(--bg-canvas)" stroke="#10b981" strokeWidth="1.5" />
                <text x="53" y="37" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--fg-primary)">1. 需求拆解</text>
                <rect x="138" y="14" width="84" height="38" rx="10" fill="var(--bg-canvas)" stroke="#3b82f6" strokeWidth="1.5" />
                <text x="180" y="37" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--fg-primary)">2. 并行实现</text>
                <rect x="262" y="14" width="90" height="38" rx="10" fill="var(--bg-canvas)" stroke="#f59e0b" strokeWidth="1.5" />
                <text x="307" y="37" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--fg-primary)">3. 验收唤醒</text>
              </svg>
              <h2 className="text-base font-semibold text-[var(--fg-primary)]">构建你的多智能体异步交付流水线</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                给任务单指派不同智能体、串联前置依赖与 Git Worktree 隔离工作树。前置验收通过后，下游任务会自动唤醒接力。
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={seedingDemo}
                  onClick={() => void seedDemoPipeline()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {seedingDemo ? "生成中…" : "生成示例 3 级 DAG 流水线"}
                </button>
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  手动新建任务单
                </button>
              </div>
            </div>
          </div>
        ) : viewMode === "river" ? (
          <MissionRiverView issues={filteredIssues} onSelectIssue={(iss) => setSelectedId(iss.id)} />
        ) : viewMode === "dag" ? (
          <DependencyDagView
            issues={filteredIssues}
            selectedId={selectedId}
            botNameOf={botName}
            onSelect={(id) => setSelectedId(id)}
            onQuickRun={async (id) => {
              const r = await getBridge()?.issues.run(id);
              if (r && !r.ok) flash(r.error || "派工失败", "warn");
              else flash(`${id} 已开始自动执行`, "success");
              await refreshIssues();
            }}
            onQuickApprove={async (id) => {
              await getBridge()?.issues.review(id, "approve");
              await refreshIssues();
              flash(`${id} 已验收通过并唤醒下游依赖`, "success");
            }}
          />
        ) : (
          <div className="holo-dot-grid grid min-w-0 flex-1 grid-cols-1 gap-4 overflow-x-auto p-5 md:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((col) => {
              const list = columnItems(col.id);
              const isOver = dropCol === col.id;
              const colHasLive = col.id === "in_progress" && list.some((it) => !!liveIssueRuns[it.id]);
              return (
                <div
                  key={col.id}
                  onDragOver={(e) => { e.preventDefault(); setDropCol(col.id); }}
                  onDragLeave={() => { if (dropCol === col.id) setDropCol(null); }}
                  onDrop={(e) => { e.preventDefault(); void handleDropToColumn(col.id); }}
                  className={`relative flex min-h-0 flex-col overflow-hidden rounded-2xl border p-3 backdrop-blur-md transition-all ${
                    isOver
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]/35 ring-2 ring-[var(--accent)]/35"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_12px_32px_-12px_rgba(0,0,0,0.45)]"
                  }`}
                >
                  {/* 顶部状态能量光带 */}
                  <div className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${col.topGlow}`} />

                  <div className="mb-3 flex items-center justify-between px-1 pt-0.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
                      <span className={`h-2 w-2 rounded-full ${col.dot} ${colHasLive ? "animate-pulse" : ""}`} />
                      <span>{col.title}</span>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${col.countClass}`}>
                      {list.length}
                    </span>
                  </div>

                  <div className="flex-1 space-y-2.5 overflow-y-auto pr-0.5">
                    {list.length === 0 ? (
                      <div className="flex h-32 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45 px-4 text-center text-[11px] leading-relaxed text-[var(--fg-muted)]">
                        <span className={`mb-2 h-1.5 w-8 rounded-full opacity-45 ${col.dot}`} />
                        {col.emptyHint}
                      </div>
                    ) : (
                      list.map((it) => {
                        const active = it.id === selectedId;
                        const liveRun = liveIssueRuns[it.id];
                        const waitingConsent = isIssueWaitingConsent(it);
                        const coordinating = isIssueCoordinating(it);
                        const zombie = isIssueZombie(it);
                        const isBlocked = it.status === "blocked" || it.blockedBy.some((bid) => issues.find((x) => x.id === bid)?.status !== "done");
                        const assignedBot = it.assigneeBotId ? bots.find((b) => b.id === it.assigneeBotId) : undefined;
                        const cleanPreview = cleanCardPreview(liveRun?.preview);
                        return (
                          <div
                            key={it.id}
                            draggable
                            onDragStart={() => setDraggedId(it.id)}
                            onDragEnd={() => { setDraggedId(null); setDropCol(null); }}
                            onClick={() => setSelectedId(it.id)}
                            className={`craft-card specular-card group cursor-grab rounded-2xl p-3.5 text-left transition-all hover:-translate-y-0.5 active:cursor-grabbing ${
                              draggedId === it.id ? "opacity-50" : ""
                            } ${
                              liveRun
                                ? "running-bar border-sky-400/55 shadow-[0_0_24px_-6px_rgba(56,189,248,0.38)]"
                                : waitingConsent
                                ? "takeover-glow border-amber-400/55"
                                : zombie
                                ? "border-dashed border-amber-400/55 bg-[var(--amber-soft)]/15"
                                : it.status === "in_review"
                                ? "border-amber-400/45 shadow-[0_0_20px_-8px_rgba(251,191,36,0.28)]"
                                : isBlocked
                                ? "border-dashed border-rose-400/45"
                                : ""
                            } ${
                              active ? "ring-2 ring-[var(--accent)]" : "hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[var(--fg-muted)]">
                                <GripVertical className="h-3 w-3 opacity-45 group-hover:opacity-100" />
                                {it.id}
                              </span>
                              <div className="flex items-center gap-1">
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${PRIORITY_BADGE[it.priority]}`}>
                                  {it.priority}
                                </span>
                              </div>
                            </div>
                            <div className="mt-1.5 text-xs font-semibold leading-snug text-[var(--fg-primary)]">{it.title}</div>
                            {it.description && (
                              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]/80">{it.description}</p>
                            )}

                            {/* 真实运行态遥测 HUD（区分执行岗编码 vs 独立审阅官核查） */}
                            {liveRun && (
                              <div
                                className={`mt-2.5 overflow-hidden rounded-xl border p-2.5 text-[10.5px] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${
                                  (liveRun as any).phase === "reviewing"
                                    ? "border-violet-400/45 bg-gradient-to-br from-violet-500/18 via-[var(--bg-canvas)]/90 to-[var(--bg-canvas)]/95"
                                    : "border-sky-400/35 bg-gradient-to-br from-sky-500/15 via-[var(--bg-canvas)]/90 to-[var(--bg-canvas)]/95"
                                }`}
                              >
                                <div
                                  className={`flex items-center justify-between gap-1 font-semibold ${
                                    (liveRun as any).phase === "reviewing" ? "text-violet-300" : "text-sky-300"
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-1.5 truncate">
                                    <Loader2
                                      className={`h-3 w-3 shrink-0 animate-spin ${
                                        (liveRun as any).phase === "reviewing" ? "text-violet-400" : "text-sky-400"
                                      }`}
                                    />
                                    {(liveRun as any).phase === "reviewing"
                                      ? `独立审阅中${liveRun.currentTool ? ` · ${liveRun.currentTool}` : ""}`
                                      : liveRun.currentTool
                                        ? `执行 ${liveRun.currentTool}`
                                        : "深度推理中"}
                                  </span>
                                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums opacity-85">
                                    {liveRun.stepCount > 0 && <span>{liveRun.stepCount} 步</span>}
                                    <span>{formatDuration(nowTick - liveRun.startedAt)}</span>
                                  </div>
                                </div>
                                <div className="mt-1.5 line-clamp-1 text-[10.5px] text-[var(--fg-secondary)]">
                                  {cleanPreview ||
                                    ((liveRun as any).phase === "reviewing"
                                      ? "独立审阅官正在核查代码改动与验收标准…"
                                      : "正在分析上下文并调用工程工具…")}
                                </div>
                              </div>
                            )}

                            {waitingConsent && (
                              <div className="mt-2 flex items-center justify-between gap-1 rounded-xl border border-amber-400/45 bg-[var(--amber-soft)] px-2.5 py-1.5 text-[10.5px] font-medium text-amber-300">
                                <span className="inline-flex items-center gap-1">
                                  <ShieldAlert className="h-3.5 w-3.5" /> 等待你批准权限
                                </span>
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    setSpace("chat");
                                    if (it.sessionId) await selectSession(it.sessionId);
                                  }}
                                  className="cursor-pointer font-semibold underline"
                                >
                                  去审批
                                </button>
                              </div>
                            )}

                            {coordinating && (
                              <div className="mt-2 rounded-xl border border-indigo-400/35 bg-indigo-500/12 px-2.5 py-1.5 text-[10.5px] text-indigo-300">
                                <div className="flex items-center gap-1 font-semibold">
                                  <CheckCircle2 className="h-3 w-3 shrink-0 text-indigo-400" />
                                  <span>主控统筹跟进中</span>
                                </div>
                                <div className="mt-0.5 text-[10px] opacity-85">正在等待下游子任务流水线交付，全部完成后自动收口归档</div>
                              </div>
                            )}

                            {zombie && (
                              <div className="mt-2 rounded-xl border border-amber-400/40 bg-[var(--amber-soft)]/70 px-2.5 py-1.5 text-[10.5px] text-amber-300">
                                <div className="flex items-center gap-1 font-semibold">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>已中断（进程未在运行）</span>
                                </div>
                                <div className="mt-0.5 text-[10px] opacity-85">上次更新：{formatRelative(it.updatedAt)} · 可直接断点续跑</div>
                              </div>
                            )}

                            {/* 元数据标签：真实 3D Bot 徽章 + 依赖 / Worktree */}
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {assignedBot ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 py-0.5 pl-1 pr-2 font-medium text-[var(--fg-primary)]">
                                    <BotEmblem bot={assignedBot} size="xs" pulse={liveRun ? "working" : "idle"} showCrown={false} />
                                    <span>@{assignedBot.name}</span>
                                    {assignedBot.section && (
                                      <span className="rounded bg-[var(--bg-canvas)] px-1 py-0.2 text-[9.5px] text-[var(--fg-muted)]">
                                        {assignedBot.section}
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--bg-elevated)] px-2 py-0.5 font-medium text-[var(--fg-muted)]">
                                    未指派
                                  </span>
                                )}
                                {(it as any).reviewerBotId && (
                                  <span
                                    title="完工后自动转交该独立审阅官验收"
                                    className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300 ring-1 ring-violet-400/25"
                                  >
                                    审:@{botName((it as any).reviewerBotId)}
                                    {(it as any).reviewRound ? ` #${(it as any).reviewRound}` : ""}
                                  </span>
                                )}
                                {isBlocked && (
                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-400 ring-1 ring-amber-400/25">
                                    <Lock className="h-2.5 w-2.5" /> 等 {it.blockedBy.join(",")}
                                  </span>
                                )}
                                {it.worktreeBranch && (
                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-400 ring-1 ring-emerald-400/25">
                                    <GitBranch className="h-2.5 w-2.5" /> WT
                                  </span>
                                )}
                              </div>
                              {it.comments.length > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-canvas)]/70 px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                                  <MessageSquare className="h-2.5 w-2.5" />
                                  {it.comments.length}
                                </span>
                              )}
                            </div>

                            {/* 快捷流转按钮（全状态都有明确下一步！） */}
                            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--border-subtle)] pt-2" onClick={(e) => e.stopPropagation()}>
                              {col.id === "todo" && !isBlocked && it.assigneeBotId && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const r = await getBridge()?.issues.run(it.id);
                                    if (r && !r.ok) flash(r.error || "派工失败", "warn");
                                    else flash(`${it.id} 已派工给 @${botName(it.assigneeBotId)}`, "success");
                                    await refreshIssues();
                                  }}
                                  className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                                >
                                  <Play className="h-3 w-3" /> 派工开干
                                </button>
                              )}
                              {col.id === "in_progress" && liveRun && (
                                <>
                                  {it.sessionId && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setSpace("chat");
                                        await selectSession(it.sessionId!);
                                      }}
                                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2 py-0.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                                    >
                                      <MessageSquare className="h-3 w-3" /> 盯屏
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => void handleStopIssue(it.id)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                                  >
                                    <Square className="h-2.5 w-2.5 fill-current" /> 停止
                                  </button>
                                </>
                              )}
                              {col.id === "in_progress" && coordinating && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await getBridge()?.issues.update(it.id, { status: "done", autoDispatch: false });
                                    await refreshIssues();
                                    flash(`${it.id} 已手动收口归档`, "success");
                                  }}
                                  className="cursor-pointer rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:border-emerald-400/50 hover:text-emerald-300"
                                >
                                  提前归档
                                </button>
                              )}
                              {col.id === "in_progress" && zombie && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleStopIssue(it.id)}
                                    className="cursor-pointer rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                                  >
                                    退回待办
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleResumeIssue(it.id)}
                                    className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-amber-500 px-2 py-0.5 text-[11px] font-semibold text-black hover:bg-amber-400"
                                  >
                                    <Play className="h-3 w-3" /> 断点续跑
                                  </button>
                                </>
                              )}
                              {col.id === "in_review" && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await getBridge()?.issues.review(it.id, "approve");
                                    await refreshIssues();
                                    flash(`${it.id} 已验收通过并检查下游依赖唤醒`, "success");
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-500 hover:bg-emerald-600 hover:text-white transition-colors"
                                >
                                  <CheckCircle2 className="h-3 w-3" /> 通过
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 右侧任务详情、实时执行控制台与全字段内联编辑抽屉 */}
        {selected && (
          <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[var(--accent)]">{selected.id}</span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-secondary)]">
                  {STATUS_LABEL[selected.status] || selected.status}
                </span>
                {liveIssueRuns[selected.id] && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 font-mono text-[10px] text-blue-500">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    {formatDuration(nowTick - liveIssueRuns[selected.id]!.startedAt)}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (editingDetail) {
                      setEditingDetail(false);
                    } else {
                      setEditTitle(selected.title);
                      setEditDesc(selected.description);
                      setEditingDetail(true);
                    }
                  }}
                  title="编辑标题与描述"
                  className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (liveIssueRuns[selected.id]) await getBridge()?.issues.stop(selected.id);
                    await getBridge()?.issues.remove(selected.id);
                    setSelectedId(null);
                    await refreshIssues();
                    flash(`已删除任务单 ${selected.id}`, "info");
                  }}
                  title="删除任务单"
                  className="cursor-pointer rounded-lg p-1 text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={() => setSelectedId(null)} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {/* 标题与描述（支持行内编辑） */}
              {editingDetail ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!editTitle.trim()) return;
                    await getBridge()?.issues.update(selected.id, {
                      title: editTitle.trim(),
                      description: editDesc.trim(),
                      autoDispatch: false,
                    });
                    setEditingDetail(false);
                    await refreshIssues();
                    flash("已更新任务单内容", "success");
                  }}
                  className="space-y-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-canvas)] p-3"
                >
                  <input
                    autoFocus
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold outline-none"
                  />
                  <textarea
                    rows={3}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button type="button" onClick={() => setEditingDetail(false)} className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] text-[var(--fg-muted)]">
                      取消
                    </button>
                    <button type="submit" className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white">
                      <Check className="h-3 w-3" /> 保存
                    </button>
                  </div>
                </form>
              ) : (
                <div>
                  <h2 className="text-sm font-semibold leading-snug">{selected.title}</h2>
                  {selected.description && (
                    <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[var(--fg-secondary)]">{selected.description}</p>
                  )}
                </div>
              )}

              {/* 执行中任务实时诊断与控制面板 */}
              {selected.status === "in_progress" && (
                liveIssueRuns[selected.id] ? (
                  <div className="space-y-2 rounded-xl border border-blue-500/35 bg-[var(--accent-soft)]/35 p-3">
                    <div className="flex items-center justify-between text-xs font-semibold text-[var(--accent)]">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        智能体正在实时执行
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">
                        {formatDuration(nowTick - liveIssueRuns[selected.id]!.startedAt)} · {liveIssueRuns[selected.id]!.stepCount} 步
                      </span>
                    </div>
                    {liveIssueRuns[selected.id]!.currentTool && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                        <Wrench className="h-3 w-3 text-[var(--accent)]" />
                        当前工具：{liveIssueRuns[selected.id]!.currentTool}
                      </div>
                    )}
                    {liveIssueRuns[selected.id]!.preview && (
                      <p className="line-clamp-3 rounded-lg bg-[var(--bg-surface)] p-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                        {liveIssueRuns[selected.id]!.preview}
                      </p>
                    )}
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleStopIssue(selected.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                      >
                        <Square className="h-3 w-3 fill-current" /> 立即停止
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-amber-500/45 bg-[var(--amber-soft)] p-3">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>执行进程已中断（上次活跃：{formatRelative(selected.updatedAt)}）</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                      该任务处于「执行中」状态，但当前进程中已无活跃执行协程（通常由软件重启或网络异常中断引起）。可一键从已落盘的会话上下文断点续跑。
                    </p>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleStopIssue(selected.id)}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                      >
                        退回待办
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.issues.update(selected.id, { status: "in_review", autoDispatch: false });
                          await refreshIssues();
                          flash(`${selected.id} 已手动推入待审阅`, "info");
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                      >
                        推入待审阅
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResumeIssue(selected.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-semibold text-black hover:bg-amber-400"
                      >
                        <Play className="h-3 w-3" /> 断点续跑
                      </button>
                    </div>
                  </div>
                )
              )}

              {/* 属性快改面板（状态 / 优先级 / 负责人 / 依赖） */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">状态</label>
                    <select
                      value={selected.status}
                      onChange={async (e) => {
                        const nextStatus = e.target.value;
                        const r = await getBridge()?.issues.update(selected.id, { status: nextStatus, autoDispatch: nextStatus === "in_progress" });
                        if (r && !r.ok) flash(r.error || "状态切换失败", "warn");
                        await refreshIssues();
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                    >
                      <option value="todo">待办</option>
                      <option value="blocked">阻塞</option>
                      <option value="in_progress">执行中</option>
                      <option value="in_review">待审阅</option>
                      <option value="done">已完成</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">优先级</label>
                    <select
                      value={selected.priority}
                      onChange={async (e) => {
                        await getBridge()?.issues.update(selected.id, { priority: e.target.value, autoDispatch: false });
                        await refreshIssues();
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                    >
                      <option value="urgent">紧急</option>
                      <option value="high">高优</option>
                      <option value="medium">常规</option>
                      <option value="low">低优</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">负责成员</label>
                    <select
                      value={selected.assigneeBotId || ""}
                      onChange={async (e) => {
                        await getBridge()?.issues.update(selected.id, { assigneeBotId: e.target.value || undefined, autoDispatch: false });
                        await refreshIssues();
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                    >
                      <option value="">未指派</option>
                      {bots.map((b) => (
                        <option key={b.id} value={b.id}>
                          @{b.name}{b.section ? ` [${b.section}]` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 独立审阅官与自动分支隔离 */}
                <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10px] text-[var(--fg-muted)]">
                      独立审阅官（完工自动验收 / 打回）
                    </label>
                    <select
                      value={(selected as any).reviewerBotId || ""}
                      onChange={async (e) => {
                        await getBridge()?.issues.update(selected.id, {
                          reviewerBotId: e.target.value || "",
                          autoDispatch: false,
                        });
                        await refreshIssues();
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                    >
                      <option value="">不设自动审阅官</option>
                      {bots
                        .filter((b) => b.id !== selected.assigneeBotId)
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            @{b.name}{b.section ? ` [${b.section}]` : ""}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--fg-secondary)]">
                      <input
                        type="checkbox"
                        checked={Boolean((selected as any).autoWorktree)}
                        onChange={async (e) => {
                          await getBridge()?.issues.update(selected.id, {
                            autoWorktree: e.target.checked,
                            autoDispatch: false,
                          });
                          await refreshIssues();
                        }}
                      />
                      <span>同仓并发自动隔离 Worktree</span>
                    </label>
                  </div>
                </div>

                {/* 前置依赖增删 */}
                <div className="border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] text-[var(--fg-muted)]">前置依赖：</span>
                    {selected.blockedBy.length === 0 ? (
                      <span className="text-[10.5px] text-[var(--fg-muted)]/70">无</span>
                    ) : (
                      selected.blockedBy.map((bid) => {
                        const done = issues.find((x) => x.id === bid)?.status === "done";
                        return (
                          <span
                            key={bid}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] ${
                              done ? "bg-emerald-500/15 text-emerald-500" : "bg-amber-500/15 text-amber-500"
                            }`}
                          >
                            {bid}{done ? " ✓" : ""}
                            <button
                              type="button"
                              onClick={async () => {
                                await getBridge()?.issues.update(selected.id, {
                                  blockedBy: selected.blockedBy.filter((x) => x !== bid),
                                  autoDispatch: false,
                                });
                                await refreshIssues();
                              }}
                              className="cursor-pointer opacity-70 hover:opacity-100"
                            >
                              ×
                            </button>
                          </span>
                        );
                      })
                    )}
                    <select
                      value=""
                      onChange={async (e) => {
                        const v = e.target.value;
                        if (!v) return;
                        const r = await getBridge()?.issues.update(selected.id, {
                          blockedBy: [...selected.blockedBy, v],
                          autoDispatch: false,
                        });
                        if (r && !r.ok) flash(r.error || "添加依赖失败（可能构成环）", "warn");
                        await refreshIssues();
                      }}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)] outline-none"
                    >
                      <option value="">+ 加依赖</option>
                      {issues
                        .filter((x) => x.id !== selected.id && !selected.blockedBy.includes(x.id))
                        .map((x) => <option key={x.id} value={x.id}>{x.id} · {x.title.slice(0, 14)}</option>)}
                    </select>
                  </div>
                </div>

                {/* 会话与 Worktree 控制 */}
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)]">
                    <Clock className="h-3 w-3" />
                    更新于 {formatRelative(selected.updatedAt)}
                  </span>
                  {selected.sessionId && (
                    <button
                      type="button"
                      onClick={async () => {
                        setSpace("chat");
                        await selectSession(selected.sessionId!);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                    >
                      <MessageSquare className="h-3 w-3" /> 进入执行会话
                    </button>
                  )}
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--fg-primary)]">
                      <FolderGit2 className="h-3.5 w-3.5 text-emerald-500" />
                      Git Worktree 隔离
                    </span>
                    {!selected.worktreePath ? (
                      <button
                        type="button"
                        onClick={async () => {
                          let repo = selected.repoPath;
                          if (!repo) repo = (await getBridge()?.coding.pickDir()) || "";
                          if (!repo) return;
                          const r = await getBridge()?.issues.provisionWorktree(selected.id, repo);
                          if (r?.ok) {
                            await refreshIssues();
                            flash(`已挂载隔离工作树：${r.branch}`, "success");
                          } else flash(r?.error || "创建 worktree 失败", "error");
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] hover:border-[var(--accent)]"
                      >
                        创建独立 Worktree
                      </button>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await getBridge()?.issues.worktreeDiff(selected.id);
                            setWtDiff(r?.summary || "无改动");
                          }}
                          className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                        >
                          查看变更
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const pre = await getBridge()?.issues.mergeWorktree(selected.id, { dryRun: true });
                            if (!pre?.ok) {
                              flash(pre?.error || "预检存在冲突，无法直接合并", "warn");
                              return;
                            }
                            const r = await getBridge()?.issues.mergeWorktree(selected.id, { cleanup: true });
                            if (r?.ok) {
                              setWtDiff(null);
                              await refreshIssues();
                              flash(r.summary || "已合并回主分支并回收隔离工作树", "success");
                            } else {
                              flash(r?.error || "合并失败", "error");
                            }
                          }}
                          className="cursor-pointer rounded-lg bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-700"
                        >
                          合并主分支
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await getBridge()?.issues.removeWorktree(selected.id, true);
                            setWtDiff(null);
                            await refreshIssues();
                          }}
                          className="cursor-pointer rounded-lg px-2 py-0.5 text-[11px] text-rose-500 hover:bg-rose-500/10"
                        >
                          回收
                        </button>
                      </div>
                    )}
                  </div>
                  {selected.worktreePath && (
                    <div className="mt-1 truncate font-mono text-[10px] text-[var(--fg-muted)]" title={selected.worktreePath}>
                      {selected.worktreeBranch} · {selected.worktreePath}
                    </div>
                  )}
                  {wtDiff && (
                    <pre className="mt-2 max-h-32 overflow-auto rounded-lg bg-[var(--bg-surface)] p-2 font-mono text-[10px] text-[var(--fg-secondary)]">{wtDiff}</pre>
                  )}
                </div>
              </div>

              {/* Review Gate（验收 / 批注打回） */}
              {selected.status === "in_review" && (
                <div className="space-y-2 rounded-xl border border-amber-500/35 bg-[var(--amber-soft)] p-3">
                  <div className="font-semibold text-amber-600 dark:text-amber-400">Review Gate · 人工验收</div>
                  <textarea
                    rows={2}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="填写验收说明或打回批注（打回将自动唤醒 Bot 返工）…"
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-xs outline-none"
                  />
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.issues.review(selected.id, "request_changes", reviewNote);
                        setReviewNote("");
                        await refreshIssues();
                        flash("已按批注打回并唤醒智能体返工", "info");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                    >
                      <RotateCcw className="h-3 w-3" /> 批注打回
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.issues.review(selected.id, "approve", reviewNote);
                        setReviewNote("");
                        await refreshIssues();
                        flash("验收通过！下游依赖任务已自动唤醒", "success");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white"
                    >
                      <CheckCircle2 className="h-3 w-3" /> 验收通过
                    </button>
                  </div>
                </div>
              )}

              {/* 显式小队交接（Handoff） */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="font-medium text-[var(--fg-primary)]">小队交接（Handoff）</div>
                <div className="flex gap-1.5">
                  <select
                    value={handoffTarget}
                    onChange={(e) => setHandoffTarget(e.target.value)}
                    className="w-32 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                  >
                    <option value="">选择成员</option>
                    {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <input
                    value={handoffNote}
                    onChange={(e) => setHandoffNote(e.target.value)}
                    placeholder="交接说明…"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] outline-none"
                  />
                  <button
                    type="button"
                    disabled={!handoffTarget}
                    onClick={async () => {
                      const r = await getBridge()?.issues.handoff(selected.id, handoffTarget, handoffNote);
                      if (r?.ok) {
                        setHandoffNote("");
                        await refreshIssues();
                        flash("已交接并唤醒目标成员", "success");
                      } else flash(r?.error || "交接失败", "error");
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40"
                  >
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* 任务时间线 */}
              <div className="space-y-2">
                <div className="font-semibold text-[var(--fg-muted)]">任务时间线（{selected.comments.length}）</div>
                {selected.comments.map((c) => (
                  <div key={c.id} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                    <div className="flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
                      <span className="font-semibold text-[var(--fg-primary)]">{c.authorName} · {c.kind}</span>
                      <span>{new Date(c.createdAt).toLocaleTimeString()}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--fg-secondary)]">{c.body}</p>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!commentText.trim()) return;
                await getBridge()?.issues.comment(selected.id, commentText.trim());
                setCommentText("");
                await refreshIssues();
              }}
              className="flex items-center gap-2 border-t border-[var(--border-subtle)] p-3"
            >
              <input
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="追加任务评论…"
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] p-1.5 text-white">
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </aside>
        )}
      </div>
    </main>
  );
}
