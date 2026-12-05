import React, { useEffect, useState } from "react";
import {
  Radar,
  ShieldAlert,
  CheckCircle2,
  ArrowUpRight,
  Sparkles,
  Code2,
  Newspaper,
  Globe,
  Undo2,
  Redo2,
  FolderOpen,
  ExternalLink,
  Activity,
  FileDiff,
  Clock,
  BookOpen,
  Command,
  Zap,
  Loader2,
} from "lucide-react";
import { useAppStore, type CheckpointItem } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { ActivitySparkline, BoardDistributionBar, DualTelemetryChart, ModelUsageBars, type DailyTelemetryPoint } from "./Visualizations";

interface SquadPreset {
  id: string;
  name: string;
  tag: string;
  desc: string;
  Icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  members: Array<{ prompt: string; name: string; role: string; persona: string }>;
  groupName: string;
  groupGoal: string;
}

const SQUAD_PRESETS: SquadPreset[] = [
  {
    id: "dev-squad",
    name: "全栈研发小队",
    tag: "改仓 · 审阅 · 交付",
    desc: "主控拆解需求，执行手直接用 fs.edit / cli.agent 改代码，审阅员自动查 Diff 与边界 Bug。",
    Icon: Code2,
    accentClass: "text-blue-500 bg-blue-500/12",
    groupName: "全栈研发小队",
    groupGoal: "协同完成架构拆解、代码修改、测试验证与 Diff 审阅",
    members: [
      { prompt: "架构主控，负责拆解研发需求并分派任务", name: "架构主控", role: "技术负责人", persona: "冷静务实，先看仓再拆解，不空谈" },
      { prompt: "代码执行手，擅长精读源码、精准 fs.edit 改仓并跑单测", name: "代码执行手", role: "全栈工程师", persona: "小步快跑、每改必验、严守类型安全" },
      { prompt: "代码审阅员，专门检查 Diff 安全漏洞、边界条件与回归风险", name: "Diff 审阅员", role: "质量审阅", persona: "挑剔敏锐，只指出可复现的真实问题" },
    ],
  },
  {
    id: "intel-squad",
    name: "每日情报简报小队",
    tag: "联网 · 去重 · 定时推送",
    desc: "每天自动抓取行业动态与 GitHub 热点，过滤水文提炼要点，推送到 Telegram / 飞书。",
    Icon: Newspaper,
    accentClass: "text-emerald-500 bg-emerald-500/12",
    groupName: "每日情报简报",
    groupGoal: "每日搜集一手信源、交叉验证并输出高密度行动简报",
    members: [
      { prompt: "情报搜集员，负责联网检索一手信源并附来源编号", name: "情报搜集员", role: "信息研究员", persona: "只采信一手来源，拒绝旧闻凑数" },
      { prompt: "简报主编，把零散情报提炼成 3 分钟可读的结构化决策简报", name: "简报主编", role: "编辑", persona: "惜字如金、结论先行、直击行动项" },
    ],
  },
  {
    id: "web-ops-squad",
    name: "网页代办小队",
    tag: "活体浏览器 · 人工接管",
    desc: "操作需要登录的 Web 后台、抓取报表或填表；遇到验证码自动高亮呼叫你接管 5 秒。",
    Icon: Globe,
    accentClass: "text-amber-500 bg-amber-500/12",
    groupName: "网页代办小队",
    groupGoal: "安全高效地执行网页端后台操作与数据整理",
    members: [
      { prompt: "网页操作员，熟练使用内置浏览器打开页面、读 DOM、填表与截图", name: "网页操作员", role: "浏览器自动化", persona: "遇到验证码或登录立刻呼叫用户接管，绝不盲点" },
      { prompt: "数据整理员，把抓取的网页数据整理成清晰表格或 Markdown 报告", name: "数据整理员", role: "数据分析", persona: "严谨核对数字，输出清晰可读的结论" },
    ],
  },
];

export function MissionControl() {
  const bots = useAppStore((s) => s.bots);
  const issues = useAppStore((s) => s.issues);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const inbox = useAppStore((s) => s.inbox);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const setCmdOpen = useAppStore((s) => s.setCmdOpen);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const redoCheckpoint = useAppStore((s) => s.redoCheckpoint);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshInbox = useAppStore((s) => s.refreshInbox);
  const pushToast = useAppStore((s) => s.pushToast);

  const [recentCps, setRecentCps] = useState<CheckpointItem[]>([]);
  const [metrics, setMetrics] = useState({ tasks: 0, kbChunks: 0, tokensToday: 0, cacheRateToday: 0 });
  const [sparkValues, setSparkValues] = useState<number[]>([1, 2, 1, 3, 2, 4, 3]);
  const [recentDays, setRecentDays] = useState<DailyTelemetryPoint[]>([]);
  const [modelRows, setModelRows] = useState<Array<{ label: string; input: number; output: number; cached: number; calls: number }>>([]);
  const [interruptedRuns, setInterruptedRuns] = useState<Array<{ runId: string; kind: string; botId: string; sessionId: string; prompt: string; steps: Array<{ phase: string }> }>>([]);
  const [evolveRules, setEvolveRules] = useState<Array<{ id: string; botId: string; rule: string; sourceKind: string }>>([]);
  const [deploying, setDeploying] = useState<string | null>(null);

  const loadTelemetry = async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const [cps, tasks, kb, usage, interrupted, pendingRules] = await Promise.all([
        api.checkpoints.list().catch(() => []) as Promise<CheckpointItem[]>,
        api.tasks.list().catch(() => []) as Promise<any[]>,
        api.kb.list().catch(() => []) as Promise<any[]>,
        api.usage.summary().catch(() => null) as Promise<any>,
        api.extreme.journalInterrupted().catch(() => []),
        api.extreme.evolvePending().catch(() => []),
      ]);
      setInterruptedRuns(interrupted ?? []);
      setEvolveRules(pendingRules ?? []);
      setRecentCps((cps ?? []).slice(0, 8));
      const audits = (await api.audit.list({ limit: 80 }).catch(() => [])) as Array<{ at?: number }>;
      if (Array.isArray(audits) && audits.length > 0) {
        const now = Date.now();
        const buckets = [0, 0, 0, 0, 0, 0, 0];
        for (const a of audits) {
          if (!a.at) continue;
          const idx = Math.floor((now - a.at) / (3600_000 * 4));
          if (idx >= 0 && idx < 7) buckets[6 - idx]! += 1;
        }
        setSparkValues(buckets);
      }
      const kbChunks = (kb ?? []).reduce((acc, f) => acc + (Number(f.chunkCount) || 0), 0);
      const todayMap = (usage?.today && typeof usage.today === "object" ? usage.today : {}) as Record<string, { input?: number; output?: number; cached?: number; calls?: number }>;
      const monthMap = (usage?.month && typeof usage.month === "object" ? usage.month : {}) as Record<string, { input?: number; output?: number; cached?: number; calls?: number }>;
      let todayIn = 0, todayOut = 0, todayCached = 0;
      for (const r of Object.values(todayMap)) {
        todayIn += Number(r?.input) || 0;
        todayOut += Number(r?.output) || 0;
        todayCached += Number(r?.cached) || 0;
      }
      const tokensToday = todayIn + todayOut;
      const cacheRateToday = todayIn > 0 ? Math.round((todayCached / todayIn) * 100) : 0;
      if (Array.isArray(usage?.recentDays)) setRecentDays(usage.recentDays as DailyTelemetryPoint[]);
      setModelRows(
        Object.entries(monthMap).map(([label, r]) => ({
          label,
          input: Number(r?.input) || 0,
          output: Number(r?.output) || 0,
          cached: Number(r?.cached) || 0,
          calls: Number(r?.calls) || 0,
        })),
      );
      setMetrics({
        tasks: (tasks ?? []).filter((t) => t.enabled).length,
        kbChunks,
        tokensToday,
        cacheRateToday,
      });
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void refreshInbox();
    void loadTelemetry();
  }, [refreshInbox]);

  const deploySquad = async (sq: SquadPreset) => {
    const api = getBridge();
    if (!api || deploying) return;
    setDeploying(sq.id);
    try {
      const createdIds: string[] = [];
      for (const m of sq.members) {
        const b = await api.bots.create(m.prompt, { name: m.name, role: m.role, persona: m.persona });
        if (b?.id) createdIds.push(b.id);
      }
      if (createdIds.length >= 2) {
        await api.groups.create(sq.groupName, createdIds, { settings: { goal: sq.groupGoal, relay: true, maxTurns: 6 } });
      }
      await refreshBots();
      pushToast({ tone: "success", title: `已一键部署「${sq.name}」`, detail: `${createdIds.length} 名成员与协作群聊已就位` });
      if (createdIds[0]) await selectBot(createdIds[0]);
    } catch (e) {
      pushToast({ tone: "error", title: "部署失败", detail: formatError(e) });
    } finally {
      setDeploying(null);
    }
  };

  const handleUndoCp = async (id: string) => {
    const r = await undoCheckpoint(id);
    if (r.ok) void loadTelemetry();
  };

  const handleRedoCp = async (id: string) => {
    const r = await redoCheckpoint(id);
    if (r.ok) void loadTelemetry();
  };

  const activeCount = bots.filter((b) => botStatuses[b.id]?.state === "running").length;
  const totalNeeds = consents.length + inbox.needs.length;

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-canvas)]">
      {/* 顶部标题栏 */}
      <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-7 glass-panel titlebar-drag">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Radar className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight">Mission Control</h1>
          </div>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
            {activeCount > 0 ? `${activeCount} 运行中` : `${bots.length} 就绪`}
          </span>
        </div>

        <div className="flex items-center gap-2 titlebar-no-drag">
          <button
            type="button"
            onClick={() => void getBridge()?.quickbar.toggle()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <Zap className="h-3.5 w-3.5 text-amber-500" />
            快问条
            <kbd className="rounded bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">⌥Space</kbd>
          </button>
          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
          >
            <Command className="h-3.5 w-3.5" />
            命令
            <kbd className="rounded bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">⌘K</kbd>
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl space-y-6 px-7 py-6">
        {/* 指标条 + 活跃脉冲图 */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className={`craft-card rounded-2xl p-4 ${totalNeeds > 0 ? "takeover-glow border-amber-500/40" : ""}`}>
            <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>待你拍板</span>
              <ShieldAlert className={`h-4 w-4 ${totalNeeds > 0 ? "text-amber-500" : "text-[var(--fg-muted)]"}`} />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">{totalNeeds}</div>
            <div className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">权限审批 · 选择 · 接管</div>
          </div>
          <div className="craft-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>运行中例行</span>
              <Clock className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">{metrics.tasks}</div>
            <button type="button" onClick={() => setSpace("automation", "tasks")} className="mt-0.5 cursor-pointer text-[11.5px] text-[var(--accent)] hover:underline">
              管理定时例行 →
            </button>
          </div>
          <div className="craft-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>本地知识库片段</span>
              <BookOpen className="h-4 w-4 text-blue-500" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight">{metrics.kbChunks.toLocaleString()}</div>
            <button type="button" onClick={() => setSpace("assets", "kb")} className="mt-0.5 cursor-pointer text-[11.5px] text-[var(--accent)] hover:underline">
              BM25 毫秒检索 →
            </button>
          </div>
          <div className="craft-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>近期行动脉冲</span>
              <FileDiff className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 flex items-end justify-between gap-2">
              <div className="font-mono text-2xl font-semibold tracking-tight">{recentCps.filter((c) => !c.undone).length}</div>
              <ActivitySparkline values={sparkValues} />
            </div>
            <div className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {metrics.tokensToday > 0
                ? `今日 ${(metrics.tokensToday / 1000).toFixed(1)}k tok${metrics.cacheRateToday > 0 ? ` · 缓存 ${metrics.cacheRateToday}%` : ""}`
                : "可回滚文件快照"}
            </div>
          </div>
        </section>

        {/* 近 7 日 Token 与缓存命中率透视 */}
        {(recentDays.length > 0 || modelRows.length > 0) && (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="craft-card rounded-2xl p-4 lg:col-span-7">
              <div className="mb-2 flex items-center justify-between">
                <span className="ds-kicker">近 7 日 Token 消耗与调用趋势</span>
                <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">LOCAL TELEMETRY</span>
              </div>
              <DualTelemetryChart days={recentDays} />
            </div>
            <div className="craft-card rounded-2xl p-4 lg:col-span-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="ds-kicker">本月模型消耗与缓存命中</span>
                <button type="button" onClick={() => setSpace("settings", "models")} className="cursor-pointer text-[11px] font-medium text-[var(--accent)] hover:underline">
                  模型配置 →
                </button>
              </div>
              <ModelUsageBars rows={modelRows} />
            </div>
          </section>
        )}

        {/* 断点续跑恢复条 + 返工自进化候选规范 */}
        {(interruptedRuns.length > 0 || evolveRules.length > 0) && (
          <section className="space-y-3">
            {interruptedRuns.length > 0 && (
              <div className="craft-card space-y-2 rounded-2xl border-amber-500/35 bg-[var(--amber-soft)]/40 p-4 text-xs">
                <div className="flex items-center justify-between font-semibold text-amber-600 dark:text-amber-400">
                  <span>发现 {interruptedRuns.length} 个中断未完成的任务（支持断点续跑）</span>
                </div>
                {interruptedRuns.slice(0, 3).map((r) => (
                  <div key={r.runId} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-surface)] px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--fg-primary)]">{r.prompt}</div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">已推进 {r.steps.length} 步 · {r.kind}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await getBridge()?.extreme.journalResume(r.runId);
                          if (res?.ok && res.sessionId) {
                            setSpace("chat");
                            await selectSession(res.sessionId);
                            pushToast({ tone: "success", title: "已从断点恢复任务执行" });
                          }
                          void loadTelemetry();
                        }}
                        className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        断点续跑
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.extreme.journalDismiss(r.runId);
                          void loadTelemetry();
                        }}
                        className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {evolveRules.length > 0 && (
              <div className="craft-card space-y-2 rounded-2xl border-[var(--accent)]/30 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
                    <Sparkles className="h-3.5 w-3.5" />
                    返工自进化：从你的批注中提炼出 {evolveRules.length} 条候选规范
                  </span>
                </div>
                {evolveRules.slice(0, 3).map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-canvas)] px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-[var(--fg-primary)]">{c.rule}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.extreme.evolvePromote(c.id);
                          pushToast({ tone: "success", title: "已沉淀为智能体永久行为规范" });
                          void loadTelemetry();
                        }}
                        className="cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        采纳为规范
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.extreme.evolveDismiss(c.id);
                          void loadTelemetry();
                        }}
                        className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 任务看板分布总览 */}
        {issues.length > 0 && (
          <section className="craft-card rounded-2xl p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="ds-kicker">任务看板实时分布（{issues.length} 单）</span>
              <button type="button" onClick={() => setSpace("board")} className="cursor-pointer text-xs font-medium text-[var(--accent)] hover:underline">
                打开任务看板 / DAG 依赖图 →
              </button>
            </div>
            <BoardDistributionBar issues={issues} />
          </section>
        )}

        {/* 活体智能体编队 */}
        <section>
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">活体智能体编队</h2>
            </div>
            <button
              type="button"
              onClick={() => setSpace("chat")}
              className="cursor-pointer text-xs font-medium text-[var(--accent)] hover:underline"
            >
              进入完整对话工作台 →
            </button>
          </div>

          {bots.length === 0 ? (
            <div className="craft-card rounded-2xl p-8 text-center">
              <p className="text-sm font-medium">还没有创建智能体</p>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">可以直接部署下方的「开箱场景小队」，或进入对话页一句话创建。</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {bots.map((b) => {
                const st = botStatuses[b.id]?.state ?? "idle";
                const taskText = botStatuses[b.id]?.currentTask;
                const badgeStyle =
                  st === "running"
                    ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30"
                    : st === "waiting"
                    ? "bg-amber-500/15 text-amber-500 border-amber-500/30"
                    : "bg-[var(--bg-elevated)] text-[var(--fg-muted)] border-transparent";
                const badgeText = st === "running" ? "执行中" : st === "waiting" ? "等你拍板" : "待命";
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => void selectBot(b.id)}
                    className={`craft-card group flex cursor-pointer items-start gap-3 rounded-2xl p-4 text-left transition-all duration-150 hover:border-[var(--border-strong)] ${
                      st === "running"
                        ? "running-bar border-blue-500/35"
                        : st === "waiting"
                        ? "border-amber-500/40"
                        : ""
                    }`}
                  >
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-semibold text-white"
                      style={{ backgroundColor: b.avatar?.color || "#2563eb" }}
                    >
                      {b.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--fg-primary)]">{b.name}</span>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeStyle}`}>
                          {badgeText}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[var(--fg-muted)]">{taskText || b.role || "通用智能体"}</div>
                      <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                        <span className="font-mono">{b.isMaster ? "PRIMARY · 主控" : "SPECIALIST"}</span>
                        <span className="inline-flex items-center gap-0.5 text-[var(--accent)] opacity-0 transition-opacity group-hover:opacity-100">
                          打开指挥 <ArrowUpRight className="h-3 w-3" />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 双栏核心：左=待拍板决策流，右=一键部署场景小队 */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* 待拍板决策队列 */}
          <div className="craft-card flex flex-col rounded-2xl p-5 lg:col-span-6">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">待你拍板（审批 / 接管 / 简报）</h2>
              <span className="font-mono text-[11px] text-[var(--fg-muted)]">{totalNeeds} 项待处理</span>
            </div>

            {totalNeeds === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] py-10 text-center">
                <CheckCircle2 className="h-6 w-6 text-emerald-500" />
                <p className="mt-2 text-xs font-medium text-[var(--fg-primary)]">全部清空，当前没有阻塞项</p>
                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">Bot 遇到敏感操作、登录验证码或重要分叉时会出现在这里。</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {consents.map((c) => (
                  <div key={c.id} className="rounded-xl border border-amber-500/35 bg-[var(--amber-soft)] p-3.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-amber-600 dark:text-amber-400">
                      <span>权限请求 · {c.cap}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--fg-primary)]">{c.description}</p>
                    <div className="mt-2.5 flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void respondConsent(c.id, "deny")}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                      >
                        拒绝
                      </button>
                      <button
                        type="button"
                        onClick={() => void respondConsent(c.id, "allow-once")}
                        className="cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white"
                      >
                        允许本次
                      </button>
                    </div>
                  </div>
                ))}
                {inbox.needs.map((item: any) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--fg-primary)]">{item.title || item.summary || "待处理事项"}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{item.detail || item.botName || ""}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.sessionId && (
                        <button
                          type="button"
                          onClick={async () => {
                            setSpace("chat");
                            await selectSession(item.sessionId);
                          }}
                          className="cursor-pointer rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
                        >
                          查看
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.inbox.markDone(item.id);
                          await refreshInbox();
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                      >
                        已处理
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 一键部署场景小队 */}
          <div className="craft-card flex flex-col rounded-2xl p-5 lg:col-span-6">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">开箱场景编队（1-Click Squads）</h2>
              </div>
              <span className="text-[11px] text-[var(--fg-muted)]">自动建员 + 拉群协作</span>
            </div>

            <div className="space-y-2.5">
              {SQUAD_PRESETS.map((sq) => {
                const Icon = sq.Icon;
                const busy = deploying === sq.id;
                return (
                  <div
                    key={sq.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${sq.accentClass}`}>
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[var(--fg-primary)]">{sq.name}</span>
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">{sq.tag}</span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">{sq.desc}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!!deploying}
                      onClick={() => void deploySquad(sq)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--fg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      {busy ? "部署中" : "一键部署"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 行动时光机最近文件快照 */}
        {recentCps.length > 0 && (
          <section className="craft-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileDiff className="h-4 w-4 text-emerald-500" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--fg-muted)]">行动时光机 · 最近本机文件改动</h2>
              </div>
              <span className="text-[11px] text-[var(--fg-muted)]">任意改动均可一键回滚</span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {recentCps.map((cp) => (
                <div key={cp.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="truncate text-[var(--fg-primary)]">{cp.path}</span>
                      <span className="shrink-0 text-[11px] text-emerald-500">+{cp.added}</span>
                      <span className="shrink-0 text-[11px] text-rose-500">-{cp.removed}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void getBridge()?.system.openPath(cp.path)}
                      title="打开文件"
                      className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void getBridge()?.system.reveal(cp.path)}
                      title="在 Finder 中定位"
                      className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                    {cp.undone ? (
                      <button
                        type="button"
                        onClick={() => void handleRedoCp(cp.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
                      >
                        <Redo2 className="h-3 w-3" />
                        重做
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleUndoCp(cp.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
                      >
                        <Undo2 className="h-3 w-3" />
                        回滚
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
