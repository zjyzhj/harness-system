import React, { useMemo, useState } from "react";
import {
  Wrench,
  ChevronDown,
  ChevronRight,
  Undo2,
  Redo2,
  FileText,
  FolderOpen,
  Brain,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  GitBranch,
  FileDiff,
  Code2,
  KeyRound,
  Receipt,
  Copy,
  Check,
  GitFork,
  KanbanSquare,
  RotateCw,
  Quote,
  CornerUpLeft,
  Maximize2,
  Layers,
  Info,
  Globe,
  ClipboardList,
  CalendarClock,
  Volume2,
  Square,
  Sparkles,
  Trash2,
  Webhook,
  Clock,
  CheckSquare,
  ListChecks,
  ArrowUpRight,
} from "lucide-react";
import { highlightSearchHtml, renderSafeMarkdown } from "../lib/markdown";
import { getBridge, formatError } from "../lib/bridge";
import { toggleSpeechPlayback } from "../lib/voiceRecorder";
import { useAppStore, type ChatMsg, type ArtifactItem, type BotItem } from "../store/appStore";

const MarkdownBlock = React.memo(function MarkdownBlock({
  text,
  highlightQuery,
}: {
  text: string;
  highlightQuery?: string;
}) {
  const baseHtml = useMemo(() => renderSafeMarkdown(text), [text]);
  const html = useMemo(
    () => (highlightQuery ? highlightSearchHtml(baseHtml, highlightQuery) : baseHtml),
    [baseHtml, highlightQuery],
  );
  return <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />;
});

function HighlightedPlainText({ text, query }: { text: string; query?: string }) {
  const q = query?.trim();
  if (!q) return <>{text}</>;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="msg-search-mark">
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

/** 共用代码块按钮事件委派（复制 + 长代码块展开/收起 + app: 内部引用跳转） */
export function handleRichContentClick(
  e: React.MouseEvent<HTMLDivElement>,
  opts: {
    onAppRef?: (type: string, id: string) => void;
    onCopied?: () => void;
  },
) {
  const el = e.target as HTMLElement | null;
  const copyBtn = el?.closest?.("button[data-copy-code]") as HTMLButtonElement | null;
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    const code = copyBtn.closest(".code-block-wrap")?.querySelector("pre code")?.textContent ?? "";
    if (code) {
      void navigator.clipboard?.writeText(code).catch(() => getBridge()?.system.copy(code));
      const prev = copyBtn.textContent;
      copyBtn.textContent = "已复制";
      opts.onCopied?.();
      setTimeout(() => {
        copyBtn.textContent = prev || "复制";
      }, 1500);
    }
    return;
  }
  const canvasBtn = el?.closest?.("button[data-open-canvas]") as HTMLButtonElement | null;
  if (canvasBtn) {
    e.preventDefault();
    e.stopPropagation();
    const code = canvasBtn.closest(".code-block-wrap")?.querySelector("pre code")?.textContent ?? "";
    const lang = (canvasBtn.dataset.lang || "text").toLowerCase();
    if (code.trim()) {
      useAppStore.getState().setActiveArtifact({
        id: `inline-${lang}-${code.length}-${Date.now()}`,
        title: lang === "html" ? "HTML 实时预览" : lang === "svg" ? "SVG 矢量画布" : lang === "mermaid" ? "Mermaid 架构图" : `代码画布 (${lang.toUpperCase()})`,
        language: lang,
        code,
        source: "codeblock",
      });
    }
    return;
  }
  const toggleBtn = el?.closest?.("button[data-toggle-code]") as HTMLButtonElement | null;
  if (toggleBtn) {
    e.preventDefault();
    e.stopPropagation();
    const wrap = toggleBtn.closest(".code-block-wrap");
    if (wrap) {
      const collapsed = wrap.classList.toggle("code-collapsed");
      const lines = toggleBtn.dataset.lines || "";
      toggleBtn.textContent = collapsed ? `展开全部 (${lines} 行)` : "收起";
    }
    return;
  }
  const target = el?.closest?.("a.app-ref-pill") as HTMLAnchorElement | null;
  if (!target || !opts.onAppRef) return;
  e.preventDefault();
  const t = target.dataset.refType || "";
  const id = target.dataset.refId || "";
  if (t) opts.onAppRef(t, id);
}

/** 为工具调用提取人类可读的简短目标摘要（文件路径 / 命令 / URL / 关键词等） */
export function summarizeToolArgs(tool: string, args?: any): string {
  if (!args || typeof args !== "object") return "";
  const pickPath = args.path || args.filePath || args.file || args.targetPath || args.cwd || args.dir;
  if (typeof pickPath === "string" && pickPath.trim()) {
    const parts = pickPath.trim().split("/").filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : pickPath.trim();
  }
  const pickCmd = args.command || args.cmd || args.script;
  if (typeof pickCmd === "string" && pickCmd.trim()) {
    const single = pickCmd.trim().replace(/\s+/g, " ");
    return single.length > 56 ? `${single.slice(0, 55)}…` : single;
  }
  const pickUrl = args.url || args.href;
  if (typeof pickUrl === "string" && pickUrl.trim()) {
    try {
      const u = new URL(pickUrl.trim());
      const pathPart = u.pathname && u.pathname !== "/" ? u.pathname : "";
      const label = `${u.hostname}${pathPart}`;
      return label.length > 52 ? `${label.slice(0, 51)}…` : label;
    } catch {
      return pickUrl.trim().slice(0, 52);
    }
  }
  const pickQuery = args.query || args.q || args.pattern || args.keyword || args.title || args.name || args.to;
  if (typeof pickQuery === "string" && pickQuery.trim()) {
    const single = pickQuery.trim().replace(/\s+/g, " ");
    return single.length > 48 ? `${single.slice(0, 47)}…` : single;
  }
  if (tool.includes("click") || tool.includes("type")) {
    const sel = args.selector || args.text || args.label;
    if (typeof sel === "string" && sel.trim()) return sel.trim().slice(0, 44);
  }
  return "";
}

function formatMsgTime(ts: number): string {
  if (!ts || ts <= 0) return "";
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatMetaSummary(meta?: Record<string, any>): string {
  if (!meta) return "";
  const parts: string[] = [];
  if (typeof meta.model === "string" && meta.model.trim()) {
    const shortModel = meta.model.split("/").pop() || meta.model;
    parts.push(shortModel.length > 26 ? `${shortModel.slice(0, 25)}…` : shortModel);
  }
  if (typeof meta.latencyMs === "number" && meta.latencyMs > 0) {
    parts.push(meta.latencyMs >= 1000 ? `${(meta.latencyMs / 1000).toFixed(1)}s` : `${Math.round(meta.latencyMs)}ms`);
  }
  if (typeof meta.tokensUsed === "number" && meta.tokensUsed > 0) {
    parts.push(meta.tokensUsed >= 1000 ? `${(meta.tokensUsed / 1000).toFixed(1)}k tok` : `${meta.tokensUsed} tok`);
  }
  return parts.join(" · ");
}

function extractArtifactFromText(text: string): ArtifactItem | null {
  const re = /```(html|svg|mermaid|json|csv|tsx|jsx|ts|js|python|css)\s*\n([\s\S]*?)```/i;
  const m = text.match(re);
  if (!m) return null;
  const lang = (m[1] || "text").toLowerCase();
  const code = (m[2] || "").trim();
  if (["html", "svg", "mermaid", "json", "csv"].includes(lang) || code.split("\n").length >= 8) {
    return {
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
  return null;
}

function RelayCard({ block, isStreaming }: { block: any; isStreaming?: boolean }) {
  const [open, setOpen] = useState(false);
  const toName = block.args?.to || "协作成员";
  const question = block.args?.message || "";
  const rawStatus = block.status ?? "done";
  const outStr = String(block.output ?? block.result ?? "").trim();
  const isInterruptedOrFailed =
    (!isStreaming && rawStatus === "running") ||
    rawStatus === "error" ||
    rawStatus === "cancelled" ||
    /^❌|（已取消）|（已停止）|（执行已停止|未完成/.test(outStr);
  const isActivelyRunning = Boolean(isStreaming) && rawStatus === "running";

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-blue-500/25 bg-[var(--accent-soft)]/50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--accent-soft)]/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span className="font-semibold text-[var(--fg-primary)]">委派给 @{toName}</span>
          {isActivelyRunning ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-500">
              <Loader2 className="h-2.5 w-2.5 animate-spin" /> 协作中
            </span>
          ) : isInterruptedOrFailed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              已中断
            </span>
          ) : (
            <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">已回报</span>
          )}
        </div>
        {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />}
      </button>
      {question && (
        <div className="truncate px-3 pb-2 text-[11px] text-[var(--fg-secondary)]" title={question}>
          任务：{question}
        </div>
      )}
      {open && (block.output || block.result) && (
        <div className="border-t border-blue-500/15 bg-[var(--bg-surface)] px-3 py-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]">
          <pre className="chat-nested-scroll max-h-52 overflow-auto whitespace-pre-wrap font-sans">
            {String(block.output ?? block.result).slice(0, 3000)}
          </pre>
        </div>
      )}
    </div>
  );
}

function SubagentCard({ block, isStreaming }: { block: any; isStreaming?: boolean }) {
  const [open, setOpen] = useState(false);
  const isParallel = block.tool === "subagent.parallel";
  const rawStatus = block.status ?? "done";
  const outStr = String(block.output ?? block.result ?? "").trim();
  const isActivelyRunning = Boolean(isStreaming) && rawStatus === "running";
  const isError =
    (!isStreaming && rawStatus === "running") ||
    rawStatus === "error" ||
    rawStatus === "cancelled" ||
    /^❌|🛑/.test(outStr);

  const mode = String(block.args?.mode ?? "explore");
  const parallelTasks: any[] = isParallel && Array.isArray(block.args?.tasks) ? block.args.tasks : [];
  const modeMeta = isParallel
    ? { label: `并行分身编排 (${parallelTasks.length} 路)`, badgeClass: "bg-indigo-500/15 text-indigo-500 border-indigo-500/30" }
    : mode === "cli_worker"
    ? { label: "CLI 施工分身", badgeClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30" }
    : mode === "verify"
    ? { label: "独立验收分身", badgeClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30" }
    : mode === "oracle"
    ? { label: "Oracle 会诊分身", badgeClass: "bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30" }
    : { label: "Explore 探路分身", badgeClass: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30" };

  const title = isParallel
    ? parallelTasks.map((t) => String(t?.title || t?.mode || "").trim()).filter(Boolean).slice(0, 3).join(" · ") || "Map-Reduce 多路分身并发执行"
    : String(block.args?.title || block.args?.task || "").replace(/\s+/g, " ").trim().slice(0, 64);

  const hasWorktree =
    Boolean(block.args?.isolateWorktree) ||
    parallelTasks.some((t) => t?.isolateWorktree || t?.mode === "cli_worker") ||
    outStr.includes("隔离分支:");

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-indigo-500/25 bg-indigo-500/[0.04] text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-indigo-500/[0.08]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GitFork className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
          <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${modeMeta.badgeClass}`}>
            {modeMeta.label}
          </span>
          {hasWorktree && (
            <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
              Worktree 隔离
            </span>
          )}
          <span className="min-w-0 truncate font-medium text-[var(--fg-primary)]">{title}</span>
          {isActivelyRunning ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-500">
              <Loader2 className="h-2.5 w-2.5 animate-spin" /> 运行中
            </span>
          ) : isError ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-500">
              异常/拦截
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-2.5 w-2.5" /> 已归并
            </span>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--fg-muted)]">
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>
      {isActivelyRunning && outStr && !open && (
        <div className="truncate border-t border-indigo-500/15 px-3 py-1 font-mono text-[10.5px] text-[var(--fg-muted)]">
          {outStr.split(/\r?\n/).pop()}
        </div>
      )}
      {open && (
        <div className="space-y-2 border-t border-indigo-500/20 px-3 py-2.5">
          {isParallel && parallelTasks.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {parallelTasks.map((t, i) => (
                <span
                  key={i}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)]"
                >
                  #{i + 1} [{t?.mode || "explore"}] {String(t?.title || t?.task || "").slice(0, 36)}
                </span>
              ))}
            </div>
          )}
          {outStr && (
            <pre className="chat-nested-scroll max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--fg-secondary)]">
              {outStr.slice(0, 4000)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function TodoLedgerCard({ block }: { block: any }) {
  const [open, setOpen] = useState(false);
  const steps: any[] = Array.isArray(block.args?.steps) ? block.args.steps : [];
  const doneCount = steps.filter((s) => s?.status === "done" || s?.status === "skipped").length;
  const activeStep = steps.find((s) => s?.status === "in_progress");
  const title = block.args?.title ? String(block.args.title).trim() : "结构化任务进度账本";
  const pct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-emerald-500/[0.08]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ListChecks className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          <span className="shrink-0 font-semibold text-[var(--fg-primary)]">{title}</span>
          <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            {doneCount}/{steps.length} ({pct}%)
          </span>
          {activeStep && !open && (
            <span className="min-w-0 truncate text-[11px] text-[var(--fg-muted)]">
              当前：{String(activeStep.title || "")}
            </span>
          )}
        </div>
        {open ? <ChevronDown className="h-3.5 w-3.5 text-[var(--fg-muted)]" /> : <ChevronRight className="h-3.5 w-3.5 text-[var(--fg-muted)]" />}
      </button>
      {open && steps.length > 0 && (
        <div className="space-y-1 border-t border-emerald-500/20 px-3 py-2">
          {steps.map((s, idx) => {
            const st = String(s?.status || "pending");
            return (
              <div key={idx} className="flex items-start gap-2 text-[11.5px]">
                <span className="mt-0.5 shrink-0 font-mono text-[11px]">
                  {st === "done" ? "✅" : st === "in_progress" ? "⏳" : st === "failed" ? "❌" : st === "skipped" ? "⏭️" : "⬜"}
                </span>
                <span className={st === "done" ? "text-[var(--fg-muted)] line-through" : "text-[var(--fg-primary)]"}>
                  {String(s?.title ?? s?.text ?? "")}
                  {s?.engine ? (
                    <span className="ml-1.5 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                      {String(s.engine)}
                    </span>
                  ) : null}
                  {s?.note ? <span className="ml-1.5 text-[10.5px] text-[var(--fg-muted)]">— {String(s.note)}</span> : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ToolCard({ block, compact, isStreaming }: { block: any; compact?: boolean; isStreaming?: boolean }) {
  const [open, setOpen] = useState(false);
  const [copiedOut, setCopiedOut] = useState(false);
  const openStage = useAppStore((s) => s.openStage);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const redoCheckpoint = useAppStore((s) => s.redoCheckpoint);
  const rawStatus = block.status ?? "ok";
  const status = !isStreaming && rawStatus === "running" ? "cancelled" : rawStatus;

  if (block.tool === "bot.ask") {
    return <RelayCard block={block} isStreaming={isStreaming} />;
  }
  if (block.tool === "subagent.spawn" || block.tool === "subagent.parallel") {
    return <SubagentCard block={block} isStreaming={isStreaming} />;
  }
  if (block.tool === "todo.write") {
    return <TodoLedgerCard block={block} />;
  }

  const cpId = block.checkpoint?.id as string | undefined;
  const liveCp = cpId ? checkpoints.find((c) => c.id === cpId) : undefined;
  const undone = liveCp ? !!liveCp.undone : !!block.checkpoint?.undone;
  const toolOutput = block.output ?? block.result;
  const targetSummary = useMemo(
    () =>
      typeof block.summary === "string" && block.summary.trim()
        ? block.summary.trim()
        : summarizeToolArgs(String(block.tool ?? ""), block.args),
    [block.summary, block.tool, block.args],
  );

  const handleCopyOutput = async () => {
    const out = String(toolOutput ?? "");
    if (!out) return;
    try {
      await navigator.clipboard?.writeText(out);
    } catch {
      await getBridge()?.system.copy(out);
    }
    setCopiedOut(true);
    setTimeout(() => setCopiedOut(false), 1400);
  };

  return (
    <div
      className={`${
        compact
          ? "border-t border-[var(--border-subtle)] first:border-t-0"
          : "my-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
      } text-xs`}
    >
      <div className="flex w-full items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          {status === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
          ) : status === "cancelled" ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          ) : status === "error" ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          )}
          <Wrench className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
          <span className="shrink-0 font-mono font-medium text-[var(--fg-primary)]">{block.tool}</span>
          {targetSummary && (
            <span className="min-w-0 truncate font-mono text-[11px] text-[var(--fg-muted)]" title={targetSummary}>
              {targetSummary}
            </span>
          )}
          {block.checkpoint && (
            <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px]">
              <span className="text-emerald-500">+{block.checkpoint.added}</span>{" "}
              <span className="text-rose-500">-{block.checkpoint.removed}</span>
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {block.checkpoint?.id && (
            <button
              type="button"
              onClick={() => openStage("diffs")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)] transition-colors hover:border-[var(--accent)]"
            >
              <FileDiff className="h-3 w-3" />
              Diff
            </button>
          )}
          {cpId && !undone && (
            <button
              type="button"
              onClick={() => void undoCheckpoint(cpId)}
              title="撤销此文件改动（支持冲突检测与重做）"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--fg-secondary)] transition-colors hover:text-[var(--fg-primary)]"
            >
              <Undo2 className="h-3 w-3" />
              撤销
            </button>
          )}
          {cpId && undone && (
            <button
              type="button"
              onClick={() => void redoCheckpoint(cpId)}
              title="重新应用此文件改动"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
            >
              <Redo2 className="h-3 w-3" />
              已撤销 · 重做
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? "收起工具详情" : "展开工具详情"}
            className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {open && (block.args || toolOutput) && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3 py-2 font-mono text-[11px] text-[var(--fg-secondary)]">
          {block.args && (
            <div>
              <div className="mb-1 text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">参数</div>
              <pre className="chat-nested-scroll max-h-36 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                {JSON.stringify(block.args, null, 2)}
              </pre>
            </div>
          )}
          {toolOutput && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-[var(--fg-muted)]">返回</span>
                <button
                  type="button"
                  onClick={() => void handleCopyOutput()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  {copiedOut ? <Check className="h-2.5 w-2.5 text-emerald-500" /> : <Copy className="h-2.5 w-2.5" />}
                  {copiedOut ? "已复制" : "复制返回"}
                </button>
              </div>
              <pre className="chat-nested-scroll max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                {String(toolOutput).slice(0, 4000)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 多个连续工具调用自动折叠为执行步骤摘要组，流式与落盘保持一致高度；回合结束后强制停止残留旋转态 */
function ToolGroup({ blocks, isStreaming }: { blocks: any[]; isStreaming?: boolean }) {
  const rawRunningBlock = [...blocks].reverse().find((b) => b.status === "running");
  const runningBlock = isStreaming ? rawRunningBlock : undefined;
  const hasRunning = Boolean(isStreaming && runningBlock);
  const interruptedCount = !isStreaming ? blocks.filter((b) => b.status === "running" || b.status === "cancelled").length : 0;
  const errorCount = blocks.filter((b) => b.status === "error").length;
  const [expanded, setExpanded] = useState(false);
  const cpBlocks = blocks.filter((b) => b.checkpoint);
  const added = cpBlocks.reduce((n, b) => n + (b.checkpoint?.added || 0), 0);
  const removed = cpBlocks.reduce((n, b) => n + (b.checkpoint?.removed || 0), 0);
  const uniqueNames = Array.from(new Set(blocks.map((b) => String(b.tool ?? "")))).slice(0, 3);
  const runningSummary = runningBlock
    ? runningBlock.summary || summarizeToolArgs(String(runningBlock.tool ?? ""), runningBlock.args)
    : "";
  const liveProgressRaw =
    runningBlock && typeof (runningBlock.progress ?? runningBlock.result) === "string"
      ? String(runningBlock.progress ?? runningBlock.result).trim()
      : "";
  const runningProgressTail = liveProgressRaw ? liveProgressRaw.split(/\r?\n/).pop()?.trim().slice(-110) ?? "" : "";
  const runningLabel = runningBlock
    ? `${runningBlock.tool}${runningSummary ? ` · ${runningSummary}` : ""}${runningProgressTail ? ` — ${runningProgressTail}` : ""}`
    : "";

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--bg-elevated)]/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          {hasRunning ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
          ) : errorCount > 0 || interruptedCount > 0 ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          ) : (
            <Layers className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          )}
          <span className="shrink-0 font-medium text-[var(--fg-primary)]">
            {hasRunning
              ? `正在执行（${blocks.length} 步）`
              : interruptedCount > 0
                ? `已执行 ${blocks.length} 步（含中断）`
                : `已执行 ${blocks.length} 步工具操作`}
          </span>
          {errorCount > 0 && (
            <span className="shrink-0 rounded-full bg-rose-500/12 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">
              {errorCount} 失败
            </span>
          )}
          {cpBlocks.length > 0 && (
            <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
              {cpBlocks.length} 文件 <span className="text-emerald-500">+{added}</span>{" "}
              <span className="text-rose-500">-{removed}</span>
            </span>
          )}
          {!expanded && (
            <span
              className="hidden min-w-0 truncate font-mono text-[10.5px] text-[var(--fg-muted)] sm:inline"
              title={runningLabel || uniqueNames.join(" · ")}
            >
              {runningLabel || `${uniqueNames.join(" · ")}${blocks.length > uniqueNames.length ? " …" : ""}`}
            </span>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--fg-muted)]">
          <span>{expanded ? "收起" : "展开"}</span>
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[var(--border-subtle)]">
          {blocks.map((b, i) => (
            <ToolCard key={b.callId || i} block={b} compact isStreaming={isStreaming} />
          ))}
        </div>
      )}
    </div>
  );
}

function SecretInputCard({ block, sessionId, msgId }: { block: any; sessionId: string; msgId?: number }) {
  const sendMessage = useAppStore((s) => s.sendMessage);
  const [val, setVal] = useState("");
  const [saved, setSaved] = useState(!!block.saved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (saved) {
    return (
      <div className="my-2 inline-flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-[var(--emerald-soft)] px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400">
        <KeyRound className="h-3.5 w-3.5" />
        <span>密钥 <b>{block.label || block.name}</b> 已加密保存至钥匙串</span>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!val.trim() || busy) return;
    setBusy(true);
    setErr("");
    try {
      const api = getBridge();
      if (msgId != null) {
        await api?.secrets.save(sessionId, msgId, block.name, val.trim(), block.label);
      } else {
        await api?.secrets.set({ name: block.name, value: val.trim(), label: block.label });
      }
      setVal("");
      setSaved(true);
      // 密钥入库后自动唤醒挂起的智能体继续执行
      await sendMessage(`已在加密框里填好「${block.label || block.name}」，请继续。`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="my-2 space-y-2 rounded-xl border border-amber-500/30 bg-[var(--bg-canvas)] p-3 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-amber-500">
        <KeyRound className="h-3.5 w-3.5" />
        <span>加密输入密钥：{block.label || block.name}</span>
      </div>
      {block.note && <p className="text-[11px] text-[var(--fg-muted)]">{block.note}</p>}
      <div className="flex gap-2">
        <input
          type="password"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder="输入后将由 macOS 钥匙串加密落盘"
          className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
        />
        <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white">
          加密保存
        </button>
      </div>
      {err && <div className="text-[11px] text-rose-500">{err}</div>}
    </form>
  );
}

/** 浏览器人工接管卡片（G11：登录 / 验证码 / SSO 完成后交还智能体） */
function TakeoverCard({ block, sessionId, msgId }: { block: any; sessionId: string; msgId?: number }) {
  const openStage = useAppStore((s) => s.openStage);
  const selectBot = useAppStore((s) => s.selectBot);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const [answered, setAnswered] = useState<string | undefined>(block.answer);
  const [busy, setBusy] = useState(false);

  const handleResume = async () => {
    if (busy || answered) return;
    setBusy(true);
    try {
      if (msgId && block.id) {
        await getBridge()?.messages.answer(sessionId, msgId, block.id, "done");
      }
      setAnswered("done");
      await sendMessage("我已在浏览器完成操作，请继续下一步。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="my-2 rounded-xl border border-amber-500/35 bg-[var(--amber-soft)]/50 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400">
          <Globe className="h-3.5 w-3.5 shrink-0" />
          <span>需要人工接管浏览器</span>
        </div>
        {answered && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" />
            已交还智能体
          </span>
        )}
      </div>
      {block.reason && <p className="mt-1.5 leading-relaxed text-[var(--fg-primary)]">{block.reason}</p>}
      {!answered && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              if (block.botId && block.botId !== activeBotId) {
                await selectBot(block.botId);
              }
              openStage("browser");
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Globe className="h-3.5 w-3.5" />
            打开右侧浏览器
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResume()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {busy ? "交还中…" : "我已完成，交还智能体"}
          </button>
        </div>
      )}
    </div>
  );
}

/** 多字段预填表单卡片（对应 messages:formAnswer IPC） */
function FormCard({ block, sessionId, msgId }: { block: any; sessionId: string; msgId?: number }) {
  const sendMessage = useAppStore((s) => s.sendMessage);
  const fields: Array<{ key: string; label: string; type?: string; placeholder?: string; required?: boolean; value?: string }> =
    Array.isArray(block.fields) ? block.fields : [];
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of fields) init[f.key] = String(block.answer?.[f.key] ?? f.value ?? "");
    return init;
  });
  const [submitted, setSubmitted] = useState<Record<string, string> | null>(block.answer ?? null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitted || busy) return;
    const cleaned: Record<string, string> = {};
    for (const f of fields) {
      const v = (values[f.key] ?? "").trim();
      if (f.required && !v) {
        setErr(`请填写「${f.label}」`);
        return;
      }
      cleaned[f.key] = v;
    }
    setErr("");
    setBusy(true);
    try {
      if (msgId && block.id) {
        await getBridge()?.messages.formAnswer(sessionId, msgId, block.id, cleaned);
      }
      setSubmitted(cleaned);
      const summary = Object.entries(cleaned)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}：${v}`)
        .join("；");
      await sendMessage(`已填写「${block.title || "表单"}」：${summary}`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="my-2 space-y-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
          <ClipboardList className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>{block.title || "请补充信息"}</span>
        </div>
        {submitted && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-3 w-3" />
            已提交
          </span>
        )}
      </div>

      {submitted ? (
        <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-[11px]">
          {fields.map((f) => (
            <div key={f.key} className="flex items-baseline gap-2">
              <span className="shrink-0 font-medium text-[var(--fg-muted)]">{f.label}：</span>
              <span className="break-words text-[var(--fg-primary)]">{submitted[f.key] || "—"}</span>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="space-y-2">
            {fields.map((f) => (
              <label key={f.key} className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--fg-secondary)]">
                  {f.label}
                  {f.required && <span className="ml-0.5 text-rose-500">*</span>}
                </span>
                {f.type === "textarea" ? (
                  <textarea
                    rows={2}
                    value={values[f.key] ?? ""}
                    onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={f.placeholder || ""}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  />
                ) : (
                  <input
                    type={f.type === "email" ? "email" : "text"}
                    value={values[f.key] ?? ""}
                    onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={f.placeholder || ""}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  />
                )}
              </label>
            ))}
          </div>
          {err && <div className="text-[11px] text-rose-500">{err}</div>}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? "提交中…" : block.submitLabel || "提交"}
            </button>
          </div>
        </>
      )}
    </form>
  );
}

/** 群聊主持人结论卡片 */
function ConclusionCard({ block }: { block: any }) {
  const decisions: string[] = Array.isArray(block.decisions) ? block.decisions : [];
  const tasks: Array<{ owner: string; task: string; done?: boolean; dispatched?: boolean }> = Array.isArray(block.tasks)
    ? block.tasks
    : [];
  const openItems: string[] = Array.isArray(block.open) ? block.open : [];

  return (
    <div className="my-2 space-y-2.5 rounded-xl border border-emerald-500/30 bg-[var(--emerald-soft)]/35 p-3.5 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
        <ListChecks className="h-4 w-4 shrink-0" />
        <span>协作结论汇总</span>
      </div>
      {block.summary && <p className="leading-relaxed text-[var(--fg-primary)]">{block.summary}</p>}
      {decisions.length > 0 && (
        <div>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">已定决策</div>
          <ul className="space-y-1 text-[var(--fg-secondary)]">
            {decisions.map((d, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <CheckSquare className="mt-0.5 h-3 w-3 shrink-0 text-emerald-500" />
                <span>{d}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tasks.length > 0 && (
        <div>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">分工清单</div>
          <div className="space-y-1">
            {tasks.map((t, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 text-[var(--fg-primary)]">
                  <span className="mr-1.5 font-semibold text-[var(--accent)]">@{t.owner}</span>
                  {t.task}
                </span>
                {t.done ? (
                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                    已完成
                  </span>
                ) : t.dispatched ? (
                  <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                    已派工
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}
      {openItems.length > 0 && (
        <div>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">待定事项</div>
          <ul className="list-disc space-y-0.5 pl-4 text-[var(--fg-muted)]">
            {openItems.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** 对话内例行任务卡片 */
function RoutineCard({ block }: { block: any }) {
  const setSpace = useAppStore((s) => s.setSpace);
  return (
    <div className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <CalendarClock className="h-4 w-4 shrink-0 text-[var(--accent)]" />
        <div className="min-w-0">
          <div className="truncate font-semibold text-[var(--fg-primary)]">{block.name || "例行任务"}</div>
          {block.when && <div className="text-[11px] text-[var(--fg-muted)]">{block.when}</div>}
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
            block.enabled === false
              ? "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
              : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          }`}
        >
          {block.enabled === false ? "已暂停" : "已启用"}
        </span>
      </div>
      <button
        type="button"
        onClick={() => setSpace("automation", "tasks")}
        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
      >
        <span>查看例行</span>
        <ArrowUpRight className="h-3 w-3" />
      </button>
    </div>
  );
}

/** 问题 / 确认选择卡片：点击后立即乐观锁定，防止回复期间重复点击触发双份消息 */
function ChoiceCard({ block, sessionId, msgId }: { block: any; sessionId: string; msgId?: number }) {
  const sendMessage = useAppStore((s) => s.sendMessage);
  const [chosenAnswer, setChosenAnswer] = useState<string | undefined>(block.answer);
  const effectiveAnswer = block.answer ?? chosenAnswer;
  const isConfirm = block.mode === "confirm";
  const options: any[] = Array.isArray(block.options) ? block.options : [];

  return (
    <div
      className={`my-2 rounded-xl border p-3 text-xs ${
        isConfirm
          ? "border-amber-500/35 bg-[var(--amber-soft)]/35"
          : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
      }`}
    >
      <div className="font-semibold text-[var(--fg-primary)]">
        {block.question || (isConfirm ? "请确认操作" : "请选择方案")}
      </div>
      {block.detail && (
        <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--fg-secondary)]">{block.detail}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((opt: any, oi: number) => {
          const label = typeof opt === "string" ? opt : opt.label || opt.value;
          const chosen = effectiveAnswer === label;
          return (
            <button
              key={oi}
              type="button"
              disabled={!!effectiveAnswer}
              onClick={async () => {
                if (effectiveAnswer) return;
                setChosenAnswer(label);
                if (msgId) await getBridge()?.messages.answer(sessionId, msgId, block.id, label);
                await sendMessage(label);
              }}
              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                chosen
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : isConfirm && oi === 0 && !effectiveAnswer
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)] disabled:opacity-50"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 统一解析图片块的展示 src 与标题，供消息内画廊与全局 Lightbox 精准对齐索引 */
export function resolveImageBlock(b: any): { src: string; alt: string; path?: string; caption?: string } | null {
  if (!b || b.type !== "image" || !(b.dataUrl || b.path || b.url)) return null;
  const src = b.dataUrl || b.url || `file://${encodeURI(b.path)}`;
  const pathName = typeof b.path === "string" && b.path ? b.path.split("/").pop() : undefined;
  const alt = (b.alt && b.alt !== "图片" ? String(b.alt) : pathName) || "图片";
  return { src, alt, path: b.path, caption: alt !== "图片" ? alt : undefined };
}

/** 将连续的非 bot.ask 工具块折叠成组、连续图片块聚合为整齐画廊，其它块保持原序渲染 */
type RenderSegment =
  | { kind: "single"; block: any; key: string }
  | { kind: "tool_group"; blocks: any[]; key: string }
  | { kind: "image_gallery"; blocks: any[]; key: string };

function groupMessageBlocks(blocks: any[]): RenderSegment[] {
  const segments: RenderSegment[] = [];
  let toolBuf: any[] = [];
  let imgBuf: any[] = [];

  const flushTools = (endIdx: number) => {
    if (toolBuf.length === 0) return;
    if (toolBuf.length === 1) {
      segments.push({ kind: "single", block: toolBuf[0], key: `tool-${toolBuf[0].callId || endIdx}` });
    } else {
      segments.push({ kind: "tool_group", blocks: toolBuf, key: `tgroup-${endIdx}` });
    }
    toolBuf = [];
  };

  const flushImages = (endIdx: number) => {
    if (imgBuf.length === 0) return;
    if (imgBuf.length === 1) {
      segments.push({ kind: "single", block: imgBuf[0], key: `img-${endIdx}` });
    } else {
      segments.push({ kind: "image_gallery", blocks: imgBuf, key: `igallery-${endIdx}` });
    }
    imgBuf = [];
  };

  blocks.forEach((b, idx) => {
    if (
      b?.type === "tool_call" &&
      b.tool !== "bot.ask" &&
      b.tool !== "subagent.spawn" &&
      b.tool !== "subagent.parallel" &&
      b.tool !== "todo.write"
    ) {
      flushImages(idx);
      toolBuf.push(b);
    } else if (resolveImageBlock(b)) {
      flushTools(idx);
      imgBuf.push(b);
    } else {
      flushTools(idx);
      flushImages(idx);
      segments.push({ kind: "single", block: b, key: `${b?.type || "b"}-${b?.callId || b?.id || idx}` });
    }
  });
  flushTools(blocks.length);
  flushImages(blocks.length);
  return segments;
}

/** 统一渲染消息内容块：流式气泡（LiveStreamBubble）与落盘消息（MessageItem）共用，确保交接零跳变 */
export function MessageBlocksView({
  blocks,
  sessionId,
  msgId,
  isUser = false,
  isStreaming = false,
  isLongUserMsg = false,
  userExpanded = false,
  onToggleUserExpanded,
  onPreviewImage,
  highlightQuery,
}: {
  blocks: any[];
  sessionId: string;
  msgId?: number;
  isUser?: boolean;
  isStreaming?: boolean;
  isLongUserMsg?: boolean;
  userExpanded?: boolean;
  onToggleUserExpanded?: () => void;
  onPreviewImage?: (img: { src: string; alt: string; path?: string }) => void;
  highlightQuery?: string;
}) {
  const sendMessage = useAppStore((s) => s.sendMessage);
  const segments = useMemo(() => groupMessageBlocks(blocks), [blocks]);

  let lastTextSegIdx = -1;
  if (isStreaming) {
    for (let i = segments.length - 1; i >= 0; i--) {
      const s = segments[i]!;
      if (s.kind === "single" && s.block?.type === "text" && s.block?.text) {
        lastTextSegIdx = i;
        break;
      }
    }
  }

  return (
    <>
      {segments.map((seg, segIdx) => {
        if (seg.kind === "tool_group") {
          return <ToolGroup key={seg.key} blocks={seg.blocks} isStreaming={isStreaming} />;
        }
        if (seg.kind === "image_gallery") {
          const imgs = seg.blocks
            .map((b) => resolveImageBlock(b))
            .filter((x): x is NonNullable<typeof x> => !!x);
          const colsClass = imgs.length === 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3";
          return (
            <div key={seg.key} className={`my-2.5 grid gap-2 ${colsClass}`}>
              {imgs.map((img, gi) => (
                <button
                  key={`${img.src.slice(0, 40)}-${gi}`}
                  type="button"
                  onClick={() => onPreviewImage?.(img)}
                  className="group/img relative flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-left transition-all hover:border-[var(--accent)]"
                >
                  <div className="relative flex h-56 w-full items-center justify-center overflow-hidden bg-[var(--bg-elevated)]/40">
                    <img
                      src={img.src}
                      alt={img.alt}
                      loading="lazy"
                      className="h-full w-full cursor-zoom-in object-contain transition-transform duration-150 group-hover/img:scale-[1.02]"
                    />
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-0 backdrop-blur-xs transition-opacity group-hover/img:opacity-100">
                      <Maximize2 className="h-3 w-3" />
                      查看大图
                    </span>
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white/90 tabular-nums">
                      {gi + 1}/{imgs.length}
                    </span>
                  </div>
                  {img.caption && (
                    <div className="truncate border-t border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--fg-muted)]" title={img.caption}>
                      {img.caption}
                    </div>
                  )}
                </button>
              ))}
            </div>
          );
        }
        const b = seg.block;
        if (!b) return null;

        if (b.type === "thinking" && b.text) {
          const charCount = String(b.text).length;
          return (
            <details
              key={seg.key}
              className="mb-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-xs text-[var(--fg-secondary)]"
            >
              <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 font-medium hover:bg-[var(--bg-elevated)]">
                <span className="inline-flex items-center gap-1.5">
                  <Brain className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>{isStreaming && segIdx === segments.length - 1 ? "深度思考中…" : "深度思考过程"}</span>
                </span>
                <span className="font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                  {b.ms ? `${(b.ms / 1000).toFixed(1)}s · ` : ""}
                  {charCount} 字
                </span>
              </summary>
              <div className="chat-nested-scroll max-h-72 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2 whitespace-pre-wrap leading-relaxed text-[var(--fg-muted)]">
                {b.text}
              </div>
            </details>
          );
        }
        if (b.type === "tool_call") {
          return <ToolCard key={seg.key} block={b} isStreaming={isStreaming} />;
        }
        if (b.type === "secret") {
          return <SecretInputCard key={seg.key} block={b} sessionId={sessionId} msgId={msgId} />;
        }
        if (b.type === "takeover") {
          return <TakeoverCard key={seg.key} block={b} sessionId={sessionId} msgId={msgId} />;
        }
        if (b.type === "form") {
          return <FormCard key={seg.key} block={b} sessionId={sessionId} msgId={msgId} />;
        }
        if (b.type === "conclusion") {
          return <ConclusionCard key={seg.key} block={b} />;
        }
        if (b.type === "routine") {
          return <RoutineCard key={seg.key} block={b} />;
        }
        if (b.type === "audio" && b.path) {
          const src = `file://${encodeURI(b.path)}`;
          return (
            <div
              key={seg.key}
              className="my-2 flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
            >
              <Volume2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <audio controls preload="metadata" src={src} className="h-8 flex-1" />
              <button
                type="button"
                onClick={() => getBridge()?.system.reveal(b.path)}
                title="在 Finder 中定位音频"
                className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        }
        if (b.type === "choice" && Array.isArray(b.options)) {
          return <ChoiceCard key={seg.key} block={b} sessionId={sessionId} msgId={msgId} />;
        }
        if (b.type === "sources" && Array.isArray(b.items) && b.items.length > 0) {
          return (
            <div key={seg.key} className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[var(--fg-muted)]">来源：</span>
              {b.items.map((it: any, si: number) => (
                <a
                  key={si}
                  href={it.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-56 items-center gap-1 truncate rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[var(--accent)] hover:border-[var(--accent)]"
                >
                  <span className="font-mono text-[10px] opacity-75">[{it.index ?? si + 1}]</span>
                  <span className="truncate">{it.title || it.url}</span>
                </a>
              ))}
            </div>
          );
        }
        if (b.type === "code" && b.code) {
          const fenced = `\`\`\`${b.lang || ""}\n${b.code}\n\`\`\``;
          return <MarkdownBlock key={seg.key} text={fenced} highlightQuery={highlightQuery} />;
        }
        if (b.type === "file") {
          const fname = String(b.name || b.path || "文件");
          const ext = fname.includes(".") ? fname.split(".").pop()!.toUpperCase().slice(0, 5) : "FILE";
          return (
            <span
              key={seg.key}
              className={`my-1.5 mr-1.5 inline-flex items-center overflow-hidden rounded-xl border text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] ${
                isUser
                  ? "border-white/30 bg-white/15 text-white"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-[var(--fg-primary)] hover:border-[var(--accent)]"
              }`}
            >
              <button
                type="button"
                onClick={() => b.path && getBridge()?.system.openPath(b.path)}
                title={b.path || b.name}
                className="inline-flex cursor-pointer items-center gap-2 px-2.5 py-1.5 hover:opacity-90"
              >
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                    isUser ? "bg-black/25 text-sky-100" : "bg-[var(--accent-soft)] text-[var(--accent)]"
                  }`}
                >
                  {ext}
                </span>
                <span className="max-w-56 truncate font-mono">{fname}</span>
              </button>
              {b.path && (
                <button
                  type="button"
                  onClick={() => getBridge()?.system.reveal(b.path)}
                  title="在 Finder 中定位"
                  className={`cursor-pointer border-l px-2 py-1.5 ${
                    isUser
                      ? "border-white/20 text-white/80 hover:bg-white/10 hover:text-white"
                      : "border-[var(--border-subtle)] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  <FolderOpen className="h-3 w-3" />
                </button>
              )}
            </span>
          );
        }
        if (b.type === "image") {
          const img = resolveImageBlock(b);
          if (!img) return null;
          return (
            <div key={seg.key} className="group/img relative my-2 inline-flex max-w-full flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <div className="relative">
                <img
                  src={img.src}
                  alt={img.alt}
                  loading="lazy"
                  onClick={() => onPreviewImage?.(img)}
                  className="max-h-80 cursor-zoom-in object-contain transition-opacity hover:opacity-95"
                />
                {onPreviewImage && (
                  <button
                    type="button"
                    onClick={() => onPreviewImage(img)}
                    aria-label="放大查看图片"
                    className="absolute right-2 top-2 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-black/65 px-2 py-1 text-[10px] text-white opacity-0 backdrop-blur-xs transition-opacity group-hover/img:opacity-100"
                  >
                    <Maximize2 className="h-3 w-3" />
                    放大
                  </button>
                )}
              </div>
              {img.caption && (
                <div className="truncate border-t border-[var(--border-subtle)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--fg-muted)]" title={img.caption}>
                  {img.caption}
                </div>
              )}
            </div>
          );
        }
        if (b.type === "text" && b.text) {
          if (isUser) {
            const raw = String(b.text);
            const collapsed = isLongUserMsg && !userExpanded;
            return (
              <div key={seg.key} className="relative">
                <div
                  className={`whitespace-pre-wrap break-words leading-relaxed ${
                    collapsed ? "max-h-56 overflow-hidden" : ""
                  }`}
                >
                  <HighlightedPlainText text={raw} query={highlightQuery} />
                </div>
                {isLongUserMsg && onToggleUserExpanded && (
                  <button
                    type="button"
                    onClick={onToggleUserExpanded}
                    className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-md bg-white/20 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/30"
                  >
                    {userExpanded ? "收起长内容" : `展开全文（${raw.length} 字）`}
                  </button>
                )}
              </div>
            );
          }
          const isActiveStreamTail = isStreaming && segIdx === lastTextSegIdx;
          return (
            <div key={seg.key} className={isActiveStreamTail ? "stream-caret" : undefined}>
              <MarkdownBlock text={String(b.text)} highlightQuery={highlightQuery} />
            </div>
          );
        }
        return null;
      })}
    </>
  );
}

type DelegatePhase = "sent" | "replied" | "failed" | "cancelled";

export function isDelegateEventMsg(msg: ChatMsg): boolean {
  if (msg.meta?.delegate && typeof msg.meta.delegate === "object") return true;
  if (msg.role === "system" || msg.kind === "event" || msg.from === "system") {
    const raw = Array.isArray(msg.content)
      ? msg.content.filter((b: any) => b?.type === "text").map((b: any) => String(b.text ?? "")).join("\n")
      : String(msg.content ?? "");
    if (/^已(?:直接)?交给\s+\S+/.test(raw.trim())) return true;
  }
  return false;
}

function extractMsgPlainText(msg: ChatMsg): string {
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((b: any) => b?.type === "text")
      .map((b: any) => String(b.text ?? ""))
      .join("\n")
      .trim();
  }
  return String(msg.content ?? "").trim();
}

function parseDelegateRow(msg: ChatMsg): {
  to: string;
  phase: DelegatePhase;
  duration: string;
  detail: string;
  outOfGroup: boolean;
  timeLabel: string;
} {
  const raw = extractMsgPlainText(msg);
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const d = msg.meta?.delegate as
    | { to?: string; phase?: DelegatePhase; stages?: Array<{ phase?: DelegatePhase; text?: string; at?: number }> }
    | undefined;

  let to = String(d?.to || "").trim();
  if (!to && lines[0]) {
    const m = lines[0].match(/^已(?:直接)?交给\s+([^\s：:]+)/);
    if (m) to = m[1];
  }
  if (!to) to = "智能体";

  const lastStage = d?.stages?.length ? d.stages[d.stages.length - 1] : undefined;
  const lastLine = String(lastStage?.text || lines[lines.length - 1] || "").trim();
  const outOfGroup = raw.includes("不在这个群里");

  let phase: DelegatePhase = d?.phase || "sent";
  if (!d?.phase) {
    if (/失败|超时/.test(lastLine)) phase = "failed";
    else if (/已取消/.test(lastLine)) phase = "cancelled";
    else if (/回复了/.test(lastLine)) phase = "replied";
  }

  const durMatch = lastLine.match(/[（(](\d+(?:\.\d+)?(?:ms|s|m))[）)]/);
  const duration = durMatch ? durMatch[1] : "";

  let detail = "";
  if (phase === "failed") {
    const stripped = lastLine
      .replace(new RegExp(`^${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`), "")
      .replace(/^失败[：:]\s*/, "")
      .trim();
    detail = stripped || "调用失败";
  } else if (phase === "cancelled") {
    detail = "已取消";
  }

  return {
    to,
    phase,
    duration,
    detail,
    outOfGroup,
    timeLabel: formatMsgTime(msg.createdAt),
  };
}

export interface DelegateTrailItemEntry {
  idx: number;
  msg: ChatMsg;
  searchState: "none" | "match" | "active";
  highlightQuery?: string;
}

export const DelegateTrailGroup = React.memo(function DelegateTrailGroup({
  items,
  botColorByName,
}: {
  items: DelegateTrailItemEntry[];
  botColorByName?: Map<string, string>;
}) {
  const pushToast = useAppStore((s) => s.pushToast);
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);

  const parsed = useMemo(() => {
    return items.map((it) => {
      const info = parseDelegateRow(it.msg);
      if (info.phase === "sent") {
        const sid = it.msg.sessionId;
        const targetBot = bots.find((b) => b.name === info.to);
        const targetState = targetBot ? botStatuses[targetBot.id]?.state : undefined;
        const targetStillLive = targetState === "running" || targetState === "waiting";
        const parentStillStreaming = Boolean(sid && streaming[sid]);
        // 若父会话与被委派的子 Bot 均已停止运行，则历史残留的 sent 状态立即归一化为 cancelled（已中断），绝不永久假转圈
        if (!targetStillLive && !parentStillStreaming) {
          return {
            ...it,
            info: {
              ...info,
              phase: "cancelled" as DelegatePhase,
              detail: info.detail || "运行已中断",
            },
          };
        }
      }
      return { ...it, info };
    });
  }, [items, bots, botStatuses, streaming]);
  const hasSearchMatch = parsed.some((x) => x.searchState !== "none");
  const hasRunning = parsed.some((x) => x.info.phase === "sent");
  const [collapsed, setCollapsed] = useState(false);
  const [expandedErrIdx, setExpandedErrIdx] = useState<Record<number, boolean>>({});
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const isExpanded = !collapsed || hasSearchMatch || hasRunning;

  const counts = useMemo(() => {
    let ok = 0;
    let failed = 0;
    let running = 0;
    let cancelled = 0;
    for (const x of parsed) {
      if (x.info.phase === "replied") ok++;
      else if (x.info.phase === "failed") failed++;
      else if (x.info.phase === "cancelled") cancelled++;
      else running++;
    }
    return { ok, failed, running, cancelled };
  }, [parsed]);

  const firstTime = parsed[0]?.info.timeLabel || "";
  const lastTime = parsed[parsed.length - 1]?.info.timeLabel || "";
  const timeRange = firstTime && lastTime && firstTime !== lastTime ? `${firstTime}–${lastTime}` : firstTime;

  const copyErr = async (idx: number, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      await getBridge()?.system.copy(text);
    }
    setCopiedIdx(idx);
    pushToast({ tone: "success", title: "已复制错误详情" });
    setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1500);
  };

  const renderRow = (entry: (typeof parsed)[number], standalone: boolean) => {
    const { idx, info, searchState, highlightQuery } = entry;
    const isFailed = info.phase === "failed";
    const isErrOpen = Boolean(expandedErrIdx[idx]) || (isFailed && searchState !== "none");
    const ring =
      searchState === "active"
        ? "msg-search-active"
        : searchState === "match"
        ? "ring-1 ring-inset ring-[var(--accent)]/60"
        : "";
    const botColor = botColorByName?.get(info.to);

    const statusIcon =
      info.phase === "replied" ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
      ) : info.phase === "failed" ? (
        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-400" />
      ) : info.phase === "cancelled" ? (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
      ) : (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
      );

    const statusText =
      info.phase === "replied"
        ? "已回复"
        : info.phase === "failed"
        ? "失败"
        : info.phase === "cancelled"
        ? "已取消"
        : "处理中…";

    return (
      <div
        key={entry.msg.id ?? idx}
        id={`chat-msg-${idx}`}
        className={`${standalone ? "px-3.5 py-2" : "px-3.5 py-2"} transition-colors ${
          isFailed ? "bg-rose-500/[0.04]" : ""
        } ${ring}`}
      >
        <div
          onClick={isFailed && info.detail ? () => setExpandedErrIdx((p) => ({ ...p, [idx]: !p[idx] })) : undefined}
          className={`flex items-center gap-2.5 text-xs ${isFailed && info.detail ? "cursor-pointer select-none" : ""}`}
        >
          {statusIcon}
          {standalone && (
            <span className="shrink-0 text-[11px] text-[var(--fg-muted)]">委派</span>
          )}
          <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[var(--fg-primary)]">
            {botColor && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: botColor }}
              />
            )}
            <HighlightedPlainText text={info.to} query={highlightQuery} />
          </span>
          {info.outOfGroup && (
            <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
              群外
            </span>
          )}
          <span
            className={`shrink-0 text-[11px] ${
              isFailed
                ? "font-medium text-rose-600 dark:text-rose-400"
                : info.phase === "cancelled"
                ? "text-amber-600 dark:text-amber-400"
                : info.phase === "sent"
                ? "text-[var(--accent)]"
                : "text-[var(--fg-muted)]"
            }`}
          >
            {statusText}
          </span>
          {isFailed && info.detail && (
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-rose-600/85 dark:text-rose-300/85">
              <HighlightedPlainText text={info.detail} query={highlightQuery} />
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-2 font-mono text-[10.5px] tabular-nums">
            {info.duration && (
              <span className="rounded-md bg-[var(--bg-elevated)]/85 px-1.5 py-0.5 text-[var(--fg-secondary)]">
                {info.duration}
              </span>
            )}
            {isFailed && info.detail && (
              <span className="inline-flex items-center text-[var(--fg-muted)]">
                {isErrOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </span>
            )}
            {info.timeLabel && <span className="text-[var(--fg-muted)]/75">{info.timeLabel}</span>}
          </div>
        </div>

        {isFailed && info.detail && isErrOpen && (
          <div className="mt-2 flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-2.5 py-2">
            <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-rose-700 dark:text-rose-300">
              <HighlightedPlainText text={info.detail} query={highlightQuery} />
            </pre>
            <button
              type="button"
              onClick={() => void copyErr(idx, info.detail)}
              title="复制错误详情"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-rose-500/25 bg-[var(--bg-surface)] px-1.5 py-1 text-[10px] text-rose-600 transition-colors hover:bg-rose-500/15 dark:text-rose-300"
            >
              {copiedIdx === idx ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copiedIdx === idx ? "已复制" : "复制"}</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  if (parsed.length === 1) {
    const single = parsed[0];
    const isFailed = single.info.phase === "failed";
    return (
      <div className="flex justify-center py-0.5">
        <div
          className={`w-full max-w-2xl overflow-hidden rounded-xl border bg-[var(--bg-surface)]/85 ${
            isFailed ? "border-rose-500/30" : "border-[var(--border-subtle)]"
          }`}
        >
          {renderRow(single, true)}
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-center py-1">
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 bg-[var(--bg-elevated)]/45 px-3.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-elevated)]/70"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="font-medium text-[var(--fg-primary)]">协作委派</span>
            <span className="font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">{parsed.length} 项</span>
            {counts.ok > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                {counts.ok} 完成
              </span>
            )}
            {counts.failed > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                {counts.failed} 失败
              </span>
            )}
            {counts.running > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]">
                {counts.running} 进行中
              </span>
            )}
            {counts.cancelled > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-600 dark:text-amber-400">
                {counts.cancelled} 取消
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[var(--fg-muted)]">
            {timeRange && <span className="font-mono text-[10.5px] opacity-75 tabular-nums">{timeRange}</span>}
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </div>
        </button>

        {isExpanded && (
          <div className="divide-y divide-[var(--border-subtle)]/55 border-t border-[var(--border-subtle)]/70">
            {parsed.map((entry) => renderRow(entry, false))}
          </div>
        )}
      </div>
    </div>
  );
});

export const MessageItem = React.memo(function MessageItem({
  msg,
  onAppRef,
  senderBot,
  fallbackBot,
  prevUserText,
  prevUserMsgId,
  onRegenerate,
  onCleanRetry,
  onContinueBreakpoint,
  onReusePrompt,
  onQuote,
  onPreviewImage,
  onSelectSuggestion,
  onDeleteMessage,
  isLatest,
  searchState = "none",
  highlightQuery,
  domId,
}: {
  msg: ChatMsg;
  onAppRef: (type: string, id: string) => void;
  senderBot?: BotItem | null;
  fallbackBot?: BotItem | null;
  prevUserText?: string;
  prevUserMsgId?: number;
  onRegenerate?: (prompt: string) => void;
  onCleanRetry?: (sessionId: string, assistantMsgId: number | undefined, prevUserMsgId: number | undefined, prompt: string) => void;
  onContinueBreakpoint?: (sessionId: string, assistantMsgId: number | undefined, isErrorBubble: boolean) => void;
  onReusePrompt?: (prompt: string) => void;
  onQuote?: (text: string) => void;
  onPreviewImage?: (img: { src: string; alt: string; path?: string }) => void;
  onSelectSuggestion?: (text: string) => void;
  onDeleteMessage?: (sessionId: string, msgId: number) => void;
  isLatest?: boolean;
  searchState?: "none" | "match" | "active";
  highlightQuery?: string;
  domId?: string;
}) {
  const openStage = useAppStore((s) => s.openStage);
  const setActiveArtifact = useAppStore((s) => s.setActiveArtifact);
  const selectSession = useAppStore((s) => s.selectSession);
  const refreshThreads = useAppStore((s) => s.refreshThreads);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const pushToast = useAppStore((s) => s.pushToast);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [speechState, setSpeechState] = useState<"idle" | "loading" | "playing">("idle");
  const [userExpanded, setUserExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isInbound = msg.from === "webhook" || msg.from === "inbound" || (!!msg.meta?.webhook && msg.role === "user");
  const isSystem = msg.role === "system" || msg.kind === "event" || msg.from === "system";
  const isUser = msg.role === "user" && !isInbound && !isSystem;

  const blocks: any[] = useMemo(
    () => (Array.isArray(msg.content) ? msg.content : [{ type: "text", text: String(msg.content ?? "") }]),
    [msg.content],
  );

  const toolBlocks = useMemo(() => blocks.filter((b) => b.type === "tool_call"), [blocks]);
  const cpBlocks = useMemo(() => toolBlocks.filter((b) => b.checkpoint), [toolBlocks]);
  const addedSum = cpBlocks.reduce((n, b) => n + (b.checkpoint?.added || 0), 0);
  const removedSum = cpBlocks.reduce((n, b) => n + (b.checkpoint?.removed || 0), 0);
  const joinedText = useMemo(
    () => blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n"),
    [blocks],
  );
  const artifact = useMemo(() => (!isUser && !isSystem ? extractArtifactFromText(joinedText) : null), [isUser, isSystem, joinedText]);

  const timeLabel = formatMsgTime(msg.createdAt);
  const metaSummary = useMemo(() => (!isUser && !isSystem ? formatMetaSummary(msg.meta) : ""), [isUser, isSystem, msg.meta]);
  const resolvedBot = senderBot ?? fallbackBot ?? null;
  const suggestions: string[] = useMemo(
    () =>
      !isUser && !isSystem && isLatest && Array.isArray(msg.meta?.suggestions)
        ? msg.meta!.suggestions.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 4)
        : [],
    [isUser, isSystem, isLatest, msg.meta],
  );

  const searchRingClass =
    searchState === "active"
      ? "msg-search-active"
      : searchState === "match"
      ? "ring-1 ring-[var(--accent)]/60"
      : "";

  // 系统事件消息（role === "system" / kind === "event" / from === "system"）统一居中轻量卡片
  if (isSystem) {
    if (isDelegateEventMsg(msg)) {
      const idxMatch = domId?.match(/(\d+)$/);
      const parsedIdx = idxMatch ? Number(idxMatch[1]) : 0;
      return (
        <DelegateTrailGroup
          items={[{ idx: parsedIdx, msg, searchState, highlightQuery }]}
        />
      );
    }
    const textBody = joinedText || "系统通知";
    const isMultiline = textBody.includes("\n") || textBody.length > 64;
    const isErrorTone = /失败|错误|异常|超时|Error:/i.test(textBody);
    return (
      <div id={domId} className="flex justify-center py-1">
        <div
          className={`flex max-w-2xl gap-2.5 rounded-xl border px-3.5 py-2 text-xs ${
            isMultiline ? "w-full items-start" : "inline-flex items-center"
          } ${
            isErrorTone
              ? "border-rose-500/30 bg-rose-500/[0.06] text-rose-700 dark:text-rose-300"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 text-[var(--fg-secondary)]"
          } ${searchRingClass}`}
        >
          {isErrorTone ? (
            <AlertCircle className={`h-3.5 w-3.5 shrink-0 text-rose-500 dark:text-rose-400 ${isMultiline ? "mt-0.5" : ""}`} />
          ) : (
            <Info className={`h-3.5 w-3.5 shrink-0 text-[var(--accent)] ${isMultiline ? "mt-0.5" : ""}`} />
          )}
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words leading-relaxed">
            <HighlightedPlainText text={textBody} query={highlightQuery} />
          </span>
          <div className={`flex shrink-0 items-center gap-2 ${isMultiline ? "mt-0.5" : ""}`}>
            {msg.meta?.runSessionId && (
              <button
                type="button"
                onClick={() => void selectSession(String(msg.meta!.runSessionId))}
                className="cursor-pointer whitespace-nowrap font-medium text-[var(--accent)] hover:underline"
              >
                查看运行
              </button>
            )}
            {msg.meta?.returnTo && (
              <button
                type="button"
                onClick={() => void selectSession(String(msg.meta!.returnTo))}
                className="cursor-pointer whitespace-nowrap font-medium text-[var(--accent)] hover:underline"
              >
                回到结果
              </button>
            )}
            {timeLabel && (
              <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)] opacity-75 tabular-nums">
                {timeLabel}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isLongUserMsg = isUser && (joinedText.length > 700 || joinedText.split("\n").length > 12);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    handleRichContentClick(e, {
      onAppRef,
      onCopied: () => pushToast({ tone: "success", title: "已复制代码块" }),
    });
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard?.writeText(joinedText);
    } catch {
      await getBridge()?.system.copy(joinedText);
    }
    setCopiedMsg(true);
    pushToast({ tone: "success", title: "已复制消息文本" });
    setTimeout(() => setCopiedMsg(false), 1600);
  };

  const handleForkHere = async () => {
    if (!msg.id) return;
    const r = await getBridge()?.threads.forkFrom(msg.sessionId, msg.id);
    if (r?.id) {
      await refreshThreads();
      await selectSession(r.id);
      pushToast({ tone: "success", title: `已从此处分叉新对话：${r.title}` });
    }
  };

  const handleToIssue = async () => {
    const clean = joinedText.trim();
    if (!clean) return;
    const firstLine =
      clean
        .split(/\r?\n/)
        .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
        .find(Boolean) || "来自对话的任务单";
    const title = firstLine.length > 48 ? `${firstLine.slice(0, 47)}…` : firstLine;
    await getBridge()?.issues.create({
      title,
      description: clean.slice(0, 2000),
      priority: "medium",
      assigneeBotId: !isUser && msg.from && msg.from !== "user" ? msg.from : undefined,
      autoStart: false,
    });
    await refreshIssues();
    pushToast({ tone: "success", title: `已转为任务单：${title}`, detail: "可在任务看板（⌘B）中派工或建立依赖" });
  };

  const isErrorMsg = !isUser && !isSystem && !isInbound && /^\s*❌/.test(joinedText);

  return (
    <article
      id={domId}
      onMouseLeave={() => {
        if (confirmDelete) setConfirmDelete(false);
      }}
      className={`group/msg flex w-full flex-col ${isUser ? "items-end" : "items-start"}`}
    >
      {/* 清晰的角色身份、触发源角标与时间行 */}
      {!isUser && (
        <div className="mb-1.5 flex flex-wrap items-center gap-2 px-1 text-xs">
          {isInbound ? (
            <>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Webhook className="h-3 w-3" />
              </span>
              <span className="font-semibold text-[var(--fg-primary)]">外部 Webhook 入站</span>
              {msg.meta?.priority === "urgent" && (
                <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">紧急</span>
              )}
            </>
          ) : (
            <>
              <span
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white shadow-xs"
                style={{ backgroundColor: resolvedBot?.avatar?.color || "#4f46e5" }}
              >
                {(resolvedBot?.name || msg.from || "A").slice(0, 1)}
              </span>
              <span className="font-semibold text-[var(--fg-primary)]">{resolvedBot?.name || msg.from || "智能体"}</span>
              {resolvedBot?.role && (
                <span className="hidden truncate rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)] sm:inline-block">
                  {resolvedBot.role}
                </span>
              )}
            </>
          )}
          {msg.meta?.scheduled && (
            <button
              type="button"
              onClick={() => msg.meta?.runSessionId && void selectSession(String(msg.meta.runSessionId))}
              title={msg.meta?.runSessionId ? "点击查看本次定时运行记录" : `定时任务：${msg.meta.scheduled}`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:opacity-85"
            >
              <CalendarClock className="h-2.5 w-2.5" />
              <span>定时 · {msg.meta.scheduled}</span>
            </button>
          )}
          {msg.meta?.proactive && (
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/12 px-2 py-0.5 text-[10px] font-medium text-violet-600 dark:text-violet-400">
              <Sparkles className="h-2.5 w-2.5" />
              主动跟进
            </span>
          )}
          {msg.meta?.partial && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              生成中
            </span>
          )}
          {!msg.meta?.partial && msg.meta?.interrupted && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-2.5 w-2.5" />
              上次运行中断（已保留已完成进度，可一键从断点继续）
            </span>
          )}
          {timeLabel && <span className="font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">{timeLabel}</span>}
        </div>
      )}

      {/* 消息气泡主体 */}
      <div
        onClick={handleClick}
        className={`relative rounded-2xl text-sm transition-shadow ${searchRingClass} ${
          isUser
            ? "max-w-[82%] bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-600 px-4 py-2.5 text-white shadow-[0_1px_0_rgba(255,255,255,0.4)_inset,0_10px_28px_-6px_rgba(37,99,235,0.55)] ring-1 ring-sky-300/35"
            : isInbound
            ? "w-full max-w-[90%] border border-amber-400/40 bg-[var(--amber-soft)]/35 px-4 py-3 text-[var(--fg-primary)]"
            : isErrorMsg
            ? "w-full max-w-[94%] rounded-2xl border border-rose-400/45 bg-[var(--rose-soft)]/30 px-4 py-3 text-[var(--fg-primary)] sm:max-w-[90%]"
            : "craft-card ds-reading w-full max-w-[94%] px-4 py-3 text-[var(--fg-primary)] sm:max-w-[90%]"
        }`}
      >
        <MessageBlocksView
          blocks={blocks}
          sessionId={msg.sessionId}
          msgId={msg.id}
          isUser={isUser}
          isStreaming={Boolean(msg.meta?.partial)}
          isLongUserMsg={isLongUserMsg}
          userExpanded={userExpanded}
          onToggleUserExpanded={() => setUserExpanded((v) => !v)}
          onPreviewImage={onPreviewImage}
          highlightQuery={highlightQuery}
        />

        {/* 中断或调用失败的一键自愈操作条（断点续跑 / 原地干净重试，不重复堆叠用户气泡、不留报错污染上下文） */}
        {!isUser && !msg.meta?.partial && (msg.meta?.interrupted || isErrorMsg) && (onContinueBreakpoint || (prevUserText && onCleanRetry)) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
            <span className="text-[11px] text-[var(--fg-muted)]">
              {isErrorMsg ? "本轮调用遇到瞬态异常，可清理报错原地重试或从断点继续：" : "前序已落盘修改均已保留，可直接从断点接力完成："}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {onContinueBreakpoint && (
                <button
                  type="button"
                  onClick={() => onContinueBreakpoint(msg.sessionId, msg.id, isErrorMsg)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition-opacity hover:opacity-90"
                >
                  <span>▶ 从断点继续</span>
                </button>
              )}
              {prevUserText && onCleanRetry && (
                <button
                  type="button"
                  onClick={() => onCleanRetry(msg.sessionId, msg.id, prevUserMsgId, prevUserText)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <RotateCw className="h-3 w-3" />
                  <span>原地干净重试</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 行动收据（Action Receipt）：仅在存在文件改动或可预览产物时显示，避免与上方工具折叠条重复显示「N 步执行」 */}
        {!isUser && (cpBlocks.length > 0 || artifact) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--fg-muted)]">
            <div className="flex items-center gap-2 font-mono">
              <Receipt className="h-3.5 w-3.5" />
              {cpBlocks.length > 0 ? (
                <span>
                  {cpBlocks.length} 文件 <span className="text-emerald-500">+{addedSum}</span>{" "}
                  <span className="text-rose-500">-{removedSum}</span>
                </span>
              ) : (
                <span>产物已就绪</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {cpBlocks.length > 0 && (
                <button
                  type="button"
                  onClick={() => openStage("diffs")}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-elevated)] px-2 py-0.5 font-medium text-[var(--fg-primary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                >
                  <FileDiff className="h-3 w-3" />
                  审阅 Diff
                </button>
              )}
              {artifact && (
                <button
                  type="button"
                  onClick={() => setActiveArtifact(artifact)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)] hover:opacity-90"
                >
                  <Code2 className="h-3 w-3" />
                  右侧预览
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 底部操作条与轻量元数据（永不被裁切、键盘可达、支持安全二次确认删除） */}
      <div
        className={`mt-1 flex flex-wrap items-center gap-1 px-1 text-[11px] text-[var(--fg-muted)] transition-opacity duration-150 ${
          isLatest || confirmDelete
            ? "opacity-85 hover:opacity-100"
            : "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100"
        }`}
      >
        {isUser && timeLabel && (
          <span className="mr-1 font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">{timeLabel}</span>
        )}
        {joinedText.trim() && (
          <button
            type="button"
            onClick={() => void handleCopyMessage()}
            title="复制全文"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            {copiedMsg ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
            <span>{copiedMsg ? "已复制" : "复制"}</span>
          </button>
        )}
        {!isUser && joinedText.trim() && (
          <button
            type="button"
            onClick={() => {
              const playKey = `msg-${msg.sessionId}-${msg.id ?? msg.createdAt}`;
              void toggleSpeechPlayback(playKey, joinedText, setSpeechState).catch((err) => {
                pushToast({ tone: "error", title: "语音播报失败", detail: formatError(err) });
              });
            }}
            title={speechState === "playing" ? "停止语音朗读" : "语音朗读该条回复（本机原生/云端 TTS）"}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] ${
              speechState === "playing" ? "text-[var(--accent)]" : "hover:text-[var(--fg-primary)]"
            }`}
          >
            {speechState === "loading" ? (
              <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
            ) : speechState === "playing" ? (
              <Square className="h-3 w-3 fill-current text-[var(--accent)]" />
            ) : (
              <Volume2 className="h-3 w-3" />
            )}
            <span>{speechState === "loading" ? "合成…" : speechState === "playing" ? "停止" : "朗读"}</span>
          </button>
        )}
        {joinedText.trim() && onQuote && (
          <button
            type="button"
            onClick={() => onQuote(joinedText)}
            title="引用此内容到输入框"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <Quote className="h-3 w-3" />
            <span>引用</span>
          </button>
        )}
        {isUser && joinedText.trim() && onReusePrompt && (
          <button
            type="button"
            onClick={() => onReusePrompt(joinedText)}
            title="填充到输入框重新编辑发送"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
          >
            <CornerUpLeft className="h-3 w-3" />
            <span>编辑重发</span>
          </button>
        )}
        {msg.id && (
          <button
            type="button"
            onClick={() => void handleForkHere()}
            title="从此消息分叉一条新会话分支"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
          >
            <GitFork className="h-3 w-3" />
            <span>分叉</span>
          </button>
        )}
        {!isUser && joinedText.trim().length >= 40 && (
          <button
            type="button"
            onClick={() => {
              const raw = joinedText.trim();
              const heading = raw.match(/^#{1,4}\s+(.{1,48})/m)?.[1]?.trim();
              const firstLine = raw.split(/\r?\n/).find((l) => l.trim())?.replace(/^[#>*\-\s]+/, "").trim() ?? "";
              const title = heading || (firstLine.length > 32 ? `${firstLine.slice(0, 31)}…` : firstLine) || "Markdown 文档";
              setActiveArtifact({
                id: `msg-doc-${msg.id ?? msg.createdAt}`,
                title,
                language: "markdown",
                code: raw,
                source: "document",
              });
            }}
            title="将此回复作为 Markdown 文档在右侧画布打开（支持目录、分屏编辑、划词改写与导出）"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
          >
            <Code2 className="h-3 w-3" />
            <span>画布</span>
          </button>
        )}
        {!isUser && joinedText.trim() && (
          <button
            type="button"
            onClick={() => void handleToIssue()}
            title="将此回复直接沉淀为看板任务单"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-emerald-500"
          >
            <KanbanSquare className="h-3 w-3" />
            <span>转任务单</span>
          </button>
        )}
        {!isUser && prevUserText && (onCleanRetry || onRegenerate) && (
          <button
            type="button"
            onClick={() => {
              if (onCleanRetry) {
                onCleanRetry(msg.sessionId, msg.id, prevUserMsgId, prevUserText);
              } else {
                onRegenerate?.(prevUserText);
              }
            }}
            title="清理当前回复并按上一条指令原地重新生成（不重复堆叠用户消息）"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-elevated)] hover:text-amber-500"
          >
            <RotateCw className="h-3 w-3" />
            <span>重答</span>
          </button>
        )}
        {msg.id && onDeleteMessage && (
          <button
            type="button"
            onClick={() => {
              if (!confirmDelete) {
                setConfirmDelete(true);
                return;
              }
              setConfirmDelete(false);
              onDeleteMessage(msg.sessionId, msg.id!);
            }}
            title={confirmDelete ? "再次点击确认删除该条消息" : "删除该条消息"}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors ${
              confirmDelete
                ? "bg-rose-600 text-white"
                : "hover:bg-rose-500/10 hover:text-rose-500"
            }`}
          >
            <Trash2 className="h-3 w-3" />
            <span>{confirmDelete ? "确认删除?" : "删除"}</span>
          </button>
        )}
        {metaSummary && (
          <span className="ml-1 inline-flex items-center gap-1 font-mono text-[10px] text-[var(--fg-muted)]/80 tabular-nums">
            <Clock className="h-2.5 w-2.5 opacity-70" />
            {metaSummary}
          </span>
        )}
      </div>

      {/* 最新回复的智能追问 / 软方案芯片（点击直接发出） */}
      {suggestions.length > 0 && onSelectSuggestion && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 px-1">
          {suggestions.map((sug, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSelectSuggestion(sug)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)]/80 px-3 py-1 text-xs text-[var(--fg-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
            >
              <Sparkles className="h-3 w-3 shrink-0 text-[var(--accent)]" />
              <span className="max-w-72 truncate">{sug}</span>
            </button>
          ))}
        </div>
      )}
    </article>
  );
});
