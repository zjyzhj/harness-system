import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Inbox,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  ArrowUpRight,
  KanbanSquare,
  Sparkles,
  Check,
  RefreshCw,
  AlertTriangle,
  FileDiff,
  GitBranch,
  MessageSquare,
  Clock,
  Send,
  Zap,
  Layers,
} from "lucide-react";
import { useAppStore, type IssueCardItem } from "../store/appStore";
import { getBridge } from "../lib/bridge";
import { BotEmblem } from "./BotEmblem";
import { playSound } from "../lib/soundscape";

type TriageTab = "needs" | "info" | "done";

interface UnifiedTriageItem {
  key: string;
  tab: TriageTab;
  kind: "consent" | "inbox-need" | "review-issue" | "chief-fault" | "info" | "done";
  botId?: string;
  sessionId?: string;
  issueId?: string;
  issue?: IssueCardItem;
  consentId?: string;
  inboxId?: string;
  msgId?: number;
  choiceId?: string;
  options?: string[];
  title: string;
  subtitle: string;
  requirement?: string;
  deliveryReport?: string;
  body: string;
  at: number;
  urgent?: boolean;
}

interface NetDiffItem {
  path: string;
  added: number;
  removed: number;
  editCount: number;
}

function cleanDeliveryText(raw: string): string {
  return String(raw || "")
    .replace(/\[([^\]]+)\]\(app:bot\/[^)]+\)/g, "@$1")
    .replace(/\[([^\]]+)\]\(app:file:\/\/[^)]+\)/g, "`$1`")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
    .replace(/^#{1,4}\s+/gm, "▸ ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .trim();
}

function formatRelTime(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return "刚刚";
  if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}

export function InboxTriageView() {
  const isInboxActive = useAppStore((s) => s.space === "inbox");
  const bots = useAppStore((s) => s.bots);
  const consents = useAppStore((s) => s.consents);
  const inbox = useAppStore((s) => s.inbox);
  const issues = useAppStore((s) => s.issues);
  const liveIssueRuns = useAppStore((s) => s.liveIssueRuns);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const refreshInbox = useAppStore((s) => s.refreshInbox);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const openStage = useAppStore((s) => s.openStage);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<TriageTab>("needs");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [chiefFaults, setChiefFaults] = useState<Array<{ id: string; botId: string; sessionId?: string; summary: string; at: number }>>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fileDiffs, setFileDiffs] = useState<NetDiffItem[]>([]);
  const [wtSummary, setWtSummary] = useState<string>("");

  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const lastLoadedAtRef = useRef(0);

  const loadAll = useCallback(async () => {
    lastLoadedAtRef.current = Date.now();
    setRefreshing(true);
    try {
      await Promise.all([refreshInbox(), refreshIssues()]);
      const api = getBridge();
      const chiefs = bots.filter((b) => b.chiefOfStaff || b.isMaster);
      if (api?.chief?.faults && chiefs.length > 0) {
        const res = await Promise.all(chiefs.slice(0, 4).map((c) => api.chief.faults(c.id).catch(() => null)));
        const flat: Array<{ id: string; botId: string; sessionId?: string; summary: string; at: number }> = [];
        const seenSessions = new Set<string>();
        for (const payload of res) {
          const list = Array.isArray(payload)
            ? payload
            : Array.isArray((payload as any)?.faults)
              ? (payload as any).faults
              : [];
          for (const f of list as any[]) {
            if (!f) continue;
            const dedupKey = String(f.sessionId || f.id || "");
            if (dedupKey && seenSessions.has(dedupKey)) continue;
            if (dedupKey) seenSessions.add(dedupKey);
            flat.push({
              id: String(f.id || f.sessionId || Math.random()),
              botId: String(f.botId || ""),
              sessionId: f.sessionId ? String(f.sessionId) : undefined,
              summary: String(f.summary || f.reason || f.title || "部门运行异常"),
              at: Number(f.at || Date.now()),
            });
          }
        }
        setChiefFaults(flat);
      }
    } finally {
      setRefreshing(false);
    }
  }, [bots, refreshInbox, refreshIssues]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!isInboxActive) return;
    if (Date.now() - lastLoadedAtRef.current > 8_000) {
      void loadAll();
    }
  }, [isInboxActive, loadAll]);

  const items = useMemo<UnifiedTriageItem[]>(() => {
    const out: UnifiedTriageItem[] = [];

    for (const c of consents) {
      out.push({
        key: `consent-${c.id}`,
        tab: "needs",
        kind: "consent",
        botId: c.botId,
        sessionId: c.sessionId,
        consentId: c.id,
        title: `高危权限审批 · ${c.cap}`,
        subtitle: botById.get(c.botId)?.name || "智能体",
        body: c.description || "请求执行受保护的本机操作，请核对后放行或拒绝。",
        at: Date.now(),
        urgent: true,
      });
    }

    for (const n of (inbox.needs as any[]).filter((x) => x.kind !== "consent")) {
      out.push({
        key: `need-${n.id}`,
        tab: "needs",
        kind: "inbox-need",
        botId: n.botId,
        sessionId: n.sessionId,
        inboxId: n.id,
        msgId: typeof n.msgId === "number" ? n.msgId : undefined,
        choiceId: n.choiceId ? String(n.choiceId) : undefined,
        options: Array.isArray(n.options) ? n.options.map(String) : undefined,
        title: n.title || n.summary || "待确认决策",
        subtitle: n.botName || botById.get(n.botId)?.name || "会话请求",
        body: n.preview || n.detail || "智能体正在等待你的选择或人工接管。",
        at: Number(n.at || Date.now()),
        urgent: true,
      });
    }

    // 正在由 AI 独立审阅官后台自动核验中（liveIssueRuns 活跃）的任务绝不混入人工待拍板收件箱
    for (const iss of issues.filter((i) => i.status === "in_review" && !liveIssueRuns[i.id])) {
      const runLogs = (iss.comments ?? []).filter((c) => c.kind === "run_log" || c.kind === "comment");
      const latestLog = runLogs[runLogs.length - 1];
      out.push({
        key: `issue-${iss.id}`,
        tab: "needs",
        kind: "review-issue",
        botId: iss.assigneeBotId,
        sessionId: iss.sessionId,
        issueId: iss.id,
        issue: iss,
        title: `待验收交付 · ${iss.id} ${iss.title}`,
        subtitle: iss.worktreeBranch ? `Git Worktree · ${iss.worktreeBranch}` : `任务看板 Review Gate · 负责人 @${botById.get(iss.assigneeBotId || "")?.name || "智能体"}`,
        requirement: iss.description || "",
        deliveryReport: latestLog?.body || "",
        body: latestLog?.body || iss.description || "智能体已完成本轮执行并流转至待审阅，请核对改动与交付说明后拍板。",
        at: iss.updatedAt || iss.createdAt,
        urgent: iss.priority === "urgent" || iss.priority === "high",
      });
    }

    for (const f of chiefFaults) {
      out.push({
        key: `fault-${f.id}`,
        tab: "needs",
        kind: "chief-fault",
        botId: f.botId,
        sessionId: f.sessionId,
        title: `部门主管异常告警`,
        subtitle: botById.get(f.botId)?.name || "部门成员",
        body: f.summary,
        at: f.at,
        urgent: true,
      });
    }

    for (const info of inbox.info as any[]) {
      out.push({
        key: `info-${info.id}`,
        tab: "info",
        kind: "info",
        botId: info.botId,
        sessionId: info.sessionId,
        inboxId: info.id,
        title: info.title || "阶段汇报与简报",
        subtitle: botById.get(info.botId)?.name || "例行任务",
        body: info.preview || info.detail || "",
        at: Number(info.at || Date.now()),
      });
    }

    for (const d of inbox.done as any[]) {
      out.push({
        key: `done-${d.id}`,
        tab: "done",
        kind: "done",
        botId: d.botId,
        sessionId: d.sessionId,
        inboxId: d.id,
        title: d.title || "已处理事项",
        subtitle: botById.get(d.botId)?.name || "历史归档",
        body: d.preview || d.detail || "",
        at: Number(d.doneAt || d.at || Date.now()),
      });
    }

    return out.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || b.at - a.at);
  }, [consents, inbox, issues, chiefFaults, botById]);

  const visible = useMemo(() => items.filter((i) => i.tab === tab), [items, tab]);
  const safeIdx = Math.min(selectedIdx, Math.max(0, visible.length - 1));
  const current = visible[safeIdx] || null;

  // 为当前选中的验收项实时拉取改动文件清单与 Worktree Diff
  useEffect(() => {
    setReviewNote("");
    setFileDiffs([]);
    setWtSummary("");
    if (!current) return;
    let cancelled = false;
    const api = getBridge();
    if (!api) return;
    void (async () => {
      if (current.sessionId && api.checkpoints?.netBySession) {
        const nets = await api.checkpoints.netBySession(current.sessionId).catch(() => []);
        if (!cancelled && Array.isArray(nets)) {
          setFileDiffs(
            nets.map((n) => ({
              path: n.path,
              added: n.added || 0,
              removed: n.removed || 0,
              editCount: n.editCount || 1,
            })),
          );
        }
      }
      if (current.issueId && current.issue?.worktreePath && api.issues?.worktreeDiff) {
        const wt = (await api.issues.worktreeDiff(current.issueId).catch(() => null)) as any;
        const text = wt?.summary || wt?.stat;
        if (!cancelled && text) {
          setWtSummary(String(text).trim().slice(0, 600));
        }
      }
    })();
    return () => { cancelled = true; };
  }, [current?.key]);

  const handleAnswerChoice = useCallback(
    async (item: UnifiedTriageItem, option: string) => {
      if (!item.sessionId || item.msgId == null || !item.choiceId) return;
      setSubmitting(true);
      try {
        const api = getBridge();
        await api?.messages?.answer?.(item.sessionId, item.msgId, item.choiceId, option);
        // 真正唤醒挂起的智能体或群聊继续执行，而不是只落盘答案
        if (item.sessionId.startsWith("group-")) {
          const g = useAppStore.getState().groups.find(
            (x) => item.sessionId === `group-${x.id}` || item.sessionId!.startsWith(`group-${x.id}-`),
          );
          if (g) void api?.groups?.chat?.(g.id, option, item.sessionId);
        } else if (item.botId) {
          void api?.chat?.sendStream?.(item.botId, option, item.sessionId);
        }
        await refreshInbox();
        playSound("approve", soundEnabled);
        pushToast({ tone: "success", title: `已回复选项「${option}」并继续执行` });
      } finally {
        setSubmitting(false);
      }
    },
    [refreshInbox, soundEnabled, pushToast],
  );

  const handleApprove = useCallback(
    async (item: UnifiedTriageItem) => {
      if (submitting) return;
      setSubmitting(true);
      try {
        if (item.kind === "consent" && item.consentId) {
          await respondConsent(item.consentId, "allow-once");
          playSound("approve", soundEnabled);
          return;
        }
        if (item.kind === "review-issue" && item.issueId) {
          // 走真实审阅状态机 issues.review：写验收记录 + 自动唤醒下游依赖任务！
          const note = reviewNote.trim() || undefined;
          await getBridge()?.issues?.review?.(item.issueId, "approve", note);
          await refreshIssues();
          setReviewNote("");
          playSound("chime", soundEnabled);
          pushToast({ tone: "success", title: `${item.issueId} 验收通过`, detail: "已记录验收结论并自动检查唤醒下游依赖" });
          return;
        }
        if (item.inboxId) {
          await getBridge()?.inbox?.markDone?.(item.inboxId);
          await refreshInbox();
          playSound("tick", soundEnabled);
          pushToast({ tone: "info", title: "已归档该事项" });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [submitting, respondConsent, reviewNote, refreshIssues, refreshInbox, soundEnabled, pushToast],
  );

  const handleDeny = useCallback(
    async (item: UnifiedTriageItem) => {
      if (submitting) return;
      setSubmitting(true);
      try {
        if (item.kind === "consent" && item.consentId) {
          await respondConsent(item.consentId, "deny");
          playSound("tick", soundEnabled);
          return;
        }
        if (item.kind === "review-issue" && item.issueId) {
          // 走真实打回状态机 issues.review("request_changes")：自动带批注重新派工返工！
          const note = reviewNote.trim() || "请按验收标准补充完整实现与回归验证";
          await getBridge()?.issues?.review?.(item.issueId, "request_changes", note);
          await refreshIssues();
          setReviewNote("");
          playSound("dispatch", soundEnabled);
          pushToast({ tone: "info", title: `${item.issueId} 已打回并自动派工返工`, detail: note.slice(0, 80) });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [submitting, respondConsent, reviewNote, refreshIssues, soundEnabled, pushToast],
  );

  const handleOpenContext = useCallback(
    async (item: UnifiedTriageItem, openDiff = false) => {
      playSound("tick", soundEnabled);
      if (item.sessionId) {
        if (item.botId) await selectBot(item.botId);
        setSpace("chat");
        await selectSession(item.sessionId);
        if (openDiff) openStage("diffs");
        return;
      }
      if (item.kind === "review-issue") {
        setSpace("board");
        return;
      }
      if (item.botId) {
        await selectBot(item.botId);
      }
    },
    [setSpace, selectSession, selectBot, openStage, soundEnabled],
  );

  useEffect(() => {
    if (!isInboxActive) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const k = e.key.toLowerCase();
      if (k === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(Math.max(0, visible.length - 1), i + 1));
      } else if (k === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (k === "a" && current && current.tab === "needs") {
        e.preventDefault();
        void handleApprove(current);
      } else if (k === "d" && current && (current.kind === "consent" || current.kind === "review-issue")) {
        e.preventDefault();
        void handleDeny(current);
      } else if (k === "e" && current?.inboxId) {
        e.preventDefault();
        void getBridge()?.inbox?.markDone?.(current.inboxId).then(() => refreshInbox());
      } else if (e.key === "Enter" && current) {
        e.preventDefault();
        void handleOpenContext(current);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isInboxActive, visible.length, current, handleApprove, handleDeny, handleOpenContext, refreshInbox]);

  const needsCount = items.filter((i) => i.tab === "needs").length;
  const infoCount = items.filter((i) => i.tab === "info").length;
  const doneCount = items.filter((i) => i.tab === "done").length;
  const reviewCount = items.filter((i) => i.kind === "review-issue").length;
  const consentCount = items.filter((i) => i.kind === "consent").length;

  return (
    <main className="holo-dot-grid flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* 顶部指挥审批台 Header */}
      <header className="glass-panel flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-6 titlebar-drag">
        <div className="flex items-center gap-3 titlebar-no-drag">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
            <Inbox className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-[var(--fg-primary)]">指挥审批台 · 统一收件箱</h1>
              {needsCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-400 ring-1 ring-amber-400/35">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
                  {needsCount} 项待拍板
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--fg-muted)]">
              汇聚全队高危权限审批、看板交付验收（含改动 Diff 与打回返工）、决策点名与例行简报
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 titlebar-no-drag">
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
            {([
              { id: "needs", label: "待拍板", count: needsCount },
              { id: "info", label: "动态简报", count: infoCount },
              { id: "done", label: "已归档", count: doneCount },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setSelectedIdx(0);
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-all ${
                  tab === t.id
                    ? "btn-apex-primary"
                    : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <span>{t.label}</span>
                {t.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 font-mono text-[10px] ${
                      tab === t.id ? "bg-black/25 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-primary)]"
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            aria-label="刷新收件箱"
            className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 p-2 text-[var(--fg-secondary)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* 双栏指挥分拣台 */}
      <div className="flex min-h-0 flex-1">
        {/* 左栏：审批流队列 + 四格遥测 */}
        <section className="flex w-[360px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 backdrop-blur-md">
          {/* 迷你遥测条 */}
          <div className="grid grid-cols-3 gap-1.5 border-b border-[var(--border-subtle)] p-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2.5 py-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <div className="font-mono text-sm font-bold text-amber-400 tabular-nums">{reviewCount}</div>
              <div className="text-[10px] text-[var(--fg-muted)]">交付待验收</div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2.5 py-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <div className="font-mono text-sm font-bold text-rose-400 tabular-nums">{consentCount}</div>
              <div className="text-[10px] text-[var(--fg-muted)]">高危权限</div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2.5 py-2 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <div className="font-mono text-sm font-bold text-sky-400 tabular-nums">{infoCount}</div>
              <div className="text-[10px] text-[var(--fg-muted)]">团队简报</div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {visible.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-400/30">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <p className="mt-3 text-sm font-semibold text-[var(--fg-primary)]">全部清空，零阻塞项</p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--fg-muted)]">
                  当智能体触发高危权限、完成看板任务交付或提交例行简报时，会实时汇聚到此。
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {visible.map((item, idx) => {
                  const active = idx === safeIdx;
                  const bot = item.botId ? botById.get(item.botId) : undefined;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className={`relative flex w-full cursor-pointer items-start gap-3 overflow-hidden rounded-2xl border p-3 text-left transition-all ${
                        active
                          ? "border-sky-400/55 bg-gradient-to-r from-sky-500/18 via-[var(--bg-elevated)] to-[var(--bg-elevated)] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_24px_-8px_rgba(56,189,248,0.35)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/65 hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/65"
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[var(--holo-cyan)] shadow-[0_0_10px_var(--holo-cyan)]" />
                      )}
                      {bot ? (
                        <BotEmblem bot={bot} size="sm" pulse={item.urgent ? "waiting" : "idle"} showCrown={false} />
                      ) : (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-400/30">
                          {item.kind === "review-issue" ? <KanbanSquare className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">{item.title}</span>
                          <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">{formatRelTime(item.at)}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{item.subtitle}</div>
                        <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]">{cleanDeliveryText(item.body)}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 右栏：全幅交付卷宗与极速拍板工作台 */}
        <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5">
          {!current ? (
            <div className="m-auto max-w-md text-center">
              <div className="craft-card specular-card rounded-3xl p-8">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
                  <Inbox className="h-6 w-6" />
                </div>
                <p className="mt-4 text-sm font-semibold text-[var(--fg-primary)]">选择左侧事项查看完整交付卷宗并拍板</p>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                  纯键盘极速流：J / K 切换事项 · A 验收通过 / 允许 · D 打回返工 / 拒绝 · Enter 直达原执行会话
                </p>
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
              {/* 主卷宗卡 */}
              <div className="craft-card specular-card rounded-3xl p-5">
                {/* 头部身份与直达按钮 */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3.5">
                  <div className="flex items-center gap-3.5">
                    {current.botId && botById.get(current.botId) ? (
                      <BotEmblem bot={botById.get(current.botId)!} size="md" pulse={current.urgent ? "waiting" : "idle"} />
                    ) : (
                      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-400/30">
                        {current.kind === "chief-fault" ? <AlertTriangle className="h-5 w-5" /> : <ShieldAlert className="h-5 w-5" />}
                      </span>
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-[var(--fg-primary)]">{current.title}</h2>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                            current.kind === "consent"
                              ? "bg-rose-500/15 text-rose-400 ring-1 ring-rose-400/35"
                              : current.kind === "review-issue"
                                ? "bg-amber-500/15 text-amber-400 ring-1 ring-amber-400/35"
                                : "bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/35"
                          }`}
                        >
                          {current.kind === "consent"
                            ? "高危权限门禁"
                            : current.kind === "review-issue"
                              ? "Review Gate 待验收"
                              : current.kind === "inbox-need"
                                ? "等待人工选择"
                                : "团队简报"}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--fg-muted)]">
                        <span>{current.subtitle}</span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          <Clock className="h-3 w-3" />
                          {formatRelTime(current.at)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {current.kind === "review-issue" && (
                      <button
                        type="button"
                        onClick={() => setSpace("board")}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] transition-all hover:border-[var(--border-strong)]"
                      >
                        <KanbanSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                        看板详情
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleOpenContext(current, fileDiffs.length > 0)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] transition-all hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {fileDiffs.length > 0 ? "打开会话与 Diff" : "进入执行会话"}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 交付内容双分区：原始要求 + 智能体真实交付报告 */}
                <div className="mt-3.5 space-y-3">
                  {current.kind === "review-issue" && current.requirement && (
                    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45 px-3.5 py-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--fg-muted)]">
                        <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
                        原始任务要求
                      </div>
                      <div className="text-xs leading-relaxed text-[var(--fg-secondary)]">{current.requirement}</div>
                    </div>
                  )}

                  <div className="rounded-2xl border border-[var(--border-strong)]/65 bg-[var(--bg-canvas)]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-primary)]">
                        <Zap className="h-3.5 w-3.5 text-emerald-400" />
                        {current.kind === "review-issue"
                          ? current.deliveryReport
                            ? "智能体交付汇报（最新执行摘要）"
                            : "交付说明"
                          : "待决策上下文"}
                      </span>
                      {current.issue?.comments && current.issue.comments.length > 0 && (
                        <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                          共 {current.issue.comments.length} 条执行记录
                        </span>
                      )}
                    </div>
                    <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--fg-primary)]">
                      {cleanDeliveryText(current.body)}
                    </div>
                  </div>

                  {/* 实测改动文件与 Diff 摘要区 */}
                  {(fileDiffs.length > 0 || wtSummary) && (
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/8 p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                          <FileDiff className="h-4 w-4" />
                          涉及文件改动（{fileDiffs.length} 个文件）
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleOpenContext(current, true)}
                          className="cursor-pointer rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                        >
                          在右侧舞台逐行审阅 Diff →
                        </button>
                      </div>
                      {fileDiffs.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {fileDiffs.map((f) => (
                            <span
                              key={f.path}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 px-2.5 py-1 font-mono text-[11px] text-[var(--fg-primary)]"
                            >
                              <span className="max-w-56 truncate">{f.path.split("/").pop()}</span>
                              <span className="text-emerald-400">+{f.added}</span>
                              <span className="text-rose-400">-{f.removed}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {wtSummary && (
                        <pre className="max-h-28 overflow-auto rounded-xl bg-[var(--bg-canvas)]/90 p-2.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                          <GitBranch className="mr-1 inline h-3 w-3 text-emerald-400" />
                          {wtSummary}
                        </pre>
                      )}
                    </div>
                  )}

                  {/* 若为待答选择题，直接渲染一键选项按钮！ */}
                  {current.kind === "inbox-need" && current.options && current.options.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-[var(--fg-secondary)]">直接点击以下选项回复智能体：</div>
                      <div className="flex flex-wrap gap-2">
                        {current.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleAnswerChoice(current, opt)}
                            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Review Gate 审批批注框（打回返工时自动把你的批注发给智能体返工！） */}
                  {current.tab === "needs" && current.kind === "review-issue" && (
                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-medium text-[var(--fg-secondary)]">
                        验收批注 / 返工修改意见（选填；点击「打回返工」将自动带此批注唤醒智能体修改）
                      </label>
                      <textarea
                        rows={2}
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="例如：补充边界单测 / 样式边距再收紧 4px / 通过，合入主干..."
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
                      />
                    </div>
                  )}
                </div>

                {/* 底部高亮拍板主操作区 */}
                {current.tab === "needs" && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--fg-muted)]">
                      <span><kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--fg-secondary)]">J/K</kbd> 切换</span>
                      <span><kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--fg-secondary)]">A</kbd> 通过</span>
                      <span><kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--fg-secondary)]">D</kbd> 打回</span>
                      <span><kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--fg-secondary)]">Enter</kbd> 原会话</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {(current.kind === "consent" || current.kind === "review-issue") && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleDeny(current)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-400/55 bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition-all hover:bg-rose-500/30 disabled:opacity-45"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          {current.kind === "consent" ? "拒绝执行" : "打回返工（自动重跑）"}
                          <kbd className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">D</kbd>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleApprove(current)}
                        className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-45"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {current.kind === "consent"
                          ? "允许本次操作"
                          : current.kind === "review-issue"
                            ? "验收通过并唤醒下游"
                            : "标记已处理"}
                        <kbd className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">A</kbd>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
