import React, { useEffect, useRef, useState } from "react";
import {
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
  Network,
  Orbit,
  Building2,
  Monitor,
  BarChart3,
  Plus,
  X,
} from "lucide-react";
import { useAppStore, type CheckpointItem } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import {
  ActivityHeatmap,
  ActivitySparkline,
  BoardDistributionBar,
  DualTelemetryChart,
  ModelUsageBars,
  type DailyTelemetryPoint,
} from "./Visualizations";
import { BotEmblem } from "./BotEmblem";
import { WindowDynamicPill } from "./WindowDynamicPill";
import { OrgCanvasView } from "./holo/OrgCanvasView";
import { NeuralConstellationView } from "./holo/NeuralConstellationView";
import { IsometricGlassStudio } from "./holo/IsometricGlassStudio";
import { LiveFleetWallView } from "./holo/LiveFleetWallView";
import { TeamOmnibar } from "./holo/TeamOmnibar";
import { resolveEmblemSpec, resolveLivingPulse } from "../lib/orgTopology";
import { inferArchetypeColor, ruleParse } from "@core/bot-draft-parse";
import { playSound } from "../lib/soundscape";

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
  const isMissionActive = useAppStore((s) => s.space === "mission");
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const issues = useAppStore((s) => s.issues);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const inbox = useAppStore((s) => s.inbox);
  const holoViewMode = useAppStore((s) => s.holoViewMode);
  const setHoloViewMode = useAppStore((s) => s.setHoloViewMode);
  const warRoomMode = useAppStore((s) => s.warRoomMode);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const setCmdOpen = useAppStore((s) => s.setCmdOpen);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const redoCheckpoint = useAppStore((s) => s.redoCheckpoint);
  const createBot = useAppStore((s) => s.createBot);
  const moveBotToSection = useAppStore((s) => s.moveBotToSection);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const refreshInbox = useAppStore((s) => s.refreshInbox);
  const pushToast = useAppStore((s) => s.pushToast);

  const [activeTab, setActiveTab] = useState<"org" | "constellation" | "studio" | "fleet" | "telemetry">(holoViewMode);

  useEffect(() => {
    setActiveTab(holoViewMode);
  }, [holoViewMode]);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateSection, setQuickCreateSection] = useState<string | undefined>(undefined);
  const [quickCreatePrompt, setQuickCreatePrompt] = useState("");
  const [busyQuickCreate, setBusyQuickCreate] = useState(false);
  const [externalNodes, setExternalNodes] = useState<Array<{ id: string; kind: "env" | "channel"; label: string; sub?: string; color?: string }>>([]);

  const [fleetCheckpoints, setFleetCheckpoints] = useState<CheckpointItem[]>([]);
  const [recentCps, setRecentCps] = useState<CheckpointItem[]>([]);
  const [metrics, setMetrics] = useState({ tasks: 0, kbChunks: 0, tokensToday: 0, callsToday: 0, cacheRateToday: 0, cachedTokensToday: 0 });
  const [sparkValues, setSparkValues] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [recentDays, setRecentDays] = useState<DailyTelemetryPoint[]>([]);
  const [modelRows, setModelRows] = useState<Array<{ label: string; input: number; output: number; cached: number; calls: number; estimated?: boolean }>>([]);
  const [interruptedRuns, setInterruptedRuns] = useState<Array<{ runId: string; kind: string; botId: string; sessionId: string; prompt: string; steps: Array<{ phase: string }> }>>([]);
  const [evolveRules, setEvolveRules] = useState<Array<{ id: string; botId: string; rule: string; sourceKind: string }>>([]);
  const [deploying, setDeploying] = useState<string | null>(null);

  const lastTelemetryAtRef = useRef(0);

  const loadTelemetry = async () => {
    const api = getBridge();
    if (!api) return;
    lastTelemetryAtRef.current = Date.now();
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
      setFleetCheckpoints(cps ?? []);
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
      const todayMap = (usage?.today && typeof usage.today === "object" ? usage.today : {}) as Record<string, { input?: number; output?: number; cached?: number; calls?: number; estimated?: boolean }>;
      const monthMap = (usage?.month && typeof usage.month === "object" ? usage.month : {}) as Record<string, { input?: number; output?: number; cached?: number; calls?: number; estimated?: boolean }>;
      let todayIn = 0, todayOut = 0, todayCached = 0, todayCalls = 0;
      for (const r of Object.values(todayMap)) {
        todayIn += Number(r?.input) || 0;
        todayOut += Number(r?.output) || 0;
        todayCached += Number(r?.cached) || 0;
        todayCalls += Number(r?.calls) || 0;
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
          estimated: Boolean(r?.estimated),
        })),
      );
      setMetrics({
        tasks: (tasks ?? []).filter((t) => t.enabled).length,
        kbChunks,
        tokensToday,
        callsToday: todayCalls,
        cacheRateToday,
        cachedTokensToday: todayCached,
      });

      // 加载外部算力环境、MCP 服务与渠道实时连接态，供神经星图外环可视化
      const extList: Array<{ id: string; kind: "env" | "channel"; label: string; sub?: string; color?: string }> = [];
      const [placesRes, mcpServersRes, channelsRes, compRes] = await Promise.all([
        api.places?.list?.().catch(() => null),
        api.mcp?.serversAll?.().catch(() => []) as Promise<any[]>,
        api.channels?.list?.().catch(() => []) as Promise<any[]>,
        api.composio?.status?.().catch(() => null) as Promise<{ accounts?: Array<{ toolkit?: string; label?: string }> } | null>,
      ]);
      const connectedMcp = Array.isArray(mcpServersRes)
        ? mcpServersRes.filter((s: any) => s?.connected || s?.enabled).length
        : 0;
      const totalMcp = Array.isArray(mcpServersRes) ? mcpServersRes.length : 0;
      const enabledChannels = Array.isArray(channelsRes)
        ? channelsRes.filter((c: any) => c?.enabled !== false).length
        : 0;
      if (placesRes?.places?.length) {
        for (const p of placesRes.places.slice(0, 3)) {
          const isRemote = p.kind === "remote";
          extList.push({
            id: `place-${p.id}`,
            kind: "env",
            label: p.name || "这台电脑",
            sub: isRemote
              ? `远程算力 · ${p.active === false ? "待机" : "在线"}`
              : `本地算力 · 今日 ${todayCalls} 次调用`,
            color: p.color || "#0ea5e9",
          });
        }
      } else {
        extList.push({
          id: "env-mac",
          kind: "env",
          label: "这台电脑",
          sub: `本地算力 · 今日 ${todayCalls} 次调用`,
          color: "#0ea5e9",
        });
      }
      if (compRes?.accounts?.length) {
        for (const acc of compRes.accounts.slice(0, 2)) {
          extList.push({
            id: `comp-${acc.toolkit || acc.label}`,
            kind: "channel",
            label: acc.label || acc.toolkit || "外部应用",
            sub: "已连接集成",
            color: "#8b5cf6",
          });
        }
      }
      const mcpChannelSummary = [
        totalMcp > 0 ? `${connectedMcp}/${totalMcp} MCP` : "0 MCP",
        `${enabledChannels} 渠道`,
      ].join(" · ");
      extList.push({
        id: "ch-mcp",
        kind: "channel",
        label: "MCP / 渠道",
        sub: totalMcp > 0 || enabledChannels > 0 ? mcpChannelSummary : "未配置 · 点击接入",
        color: "#8b5cf6",
      });
      setExternalNodes(extList);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void refreshInbox();
    void loadTelemetry();
  }, [refreshInbox]);

  // 保活切回总控时，仅当数据超过 15 秒才后台轻刷新遥测，避免高频切页重复拉取 11 路 IPC
  useEffect(() => {
    if (!isMissionActive) return;
    if (Date.now() - lastTelemetryAtRef.current > 15_000) {
      void loadTelemetry();
    }
  }, [isMissionActive]);

  const isSquadDeployed = (sq: SquadPreset) => {
    const botNames = new Set(bots.map((b) => b.name));
    const groupNames = new Set(groups.map((g) => g.name));
    return sq.members.every((m) => botNames.has(m.name)) && groupNames.has(sq.groupName);
  };

  const deploySquad = async (sq: SquadPreset) => {
    const api = getBridge();
    if (!api || deploying) return;
    setDeploying(sq.id);
    try {
      const existingByName = new Map(bots.map((b) => [b.name, b]));
      const memberIds: string[] = [];
      let newlyCreated = 0;
      for (const m of sq.members) {
        const hit = existingByName.get(m.name);
        if (hit) {
          memberIds.push(hit.id);
          continue;
        }
        const b = await api.bots.create(m.prompt, { name: m.name, role: m.role, persona: m.persona });
        if (b?.id) {
          memberIds.push(b.id);
          newlyCreated++;
        }
      }
      const existingGroup = groups.find((g) => g.name === sq.groupName);
      if (!existingGroup && memberIds.length >= 2) {
        await api.groups.create(sq.groupName, memberIds, { settings: { goal: sq.groupGoal, relay: true, maxTurns: 6 } });
      }
      await Promise.all([refreshBots(), refreshGroups()]);
      if (newlyCreated === 0 && existingGroup) {
        pushToast({ tone: "info", title: `「${sq.name}」已就位，已直接为你切换到主控`, detail: "未重复创建同名智能体与群聊" });
      } else {
        pushToast({ tone: "success", title: `已部署「${sq.name}」`, detail: `${memberIds.length} 名成员与协作群聊已就位` });
      }
      if (memberIds[0]) await selectBot(memberIds[0]);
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

  const nonConsentNeeds = inbox.needs.filter((n: any) => n?.kind !== "consent");
  const totalNeeds = consents.length + nonConsentNeeds.length;

  const quickDraftPreview = React.useMemo(() => {
    const trimmed = quickCreatePrompt.trim();
    if (!trimmed) return null;
    const parsed = ruleParse(trimmed);
    const color = inferArchetypeColor(`${parsed.name} ${parsed.role} ${parsed.persona}`);
    const emblem = resolveEmblemSpec({
      id: `preview-${parsed.name}`,
      name: parsed.name,
      role: parsed.role,
      persona: parsed.persona,
      avatar: color ? { shape: "sparkle", color } : undefined,
    });
    return { parsed, emblem, color };
  }, [quickCreatePrompt]);

  const handleQuickCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickCreatePrompt.trim() || busyQuickCreate) return;
    setBusyQuickCreate(true);
    try {
      const created = await createBot(quickCreatePrompt.trim());
      if (!created?.id) {
        pushToast({ tone: "error", title: "创建智能体失败，请稍后重试" });
        return;
      }
      if (quickCreateSection) {
        await moveBotToSection(created.id, quickCreateSection);
      }
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: `已创建智能体「${created.name}」`,
        detail: `${created.role}${quickCreateSection ? ` · 已归入 ${quickCreateSection}` : ""}`,
        action: {
          label: "开始对话",
          onClick: () => { void selectBot(created.id); },
        },
      });
      setQuickCreatePrompt("");
      setQuickCreateOpen(false);
      setQuickCreateSection(undefined);
    } finally {
      setBusyQuickCreate(false);
    }
  };

  // War Room 全屏作战室电影模式
  if (warRoomMode) {
    return (
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
        <NeuralConstellationView
          externalNodes={externalNodes}
          warRoomMode
          onExitWarRoom={() => setWarRoomMode(false)}
          tokensToday={metrics.tokensToday}
          callsToday={metrics.callsToday}
        />
        <TeamOmnibar />
      </main>
    );
  }

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* 一体化毛玻璃灵动顶栏 */}
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 glass-panel titlebar-drag">
        {/* 左：全息四态视图 + 遥测切换 */}
        <div className="flex items-center gap-0.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-1 titlebar-no-drag">
          {([
            { id: "org", label: "团队地图", Icon: Network },
            { id: "constellation", label: "神经星图", Icon: Orbit },
            { id: "studio", label: "2.5D 总部", Icon: Building2 },
            { id: "fleet", label: "作战屏墙", Icon: Monitor },
            { id: "telemetry", label: "遥测", Icon: BarChart3 },
          ] as const).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  playSound("tick", soundEnabled);
                  setActiveTab(id);
                  if (id !== "telemetry") setHoloViewMode(id);
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                  active
                    ? "btn-apex-primary"
                    : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

        {/* 中：一体化灵动环境与态势药丸 */}
        <WindowDynamicPill />

        {/* 右：添加 + 快问条 + 命令 */}
        <div className="flex items-center gap-2 titlebar-no-drag">
          <button
            type="button"
            onClick={() => {
              setQuickCreateSection(undefined);
              setQuickCreateOpen(true);
            }}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            添加
          </button>
          <button
            type="button"
            onClick={() => void getBridge()?.quickbar.toggle()}
            className="hidden cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] lg:inline-flex"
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
            <span className="hidden sm:inline">命令</span>
            <kbd className="rounded bg-[var(--bg-elevated)] px-1 font-mono text-[10px]">⌘K</kbd>
          </button>
        </div>
      </header>

      {/* 快速新建智能体浮层 */}
      {quickCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-xs">
          <form onSubmit={(e) => void handleQuickCreateSubmit(e)} className="craft-float anim-enter w-full max-w-md rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-primary)]">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                <span>{quickCreateSection ? `向「${quickCreateSection}」添加智能体` : "一句话创建专属智能体"}</span>
              </div>
              <button
                type="button"
                onClick={() => setQuickCreateOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              描述名称、职责或擅长模型，系统会自动匹配雕塑徽章与系统提示词。
            </p>
            <input
              autoFocus
              value={quickCreatePrompt}
              onChange={(e) => setQuickCreatePrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setQuickCreateOpen(false);
                }
              }}
              placeholder="例如：量化研究员 Kairos，负责策略回测与因子统计分析"
              className="mt-3 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />

            {!quickDraftPreview ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[var(--fg-muted)]">快捷范例：</span>
                {[
                  { label: "量化研究员 Kairos", prompt: "量化研究员 Kairos，负责策略回测与因子统计分析" },
                  { label: "前端架构师 Leo", prompt: "前端架构师 Leo，负责 React 性能优化与组件体系演进" },
                  { label: "安全审计官 Nova", prompt: "安全审计专家 Nova，负责排查权限边界漏洞与并发回归风险" },
                ].map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => setQuickCreatePrompt(ex.prompt)}
                    className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 p-3 text-xs">
                <div className="flex items-center gap-3">
                  <BotEmblem
                    bot={{
                      id: `preview-${quickDraftPreview.parsed.name}`,
                      name: quickDraftPreview.parsed.name,
                      role: quickDraftPreview.parsed.role,
                      persona: quickDraftPreview.parsed.persona,
                      avatar: quickDraftPreview.color ? { shape: "sparkle", color: quickDraftPreview.color } : undefined,
                    }}
                    size="md"
                    showCrown={false}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold text-[var(--fg-primary)]">
                        {quickDraftPreview.parsed.name}
                      </span>
                      <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {quickDraftPreview.emblem.label}徽章
                      </span>
                      {quickDraftPreview.parsed.model && (
                        <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
                          {quickDraftPreview.parsed.model}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--fg-secondary)]">
                      头衔：{quickDraftPreview.parsed.role}
                    </div>
                  </div>
                </div>
                {quickDraftPreview.parsed.systemPrompt && (
                  <div className="mt-2 line-clamp-2 border-t border-[var(--border-subtle)] pt-2 text-[10.5px] leading-relaxed text-[var(--fg-muted)]">
                    提示词：{quickDraftPreview.parsed.systemPrompt.replace(/\n+/g, " ")}
                  </div>
                )}
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickCreateOpen(false)}
                className="cursor-pointer rounded-lg px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!quickCreatePrompt.trim() || busyQuickCreate}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-45"
              >
                {busyQuickCreate && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                立即创建
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 主视图切换：团队地图 / 神经星图 / 2.5D 总部 / 多屏作战墙 / 效能遥测 */}
      {activeTab === "org" ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <OrgCanvasView
            tokensToday={metrics.tokensToday}
            fleetCheckpoints={fleetCheckpoints}
            onQuickCreateBot={(sec) => {
              setQuickCreateSection(sec);
              setQuickCreateOpen(true);
            }}
          />
          <TeamOmnibar />
        </div>
      ) : activeTab === "constellation" ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <NeuralConstellationView
            externalNodes={externalNodes}
            tokensToday={metrics.tokensToday}
            callsToday={metrics.callsToday}
          />
          <TeamOmnibar />
        </div>
      ) : activeTab === "studio" ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <IsometricGlassStudio
            externalNodes={externalNodes}
            tokensToday={metrics.tokensToday}
            callsToday={metrics.callsToday}
            sparkValues={sparkValues}
            fleetCheckpoints={fleetCheckpoints}
          />
          <TeamOmnibar />
        </div>
      ) : activeTab === "fleet" ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <LiveFleetWallView fleetCheckpoints={fleetCheckpoints} />
          <TeamOmnibar />
        </div>
      ) : (
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl space-y-6 px-7 py-6">
        {/* 指标条 + 活跃脉冲图 */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="craft-card rounded-2xl p-4">
            <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--fg-muted)]">
              <span>今日模型用量</span>
              <Activity className="h-4 w-4 text-[var(--accent)]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
              {metrics.tokensToday > 0 ? `${(metrics.tokensToday / 1000).toFixed(1)}k` : metrics.callsToday}
            </div>
            <div className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
              {metrics.tokensToday > 0
                ? `${metrics.callsToday} 次调用${metrics.cacheRateToday > 0 ? ` · 缓存 ${metrics.cacheRateToday}%` : ""}`
                : metrics.callsToday > 0 ? `今日调用 ${metrics.callsToday} 次` : "今日尚未发起调用"}
            </div>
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

        {/* 近 7 日 Token 与 28 日活跃热力图透视 */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="specular-card rounded-2xl p-4 lg:col-span-7">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--fg-secondary)]">近 7 日模型消耗与调用趋势</span>
              <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                {metrics.cachedTokensToday > 0
                  ? `今日缓存命中 ${(metrics.cachedTokensToday / 1000).toFixed(1)}k Token`
                  : "本地实时统计"}
              </span>
            </div>
            {recentDays.length > 0 ? (
              <DualTelemetryChart days={recentDays} />
            ) : (
              <div className="flex h-32 items-center justify-center text-xs text-[var(--fg-muted)]">
                发起首次任务后，这里将自动呈现每日消耗与缓存命中曲线
              </div>
            )}
          </div>
          <div className="specular-card flex flex-col justify-between gap-4 rounded-2xl p-4 lg:col-span-5">
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--fg-secondary)]">28 日活跃热力轨迹</span>
                <button type="button" onClick={() => setSpace("settings", "models")} className="cursor-pointer text-[11px] font-medium text-[var(--accent)] hover:underline">
                  模型配置 →
                </button>
              </div>
              <ActivityHeatmap days={recentDays} />
            </div>
            {modelRows.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <div className="mb-2 text-[11px] font-medium text-[var(--fg-muted)]">本月各模型分布</div>
                <ModelUsageBars rows={modelRows} />
              </div>
            )}
          </div>
        </section>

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
                    className={`specular-card group flex cursor-pointer items-start gap-3 rounded-2xl p-4 text-left transition-all duration-150 ${
                      st === "running"
                        ? "running-bar border-emerald-500/35"
                        : st === "waiting"
                        ? "border-amber-500/40"
                        : ""
                    }`}
                  >
                    <BotEmblem bot={b} size="md" pulse={resolveLivingPulse(b.id, botStatuses, consents, b2bRelays)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--fg-primary)]">{b.name}</span>
                        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badgeStyle}`}>
                          {badgeText}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[var(--fg-muted)]">{taskText || b.role || "通用智能体"}</div>
                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
                        <span className="truncate font-mono text-[10.5px]">
                          {b.section ? `${b.section} · ` : ""}{b.isMaster ? "核心主控" : b.model || b.providerId || "默认模型"}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-[var(--accent)] opacity-0 transition-opacity group-hover:opacity-100">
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
                {nonConsentNeeds.map((item: any) => (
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
                <h2 className="text-xs font-semibold text-[var(--fg-secondary)]">开箱场景编队</h2>
              </div>
              <span className="text-[11px] text-[var(--fg-muted)]">自动建员 + 拉群协作</span>
            </div>

            <div className="space-y-2.5">
              {SQUAD_PRESETS.map((sq) => {
                const Icon = sq.Icon;
                const busy = deploying === sq.id;
                const deployed = isSquadDeployed(sq);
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
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50 ${
                        deployed
                          ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                          : "bg-[var(--fg-primary)] text-[var(--bg-canvas)]"
                      }`}
                    >
                      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      {busy ? "部署中" : deployed ? "已就位 · 打开" : "一键部署"}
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
      </div>
      )}
    </main>
  );
}
