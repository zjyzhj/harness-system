import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Filter,
  FlaskConical,
  FolderOpen,
  GitBranch,
  History,
  KanbanSquare,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  Webhook,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { describeCronHuman } from "../lib/cronHuman";

type TriggerKind = "folder_watch" | "git_change" | "schedule" | "webhook_inbound" | "manual";

interface PipelineStep {
  id: string;
  title: string;
  botId: string;
  promptTemplate: string;
  continueOnError?: boolean;
  timeoutSec?: number;
}

interface PipelineLiveProgress {
  runId: string;
  currentStepIdx: number;
  totalSteps: number;
  stepStatuses: Array<"pending" | "running" | "ok" | "error">;
  startedAt: number;
}

interface PipelineItem {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  trigger: {
    kind: TriggerKind;
    watchPath?: string;
    recursive?: boolean;
    extensions?: string;
    cron?: string;
    webhookToken?: string;
    debounceMs?: number;
  };
  steps: PipelineStep[];
  notifyChannelId?: string;
  notifyCondition?: string;
  notifyDesktopOnFinish?: boolean;
  createIssueOnFinish?: boolean;
  lastRunAt?: number;
  nextRunAt?: number;
  lastStatus?: "ok" | "error" | "running" | "aborted";
  runCount: number;
  liveProgress?: PipelineLiveProgress;
}

interface PipelineBlueprint {
  id: string;
  name: string;
  description: string;
  badge: string;
  trigger: { kind: TriggerKind; watchPath?: string; recursive?: boolean; extensions?: string; cron?: string; debounceMs?: number };
  notifyCondition?: string;
  createIssueOnFinish?: boolean;
  steps: Array<{ title: string; roleHint: string; promptTemplate: string }>;
}

interface PipelineRun {
  id: string;
  pipelineId: string;
  pipelineName: string;
  triggerKind: string;
  triggerSummary: string;
  startedAt: number;
  finishedAt: number;
  status: "ok" | "error" | "aborted";
  steps: Array<{
    stepId: string;
    title: string;
    botId: string;
    sessionId?: string;
    status: "ok" | "error";
    outputPreview: string;
    durationMs: number;
    error?: string;
  }>;
  notifiedChannel?: boolean;
  conditionMatched?: boolean;
  error?: string;
}

const TRIGGER_META: Record<
  TriggerKind,
  { label: string; desc: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  folder_watch: { label: "目录文件监听", desc: "新增/改动文件稳定写入后触发", Icon: FolderOpen },
  git_change: { label: "Git 提交监听", desc: "监听全分支与 Worktree 新提交", Icon: GitBranch },
  schedule: { label: "Cron 定时触发", desc: "按计划自动拉起多智能体串联", Icon: Clock },
  webhook_inbound: { label: "入站 Webhook", desc: "异步 202 响应，对接告警/n8n/CI", Icon: Webhook },
  manual: { label: "一键手动触发", desc: "面板/模拟载荷试跑或 ⌘K 拉起", Icon: Zap },
};

const TEMPLATE_VARS = [
  { label: "文件路径", token: "{{trigger.file}}" },
  { label: "监听目录", token: "{{trigger.path}}" },
  { label: "触发载荷", token: "{{trigger.payload}}" },
  { label: "上一步输出", token: "{{prev.output}}" },
  { label: "第1步输出", token: "{{steps.0.output}}" },
] as const;

const CRON_CHIPS = [
  { label: "工作日 9:00", cron: "0 9 * * 1-5" },
  { label: "每天 9:00", cron: "0 9 * * *" },
  { label: "每小时", cron: "0 * * * *" },
  { label: "每周一 10:00", cron: "0 10 * * 1" },
] as const;

const NL_EXAMPLES = [
  "每当桌面放进 PDF 发票，先提取金额再汇总到看板",
  "工作日早上 9 点巡检全队进度并生成简报",
  "收到 Sentry Webhook 告警时先分诊，异常才建单推送",
];

export function AutomationPipelinesPanel() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);

  const [list, setList] = useState<PipelineItem[]>([]);
  const [blueprints, setBlueprints] = useState<PipelineBlueprint[]>([]);
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [channels, setChannels] = useState<Array<{ id: string; name: string; kind: string }>>([]);
  const [gwPort, setGwPort] = useState(8787);
  const [gwRunning, setGwRunning] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  // 一句话生成流水线
  const [nlPrompt, setNlPrompt] = useState("");

  // 模拟载荷 / 测试文件试跑弹窗
  const [testRunTarget, setTestRunTarget] = useState<PipelineItem | null>(null);
  const [testPayload, setTestPayload] = useState('{"event":"alert","severity":"P1","detail":"API 502 spike"}');
  const [testFile, setTestFile] = useState("");

  // Builder / Editor state
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [triggerKind, setTriggerKind] = useState<TriggerKind>("folder_watch");
  const [watchPath, setWatchPath] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [extensions, setExtensions] = useState(".md,.pdf,.txt,.ts");
  const [cron, setCron] = useState("0 9 * * 1-5");
  const [notifyChannelId, setNotifyChannelId] = useState("");
  const [notifyCondition, setNotifyCondition] = useState("");
  const [notifyDesktopOnFinish, setNotifyDesktopOnFinish] = useState(true);
  const [createIssueOnFinish, setCreateIssueOnFinish] = useState(false);
  const [steps, setSteps] = useState<PipelineStep[]>([
    {
      id: "st_1",
      title: "步骤 1 · 深度分析",
      botId: bots[0]?.id ?? "",
      promptTemplate: "收到触发事件（{{trigger.file}} / {{trigger.payload}}），请分析核心内容并给出结论。",
    },
  ]);

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [pList, bps, rList, chList, gw] = await Promise.all([
      api.pipelines?.list?.().catch(() => []),
      api.pipelines?.blueprints?.().catch(() => []),
      api.pipelines?.runs?.(undefined, 20).catch(() => []),
      api.channels?.list?.().catch(() => []),
      api.connect?.gateway?.().catch(() => null),
    ]);
    setList(Array.isArray(pList) ? (pList as PipelineItem[]) : []);
    setBlueprints(Array.isArray(bps) ? (bps as PipelineBlueprint[]) : []);
    setRuns(Array.isArray(rList) ? (rList as PipelineRun[]) : []);
    setChannels(Array.isArray(chList) ? chList : []);
    if (gw) {
      setGwPort(Number(gw.port) || 8787);
      setGwRunning(!!gw.running);
    }
  };

  useEffect(() => {
    void load();
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "pipelines") void load();
    });
    return () => {
      unsub?.();
    };
  }, []);

  const pickBotByHint = (hint: string) => {
    const hit = bots.find((b) => (b.name + b.role).includes(hint));
    return hit?.id ?? bots[0]?.id ?? "";
  };

  const resetBuilder = () => {
    setEditingId(null);
    setName("");
    setDesc("");
    setTriggerKind("folder_watch");
    setWatchPath("");
    setRecursive(false);
    setExtensions(".md,.pdf,.txt,.ts");
    setCron("0 9 * * 1-5");
    setNotifyChannelId("");
    setNotifyCondition("");
    setNotifyDesktopOnFinish(true);
    setCreateIssueOnFinish(false);
    setSteps([
      {
        id: "st_1",
        title: "步骤 1 · 深度分析",
        botId: bots[0]?.id ?? "",
        promptTemplate: "收到触发事件（{{trigger.file}} / {{trigger.payload}}），请分析核心内容并给出结论。",
      },
    ]);
  };

  const handleGenerateFromNL = async (promptText?: string) => {
    const raw = (promptText ?? nlPrompt).trim();
    if (!raw) return;
    try {
      const draft = (await getBridge()?.pipelines?.generateDraft?.(raw)) as {
        name: string;
        description: string;
        trigger: PipelineItem["trigger"];
        steps: PipelineStep[];
        createIssueOnFinish?: boolean;
        notifyCondition?: string;
        notifyDesktopOnFinish?: boolean;
      } | null;
      if (!draft) return;
      setEditingId(null);
      setName(draft.name || raw.slice(0, 22));
      setDesc(draft.description || "");
      setTriggerKind(draft.trigger.kind);
      setWatchPath(draft.trigger.watchPath || "");
      setRecursive(Boolean(draft.trigger.recursive));
      setExtensions(draft.trigger.extensions || "");
      setCron(draft.trigger.cron || "0 9 * * 1-5");
      setCreateIssueOnFinish(Boolean(draft.createIssueOnFinish));
      setNotifyCondition(draft.notifyCondition || "");
      setNotifyDesktopOnFinish(draft.notifyDesktopOnFinish !== false);
      setSteps(
        draft.steps.length
          ? draft.steps
          : [{ id: "st_1", title: "执行核心任务", botId: bots[0]?.id ?? "", promptTemplate: raw }],
      );
      setShowBuilder(true);
      setNlPrompt("");
      pushToast({ tone: "success", title: "已按自然语言装配流水线草稿", detail: "核对触发条件与节点后点击保存即可激活" });
    } catch (err) {
      pushToast({ tone: "error", title: "生成草稿失败", detail: formatError(err) });
    }
  };

  const applyBlueprint = (bp: PipelineBlueprint) => {
    setEditingId(null);
    setName(bp.name);
    setDesc(bp.description);
    setTriggerKind(bp.trigger.kind);
    setWatchPath(bp.trigger.watchPath || "");
    setRecursive(Boolean(bp.trigger.recursive));
    setExtensions(bp.trigger.extensions || "");
    setCron(bp.trigger.cron || "0 9 * * 1-5");
    setNotifyCondition(bp.notifyCondition || "");
    setCreateIssueOnFinish(Boolean(bp.createIssueOnFinish));
    setNotifyDesktopOnFinish(true);
    setSteps(
      bp.steps.map((s, idx) => ({
        id: `bp_st_${idx + 1}`,
        title: s.title,
        botId: pickBotByHint(s.roleHint),
        promptTemplate: s.promptTemplate,
      })),
    );
    setShowBuilder(true);
    pushToast({ tone: "info", title: `已载入蓝图「${bp.name}」`, detail: "核对监听路径与智能体后点击保存即可启用" });
  };

  const quickDeployBlueprint = async (bp: PipelineBlueprint, e: React.MouseEvent) => {
    e.stopPropagation();
    const api = getBridge();
    if (!api?.pipelines) return;
    try {
      let resolvedWatchPath = bp.trigger.watchPath || "";
      if ((bp.trigger.kind === "git_change" || bp.trigger.kind === "folder_watch") && !resolvedWatchPath) {
        const picked = await api.pipelines.pickDir?.();
        if (!picked) {
          pushToast({ tone: "info", title: "已取消选仓", detail: "请先选择要监听的仓库或文件夹路径" });
          return;
        }
        resolvedWatchPath = picked;
      }
      if (bp.trigger.kind === "webhook_inbound" && !gwRunning) {
        await api.connect?.setGateway?.({ enabled: true, port: gwPort, host: "127.0.0.1" }).catch(() => {});
      }
      await api.pipelines.upsert({
        name: bp.name,
        description: bp.description,
        enabled: true,
        trigger: {
          kind: bp.trigger.kind,
          watchPath: resolvedWatchPath || undefined,
          recursive: bp.trigger.recursive,
          extensions: bp.trigger.extensions || undefined,
          cron: bp.trigger.cron || undefined,
        },
        notifyCondition: bp.notifyCondition || undefined,
        notifyDesktopOnFinish: true,
        createIssueOnFinish: Boolean(bp.createIssueOnFinish),
        steps: bp.steps.map((s, idx) => ({
          id: `st_${idx + 1}`,
          title: s.title,
          botId: pickBotByHint(s.roleHint),
          promptTemplate: s.promptTemplate,
        })),
      });
      await load();
      pushToast({ tone: "success", title: `已一键部署并激活「${bp.name}」` });
    } catch (err) {
      pushToast({ tone: "error", title: "一键部署失败", detail: formatError(err) });
    }
  };

  const startEditPipeline = (p: PipelineItem) => {
    setEditingId(p.id);
    setName(p.name);
    setDesc(p.description || "");
    setTriggerKind(p.trigger.kind);
    setWatchPath(p.trigger.watchPath || "");
    setRecursive(Boolean(p.trigger.recursive));
    setExtensions(p.trigger.extensions || "");
    setCron(p.trigger.cron || "0 9 * * 1-5");
    setNotifyChannelId(p.notifyChannelId || "");
    setNotifyCondition(p.notifyCondition || "");
    setNotifyDesktopOnFinish(Boolean(p.notifyDesktopOnFinish));
    setCreateIssueOnFinish(!!p.createIssueOnFinish);
    setSteps(p.steps.map((s) => ({ ...s })));
    setShowBuilder(true);
  };

  const ensureGatewayOnline = async () => {
    try {
      const r = await getBridge()?.connect?.setGateway?.({ enabled: true, port: gwPort, host: "127.0.0.1" });
      if (r?.ok) {
        setGwRunning(true);
        pushToast({ tone: "success", title: `本地入站网关已启动 (127.0.0.1:${gwPort})` });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "启动网关失败", detail: formatError(e) });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      pushToast({ tone: "warn", title: "请填写流水线名称" });
      return;
    }
    if ((triggerKind === "folder_watch" || triggerKind === "git_change") && !watchPath.trim()) {
      pushToast({
        tone: "warn",
        title: triggerKind === "git_change" ? "请先选择要监听的 Git 仓库目录" : "请先选择要监听的本地文件夹",
      });
      return;
    }
    if (triggerKind === "schedule" && !describeCronHuman(cron).valid) {
      pushToast({ tone: "warn", title: "Cron 表达式无效，请检查为 5 段格式" });
      return;
    }
    try {
      if (triggerKind === "webhook_inbound" && !gwRunning) {
        await getBridge()?.connect?.setGateway?.({ enabled: true, port: gwPort, host: "127.0.0.1" }).catch(() => {});
      }
      const existing = editingId ? list.find((x) => x.id === editingId) : undefined;
      await getBridge()?.pipelines?.upsert({
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(),
        description: desc.trim() || undefined,
        enabled: existing ? existing.enabled : true,
        trigger: {
          kind: triggerKind,
          watchPath: watchPath.trim() || undefined,
          recursive: triggerKind === "folder_watch" ? recursive : undefined,
          extensions: extensions.trim() || undefined,
          cron: triggerKind === "schedule" ? cron.trim() : undefined,
        },
        steps,
        notifyChannelId: notifyChannelId || undefined,
        notifyCondition: notifyCondition.trim() || undefined,
        notifyDesktopOnFinish,
        createIssueOnFinish,
      });
      pushToast({
        tone: "success",
        title: editingId ? `流水线「${name.trim()}」修改已保存` : `事件流水线「${name.trim()}」已创建并激活`,
      });
      setShowBuilder(false);
      resetBuilder();
      await load();
    } catch (err) {
      pushToast({ tone: "error", title: "保存失败", detail: formatError(err) });
    }
  };

  const handleRunNow = async (p: PipelineItem, customOpts?: { payload?: string; file?: string }) => {
    setRunningId(p.id);
    try {
      const rec = (await getBridge()?.pipelines?.runNow(
        p.id,
        customOpts ?? { payload: "用户在自动化流水线面板一键触发" },
      )) as PipelineRun;
      pushToast({
        tone: rec?.status === "ok" ? "success" : rec?.status === "aborted" ? "info" : "error",
        title:
          rec?.status === "ok"
            ? `流水线「${p.name}」执行完成`
            : rec?.status === "aborted"
              ? `流水线「${p.name}」已中止`
              : `流水线「${p.name}」执行异常`,
        detail: rec?.error || `共完成 ${rec?.steps?.length ?? 0} 个智能体节点`,
      });
      if (rec?.id) setExpandedRunId(rec.id);
      await load();
    } catch (err) {
      pushToast({ tone: "error", title: "执行失败", detail: formatError(err) });
    } finally {
      setRunningId(null);
    }
  };

  const jumpToPipelineSession = async (pipelineId: string, botId: string, stepId?: string, exactSessionId?: string) => {
    if (!botId) return;
    await selectBot(botId);
    setSpace("chat");
    const resolvedSid =
      exactSessionId ||
      runs
        .filter((r) => r.pipelineId === pipelineId)
        .flatMap((r) => r.steps)
        .find((st) => (stepId ? st.stepId === stepId : st.botId === botId) && st.sessionId)?.sessionId;
    if (resolvedSid) {
      await selectSession(resolvedSid);
    } else {
      pushToast({ tone: "info", title: "该节点尚无执行会话记录", detail: "先点击「立即运行」后再直达对应对话" });
    }
  };

  const moveStep = (idx: number, delta: -1 | 1) => {
    setSteps((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item!);
      return next;
    });
  };

  const insertVarIntoStep = (idx: number, token: string) => {
    setSteps((prev) =>
      prev.map((x, i) =>
        i === idx
          ? { ...x, promptTemplate: `${x.promptTemplate}${x.promptTemplate && !x.promptTemplate.endsWith(" ") ? " " : ""}${token}` }
          : x,
      ),
    );
  };

  const cronPreview = describeCronHuman(cron);

  return (
    <div className="space-y-4">
      {/* 顶部横幅 + 一句话生成流水线魔术栏 */}
      <div className="craft-card specular-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
              <Workflow className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">事件驱动多智能体流水线</h2>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-secondary)]">
                  {list.filter((x) => x.enabled).length} 运行监听中
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] ${
                    gwRunning ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                  }`}
                >
                  {gwRunning ? `Webhook 网关在线 :${gwPort}` : "入站网关按需自启"}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                支持目录递归监听、Git 提交、Cron 定时与入站 Webhook；内置条件静默门控、实时节点进度与一键中止
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
            <button
              type="button"
              onClick={() => {
                if (showBuilder) {
                  setShowBuilder(false);
                  resetBuilder();
                } else {
                  resetBuilder();
                  setShowBuilder(true);
                }
              }}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              新建自动化流水线
            </button>
          </div>
        </div>

        {/* 一句话自然语言自动装配 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleGenerateFromNL();
          }}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-3 py-2"
        >
          <Wand2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input
            value={nlPrompt}
            onChange={(e) => setNlPrompt(e.target.value)}
            placeholder="一句话装配自动化：例如「每当桌面放进 PDF 发票，先提取金额再建看板单并推飞书」…"
            className="min-w-[220px] flex-1 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />
          <button
            type="submit"
            disabled={!nlPrompt.trim()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-40"
          >
            <Sparkles className="h-3 w-3" />
            自动装配
          </button>
        </form>
        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
          <span className="text-[var(--fg-muted)]">试试：</span>
          {NL_EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => void handleGenerateFromNL(ex)}
              className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 py-0.5 text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      {/* 场景蓝图 */}
      {blueprints.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-secondary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
            一键场景蓝图（点击卡片载入微调，或点右侧「一键启用」直接部署）
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {blueprints.map((bp) => {
              const tMeta = TRIGGER_META[bp.trigger.kind];
              return (
                <div
                  key={bp.id}
                  onClick={() => applyBlueprint(bp)}
                  className="craft-card group cursor-pointer rounded-2xl p-3.5 text-left transition-all hover:border-[var(--accent)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--fg-primary)] group-hover:text-[var(--accent)]">
                      {bp.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {bp.badge}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => void quickDeployBlueprint(bp, e)}
                        className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        {bp.trigger.kind === "git_change" ? "选仓启用" : "一键启用"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">{bp.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-[var(--fg-secondary)]">
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{tMeta?.label}</span>
                    {bp.steps.map((s, idx) => (
                      <React.Fragment key={idx}>
                        <ArrowRight className="h-2.5 w-2.5 text-[var(--fg-muted)]" />
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{s.title}</span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 流水线新建 / 编辑构建器 */}
      {showBuilder && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="craft-card space-y-4 rounded-2xl p-4 ring-1 ring-[var(--border-strong)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--fg-primary)]">
              {editingId ? "编辑事件自动化流水线" : "配置多智能体事件流水线"}
            </span>
            <button
              type="button"
              onClick={() => {
                setShowBuilder(false);
                resetBuilder();
              }}
              className="cursor-pointer text-xs text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
            >
              收起
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">流水线名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：Git 新提交自动 Code Review"
                required
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">简介（可选）</label>
              <input
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="说明这条流水线自动处理什么业务场景"
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {/* 5 类触发器选择 */}
          <div>
            <label className="mb-1.5 block text-[11px] text-[var(--fg-muted)]">1. 选择触发方式</label>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              {(Object.keys(TRIGGER_META) as TriggerKind[]).map((k) => {
                const { label, desc: d, Icon } = TRIGGER_META[k];
                const active = triggerKind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTriggerKind(k)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition-all ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Icon className="h-3.5 w-3.5 text-[var(--accent)]" />
                      {label}
                    </div>
                    <div className="mt-1 text-[10px] leading-snug text-[var(--fg-muted)]">{d}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {(triggerKind === "folder_watch" || triggerKind === "git_change") && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
                    {triggerKind === "git_change" ? "监听的 Git 仓库目录" : "监听的本地文件夹"}
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={watchPath}
                      onChange={(e) => setWatchPath(e.target.value)}
                      placeholder={triggerKind === "git_change" ? "/path/to/repo" : "~/Downloads"}
                      className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const dir = await getBridge()?.pipelines?.pickDir();
                        if (dir) setWatchPath(dir);
                      }}
                      className="cursor-pointer rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                    >
                      选目录
                    </button>
                  </div>
                </div>
                {triggerKind === "folder_watch" && (
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">扩展名过滤（逗号分隔）</label>
                    <input
                      value={extensions}
                      onChange={(e) => setExtensions(e.target.value)}
                      placeholder=".pdf,.md,.txt,.csv"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                )}
              </div>
              {triggerKind === "folder_watch" && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--fg-secondary)]">
                  <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} />
                  <span>递归监听子目录（自动等待大文件写入稳定后再触发）</span>
                </label>
              )}
            </div>
          )}

          {triggerKind === "schedule" && (
            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={cron}
                  onChange={(e) => setCron(e.target.value)}
                  placeholder="5 段 Cron（如 0 9 * * 1-5）"
                  className="w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
                {CRON_CHIPS.map((c) => (
                  <button
                    key={c.cron}
                    type="button"
                    onClick={() => setCron(c.cron)}
                    className={`cursor-pointer rounded-md border px-2 py-1 text-[10.5px] ${
                      cron.trim() === c.cron
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className={`text-[11px] ${cronPreview.valid ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                {cronPreview.summary}
                {cronPreview.nextRunText ? ` · 下次执行：${cronPreview.nextRunText}` : ""}
              </div>
            </div>
          )}

          {/* 多步骤节点编排（带一键变量芯片、超时与失败继续） */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-[var(--fg-muted)]">
                2. 多智能体串联步骤（点击下方变量芯片一键插入，无需手拼）
              </label>
              <button
                type="button"
                onClick={() =>
                  setSteps((prev) => [
                    ...prev,
                    {
                      id: `st_${prev.length + 1}_${Date.now().toString(36).slice(-3)}`,
                      title: `步骤 ${prev.length + 1} · 接力处理`,
                      botId: bots[prev.length % Math.max(1, bots.length)]?.id ?? "",
                      promptTemplate: "基于上一步产出继续完善：\n\n{{prev.output}}",
                    },
                  ])
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
              >
                <Plus className="h-3 w-3" />
                添加接力节点
              </button>
            </div>

            {steps.map((st, idx) => (
              <div
                key={st.id}
                className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent-soft)] font-mono text-[10px] font-bold text-[var(--accent)]">
                    {idx + 1}
                  </span>
                  <input
                    value={st.title}
                    onChange={(e) =>
                      setSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                    }
                    className="min-w-[140px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none"
                  />
                  <select
                    value={st.botId}
                    onChange={(e) =>
                      setSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, botId: e.target.value } : x)))
                    }
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none"
                  >
                    {bots.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}（{b.role}）
                      </option>
                    ))}
                  </select>
                  {steps.length > 1 && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveStep(idx, -1)}
                        title="上移步骤"
                        className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === steps.length - 1}
                        onClick={() => moveStep(idx, 1)}
                        title="下移步骤"
                        className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                        title="删除步骤"
                        className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* 一键插入变量芯片 + 失败继续/超时 */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[var(--fg-muted)]">插入变量：</span>
                    {TEMPLATE_VARS.map((v) => (
                      <button
                        key={v.token}
                        type="button"
                        onClick={() => insertVarIntoStep(idx, v.token)}
                        className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        +{v.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[var(--fg-muted)]">
                    <label className="inline-flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(st.continueOnError)}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, continueOnError: e.target.checked } : x)),
                          )
                        }
                      />
                      <span>失败继续</span>
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <span>超时</span>
                      <input
                        type="number"
                        min={15}
                        max={600}
                        value={st.timeoutSec ?? 180}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, timeoutSec: Number(e.target.value) || 180 } : x)),
                          )
                        }
                        className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-primary)] outline-none"
                      />
                      <span>秒</span>
                    </label>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={st.promptTemplate}
                  onChange={(e) =>
                    setSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, promptTemplate: e.target.value } : x)))
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            ))}
          </div>

          {/* 3. 条件门控 + 推送渠道 + 桌面通知 + 建单 */}
          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <input
                  value={notifyCondition}
                  onChange={(e) => setNotifyCondition(e.target.value)}
                  placeholder="条件门控（可选，如 P0|失败|异常；命中才推渠道/建单，否则静默）"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-[var(--fg-muted)]">推送渠道：</span>
                <select
                  value={notifyChannelId}
                  onChange={(e) => setNotifyChannelId(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
                >
                  <option value="">不推送外部渠道</option>
                  {channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name}（{ch.kind}）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--fg-secondary)]">
                  <input
                    type="checkbox"
                    checked={createIssueOnFinish}
                    onChange={(e) => setCreateIssueOnFinish(e.target.checked)}
                  />
                  <KanbanSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                  完成后自动生成任务看板单
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--fg-secondary)]">
                  <input
                    type="checkbox"
                    checked={notifyDesktopOnFinish}
                    onChange={(e) => setNotifyDesktopOnFinish(e.target.checked)}
                  />
                  <Bell className="h-3.5 w-3.5 text-[var(--accent)]" />
                  完成后发本机桌面通知
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowBuilder(false);
                    resetBuilder();
                  }}
                  className="cursor-pointer rounded-xl px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                >
                  取消
                </button>
                <button type="submit" className="btn-apex-primary cursor-pointer rounded-xl px-4 py-1.5 text-xs font-semibold">
                  {editingId ? "保存修改" : "保存并启用流水线"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* 已创建的流水线列表（含实时发光节点进度流 + 模拟试跑 + 一键中止） */}
      <div className="space-y-2.5">
        {list.length === 0 ? (
          <div className="craft-card rounded-2xl p-6 text-center text-xs text-[var(--fg-muted)]">
            还没有事件流水线——直接在上方用一句话生成，或点击任意蓝图「一键启用」即可 5 秒装配。
          </div>
        ) : (
          list.map((p) => {
            const tMeta = TRIGGER_META[p.trigger.kind];
            const webhookUrl = p.trigger.webhookToken
              ? `http://127.0.0.1:${gwPort}/pipelines/${p.trigger.webhookToken}`
              : null;
            const isRunning = Boolean(p.liveProgress || runningId === p.id || p.lastStatus === "running");
            const schedInfo = p.trigger.kind === "schedule" && p.trigger.cron ? describeCronHuman(p.trigger.cron) : null;

            return (
              <div
                key={p.id}
                className={`craft-card space-y-2.5 rounded-2xl p-3.5 transition-colors ${
                  isRunning ? "border-[var(--accent)]/60 ring-1 ring-[var(--accent)]/25" : ""
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--fg-primary)]">{p.name}</span>
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {tMeta?.label}
                      </span>
                      {schedInfo?.valid && (
                        <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-secondary)]">
                          {schedInfo.summary}
                        </span>
                      )}
                      {p.notifyCondition && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          <Filter className="h-2.5 w-2.5" />
                          门控: {p.notifyCondition}
                        </span>
                      )}
                      {p.createIssueOnFinish && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                          自动建单
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-[var(--fg-muted)]">累计 {p.runCount} 次</span>
                    </div>
                    {p.description && <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{p.description}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isRunning ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.pipelines?.cancel?.(p.id);
                          pushToast({ tone: "info", title: `正在中止「${p.name}」` });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        中止
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRunNow(p)}
                          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <Play className="h-3 w-3" />
                          立即运行
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTestRunTarget(p);
                            setTestFile("");
                          }}
                          title="指定测试文件或自定义 Webhook JSON 载荷试跑"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          <FlaskConical className="h-3 w-3" />
                          模拟试跑
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditPipeline(p)}
                      title="编辑触发条件与智能体节点"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
                    >
                      <Pencil className="h-3 w-3" />
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.pipelines?.setEnabled(p.id, !p.enabled);
                        await load();
                      }}
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)]"
                    >
                      {p.enabled ? "暂停" : "恢复"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.pipelines?.remove(p.id);
                        await load();
                      }}
                      className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 实时发光可视化节点流程图 */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                    {p.trigger.watchPath
                      ? `${p.trigger.watchPath}${p.trigger.recursive ? " (递归)" : ""}`
                      : p.trigger.cron
                        ? `CRON ${p.trigger.cron}`
                        : webhookUrl
                          ? "POST /pipelines/..."
                          : "手动触发"}
                  </span>
                  {p.steps.map((s, sIdx) => {
                    const botName = bots.find((b) => b.id === s.botId)?.name || "主控";
                    const stState = p.liveProgress?.stepStatuses?.[sIdx];
                    const nodeCls =
                      stState === "running"
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)] shadow-[0_0_12px_var(--accent-soft)]"
                        : stState === "ok"
                          ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                          : stState === "error"
                            ? "border-rose-500/45 bg-rose-500/12 text-rose-600 dark:text-rose-300"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-[var(--fg-primary)] hover:border-[var(--accent)]";
                    return (
                      <React.Fragment key={s.id}>
                        <ArrowRight
                          className={`h-3 w-3 ${stState === "running" ? "animate-pulse text-[var(--accent)]" : "text-[var(--fg-muted)]"}`}
                        />
                        <button
                          type="button"
                          onClick={() => void jumpToPipelineSession(p.id, s.botId, s.id)}
                          title="点击查看该节点最近一次执行的完整对话"
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 transition-all ${nodeCls}`}
                        >
                          {stState === "running" && <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />}
                          {stState === "ok" && <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
                          <span>{s.title}</span>
                          <span className="text-[var(--accent)]">@{botName}</span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                  {(p.notifyChannelId || p.createIssueOnFinish) && (
                    <>
                      <ArrowRight className="h-3 w-3 text-[var(--fg-muted)]" />
                      <span className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)]/70 px-2 py-0.5 text-[10.5px] text-[var(--fg-muted)]">
                        {[
                          p.notifyCondition ? "条件门控" : null,
                          p.notifyChannelId ? "推送渠道" : null,
                          p.createIssueOnFinish ? "看板建单" : null,
                        ]
                          .filter(Boolean)
                          .join(" → ")}
                      </span>
                    </>
                  )}
                </div>

                {webhookUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                    <span className="min-w-0 truncate">{webhookUrl}</span>
                    <div className="flex items-center gap-1.5 font-sans">
                      {!gwRunning && (
                        <button
                          type="button"
                          onClick={() => void ensureGatewayOnline()}
                          className="inline-flex cursor-pointer items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-medium text-amber-600 ring-1 ring-amber-400/40 dark:text-amber-300"
                        >
                          <Server className="h-3 w-3" />
                          启动网关使链接生效
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.system?.copy?.(
                            `curl -X POST "${webhookUrl}" -H "Content-Type: application/json" -d '{"event":"alert","detail":"test"}'`,
                          );
                          pushToast({ tone: "success", title: "已复制 Webhook cURL 触发命令" });
                        }}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--accent)]"
                      >
                        <Copy className="h-3 w-3" />
                        复制 cURL
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 模拟数据 / 测试文件试跑弹窗 */}
      {testRunTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setTestRunTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="craft-float anim-enter w-full max-w-lg space-y-3 rounded-3xl p-5 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
                <FlaskConical className="h-4 w-4 text-[var(--accent)]" />
                <span>模拟试跑 · {testRunTarget.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setTestRunTarget(null)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">模拟触发文件（可选，填入 &#123;&#123;trigger.file&#125;&#125;）</label>
              <div className="flex gap-2">
                <input
                  value={testFile}
                  onChange={(e) => setTestFile(e.target.value)}
                  placeholder="留空或点击右侧挑选一个真实本地文件"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const fp = await getBridge()?.pipelines?.pickFile?.();
                    if (fp) setTestFile(fp);
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  选文件
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">模拟触发载荷（填入 &#123;&#123;trigger.payload&#125;&#125;）</label>
              <textarea
                rows={4}
                value={testPayload}
                onChange={(e) => setTestPayload(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTestRunTarget(null)}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = testRunTarget;
                  const opts = { payload: testPayload.trim() || undefined, file: testFile.trim() || undefined };
                  setTestRunTarget(null);
                  void handleRunNow(target, opts);
                }}
                className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 font-semibold"
              >
                <Play className="h-3.5 w-3.5" />
                立即带数据试跑
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 最近执行追踪 */}
      {runs.length > 0 && (
        <div className="craft-card space-y-2.5 rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-primary)]">
            <History className="h-3.5 w-3.5 text-[var(--accent)]" />
            最近流水线执行记录（点击展开分步详情 · {runs.length}）
          </div>
          <div className="space-y-2">
            {runs.slice(0, 10).map((r) => {
              const expanded = expandedRunId === r.id;
              return (
                <div
                  key={r.id}
                  className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedRunId(expanded ? null : r.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-elevated)]/40"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                      )}
                      <CheckCircle2
                        className={`h-3.5 w-3.5 shrink-0 ${
                          r.status === "ok"
                            ? "text-emerald-400"
                            : r.status === "aborted"
                              ? "text-amber-400"
                              : "text-rose-400"
                        }`}
                      />
                      <span className="truncate font-medium text-[var(--fg-primary)]">{r.pipelineName}</span>
                      <span className="text-[10.5px] text-[var(--fg-muted)]">{r.steps.length} 步</span>
                      {r.conditionMatched === false && (
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.2 text-[10px] text-[var(--fg-muted)]">
                          未命中门控·静默
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {Math.max(0.1, (r.finishedAt - r.startedAt) / 1000).toFixed(1)}s
                    </span>
                  </button>

                  {expanded && (
                    <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                      {r.steps.map((st, idx) => {
                        const botName = bots.find((b) => b.id === st.botId)?.name || "主控";
                        return (
                          <div
                            key={`${st.stepId}-${idx}`}
                            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--fg-primary)]">
                                #{idx + 1} {st.title} · <span className="text-[var(--accent)]">@{botName}</span>
                              </span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] text-[var(--fg-muted)]">
                                  {(st.durationMs / 1000).toFixed(1)}s
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void jumpToPipelineSession(r.pipelineId, st.botId, st.stepId, st.sessionId)}
                                  className="inline-flex cursor-pointer items-center gap-0.5 text-[10.5px] text-[var(--accent)] hover:underline"
                                >
                                  完整会话
                                  <ArrowUpRight className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                            <div className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                              {st.error || st.outputPreview || "（已完成）"}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
