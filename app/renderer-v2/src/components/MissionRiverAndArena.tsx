import React, { useMemo, useState } from "react";
import { GitBranch, Play, Sparkles, Trophy, Loader2, ArrowRight, CheckCircle2, Clock } from "lucide-react";
import { useAppStore, type IssueCardItem } from "../store/appStore";
import { BotEmblem } from "./BotEmblem";
import { getBridge } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

interface MissionRiverViewProps {
  issues: IssueCardItem[];
  onSelectIssue: (issue: IssueCardItem) => void;
}

const STAGE_COLS: Array<{ id: string; title: string; color: string; match: (s: string) => boolean }> = [
  { id: "intake", title: "需求输入 / 待办", color: "#64748b", match: (s) => s === "todo" || s === "backlog" || s === "blocked" },
  { id: "exec", title: "并行 Worktree 执行", color: "#3b82f6", match: (s) => s === "in_progress" },
  { id: "review", title: "Review Gate 验收", color: "#f59e0b", match: (s) => s === "in_review" },
  { id: "shipped", title: "已合并交付", color: "#10b981", match: (s) => s === "done" },
];

/** 视图 ③：使命河流（Live Mission River）——从左到右可视化需求流入、并行泳道与交付能量流 */
export function MissionRiverView({ issues, onSelectIssue }: MissionRiverViewProps) {
  const bots = useAppStore((s) => s.bots);
  const liveRuns = useAppStore((s) => s.liveIssueRuns);
  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const total = Math.max(1, issues.length);
  const doneCnt = issues.filter((i) => i.status === "done").length;
  const pct = Math.round((doneCnt / total) * 100);

  return (
    <div className="holo-dot-grid flex-1 overflow-auto p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* 使命吞吐遥测光纤条 */}
        <div className="craft-card specular-card relative overflow-hidden rounded-3xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--fg-primary)]">全队使命能量流 · 吞吐监测</div>
              <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">需求自动沿 Worktree 执行泳道流向 Review Gate 验收，通过后自动唤醒下游依赖</div>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-lg font-bold text-emerald-400 tabular-nums">{pct}%</span>
              <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--fg-secondary)]">
                已交付 {doneCnt} / {issues.length}
              </span>
            </div>
          </div>
          <svg viewBox="0 0 1000 32" className="mt-3 h-7 w-full" preserveAspectRatio="none">
            <defs>
              <linearGradient id="riverFlowGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#94a3b8" />
                <stop offset="38%" stopColor="#38bdf8" />
                <stop offset="70%" stopColor="#fbbf24" />
                <stop offset="100%" stopColor="#34d399" />
              </linearGradient>
            </defs>
            <path d="M 10 16 L 990 16" stroke="rgba(186,214,255,0.16)" strokeWidth="4" strokeLinecap="round" />
            <path d="M 10 16 L 990 16" stroke="url(#riverFlowGrad)" strokeWidth="2.5" strokeDasharray="10 8" className="dash-flow" strokeLinecap="round" />
            {[125, 375, 625, 875].map((cx, i) => (
              <circle key={cx} cx={cx} cy={16} r={5} fill={STAGE_COLS[i]!.color} stroke="#0e1422" strokeWidth="2" />
            ))}
          </svg>
        </div>

        {/* 河流阶段头部流光条 */}
        <div className="grid grid-cols-4 gap-4">
          {STAGE_COLS.map((col, idx) => {
            const count = issues.filter((i) => col.match(i.status)).length;
            return (
              <div key={col.id} className="relative flex items-center gap-2">
                <div className="glass-panel flex flex-1 items-center justify-between rounded-2xl border border-[var(--border-subtle)] px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: col.color }} />
                    <span className="text-xs font-semibold text-[var(--fg-primary)]">{col.title}</span>
                  </div>
                  <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--fg-primary)]">
                    {count}
                  </span>
                </div>
                {idx < STAGE_COLS.length - 1 && (
                  <ArrowRight className="h-4 w-4 shrink-0 text-[var(--fg-muted)]/60" />
                )}
              </div>
            );
          })}
        </div>

        {/* 河流能量泳道 */}
        <div className="relative grid grid-cols-4 gap-4">
          {STAGE_COLS.map((col) => {
            const colIssues = issues.filter((i) => col.match(i.status));
            return (
              <div
                key={col.id}
                className="min-h-[380px] space-y-2.5 rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/65 p-3 backdrop-blur-md"
              >
                {colIssues.length === 0 ? (
                  <div className="flex h-32 items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] text-[11px] text-[var(--fg-muted)]">
                    水流空置
                  </div>
                ) : (
                  colIssues.map((iss) => {
                    const assignee = iss.assigneeBotId ? botById.get(iss.assigneeBotId) : undefined;
                    const run = liveRuns[iss.id];
                    return (
                      <button
                        key={iss.id}
                        type="button"
                        onClick={() => onSelectIssue(iss)}
                        className={`specular-card w-full cursor-pointer rounded-2xl p-3 text-left transition-all hover:-translate-y-0.5 ${
                          run ? "running-bar border-blue-500/45" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] text-[var(--fg-muted)]">{iss.id}</span>
                          {iss.worktreeBranch && (
                            <span className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--accent)]">
                              <GitBranch className="h-2.5 w-2.5 shrink-0" />
                              {iss.worktreeBranch}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 line-clamp-2 text-xs font-semibold text-[var(--fg-primary)]">{iss.title}</div>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          {assignee ? (
                            <div className="flex min-w-0 items-center gap-1.5">
                              <BotEmblem bot={assignee} size="xs" pulse={run ? "working" : "idle"} showCrown={false} />
                              <span className="truncate text-[11px] text-[var(--fg-secondary)]">{assignee.name}</span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[var(--fg-muted)]">未指派</span>
                          )}
                          {run?.currentTool && (
                            <span className="truncate rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-600 dark:text-emerald-400">
                              {run.currentTool}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface ArenaRunCard {
  botId: string;
  botName: string;
  modelLabel: string;
  status: "running" | "done" | "error";
  elapsedMs: number;
  output: string;
  sessionId?: string;
}

/** 视图 ④：多模型影子 A/B 竞技场（Shadow Eval Arena）——同题并行盲测多个 Bot/模型并一键采纳赢家 */
export function ShadowArenaView() {
  const bots = useAppStore((s) => s.bots);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const pushToast = useAppStore((s) => s.pushToast);

  const [prompt, setPrompt] = useState("");
  const [pickedIds, setPickedIds] = useState<string[]>(() => bots.slice(0, Math.min(3, bots.length)).map((b) => b.id));
  const [runs, setRuns] = useState<ArenaRunCard[]>([]);
  const [running, setRunning] = useState(false);

  const toggleBot = (id: string) => {
    setPickedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : [...prev.slice(1), id],
    );
  };

  const launchArena = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = prompt.trim();
    const api = getBridge();
    if (!q || pickedIds.length < 2 || !api || running) return;

    setRunning(true);
    playSound("dispatch", soundEnabled);

    const targets = pickedIds
      .map((id) => bots.find((b) => b.id === id))
      .filter((b): b is NonNullable<typeof b> => !!b);

    setRuns(
      targets.map((b) => ({
        botId: b.id,
        botName: b.name,
        modelLabel: b.model || "默认模型",
        status: "running",
        elapsedMs: 0,
        output: "",
      })),
    );

    await Promise.all(
      targets.map(async (b) => {
        const t0 = Date.now();
        try {
          const sid = `arena-${b.id}-${Date.now()}`;
          const res = (await api.chat.send(b.id, q, sid)) as any;
          const text = typeof res === "string" ? res : String(res?.text || res?.reply || res?.output || JSON.stringify(res));
          setRuns((prev) =>
            prev.map((r) =>
              r.botId === b.id
                ? { ...r, status: "done", elapsedMs: Date.now() - t0, output: text, sessionId: res?.sessionId || sid }
                : r,
            ),
          );
        } catch (err) {
          setRuns((prev) =>
            prev.map((r) =>
              r.botId === b.id
                ? {
                    ...r,
                    status: "error",
                    elapsedMs: Date.now() - t0,
                    output: err instanceof Error ? err.message : String(err),
                  }
                : r,
            ),
          );
        }
      }),
    );

    playSound("chime", soundEnabled);
    setRunning(false);
  };

  return (
    <div className="holo-dot-grid flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* 竞技场发令台 */}
        <form onSubmit={(e) => void launchArena(e)} className="specular-card rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                <Trophy className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">多模型影子 A/B 竞技场</h2>
                <p className="text-[11px] text-[var(--fg-muted)]">同一道难题同时派发给 2–3 位智能体/模型并行盲测，并排对比耗时与质量</p>
              </div>
            </div>
            <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--fg-muted)]">
              已选 {pickedIds.length} / 3 参赛者
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {bots.map((b) => {
              const on = pickedIds.includes(b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => toggleBot(b.id)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs transition-all ${
                    on
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <BotEmblem bot={b} size="xs" showCrown={false} />
                  <span className="font-medium">{b.name}</span>
                  <span className="font-mono text-[10px] text-[var(--fg-muted)]">{b.model || "默认"}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex gap-2">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="输入要并行盲测的架构设计、算法实现或深度研究命题…"
              className="min-w-0 flex-1 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-4 py-2.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={!prompt.trim() || pickedIds.length < 2 || running}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-2xl bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:opacity-90 disabled:opacity-45"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              启动并行盲测
            </button>
          </div>
        </form>

        {/* 并排对比记分板 */}
        {runs.length > 0 && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {runs.map((r) => {
              const bot = bots.find((b) => b.id === r.botId);
              return (
                <div key={r.botId} className="specular-card flex flex-col rounded-3xl p-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {bot && <BotEmblem bot={bot} size="sm" pulse={r.status === "running" ? "working" : "idle"} />}
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{r.botName}</div>
                        <div className="truncate font-mono text-[10px] text-[var(--fg-muted)]">{r.modelLabel}</div>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                      {r.status === "running" ? (
                        <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                      ) : (
                        <Clock className="h-3 w-3 text-emerald-500" />
                      )}
                      {r.status === "running" ? "测算中…" : `${(r.elapsedMs / 1000).toFixed(1)}s`}
                    </span>
                  </div>

                  <div className="mt-3 min-h-[220px] max-h-[380px] flex-1 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-[var(--bg-canvas)] p-3 text-xs leading-relaxed text-[var(--fg-primary)]">
                    {r.status === "running" ? (
                      <div className="space-y-2 pt-2">
                        <div className="h-3 w-4/5 rounded skeleton-shimmer" />
                        <div className="h-3 w-full rounded skeleton-shimmer" />
                        <div className="h-3 w-3/5 rounded skeleton-shimmer" />
                      </div>
                    ) : (
                      r.output || "（无正文输出）"
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between pt-1">
                    <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {r.output.length} 字符
                    </span>
                    <button
                      type="button"
                      disabled={r.status !== "done"}
                      onClick={async () => {
                        playSound("approve", soundEnabled);
                        await selectBot(r.botId);
                        if (r.sessionId) await selectSession(r.sessionId);
                        pushToast({ tone: "success", title: `已采纳「${r.botName}」的胜出方案并切入会话` });
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      采纳此方案
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {runs.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--border-strong)] py-16 text-center">
            <Sparkles className="h-7 w-7 text-[var(--accent)]" />
            <p className="mt-2 text-xs font-medium text-[var(--fg-primary)]">选好 2–3 位参赛 Bot 并输入命题，立即开启 A/B 竞技盲测</p>
          </div>
        )}
      </div>
    </div>
  );
}
