import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileDiff,
  Globe,
  Code2,
  History,
  X,
  Undo2,
  Redo2,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  ExternalLink,
  FolderOpen,
  Copy,
  Check,
  Eye,
  Hand,
  Play,
  ShieldCheck,
  ShieldAlert,
  Bug,
  Plus,
  MessageSquarePlus,
  Columns2,
  AlignJustify,
  Activity,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Save,
  Download,
  Sparkles,
  FileCode2,
  Image as ImageIcon,
  Layers,
  AlertCircle,
  Loader2,
  Search,
  SplitSquareVertical,
  Send,
  CornerUpLeft,
  Clock,
  Cpu,
  ChevronLeft,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Pencil,
  BookOpen,
  Upload,
  FileText,
} from "lucide-react";
import { useAppStore, type StageTab } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { parseUnifiedDiff, buildSplitDiffRows, type ParsedDiffLine } from "../lib/diffParser";
import {
  ArtifactPreview,
  canVisualPreview,
  type ArtifactViewMode,
  type CanvasConsoleLog,
} from "./ArtifactPreview";
import {
  CANVAS_SCRATCH_TEMPLATES,
  collectSessionArtifacts,
  inferLanguageFromPath,
  type CanvasArtifact,
} from "../lib/canvasArtifacts";
import {
  buildSessionTimeline,
  type RawInspectorEvent,
  type TimelineSpan,
  type TimelineSpanCategory,
} from "../lib/timelineBuilder";

const TABS: Array<{ id: StageTab; label: string; tooltip: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: "diffs", label: "Diff", tooltip: "代码 Diff 审阅与回滚", Icon: FileDiff },
  { id: "browser", label: "浏览器", tooltip: "Bot 专属活体浏览器", Icon: Globe },
  { id: "artifact", label: "画布", tooltip: "实时交互预览与编辑画布", Icon: Code2 },
  { id: "timeline", label: "时间轴", tooltip: "执行轨迹瀑布流与安全审计", Icon: History },
];

type InspectorEventRow = RawInspectorEvent;

function DiffLineContent({ line }: { line: ParsedDiffLine }) {
  if (line.kind === "hunk") return <>{line.content}</>;
  if (!line.inlineSpans || line.inlineSpans.length === 0) {
    return <>{`${line.prefix}${line.content}` || " "}</>;
  }
  const hiCls = line.kind === "del"
    ? "rounded-xs bg-rose-500/30 text-rose-950 dark:bg-rose-500/35 dark:text-rose-100"
    : "rounded-xs bg-emerald-500/30 text-emerald-950 dark:bg-emerald-500/35 dark:text-emerald-100";
  return (
    <>
      {line.prefix}
      {line.inlineSpans.map((sp, i) =>
        sp.changed ? (
          <mark key={i} className={hiCls}>{sp.text}</mark>
        ) : (
          <React.Fragment key={i}>{sp.text}</React.Fragment>
        ),
      )}
    </>
  );
}

function DiffViewer({
  filePath,
  lines,
  viewMode,
  onInlineComment,
  onRevertHunk,
}: {
  filePath: string;
  lines: string[];
  viewMode: "unified" | "split";
  onInlineComment: (lineNo: number | null, lineText: string, note: string) => Promise<void>;
  onRevertHunk?: (hunkIdx: number) => Promise<void>;
}) {
  const parsed = useMemo(() => parseUnifiedDiff(lines), [lines]);
  const splitRows = useMemo(() => (viewMode === "split" ? buildSplitDiffRows(parsed) : []), [parsed, viewMode]);
  const [commentLineIdx, setCommentLineIdx] = useState<number | null>(null);
  const [note, setNote] = useState("");

  // 预先为每个 hunk 行分配 0-based hunkIndex
  const hunkIndexByLine = useMemo(() => {
    const map = new Map<number, number>();
    let h = 0;
    for (const l of parsed) {
      if (l.kind === "hunk") map.set(l.index, h++);
    }
    return map;
  }, [parsed]);

  const lineCls = (kind: ParsedDiffLine["kind"]) =>
    kind === "add"
      ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
      : kind === "del"
      ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
      : kind === "hunk"
      ? "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
      : "text-[var(--fg-secondary)]";

  if (viewMode === "split") {
    return (
      <div className="max-h-72 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] leading-relaxed">
        {splitRows.map((row, i) => {
          if (row.left?.kind === "hunk") {
            return (
              <div key={i} className="bg-[var(--bg-elevated)] px-3 py-0.5 text-[10.5px] text-[var(--fg-muted)]">
                {row.left.content}
              </div>
            );
          }
          const rightLine = row.right;
          const isCommenting = rightLine && commentLineIdx === rightLine.index;
          return (
            <div key={i}>
              <div className="grid grid-cols-2 divide-x divide-[var(--border-subtle)]">
                <div className={`flex min-w-0 ${row.left ? lineCls(row.left.kind) : "bg-[var(--bg-surface)]/40"}`}>
                  <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                    {row.left?.oldLine ?? ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre px-2">{row.left ? <DiffLineContent line={row.left} /> : " "}</span>
                </div>
                <div
                  onClick={() => {
                    if (rightLine && rightLine.kind !== "hunk") {
                      setCommentLineIdx(isCommenting ? null : rightLine.index);
                      setNote("");
                    }
                  }}
                  title={rightLine ? "点击该行发起 PR 级行内批注返工" : undefined}
                  className={`group flex min-w-0 cursor-pointer ${rightLine ? lineCls(rightLine.kind) : "bg-[var(--bg-surface)]/40"}`}
                >
                  <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                    {rightLine?.newLine ?? ""}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre px-2">{rightLine ? <DiffLineContent line={rightLine} /> : " "}</span>
                </div>
              </div>
              {isCommenting && rightLine && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!note.trim()) return;
                    const txt = note.trim();
                    setCommentLineIdx(null);
                    setNote("");
                    await onInlineComment(rightLine.newLine, rightLine.content, txt);
                  }}
                  className="flex items-center gap-1.5 border-y border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 px-3 py-1.5 font-sans"
                >
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--accent)]">
                    L{rightLine.newLine ?? rightLine.oldLine ?? "?"}
                  </span>
                  <input
                    autoFocus
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={`针对 ${filePath.split("/").pop()}:L${rightLine.newLine ?? "?"} 写行内修改批注…`}
                    className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] outline-none"
                  />
                  <button type="submit" className="cursor-pointer rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white">
                    行内返工
                  </button>
                </form>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="max-h-72 overflow-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] leading-relaxed">
      {parsed.map((line) => {
        const isCommenting = commentLineIdx === line.index;
        const hIdx = hunkIndexByLine.get(line.index);
        if (line.kind === "hunk") {
          return (
            <div key={line.index} className="flex items-center justify-between gap-2 bg-[var(--bg-elevated)] px-3 py-1 text-[10.5px] text-[var(--fg-muted)]">
              <span className="truncate font-mono">{line.content}</span>
              {onRevertHunk && hIdx !== undefined && (
                <button
                  type="button"
                  onClick={() => void onRevertHunk(hIdx)}
                  title="仅撤销这一个变更块（保留同一文件中其他改动）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-sans text-[10px] font-medium text-[var(--fg-secondary)] hover:border-rose-500/40 hover:text-rose-500"
                >
                  <Undo2 className="h-2.5 w-2.5" />
                  撤销此块
                </button>
              )}
            </div>
          );
        }
        return (
          <div key={line.index}>
            <div
              onClick={() => {
                setCommentLineIdx(isCommenting ? null : line.index);
                setNote("");
              }}
              className={`group flex cursor-pointer items-stretch hover:brightness-95 dark:hover:brightness-110 ${lineCls(line.kind)}`}
            >
              <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                {line.oldLine ?? ""}
              </span>
              <span className="w-9 shrink-0 select-none border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-right text-[10px] text-[var(--fg-muted)]/70 tabular-nums">
                {line.newLine ?? ""}
              </span>
              <span className="w-5 shrink-0 select-none text-center opacity-0 transition-opacity group-hover:opacity-100">
                <span className="font-sans font-bold text-[var(--accent)]">+</span>
              </span>
              <span className="min-w-0 flex-1 whitespace-pre py-0.5 pr-3">
                <DiffLineContent line={line} />
              </span>
            </div>
            {isCommenting && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!note.trim()) return;
                  const txt = note.trim();
                  setCommentLineIdx(null);
                  setNote("");
                  await onInlineComment(line.newLine ?? line.oldLine, line.content, txt);
                }}
                className="flex items-center gap-1.5 border-y border-[var(--accent)]/40 bg-[var(--accent-soft)]/35 px-3 py-1.5 font-sans"
              >
                <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--accent)]">
                  L{line.newLine ?? line.oldLine ?? "?"}
                </span>
                <input
                  autoFocus
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="写这一行的审阅批注，回车直接打回给 Bot 精准修改…"
                  className="min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] outline-none"
                />
                <button type="submit" className="cursor-pointer rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10.5px] font-medium text-white">
                  行内返工
                </button>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}

function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s}s`;
}

function RunTraceWaterfall({
  events,
  onOpenDiff,
  onOpenFileInCanvas,
  onJumpMessage,
}: {
  events: InspectorEventRow[];
  onOpenDiff: () => void;
  onOpenFileInCanvas: (filePath: string) => void;
  onJumpMessage: (msgIdx: number) => void;
}) {
  const messages = useAppStore((s) => s.messages);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const live = useAppStore((s) => (s.activeSessionId ? s.streaming[s.activeSessionId] : undefined));
  const checkpoints = useAppStore((s) => s.checkpoints);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterCat, setFilterCat] = useState<"all" | "tool" | "thinking" | "error" | "diag">("all");
  const [collapsedTurns, setCollapsedTurns] = useState<Record<string, boolean>>({});

  const timeline = useMemo(
    () => buildSessionTimeline(messages, live, events, checkpoints),
    [messages, live, events, checkpoints],
  );

  // 切换会话时重置折叠状态
  useEffect(() => {
    setExpandedId(null);
    setCollapsedTurns({});
  }, [activeSessionId]);

  if (!timeline.turns.length) {
    return (
      <div className="mt-14 flex flex-col items-center px-6 text-center text-xs text-[var(--fg-muted)]">
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--bg-elevated)] text-[var(--fg-muted)]">
          <Activity className="h-5 w-5" />
        </div>
        <p className="mt-3 font-medium text-[var(--fg-primary)]">暂无执行轨迹</p>
        <p className="mt-1 max-w-xs leading-relaxed">
          发送一轮对话或工具任务后，这里会按轮次呈现思考、工具执行、子智能体委派与耗时的分段瀑布流。
        </p>
      </div>
    );
  }

  const catStyle = (cat: TimelineSpanCategory, status: TimelineSpan["status"]) => {
    if (status === "error" || cat === "error") {
      return { bar: "bg-rose-500", badge: "bg-rose-500/12 text-rose-500", label: "失败" };
    }
    if (cat === "thinking") {
      return { bar: "bg-sky-500", badge: "bg-sky-500/12 text-sky-600 dark:text-sky-400", label: "思考" };
    }
    if (cat === "delegate") {
      return { bar: "bg-violet-500", badge: "bg-violet-500/12 text-violet-600 dark:text-violet-400", label: "委派" };
    }
    if (cat === "wait") {
      return { bar: "bg-amber-500", badge: "bg-amber-500/12 text-amber-600 dark:text-amber-400", label: "等待" };
    }
    if (cat === "tool") {
      return { bar: "bg-emerald-500", badge: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400", label: "工具" };
    }
    if (cat === "diag") {
      return { bar: "bg-slate-400", badge: "bg-[var(--bg-elevated)] text-[var(--fg-muted)]", label: "诊断" };
    }
    return { bar: "bg-indigo-500", badge: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400", label: "回答" };
  };

  const matchFilter = (sp: TimelineSpan) => {
    if (filterCat === "all") return true;
    if (filterCat === "tool") return !!sp.tool || sp.category === "tool" || sp.category === "delegate";
    if (filterCat === "thinking") return sp.category === "thinking";
    if (filterCat === "error") return sp.status === "error" || sp.category === "error";
    if (filterCat === "diag") return sp.category === "diag" || sp.category === "wait";
    return true;
  };

  // 最新轮次优先显示在上方，方便实时盯盘
  const orderedTurns = [...timeline.turns].reverse();

  return (
    <div className="space-y-3">
      {/* 顶部诊断 KPI 摘要条 */}
      <div className="grid grid-cols-4 gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-center">
        <div>
          <div className="font-mono text-xs font-semibold text-[var(--fg-primary)] tabular-nums">{timeline.turns.length}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">对话轮次</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{timeline.totalTools}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">工具调用</div>
        </div>
        <div>
          <div className={`font-mono text-xs font-semibold tabular-nums ${timeline.totalErrors > 0 ? "text-rose-500" : "text-[var(--fg-primary)]"}`}>
            {timeline.totalErrors}
          </div>
          <div className="text-[10px] text-[var(--fg-muted)]">异常步骤</div>
        </div>
        <div>
          <div className="font-mono text-xs font-semibold text-[var(--fg-primary)] tabular-nums">{fmtDuration(timeline.totalDurationMs)}</div>
          <div className="text-[10px] text-[var(--fg-muted)]">
            {timeline.totalTokens > 0 ? `${Math.round(timeline.totalTokens / 100) / 10}k tok` : "累计耗时"}
          </div>
        </div>
      </div>

      {/* 过滤条 + 图例 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
          {([
            ["all", `全部 (${timeline.totalSpans})`],
            ["tool", `工具 (${timeline.totalTools})`],
            ["thinking", "思考"],
            ["error", `失败${timeline.totalErrors > 0 ? ` (${timeline.totalErrors})` : ""}`],
            ["diag", "诊断"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterCat(id)}
              className={`cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                filterCat === id
                  ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {timeline.liveRunningCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            实时追踪中
          </span>
        )}
      </div>

      {/* 按对话轮次分组的独立时间轴瀑布流 */}
      {orderedTurns.map((turn) => {
        const visibleSpans = turn.spans.filter(matchFilter);
        if (visibleSpans.length === 0) return null;
        const isCollapsed = !!collapsedTurns[turn.id];
        return (
          <div key={turn.id} className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            {/* 轮次头栏 */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <button
                type="button"
                onClick={() => setCollapsedTurns((prev) => ({ ...prev, [turn.id]: !prev[turn.id] }))}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                )}
                <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--fg-secondary)]">
                  #{turn.turnIndex}
                </span>
                <span className="min-w-0 truncate text-xs font-medium text-[var(--fg-primary)]" title={turn.prompt}>
                  {turn.prompt}
                </span>
                {turn.isLive && (
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                {turn.model && (
                  <span className="hidden max-w-24 truncate rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[9.5px] sm:inline" title={turn.model}>
                    {turn.model}
                  </span>
                )}
                <span className="inline-flex items-center gap-0.5">
                  <Clock className="h-2.5 w-2.5" />
                  {fmtDuration(turn.totalDurationMs)}
                </span>
                {turn.msgIdx !== undefined && (
                  <button
                    type="button"
                    onClick={() => onJumpMessage(turn.msgIdx!)}
                    title="定位到对话中的这一轮"
                    className="cursor-pointer rounded px-1 py-0.5 text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    定位
                  </button>
                )}
              </div>
            </div>

            {/* 轮次内分段瀑布流 */}
            {!isCollapsed && (
              <div className="divide-y divide-[var(--border-subtle)]/70">
                {visibleSpans.map((sp) => {
                  const st = catStyle(sp.category, sp.status);
                  const open = expandedId === sp.id;
                  const hasDetail = !!(sp.argsText || sp.resultText || sp.detail || sp.filePath);
                  return (
                    <div key={sp.id} className="text-xs">
                      <button
                        type="button"
                        onClick={() => hasDetail && setExpandedId(open ? null : sp.id)}
                        className={`w-full px-3 py-2 text-left transition-colors ${hasDetail ? "cursor-pointer hover:bg-[var(--bg-surface)]" : "cursor-default"}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span className={`shrink-0 rounded px-1.5 py-0.25 text-[9.5px] font-medium ${st.badge}`}>
                              {st.label}
                            </span>
                            {sp.status === "running" && (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--accent)]" />
                            )}
                            {sp.status === "error" && (
                              <AlertCircle className="h-3 w-3 shrink-0 text-rose-500" />
                            )}
                            <span className="truncate font-mono text-[11px] font-medium text-[var(--fg-primary)]">
                              {sp.title}
                            </span>
                            {sp.subtitle && (
                              <span className="min-w-0 truncate text-[10.5px] text-[var(--fg-muted)]" title={sp.subtitle}>
                                · {sp.subtitle}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                            +{fmtDuration(sp.startMs)} · {fmtDuration(sp.durationMs)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                          <div
                            className={`h-full rounded-full ${st.bar} ${sp.status === "running" ? "animate-pulse" : ""}`}
                            style={{ marginLeft: `${sp.offsetPct}%`, width: `${sp.widthPct}%` }}
                          />
                        </div>
                      </button>

                      {open && hasDetail && (
                        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-[11px]">
                          {(sp.hasCheckpoint || sp.filePath) && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {sp.filePath && (
                                <button
                                  type="button"
                                  onClick={() => onOpenFileInCanvas(sp.filePath!)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                                >
                                  <Code2 className="h-3 w-3" /> 在画布打开文件
                                </button>
                              )}
                              {sp.hasCheckpoint && (
                                <button
                                  type="button"
                                  onClick={onOpenDiff}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                                >
                                  <FileDiff className="h-3 w-3" /> 查看 Diff 改动
                                </button>
                              )}
                            </div>
                          )}
                          {sp.argsText && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">入参 Args</div>
                              <pre className="max-h-32 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {sp.argsText}
                              </pre>
                            </div>
                          )}
                          {(sp.resultText || sp.detail) && (
                            <div>
                              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">输出 / 详情</div>
                              <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {sp.resultText || sp.detail}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BrowserStageTab() {
  const activeBotId = useAppStore((s) => s.activeBotId);
  const browserState = useAppStore((s) => s.browserState);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const cmdOpen = useAppStore((s) => s.cmdOpen);
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const editingBotId = useAppStore((s) => s.editingBotId);
  const modalOccluding = cmdOpen || shortcutsOpen || !!editingBotId;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [urlInput, setUrlInput] = useState(browserState?.url || "https://");
  const [tabs, setTabs] = useState<Array<{ id: string; title?: string; url?: string; active?: boolean }>>([]);
  const [errorCount, setErrorCount] = useState(0);

  useEffect(() => {
    if (browserState?.url) setUrlInput(browserState.url);
  }, [browserState?.url]);

  useEffect(() => {
    const api = getBridge();
    if (!api || !activeBotId || !browserState?.open) return;
    let alive = true;
    const poll = async () => {
      try {
        const [tRes, cRes, nRes] = await Promise.all([
          api.browser.tabs(activeBotId).catch(() => null),
          api.browser.consoleLogs(activeBotId, { level: "error", limit: 15 }).catch(() => null),
          api.browser.networkLogs(activeBotId, { failedOnly: true, limit: 15 }).catch(() => null),
        ]);
        if (!alive) return;
        if (Array.isArray(tRes?.tabs)) setTabs(tRes.tabs);
        const cErr = Array.isArray(cRes?.entries) ? cRes.entries.length : Array.isArray(cRes) ? cRes.length : 0;
        const nErr = Array.isArray(nRes?.entries) ? nRes.entries.length : Array.isArray(nRes) ? nRes.length : 0;
        setErrorCount(cErr + nErr);
      } catch { /* ignore */ }
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => { alive = false; clearInterval(timer); };
  }, [activeBotId, browserState?.open, browserState?.url]);

  const sendBrowserErrorsToBot = async () => {
    const api = getBridge();
    if (!api || !activeBotId) return;
    const [cRes, nRes] = await Promise.all([
      api.browser.consoleLogs(activeBotId, { level: "error", limit: 15 }).catch(() => null),
      api.browser.networkLogs(activeBotId, { failedOnly: true, limit: 15 }).catch(() => null),
    ]);
    const cList = (cRes?.entries ?? cRes ?? []) as any[];
    const nList = (nRes?.entries ?? nRes ?? []) as any[];
    const lines = [
      `我在活体浏览器当前页面（${browserState?.url || urlInput}）捕获到以下报错，请帮我定位根因并修复：`,
      cList.length ? `\n【Console 错误】\n${cList.slice(0, 10).map((e) => `- ${e.message || e.text || JSON.stringify(e)}`).join("\n")}` : "",
      nList.length ? `\n【网络失败请求】\n${nList.slice(0, 10).map((e) => `- ${e.status || "ERR"} ${e.method || "GET"} ${e.url || ""}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
    await sendMessage(lines);
  };

  // 像素级同步原生 WebContentsView 坐标到右侧容器；遮挡或卸载时立即隐藏
  useEffect(() => {
    const api = getBridge();
    const el = stageRef.current;
    if (!api || !activeBotId || !el || modalOccluding || !browserState?.open) {
      if (api && activeBotId) void api.browser.show(activeBotId, false);
      return;
    }

    const syncBounds = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) {
        void api.browser.show(activeBotId, false);
        return;
      }
      void api.browser.bounds(activeBotId, {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
      void api.browser.show(activeBotId, true);
    };

    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener("resize", syncBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncBounds);
      void api.browser.show(activeBotId, false);
    };
  }, [activeBotId, browserState?.open, modalOccluding]);

  const handleOpen = async (target?: string) => {
    if (!activeBotId) return;
    const raw = (target ?? urlInput).trim();
    const url = raw && raw !== "https://" ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : "https://www.google.com";
    await getBridge()?.browser.open(activeBotId, url);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 多标签页条 + Console/Network 报错一键喂给 Bot 修 Bug */}
      {browserState?.open && (
        <div className="flex items-center justify-between gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px]">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.map((t) => (
              <div
                key={t.id}
                onClick={() => activeBotId && void getBridge()?.browser.switchTab(activeBotId, t.id)}
                className={`inline-flex max-w-36 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 ${
                  t.active ? "bg-[var(--bg-surface)] font-medium text-[var(--fg-primary)] ring-1 ring-[var(--border-subtle)]" : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <span className="truncate">{t.title || t.url || "标签页"}</span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); if (activeBotId) void getBridge()?.browser.closeTab(activeBotId, t.id); }}
                    className="cursor-pointer opacity-60 hover:opacity-100"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              onClick={() => activeBotId && void getBridge()?.browser.newTab(activeBotId, "about:blank")}
              title="新建标签页"
              className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void sendBrowserErrorsToBot()}
            title="读取当前页 Console 与失败网络请求，一键发给 Bot 定位修 Bug"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
              errorCount > 0 ? "bg-rose-500/15 text-rose-500 hover:bg-rose-500/25" : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--accent)]"
            }`}
          >
            <Bug className="h-3 w-3" />
            {errorCount > 0 ? `${errorCount} 报错 · 喂给 Bot 修` : "抓报错修 Bug"}
          </button>
        </div>
      )}

      {/* 浏览器控制栏 */}
      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.back(activeBotId)} title="后退" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.forward(activeBotId)} title="前进" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => activeBotId && void getBridge()?.browser.reload(activeBotId)} title="刷新" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]">
          <RefreshCw className={`h-3.5 w-3.5 ${browserState?.loading ? "animate-spin text-[var(--accent)]" : ""}`} />
        </button>
        <form
          className="flex min-w-0 flex-1 items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeBotId) return;
            const u = /^https?:\/\//i.test(urlInput.trim()) ? urlInput.trim() : `https://${urlInput.trim()}`;
            if (browserState?.open) void getBridge()?.browser.goto(activeBotId, u);
            else void handleOpen(u);
          }}
        >
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="输入网址回车打开…"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
        </form>
        {browserState?.url && (
          <button type="button" onClick={() => void getBridge()?.browser.openExternal(browserState.url!)} title="系统浏览器打开" className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* 人工接管高亮条 */}
      {browserState?.takeover && (
        <div className="takeover-glow flex items-center justify-between gap-2 border-b border-amber-500/40 bg-[var(--amber-soft)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-amber-600 dark:text-amber-400">
            <Hand className="h-4 w-4 shrink-0" />
            <span className="truncate font-medium">{browserState.takeoverReason || "请在下方网页完成登录或验证码"}</span>
          </div>
          <button
            type="button"
            onClick={() => void sendMessage("我已在浏览器完成操作，请继续下一步。")}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-semibold text-black hover:bg-amber-400"
          >
            <Play className="h-3 w-3 fill-current" />
            完成，继续
          </button>
        </div>
      )}

      {/* 原生 WebContentsView 停靠区 */}
      <div ref={stageRef} className="relative flex flex-1 items-center justify-center bg-[var(--bg-canvas)]">
        {!browserState?.open && (
          <div className="max-w-xs px-6 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--bg-elevated)] text-[var(--fg-muted)]">
              <Globe className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">Bot 专属活体浏览器</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
              隔离登录态与 Cookie；AI 操作网页时在此实时呈现，遇验证码可直接鼠标接管。
            </p>
            <button
              type="button"
              onClick={() => void handleOpen()}
              className="mt-4 cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              启动浏览器会话
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function CanvasStageTab({
  sessionArtifacts,
  onSendToBot,
  standalone,
}: {
  sessionArtifacts: CanvasArtifact[];
  onSendToBot: (prompt: string) => Promise<void>;
  standalone: boolean;
}) {
  const activeArtifact = useAppStore((s) => s.activeArtifact);
  const setActiveArtifact = useAppStore((s) => s.setActiveArtifact);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const stageWidth = useAppStore((s) => s.stageWidth);
  const setStageWidth = useAppStore((s) => s.setStageWidth);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ArtifactViewMode>("preview");
  const [codeEditable, setCodeEditable] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [aiPopOpen, setAiPopOpen] = useState(false);
  const [wideRestore, setWideRestore] = useState<{ prevWidth: number; prevSidebar: boolean } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [fileCache, setFileCache] = useState<Record<string, { code: string; loading: boolean; error?: string }>>({});
  const [editedCodeByKey, setEditedCodeByKey] = useState<Record<string, string>>({});
  const [scratchItems, setScratchItems] = useState<CanvasArtifact[]>([]);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [iterateInput, setIterateInput] = useState("");

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const aiPopRef = useRef<HTMLDivElement | null>(null);

  // 切换会话时重置抽屉与临时编辑态
  useEffect(() => {
    setSelectedId(null);
    setEditedCodeByKey({});
    setPickerOpen(false);
    setMoreOpen(false);
    setAiPopOpen(false);
  }, [activeSessionId]);

  useEffect(() => {
    if (!pickerOpen && !moreOpen && !aiPopOpen) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (pickerOpen && pickerRef.current && !pickerRef.current.contains(target)) setPickerOpen(false);
      if (moreOpen && moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
      if (aiPopOpen && aiPopRef.current && !aiPopRef.current.contains(target)) setAiPopOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickerOpen(false);
        setMoreOpen(false);
        setAiPopOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen, moreOpen, aiPopOpen]);

  // 合并「用户点开的 activeArtifact + 会话全链路聚合产物 + 手动新建/打开本地文件」
  const allArtifacts = useMemo(() => {
    const merged: CanvasArtifact[] = [...scratchItems];
    const seenIds = new Set(merged.map((x) => x.id));
    const seenPaths = new Set(merged.map((x) => x.filePath).filter(Boolean) as string[]);

    if (activeArtifact) {
      const explicitId = activeArtifact.id || `active-${activeArtifact.language}-${activeArtifact.title}`;
      const matchExisting = sessionArtifacts.find(
        (a) =>
          (activeArtifact.filePath && a.filePath === activeArtifact.filePath) ||
          (activeArtifact.id && a.id === activeArtifact.id) ||
          (a.code && a.code === activeArtifact.code && a.language === activeArtifact.language),
      );
      if (!matchExisting) {
        merged.push({
          id: explicitId,
          source: (activeArtifact.source as CanvasArtifact["source"]) || "codeblock",
          title: activeArtifact.title,
          language: activeArtifact.language,
          code: activeArtifact.code,
          filePath: activeArtifact.filePath,
          imageSrc: activeArtifact.imageSrc,
          lazyFile: !!activeArtifact.filePath && !activeArtifact.code && activeArtifact.language !== "image",
        });
        seenIds.add(explicitId);
        if (activeArtifact.filePath) seenPaths.add(activeArtifact.filePath);
      }
    }

    for (const a of sessionArtifacts) {
      if (seenIds.has(a.id)) continue;
      if (a.filePath && seenPaths.has(a.filePath)) continue;
      merged.push(a);
      seenIds.add(a.id);
      if (a.filePath) seenPaths.add(a.filePath);
    }
    return merged;
  }, [activeArtifact, sessionArtifacts, scratchItems]);

  // 当外部点击了具体代码块/消息/Diff 文件设置 activeArtifact 时，自动切换到它
  useEffect(() => {
    if (!activeArtifact) return;
    const hit = allArtifacts.find(
      (a) =>
        (activeArtifact.filePath && a.filePath === activeArtifact.filePath) ||
        (activeArtifact.id && a.id === activeArtifact.id) ||
        (a.code && a.code === activeArtifact.code && a.language === activeArtifact.language),
    );
    if (hit) setSelectedId(hit.id);
  }, [activeArtifact, allArtifacts]);

  const currentIdx = useMemo(() => {
    if (!allArtifacts.length) return -1;
    if (selectedId) {
      const idx = allArtifacts.findIndex((a) => a.id === selectedId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [selectedId, allArtifacts]);

  const current: CanvasArtifact | null = currentIdx >= 0 ? allArtifacts[currentIdx] ?? null : null;

  const selectArtifactItem = useCallback(
    (a: CanvasArtifact) => {
      setSelectedId(a.id);
      setActiveArtifact({
        id: a.id,
        title: a.title,
        language: a.language,
        code: a.code,
        filePath: a.filePath,
        imageSrc: a.imageSrc,
        source: a.source,
      });
      setPickerOpen(false);
    },
    [setActiveArtifact],
  );

  const stepArtifact = (delta: number) => {
    if (allArtifacts.length <= 1 || currentIdx < 0) return;
    const nextIdx = (currentIdx + delta + allArtifacts.length) % allArtifacts.length;
    const nextItem = allArtifacts[nextIdx];
    if (nextItem) selectArtifactItem(nextItem);
  };

  // 分组供产物抽屉展示（支持关键词搜索）
  const groupedDrawer = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const list = q
      ? allArtifacts.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.language.toLowerCase().includes(q) ||
            (a.filePath && a.filePath.toLowerCase().includes(q)),
        )
      : allArtifacts;
    const docs: CanvasArtifact[] = [];
    const images: CanvasArtifact[] = [];
    const files: CanvasArtifact[] = [];
    for (const a of list) {
      if (a.language === "image") images.push(a);
      else if (a.source === "checkpoint" && !canVisualPreview(a.language)) files.push(a);
      else docs.push(a);
    }
    return { docs, images, files, total: list.length };
  }, [allArtifacts, pickerQuery]);

  const loadDiskFile = useCallback(async (filePath: string, force = false) => {
    if (!filePath) return;
    setFileCache((prev) => {
      if (!force && prev[filePath] && (prev[filePath]!.loading || (!prev[filePath]!.error && prev[filePath]!.code !== undefined))) {
        return prev;
      }
      return { ...prev, [filePath]: { code: prev[filePath]?.code ?? "", loading: true } };
    });
    try {
      const res = await getBridge()?.system.readFile(filePath);
      const text =
        typeof res === "string"
          ? res
          : res && typeof res === "object" && typeof (res as any).content === "string"
          ? (res as any).content
          : res && typeof res === "object" && typeof (res as any).text === "string"
          ? (res as any).text
          : "";
      const errMsg =
        res && typeof res === "object" && (res as any).ok === false
          ? String((res as any).error || "文件无法读取")
          : undefined;
      setFileCache((prev) => ({
        ...prev,
        [filePath]: { code: text, loading: false, error: errMsg },
      }));
    } catch (e) {
      setFileCache((prev) => ({
        ...prev,
        [filePath]: { code: "", loading: false, error: formatError(e) },
      }));
    }
  }, []);

  // 选中磁盘落盘文件时自动读取真实内容
  useEffect(() => {
    if (current?.filePath && current.language !== "image" && (current.lazyFile || !current.code)) {
      if (!fileCache[current.filePath]) {
        void loadDiskFile(current.filePath);
      }
    }
  }, [current?.id, current?.filePath, current?.language, current?.lazyFile, current?.code, fileCache, loadDiskFile]);

  const currentKey = current?.id ?? "";
  const diskEntry = current?.filePath ? fileCache[current.filePath] : undefined;
  const baseCode = current
    ? current.language === "image"
      ? current.code
      : current.filePath && (current.lazyFile || !current.code)
      ? (diskEntry?.code ?? current.code)
      : current.code
    : "";
  const effectiveCode = currentKey && editedCodeByKey[currentKey] !== undefined ? editedCodeByKey[currentKey]! : baseCode;
  const isDirty = !!current && currentKey in editedCodeByKey && editedCodeByKey[currentKey] !== baseCode;
  const canVisual = !!current && canVisualPreview(current.language);
  const isImage = current?.language === "image";

  // 切换产物时：可视化文档默认「预览」，纯代码文件默认「高亮只读」
  useEffect(() => {
    if (!current) return;
    if (canVisualPreview(current.language)) {
      setViewMode((prev) => (prev === "split" ? "split" : "preview"));
    } else {
      setViewMode("source");
      setCodeEditable(false);
    }
  }, [current?.id]);

  const openPathIntoCanvas = useCallback(
    (fp: string) => {
      if (!fp) return;
      const lang = inferLanguageFromPath(fp);
      const name = fp.split(/[\\/]/).slice(-2).join("/");
      const item: CanvasArtifact = {
        id: `local-${fp}`,
        source: lang === "image" ? "image" : "checkpoint",
        title: name,
        language: lang,
        code: lang === "image" ? fp : "",
        filePath: fp,
        imageSrc: lang === "image" ? `file://${encodeURI(fp).replace(/#/g, "%23")}` : undefined,
        lazyFile: lang !== "image",
        createdAt: Date.now(),
      };
      setScratchItems((prev) => [item, ...prev.filter((x) => x.filePath !== fp)]);
      setSelectedId(item.id);
      setPickerOpen(false);
      if (lang !== "image") {
        void loadDiskFile(fp, true);
      }
    },
    [loadDiskFile],
  );

  const handleCreateScratch = (kind: keyof typeof CANVAS_SCRATCH_TEMPLATES) => {
    const tpl = CANVAS_SCRATCH_TEMPLATES[kind];
    const item: CanvasArtifact = {
      ...tpl,
      id: `${tpl.id}-${Date.now()}`,
      createdAt: Date.now(),
    };
    setScratchItems((prev) => [item, ...prev]);
    setSelectedId(item.id);
    setViewMode("split");
    setPickerOpen(false);
  };

  const toggleWideFocus = () => {
    if (standalone) return;
    if (wideRestore) {
      setStageWidth(wideRestore.prevWidth);
      if (wideRestore.prevSidebar) setSidebarOpen(true);
      setWideRestore(null);
    } else {
      const targetW =
        typeof window !== "undefined" ? Math.max(680, Math.min(960, Math.round(window.innerWidth * 0.62))) : 780;
      setWideRestore({ prevWidth: stageWidth, prevSidebar: sidebarOpen });
      if (sidebarOpen) setSidebarOpen(false);
      setStageWidth(targetW);
    }
  };

  const handleCopy = async () => {
    if (!current) return;
    await navigator.clipboard?.writeText(effectiveCode).catch(() => getBridge()?.system.copy(effectiveCode));
    setCopied(true);
    pushToast({ tone: "success", title: "已复制内容到剪贴板" });
    setTimeout(() => setCopied(false), 1600);
  };

  const handleSaveToDisk = async () => {
    if (!current?.filePath || saving) return;
    setSaving(true);
    try {
      await getBridge()?.system.writeFile(current.filePath, effectiveCode);
      setFileCache((prev) => ({ ...prev, [current.filePath!]: { code: effectiveCode, loading: false } }));
      setEditedCodeByKey((prev) => {
        const next = { ...prev };
        delete next[currentKey];
        return next;
      });
      pushToast({ tone: "success", title: "已保存到磁盘", detail: current.filePath });
    } catch (e) {
      pushToast({ tone: "error", title: "保存失败", detail: formatError(e) });
    } finally {
      setSaving(false);
    }
  };

  const handleOpenLocalFile = async () => {
    const api = getBridge();
    if (!api?.system.pickFile) return;
    try {
      const picked = await api.system.pickFile({
        title: "选择本地文件在画布打开",
        filters: [
          {
            name: "文档 / 代码 / 图片",
            extensions: [
              "md", "markdown", "mdx", "html", "htm", "svg", "mmd", "mermaid",
              "json", "csv", "txt", "ts", "tsx", "js", "jsx", "css", "py",
              "swift", "go", "rs", "sql", "yaml", "yml", "png", "jpg", "jpeg", "webp",
            ],
          },
          { name: "所有文件", extensions: ["*"] },
        ],
      });
      const fp = typeof picked === "string" ? picked : (picked as any)?.path || (picked as any)?.filePath;
      if (fp) openPathIntoCanvas(fp);
    } catch (e) {
      pushToast({ tone: "error", title: "打开本地文件失败", detail: formatError(e) });
    }
  };

  const handleSaveAs = async () => {
    if (!current) return;
    const ext = current.language === "markdown" ? "md" : current.language === "mermaid" ? "mmd" : current.language || "txt";
    const defaultName = `${current.title.replace(/[^\w\u4e00-\u9fa5.-]+/g, "_")}.${ext}`;
    const api = getBridge();
    if (api?.system.pickFile && api?.system.writeFile) {
      try {
        const picked = await api.system.pickFile({
          save: true,
          defaultPath: defaultName,
          title: "另存画布产物",
          filters: [
            { name: `${ext.toUpperCase()} 文件`, extensions: [ext] },
            { name: "所有文件", extensions: ["*"] },
          ],
        });
        const targetPath = typeof picked === "string" ? picked : (picked as any)?.path || (picked as any)?.filePath;
        if (targetPath) {
          await api.system.writeFile(targetPath, effectiveCode);
          pushToast({
            tone: "success",
            title: "已导出画布产物",
            detail: targetPath,
            action: { label: "Finder 查看", onClick: () => void api.system.reveal(targetPath) },
          });
          return;
        }
      } catch (e) {
        pushToast({ tone: "error", title: "另存为失败", detail: formatError(e) });
        return;
      }
    }
    const blob = new Blob([effectiveCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveShortcut = () => {
    if (current?.filePath && isDirty) void handleSaveToDisk();
    else void handleSaveAs();
  };

  const handleRewriteSelection = async (selectedText: string, instruction: string) => {
    if (!current) return;
    const loc = current.filePath ? `（文件：${current.filePath}）` : `（Markdown 文档）`;
    await onSendToBot(
      `【画布文档局部改写 · ${current.title}】${loc}\n目标选中段落：\n> ${selectedText}\n\n改写要求：${instruction}\n请基于上述要求局部改写该段落，并给出更新后的文档内容。`,
    );
  };

  const handleSendCanvasErrors = async (logs: CanvasConsoleLog[]) => {
    if (!current) return;
    const errLines = logs.slice(0, 8).map((l) => `- ${l.message}`).join("\n");
    await onSendToBot(
      `【画布运行报错 · ${current.title}】\n在实时预览中捕获到以下运行错误，请定位原因并给出修复后的完整代码：\n${errLines}`,
    );
  };

  const handleIterateSubmit = async (e?: React.FormEvent, preset?: string) => {
    e?.preventDefault();
    const note = (preset ?? iterateInput).trim();
    if (!note || !current) return;
    setIterateInput("");
    setAiPopOpen(false);
    const loc = current.filePath ? `（文件：${current.filePath}）` : `（${current.language.toUpperCase()} 产物）`;
    const snippet =
      !isImage && effectiveCode.length <= 2400
        ? `\n\n当前画布内容：\n\`\`\`${current.language}\n${effectiveCode}\n\`\`\``
        : "";
    await onSendToBot(`【画布迭代指令 · ${current.title}】${loc}\n请按以下要求继续优化：\n${note}${snippet}`);
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      const fp = getBridge()?.files.pathOf(file);
      if (fp) {
        openPathIntoCanvas(fp);
        return;
      }
    } catch { /* fallback below */ }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      if (!text) return;
      const lang = inferLanguageFromPath(file.name);
      const item: CanvasArtifact = {
        id: `drop-${Date.now()}`,
        source: "scratch",
        title: file.name,
        language: lang,
        code: text,
        createdAt: Date.now(),
      };
      setScratchItems((prev) => [item, ...prev]);
      setSelectedId(item.id);
    };
    reader.readAsText(file);
  };

  const sourceBadge = (a: CanvasArtifact) => {
    if (a.language === "image") return { text: "图片", cls: "bg-violet-500/12 text-violet-600 dark:text-violet-400" };
    if (a.source === "document") return { text: "文档", cls: "bg-sky-500/12 text-sky-600 dark:text-sky-400" };
    if (a.source === "checkpoint") return { text: "文件", cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400" };
    if (a.source === "scratch") return { text: "草稿", cls: "bg-amber-500/12 text-amber-600 dark:text-amber-400" };
    return { text: a.language.toUpperCase(), cls: "bg-[var(--accent-soft)] text-[var(--accent)]" };
  };

  if (!current) {
    return (
      <div
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleCanvasDrop}
        className={`relative flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 text-center transition-colors ${
          dragOver ? "bg-[var(--accent-soft)]/35" : ""
        }`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Layers className="h-6 w-6" />
        </div>
        <p className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">实时交互画布</p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--fg-muted)]">
          拖入任意本地 `.md` / `.html` / 图片文件，或直接新建实时草稿，边编辑边看渲染效果。
        </p>
        <div className="mt-5 grid w-full max-w-xs grid-cols-2 gap-2">
          {([
            ["markdown", "新建 Markdown 文档"],
            ["html", "新建 HTML 交互页"],
            ["mermaid", "新建 Mermaid 架构图"],
            ["svg", "新建 SVG 矢量图"],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => handleCreateScratch(k)}
              className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenLocalFile()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            打开本地文件
          </button>
          <button
            type="button"
            onClick={() =>
              void onSendToBot("请用单个完整的 HTML 代码块为我生成一个可交互的仪表盘原型，以便我在右侧画布直接预览和调优。")
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            让智能体生成原型
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={handleCanvasDrop}
      className="relative flex min-h-0 flex-1 flex-col"
    >
      {/* 拖拽本地文件直达画布覆盖层 */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-canvas)]/90 backdrop-blur-xs">
          <Upload className="h-7 w-7 text-[var(--accent)]" />
          <p className="mt-2 text-xs font-semibold text-[var(--fg-primary)]">松开鼠标在画布中直接打开</p>
        </div>
      )}

      {/* 极简单行画布头栏（强制单行不折行，把 85%+ 面积还给内容） */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-xs">
        {/* 左侧：快速翻页 + 分组产物抽屉触发器 */}
        <div ref={pickerRef} className="relative flex min-w-0 flex-1 items-center gap-1">
          {allArtifacts.length > 1 && (
            <div className="inline-flex shrink-0 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <button
                type="button"
                onClick={() => stepArtifact(-1)}
                title="上一份产物"
                className="cursor-pointer rounded-l-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepArtifact(1)}
                title="下一份产物"
                className="cursor-pointer rounded-r-lg border-l border-[var(--border-subtle)] p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-left transition-colors hover:border-[var(--border-strong)]"
          >
            <span className={`shrink-0 rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold ${sourceBadge(current).cls}`}>
              {sourceBadge(current).text}
            </span>
            <span className="min-w-0 truncate text-[11.5px] font-medium text-[var(--fg-primary)]" title={current.filePath || current.title}>
              {current.title}
            </span>
            {isDirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="有未保存的编辑" />}
            {allArtifacts.length > 1 && (
              <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                {currentIdx + 1}/{allArtifacts.length}
              </span>
            )}
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
          </button>

          {/* 精致分组产物抽屉（搜索 + 文档/视图 + 截图缩略图画廊 + 代码文件） */}
          {pickerOpen && (
            <div className="craft-float anim-enter absolute left-0 top-10 z-40 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-popover)] shadow-2xl">
              <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                <input
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder={`检索 ${allArtifacts.length} 份画布产物或文件…`}
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
                />
                {pickerQuery && (
                  <button type="button" onClick={() => setPickerQuery("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="max-h-80 space-y-2.5 overflow-y-auto p-2">
                {groupedDrawer.total === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--fg-muted)]">没有匹配的产物</div>
                ) : (
                  <>
                    {groupedDrawer.docs.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          文档与实时视图 ({groupedDrawer.docs.length})
                        </div>
                        <div className="space-y-0.5">
                          {groupedDrawer.docs.map((a) => {
                            const active = a.id === current.id;
                            const badge = sourceBadge(a);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs transition-colors ${
                                  active ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                  <span className="min-w-0 truncate">{a.title}</span>
                                </div>
                                <span className={`shrink-0 rounded px-1.5 py-0.25 font-mono text-[9.5px] ${badge.cls}`}>{badge.text}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {groupedDrawer.images.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          图片与截图 ({groupedDrawer.images.length})
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {groupedDrawer.images.map((a) => {
                            const active = a.id === current.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border text-left transition-all ${
                                  active
                                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)]/40"
                                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                                }`}
                              >
                                <div className="flex h-20 w-full items-center justify-center overflow-hidden bg-[var(--bg-canvas)]">
                                  {a.imageSrc ? (
                                    <img src={a.imageSrc} alt={a.title} className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                                  ) : (
                                    <ImageIcon className="h-5 w-5 text-[var(--fg-muted)]" />
                                  )}
                                </div>
                                <div className="truncate bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-primary)]">
                                  {a.title}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {groupedDrawer.files.length > 0 && (
                      <div>
                        <div className="px-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                          工作区代码文件 ({groupedDrawer.files.length})
                        </div>
                        <div className="space-y-0.5">
                          {groupedDrawer.files.map((a) => {
                            const active = a.id === current.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => selectArtifactItem(a)}
                                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                                  active ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2 font-mono">
                                  <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                  <span className="min-w-0 truncate">{a.title}</span>
                                </div>
                                {a.diffStats ? (
                                  <span className="shrink-0 font-mono text-[10px] tabular-nums">
                                    <span className="text-emerald-500">+{a.diffStats.added}</span>
                                    {a.diffStats.removed > 0 && <span className="ml-1 text-rose-500">-{a.diffStats.removed}</span>}
                                  </span>
                                ) : (
                                  <span className="shrink-0 font-mono text-[9.5px] uppercase text-[var(--fg-muted)]">{a.language}</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-1 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleOpenLocalFile()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" /> 打开本地文件
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleCreateScratch("markdown")}
                    className="cursor-pointer rounded-lg px-2 py-1 font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    + MD
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateScratch("html")}
                    className="cursor-pointer rounded-lg px-2 py-1 font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                  >
                    + HTML
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 右侧：仅保留最高频 3 个控件（视图切换 / 宽屏专注 / 保存或更多） */}
        <div className="flex shrink-0 items-center gap-1">
          {canVisual && !isImage ? (
            <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setViewMode("preview")}
                title="沉浸式渲染预览"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "preview" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Eye className="h-3 w-3" /> 预览
              </button>
              <button
                type="button"
                onClick={() => setViewMode("split")}
                title="实时分屏编辑（宽屏下自动左右并排）"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "split" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <SplitSquareVertical className="h-3 w-3" /> 分屏
              </button>
              <button
                type="button"
                onClick={() => setViewMode("source")}
                title="纯源码编辑"
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 transition-colors ${
                  viewMode === "source" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Code2 className="h-3 w-3" /> 源码
              </button>
            </div>
          ) : !isImage ? (
            <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setCodeEditable(false)}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 ${
                  !codeEditable ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                }`}
              >
                <BookOpen className="h-3 w-3" /> 阅读
              </button>
              <button
                type="button"
                onClick={() => setCodeEditable(true)}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 ${
                  codeEditable ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                }`}
              >
                <Pencil className="h-3 w-3" /> 编辑
              </button>
            </div>
          ) : null}

          {isDirty && (
            <>
              <button
                type="button"
                onClick={() =>
                  setEditedCodeByKey((prev) => {
                    const next = { ...prev };
                    delete next[currentKey];
                    return next;
                  })
                }
                title="还原修改"
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              >
                <CornerUpLeft className="h-3.5 w-3.5" />
              </button>
              {current.filePath && !isImage && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveToDisk()}
                  title="保存回磁盘（⌘S）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-[var(--accent)] px-2 py-1 text-[10.5px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Save className="h-3 w-3" /> {saving ? "保存中" : "保存"}
                </button>
              )}
            </>
          )}

          {!standalone && (
            <button
              type="button"
              onClick={toggleWideFocus}
              title={wideRestore ? "还原侧栏宽度" : "宽屏专注模式（适合长文档阅读与左右分屏编辑）"}
              className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                wideRestore
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              {wideRestore ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}

          {/* 收纳次级动作到干净的「更多」菜单 */}
          <div ref={moreRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              title="更多画布操作（复制、另存为、打开本地文件等）"
              className={`cursor-pointer rounded-lg p-1.5 transition-colors ${
                moreOpen
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            {moreOpen && (
              <div className="craft-float anim-enter absolute right-0 top-9 z-40 w-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-popover)] p-1 text-xs shadow-xl">
                {!isImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      void handleCopy();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5 text-[var(--fg-muted)]" />}
                    <span>复制源码</span>
                  </button>
                )}
                {!isImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      void handleSaveAs();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <span>另存为文件</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    void handleOpenLocalFile();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                  <span>打开本地文件…</span>
                </button>
                {current.filePath && (
                  <>
                    <div className="my-1 border-t border-[var(--border-subtle)]" />
                    {!isImage && (
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          void loadDiskFile(current.filePath!, true);
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                        <span>重新从磁盘读取</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void getBridge()?.system.reveal(current.filePath!);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      <span>在 Finder 中显示</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 主体沉浸预览 / 实时分屏编辑区 */}
      {diskEntry?.loading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-[var(--fg-muted)]">
          <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>正在读取磁盘文件…</span>
        </div>
      ) : diskEntry?.error ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-xs text-[var(--fg-muted)]">
          <AlertCircle className="h-6 w-6 text-rose-500" />
          <p className="mt-2 font-medium text-[var(--fg-primary)]">文件读取失败</p>
          <p className="mt-1 max-w-xs break-all font-mono text-[11px]">{diskEntry.error}</p>
          {current.filePath && (
            <button
              type="button"
              onClick={() => void loadDiskFile(current.filePath!, true)}
              className="mt-3 cursor-pointer rounded-lg border border-[var(--border-strong)] px-3 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
            >
              重试读取
            </button>
          )}
        </div>
      ) : (
        <ArtifactPreview
          artifact={{ ...current, code: effectiveCode }}
          mode={canVisual ? viewMode : "source"}
          imageSrc={current.imageSrc}
          filePath={current.filePath}
          editable={canVisual ? !isImage : codeEditable}
          onChangeCode={(next) => setEditedCodeByKey((prev) => ({ ...prev, [currentKey]: next }))}
          onSaveShortcut={handleSaveShortcut}
          onSendErrorsToBot={(logs) => void handleSendCanvasErrors(logs)}
          onRewriteSelection={(sel, inst) => void handleRewriteSelection(sel, inst)}
        />
      )}

      {/* 右下角轻盈悬浮「✨ 让 AI 修改」胶囊（不常驻占位，按需展开浮层） */}
      <div ref={aiPopRef} className="pointer-events-none absolute bottom-3.5 right-3.5 z-20 flex flex-col items-end">
        {aiPopOpen && (
          <div className="craft-float anim-enter pointer-events-auto mb-2 w-80 max-w-[calc(100vw-3rem)] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-popover)] p-2.5 shadow-2xl">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--fg-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                围绕「<span className="max-w-40 truncate">{current.title}</span>」让 AI 修改
              </span>
              <button
                type="button"
                onClick={() => setAiPopOpen(false)}
                className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mb-2 flex flex-wrap gap-1">
              {(current.language === "markdown"
                ? ["优化结构与排版", "精简为要点版", "补全边界与风险"]
                : current.language === "html"
                ? ["美化视觉与间距", "适配深色模式", "补充交互动效"]
                : ["审查潜在问题", "补充清晰注释", "精简重构实现"]
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => void handleIterateSubmit(undefined, preset)}
                  className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {preset}
                </button>
              ))}
            </div>
            <form onSubmit={(e) => void handleIterateSubmit(e)} className="flex items-center gap-1.5">
              <input
                autoFocus
                value={iterateInput}
                onChange={(e) => setIterateInput(e.target.value)}
                placeholder="描述你希望怎么改，回车发送…"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={!iterateInput.trim()}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                <Send className="h-3 w-3" /> 发送
              </button>
            </form>
          </div>
        )}
        <button
          type="button"
          onClick={() => setAiPopOpen((v) => !v)}
          className={`pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-md backdrop-blur-md transition-all ${
            aiPopOpen
              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
              : "border-[var(--border-strong)] bg-[var(--bg-surface)]/92 text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>让 AI 修改</span>
        </button>
      </div>
    </div>
  );
}

export function LiveStage({ standalone = false }: { standalone?: boolean } = {}) {
  const stageOpen = useAppStore((s) => s.stageOpen);
  const stageTab = useAppStore((s) => s.stageTab);
  const stageWidth = useAppStore((s) => s.stageWidth);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const bots = useAppStore((s) => s.bots);
  const messages = useAppStore((s) => s.messages);
  const live = useAppStore((s) => (s.activeSessionId ? s.streaming[s.activeSessionId] : undefined));
  const setStageWidth = useAppStore((s) => s.setStageWidth);
  const openStage = useAppStore((s) => s.openStage);
  const closeStage = useAppStore((s) => s.closeStage);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const redoCheckpoint = useAppStore((s) => s.redoCheckpoint);
  const revertHunk = useAppStore((s) => s.revertHunk);
  const undoAllSessionCheckpoints = useAppStore((s) => s.undoAllSessionCheckpoints);
  const setActiveArtifact = useAppStore((s) => s.setActiveArtifact);
  const browserState = useAppStore((s) => s.browserState);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const pushToast = useAppStore((s) => s.pushToast);

  const [diffViewMode, setDiffViewMode] = useState<"unified" | "split">("unified");
  const [diffScope, setDiffScope] = useState<"steps" | "net">("steps");
  const [netRows, setNetRows] = useState<Array<{ path: string; checkpointIds: string[]; existed: boolean; added: number; removed: number; diffLines: string[]; truncated: boolean; editCount: number; latestAt: number }>>([]);
  const [collapsedCps, setCollapsedCps] = useState<Record<string, boolean>>({});
  const [fullDiffs, setFullDiffs] = useState<Record<string, { lines: string[]; truncated: boolean }>>({});
  const [loadingFullId, setLoadingFullId] = useState<string | null>(null);
  const [timelineMode, setTimelineMode] = useState<"trace" | "audit">("trace");
  const [auditRows, setAuditRows] = useState<Array<{ botId?: string; action?: string; cap?: string; args?: string; detail?: string; granted?: boolean; createdAt?: number; at?: number }>>([]);
  const [auditFilter, setAuditFilter] = useState<"all" | "bot" | "denied" | "high">("all");
  const [auditQuery, setAuditQuery] = useState("");
  const [traceEvents, setTraceEvents] = useState<InspectorEventRow[]>([]);
  const [diffCommentId, setDiffCommentId] = useState<string | null>(null);
  const [diffCommentText, setDiffCommentText] = useState("");
  const [resizing, setResizing] = useState(false);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setResizing(true);
    const startX = e.clientX;
    const startW = stageWidth;
    const onMove = (ev: MouseEvent) => {
      setStageWidth(startW + (startX - ev.clientX));
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  // 拉取审计与执行轨迹，并订阅实时 inspector:event 推送（不再需要手动点刷新）
  useEffect(() => {
    if (!(stageOpen || standalone) || stageTab !== "timeline") return;
    const api = getBridge();
    if (!api) return;
    void api.audit.list({ limit: 80 }).then((r) => setAuditRows((r as typeof auditRows) ?? [])).catch(() => {});
    if (activeSessionId) {
      void api.inspector.page(activeSessionId, 120).then((r) => setTraceEvents(r?.events ?? [])).catch(() => {});
    } else {
      setTraceEvents([]);
    }
    const off = api.onInspectorEvent?.((ev: any) => {
      if (!ev || (activeSessionId && ev.sessionId && ev.sessionId !== activeSessionId)) return;
      setTraceEvents((prev) => [...prev.slice(-149), ev as InspectorEventRow]);
    });
    return () => {
      off?.();
    };
  }, [stageOpen, standalone, stageTab, activeSessionId]);

  useEffect(() => {
    if ((stageOpen || standalone) && stageTab === "diffs" && diffScope === "net" && activeSessionId) {
      void getBridge()?.checkpoints.netBySession(activeSessionId).then((r) => setNetRows(r ?? [])).catch(() => {});
    }
  }, [stageOpen, standalone, stageTab, diffScope, activeSessionId, checkpoints]);

  // 聚合当前会话全部画布产物（代码块 + 落盘文件 + 会话截图）
  const sessionArtifacts = useMemo(
    () => collectSessionArtifacts(messages, checkpoints, live?.blocks),
    [messages, checkpoints, live?.blocks],
  );

  const botNameMap = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots]);

  const openFileInCanvas = useCallback(
    (filePath: string) => {
      const lang = inferLanguageFromPath(filePath);
      const name = filePath.split(/[\\/]/).slice(-2).join("/");
      setActiveArtifact({
        id: `file-${filePath}`,
        title: name,
        language: lang,
        code: lang === "image" ? filePath : "",
        filePath,
        imageSrc: lang === "image" ? `file://${encodeURI(filePath).replace(/#/g, "%23")}` : undefined,
        source: lang === "image" ? "image" : "checkpoint",
      });
    },
    [setActiveArtifact],
  );

  const jumpToChatMessage = useCallback((msgIdx: number) => {
    const node = document.getElementById(`chat-msg-${msgIdx}`);
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  if (!stageOpen && !standalone) return null;

  const activeCps = checkpoints.filter((c) => !c.undone);
  const totalAdded = activeCps.reduce((n, c) => n + (c.added || 0), 0);
  const totalRemoved = activeCps.reduce((n, c) => n + (c.removed || 0), 0);

  const filteredAudits = auditRows.filter((a) => {
    const highRisk = /secret|delete|purge|webhook|fs:read|bash|shell/i.test(String(a.cap || a.action || ""));
    if (auditFilter === "bot" && activeBotId && a.botId !== activeBotId) return false;
    if (auditFilter === "denied" && a.granted !== false) return false;
    if (auditFilter === "high" && !highRisk) return false;
    const q = auditQuery.trim().toLowerCase();
    if (q) {
      const hay = `${a.action || ""} ${a.cap || ""} ${a.args || ""} ${a.detail || ""} ${botNameMap.get(a.botId || "") || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <aside
      style={standalone ? undefined : { width: `${stageWidth}px` }}
      className={`relative flex h-full flex-col bg-[var(--bg-surface)] ${standalone ? "min-w-0 flex-1" : "shrink-0 border-l border-[var(--border-subtle)]"}`}
    >
      {/* 可拖拽调节宽度的感应分隔条 */}
      {!standalone && (
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整右侧舞台宽度"
        onMouseDown={startResize}
        className={`absolute -left-1 top-0 z-20 h-full w-2 cursor-col-resize transition-colors ${
          resizing ? "bg-[var(--accent)]/60" : "hover:bg-[var(--accent)]/35"
        }`}
      />
      )}
      {/* 舞台顶部标签栏（强制单行不折行） */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 titlebar-drag">
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto titlebar-no-drag">
          {TABS.map(({ id, label, tooltip, Icon }) => {
            const active = stageTab === id;
            const badgeCount =
              id === "diffs"
                ? activeCps.length
                : id === "artifact"
                ? sessionArtifacts.length
                : 0;
            const showLiveDot = id === "browser" && !!browserState?.open;
            return (
              <button
                key={id}
                type="button"
                title={tooltip}
                onClick={() => openStage(id)}
                className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[var(--bg-elevated)] text-[var(--fg-primary)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]/60 hover:text-[var(--fg-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
                {badgeCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.25 font-mono text-[10px] leading-none tabular-nums ${
                      id === "diffs"
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-[var(--accent-soft)] text-[var(--accent)]"
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
                {showLiveDot && (
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${browserState?.takeover ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`} />
                )}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 titlebar-no-drag">
          {!standalone && stageTab !== "browser" && (
            <button
              type="button"
              onClick={() => void getBridge()?.extreme.tearOffStage(stageTab)}
              title="拆出到独立副屏窗口（支持双屏并行审阅）"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          {!standalone && (
            <button
              type="button"
              onClick={closeStage}
              title="收起实时舞台"
              aria-label="收起实时舞台"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Tab 1: Diff 审阅 & 时光机 */}
      {stageTab === "diffs" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono">
              <span className="font-semibold text-[var(--fg-primary)]">{activeCps.length} 文件</span>
              <span className="text-emerald-500">+{totalAdded}</span>
              <span className="text-rose-500">-{totalRemoved}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setDiffScope("steps")}
                  className={`cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 ${diffScope === "steps" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  逐次
                </button>
                <button
                  type="button"
                  onClick={() => setDiffScope("net")}
                  title="同一文件多次编辑合并为一份净变更 Diff"
                  className={`cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 ${diffScope === "net" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  净变更
                </button>
              </div>
              {checkpoints.length > 1 && diffScope === "steps" && (
                <button
                  type="button"
                  onClick={() => {
                    const allCollapsed = checkpoints.every((c) => collapsedCps[c.id]);
                    if (allCollapsed) setCollapsedCps({});
                    else setCollapsedCps(Object.fromEntries(checkpoints.map((c) => [c.id, true])));
                  }}
                  title="全部折叠或展开 Diff 卡片"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                >
                  {checkpoints.every((c) => collapsedCps[c.id]) ? (
                    <><ChevronsUpDown className="h-3 w-3" /> 展开</>
                  ) : (
                    <><ChevronsDownUp className="h-3 w-3" /> 折叠</>
                  )}
                </button>
              )}
              <div className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setDiffViewMode("unified")}
                  title="单栏 Unified 视图"
                  className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 ${diffViewMode === "unified" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  <AlignJustify className="h-3 w-3" /> 单栏
                </button>
                <button
                  type="button"
                  onClick={() => setDiffViewMode("split")}
                  title="双栏 Split 对比视图"
                  className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 ${diffViewMode === "split" ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                >
                  <Columns2 className="h-3 w-3" /> 双栏
                </button>
              </div>
              {activeCps.length > 0 && (
                <button
                  type="button"
                  onClick={() => void undoAllSessionCheckpoints()}
                  title="按最新→最旧严格倒序回滚本轮全部改动（含外部修改冲突保护）"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-rose-600/15 px-2 py-1 text-[10.5px] font-medium text-rose-500 hover:bg-rose-600/25"
                >
                  <RotateCcw className="h-3 w-3" />
                  整轮回滚
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {diffScope === "net" ? (
              netRows.length === 0 ? (
                <div className="mt-16 text-center text-xs text-[var(--fg-muted)]">当前会话暂无未撤销的有效文件净变更</div>
              ) : (
                netRows.map((nr) => (
                  <div key={nr.path} className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1 font-mono">
                        <div className="truncate font-medium text-[var(--fg-primary)]" title={nr.path}>
                          {nr.path.split("/").slice(-2).join("/")}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                          <span className="text-emerald-500">+{nr.added}</span>
                          <span className="text-rose-500">-{nr.removed}</span>
                          <span className="rounded bg-[var(--bg-elevated)] px-1 text-[var(--fg-muted)]">合并 {nr.editCount} 次编辑</span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openFileInCanvas(nr.path)}
                          title="在实时画布中打开预览/编辑此文件"
                          className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        >
                          <Code2 className="h-3 w-3" /> 画布
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await getBridge()?.checkpoints.undoBatch(nr.checkpointIds);
                            await useAppStore.getState().refreshCheckpoints();
                            pushToast({ tone: "success", title: `已将 ${nr.path.split("/").pop()} 完整回滚至最初状态` });
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <Undo2 className="h-3 w-3" /> 回滚此文件
                        </button>
                      </div>
                    </div>
                    {nr.diffLines.length > 0 && (
                      <DiffViewer
                        filePath={nr.path}
                        lines={nr.diffLines}
                        viewMode={diffViewMode}
                        onInlineComment={async (lineNo, lineText, noteText) => {
                          const loc = lineNo ? `${nr.path}:L${lineNo}` : nr.path;
                          await sendMessage(`【行内 Diff 批注 · ${loc}】\n目标代码行：\`${lineText.trim()}\`\n请按以下审阅意见修改：\n${noteText}`);
                        }}
                      />
                    )}
                  </div>
                ))
              )
            ) : checkpoints.length === 0 ? (
              <div className="mt-16 text-center text-xs text-[var(--fg-muted)]">
                当前会话暂无文件改动快照。<br />当 Bot 使用 <code>fs.write</code> / <code>fs.edit</code> 改仓时，这里会自动呈现红绿 Diff。
              </div>
            ) : (
              checkpoints.map((cp) => {
                const isCollapsed = !!collapsedCps[cp.id];
                const expanded = fullDiffs[cp.id];
                const displayLines = expanded ? expanded.lines : cp.diffLines;
                const isTruncated = expanded ? expanded.truncated : !!cp.truncated;
                return (
                <div key={cp.id} className={`overflow-hidden rounded-xl border bg-[var(--bg-surface)] ${cp.undone ? "border-[var(--border-subtle)] opacity-80" : "border-[var(--border-subtle)]"}`}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setCollapsedCps((prev) => ({ ...prev, [cp.id]: !prev[cp.id] }))}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-mono"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--fg-primary)]" title={cp.path}>
                          {cp.path.split("/").slice(-2).join("/")}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                          <span className="text-emerald-500">+{cp.added}</span>
                          <span className="text-rose-500">-{cp.removed}</span>
                          <span className="text-[var(--fg-muted)]">{cp.existed ? "修改" : "新建"}</span>
                          {cp.createdAt && (
                            <span className="text-[var(--fg-muted)]/80">
                              {new Date(cp.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openFileInCanvas(cp.path)}
                        title="在实时画布中打开预览或编辑此文件"
                        className="cursor-pointer rounded-md p-1 text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <Code2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void getBridge()?.system.openPath(cp.path)}
                        title="在默认编辑器中打开此文件"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void getBridge()?.system.reveal(cp.path)}
                        title="在 Finder 中定位"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <FolderOpen className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void getBridge()?.system.copy(cp.path);
                          pushToast({ tone: "success", title: "已复制文件路径", detail: cp.path });
                        }}
                        title="复制完整路径"
                        className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffCommentId(diffCommentId === cp.id ? null : cp.id)}
                        title="写文件级审阅批注并打回让 Bot 修改"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <MessageSquarePlus className="h-3 w-3" />
                        批注
                      </button>
                      {cp.undone ? (
                        <button
                          type="button"
                          onClick={() => void redoCheckpoint(cp.id)}
                          title="无损重做，重新应用此次改动"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
                        >
                          <Redo2 className="h-3 w-3" />
                          重做
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void undoCheckpoint(cp.id)}
                          title={cp.existed ? "撤销并恢复原文件内容（撤销后可重做）" : "撤销新建并删除该文件（撤销后可重做）"}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <Undo2 className="h-3 w-3" />
                          撤销
                        </button>
                      )}
                    </div>
                  </div>
                  {diffCommentId === cp.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!diffCommentText.trim()) return;
                        const text = `【Diff 审阅批注 · ${cp.path}】\n请按以下审阅意见修改这个文件：\n${diffCommentText.trim()}`;
                        setDiffCommentText("");
                        setDiffCommentId(null);
                        await sendMessage(text);
                      }}
                      className="flex gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                    >
                      <input
                        autoFocus
                        value={diffCommentText}
                        onChange={(e) => setDiffCommentText(e.target.value)}
                        placeholder="写一条修改意见，回车直接打回给 Bot…"
                        className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
                      />
                      <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white">
                        返工
                      </button>
                    </form>
                  )}
                  {!isCollapsed && displayLines?.length > 0 && (
                    <>
                      <DiffViewer
                        filePath={cp.path}
                        lines={displayLines}
                        viewMode={diffViewMode}
                        onRevertHunk={!cp.undone ? async (hIdx) => {
                          await revertHunk(cp.id, hIdx);
                          setFullDiffs((prev) => {
                            const next = { ...prev };
                            delete next[cp.id];
                            return next;
                          });
                        } : undefined}
                        onInlineComment={async (lineNo, lineText, noteText) => {
                          const loc = lineNo ? `${cp.path}:L${lineNo}` : cp.path;
                          const prompt = `【行内 Diff 批注 · ${loc}】\n目标代码行：\`${lineText.trim()}\`\n请按以下审阅意见修改：\n${noteText}`;
                          if (activeBotId) {
                            void getBridge()?.extreme.evolveRecord({
                              botId: activeBotId,
                              kind: "diff_rework",
                              note: noteText,
                              path: cp.path,
                            });
                          }
                          await sendMessage(prompt);
                          pushToast({ tone: "info", title: `已发送行内返工批注（${loc.split("/").pop()}）` });
                        }}
                      />
                      {isTruncated && !expanded && (
                        <button
                          type="button"
                          disabled={loadingFullId === cp.id}
                          onClick={async () => {
                            setLoadingFullId(cp.id);
                            try {
                              const res = await getBridge()?.checkpoints.detail(cp.id);
                              if (res?.ok && Array.isArray(res.diffLines)) {
                                setFullDiffs((prev) => ({
                                  ...prev,
                                  [cp.id]: { lines: res.diffLines!, truncated: !!res.truncated },
                                }));
                              }
                            } finally {
                              setLoadingFullId(null);
                            }
                          }}
                          className="w-full cursor-pointer border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 py-1.5 text-center text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]/50 disabled:opacity-50"
                        >
                          {loadingFullId === cp.id ? "加载完整 Diff 中…" : `展开完整 Diff（共 +${cp.added} / -${cp.removed} 行）`}
                        </button>
                      )}
                    </>
                  )}
                </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Tab 2: 活体浏览器 */}
      {stageTab === "browser" && <BrowserStageTab />}

      {/* Tab 3: Artifact 实时预览与编辑画布（打通代码块 + 落盘文件 + 截图） */}
      {stageTab === "artifact" && (
        <CanvasStageTab
          sessionArtifacts={sessionArtifacts}
          onSendToBot={async (prompt) => {
            await sendMessage(prompt);
          }}
          standalone={standalone}
        />
      )}

      {/* Tab 4: 行动时间轴（轮次瀑布流 + 安全审计） */}
      {stageTab === "timeline" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTimelineMode("trace")}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 font-medium ${timelineMode === "trace" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
              >
                <Activity className="h-3 w-3" /> 执行瀑布流
              </button>
              <button
                type="button"
                onClick={() => setTimelineMode("audit")}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 font-medium ${timelineMode === "audit" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
              >
                <ShieldCheck className="h-3 w-3" /> 安全审计 ({auditRows.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                void getBridge()?.audit.list({ limit: 80 }).then((r) => setAuditRows((r as typeof auditRows) ?? [])).catch(() => {});
                if (activeSessionId) {
                  void getBridge()?.inspector.page(activeSessionId, 120).then((r) => setTraceEvents(r?.events ?? [])).catch(() => {});
                }
              }}
              className="cursor-pointer rounded-md p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              title="刷新轨迹与审计"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {timelineMode === "trace" ? (
              <RunTraceWaterfall
                events={traceEvents}
                onOpenDiff={() => openStage("diffs")}
                onOpenFileInCanvas={openFileInCanvas}
                onJumpMessage={jumpToChatMessage}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[10.5px]">
                    {([
                      ["all", "全部"],
                      ["bot", "当前智能体"],
                      ["denied", "仅拦截"],
                      ["high", "高风险"],
                    ] as const).map(([f, lbl]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setAuditFilter(f)}
                        className={`cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 ${
                          auditFilter === f ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-muted)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex min-w-32 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px]">
                    <Search className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                    <input
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      placeholder="筛选动作/命令…"
                      className="min-w-0 flex-1 bg-transparent text-[11px] outline-none placeholder:text-[var(--fg-muted)]"
                    />
                  </div>
                </div>

                {filteredAudits.length === 0 ? (
                  <div className="mt-14 text-center text-xs text-[var(--fg-muted)]">当前筛选条件下暂无安全审计记录</div>
                ) : (
                  filteredAudits.map((a, idx) => {
                    const highRisk = /secret|delete|purge|webhook|fs:read|bash|shell/i.test(String(a.cap || a.action || ""));
                    const ts = a.createdAt ?? a.at;
                    const botLabel = a.botId ? botNameMap.get(a.botId) || a.botId : "";
                    return (
                      <div key={idx} className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs">
                        {a.granted === false ? (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                        ) : highRisk ? (
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                        ) : (
                          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono font-medium text-[var(--fg-primary)]">{a.action || a.cap}</span>
                            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${a.granted ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-rose-500/15 text-rose-500"}`}>
                              {a.granted ? "已放行" : "已拦截"}
                            </span>
                          </div>
                          <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--fg-muted)]">{a.args || a.detail || a.cap}</div>
                          {(botLabel || ts) && (
                            <div className="mt-1 flex items-center gap-2 text-[10px] text-[var(--fg-muted)]/80">
                              {botLabel && (
                                <span className="inline-flex items-center gap-0.5">
                                  <Cpu className="h-2.5 w-2.5" /> {botLabel}
                                </span>
                              )}
                              {ts && (
                                <span className="font-mono tabular-nums">
                                  {new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
