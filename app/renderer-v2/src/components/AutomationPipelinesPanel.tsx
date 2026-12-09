import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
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
  Trash2,
  Webhook,
  Workflow,
  Zap,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

type TriggerKind = "folder_watch" | "git_change" | "webhook_inbound" | "manual";

interface PipelineStep {
  id: string;
  title: string;
  botId: string;
  promptTemplate: string;
}

interface PipelineItem {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  trigger: {
    kind: TriggerKind;
    watchPath?: string;
    extensions?: string;
    webhookToken?: string;
    debounceMs?: number;
  };
  steps: PipelineStep[];
  notifyChannelId?: string;
  createIssueOnFinish?: boolean;
  lastRunAt?: number;
  lastStatus?: "ok" | "error" | "running";
  runCount: number;
}

interface PipelineBlueprint {
  id: string;
  name: string;
  description: string;
  badge: string;
  trigger: { kind: TriggerKind; watchPath?: string; extensions?: string; debounceMs?: number };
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
  status: "ok" | "error";
  steps: Array<{
    stepId: string;
    title: string;
    botId: string;
    status: "ok" | "error";
    outputPreview: string;
    durationMs: number;
    error?: string;
  }>;
  notifiedChannel?: boolean;
  error?: string;
}

const TRIGGER_META: Record<
  TriggerKind,
  { label: string; desc: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  folder_watch: { label: "目录文件监听", desc: "指定文件夹有新增或修改文件时自动触发", Icon: FolderOpen },
  git_change: { label: "Git 提交监听", desc: "监听 .git/logs/HEAD 与全分支提交变动", Icon: GitBranch },
  webhook_inbound: { label: "入站 Webhook", desc: "生成能力链接供 GitHub Actions / n8n / 告警调用", Icon: Webhook },
  manual: { label: "一键手动触发", desc: "随时在面板或 ⌘K 一键拉起多智能体接力", Icon: Zap },
};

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

  // Builder / Editor state
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [triggerKind, setTriggerKind] = useState<TriggerKind>("folder_watch");
  const [watchPath, setWatchPath] = useState("");
  const [extensions, setExtensions] = useState(".md,.pdf,.txt,.ts");
  const [notifyChannelId, setNotifyChannelId] = useState("");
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
    setExtensions(".md,.pdf,.txt,.ts");
    setNotifyChannelId("");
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

  const applyBlueprint = (bp: PipelineBlueprint) => {
    setEditingId(null);
    setName(bp.name);
    setDesc(bp.description);
    setTriggerKind(bp.trigger.kind);
    setWatchPath(bp.trigger.watchPath || "");
    setExtensions(bp.trigger.extensions || "");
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
      if (bp.trigger.kind === "webhook_inbound" && !gwRunning) {
        await api.connect?.setGateway?.({ enabled: true, port: gwPort, host: "127.0.0.1" }).catch(() => {});
      }
      await api.pipelines.upsert({
        name: bp.name,
        description: bp.description,
        enabled: true,
        trigger: {
          kind: bp.trigger.kind,
          watchPath: bp.trigger.watchPath || undefined,
          extensions: bp.trigger.extensions || undefined,
        },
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
    setExtensions(p.trigger.extensions || "");
    setNotifyChannelId(p.notifyChannelId || "");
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
          extensions: extensions.trim() || undefined,
        },
        steps,
        notifyChannelId: notifyChannelId || undefined,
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

  const handleRunNow = async (p: PipelineItem) => {
    setRunningId(p.id);
    try {
      const rec = (await getBridge()?.pipelines?.runNow(p.id, "用户在自动化流水线面板一键触发")) as PipelineRun;
      pushToast({
        tone: rec?.status === "ok" ? "success" : "error",
        title: rec?.status === "ok" ? `流水线「${p.name}」执行完成` : `流水线「${p.name}」执行异常`,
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

  const jumpToPipelineSession = async (pipelineId: string, botId: string) => {
    if (!botId) return;
    await selectBot(botId);
    setSpace("chat");
    await selectSession(`pipe-${pipelineId}-${botId}`);
  };

  return (
    <div className="space-y-4">
      {/* 顶部横幅 */}
      <div className="craft-card specular-card rounded-2xl p-4">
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
                    gwRunning ? "bg-emerald-500/15 text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                  }`}
                >
                  {gwRunning ? `Webhook 网关在线 :${gwPort}` : "入站网关按需自启"}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                目录变动、Git 全分支提交或外部 Webhook 自动唤醒多个智能体接力协作，支持一键沉淀看板任务单或直推飞书/钉钉/企微/Slack/Discord
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)]"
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
              {showBuilder ? "收起编排器" : "新建自动化流水线"}
            </button>
          </div>
        </div>
      </div>

      {/* 场景蓝图一键装配 */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-secondary)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
          一键场景蓝图（点击卡片载入微调，或点右侧「一键启用」直接部署）
        </div>
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {blueprints.map((bp) => (
            <div
              key={bp.id}
              onClick={() => applyBlueprint(bp)}
              className="craft-card group cursor-pointer rounded-2xl p-3.5 text-left transition-all hover:border-[var(--accent)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--fg-primary)] group-hover:text-[var(--accent)]">
                  {bp.name}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                    {bp.badge}
                  </span>
                  {bp.trigger.kind === "manual" || bp.trigger.kind === "webhook_inbound" || bp.trigger.watchPath ? (
                    <button
                      type="button"
                      onClick={(e) => void quickDeployBlueprint(bp, e)}
                      className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      一键启用
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        applyBlueprint(bp);
                      }}
                      className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      选仓启用
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">{bp.description}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-[var(--fg-secondary)]">
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5">{TRIGGER_META[bp.trigger.kind]?.label}</span>
                {bp.steps.map((s, i) => (
                  <React.Fragment key={i}>
                    <ArrowRight className="h-2.5 w-2.5 text-[var(--fg-muted)]" />
                    <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5">{s.title}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 可视化多步编排 / 在线编辑器 */}
      {showBuilder && (
        <form onSubmit={handleSave} className="craft-card space-y-3 rounded-2xl p-4 ring-1 ring-[var(--border-strong)]">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--fg-primary)]">
            <span>{editingId ? `编辑流水线 · ${name}` : "编排新流水线"}</span>
            {editingId && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] text-amber-300">编辑模式</span>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="流水线名称（如：新提交自动 Code Review）"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="简短说明（可选）"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {(Object.keys(TRIGGER_META) as TriggerKind[]).map((k) => {
              const Meta = TRIGGER_META[k];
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
                  <Meta.Icon className={`h-4 w-4 ${active ? "text-[var(--accent)]" : "text-[var(--fg-muted)]"}`} />
                  <div className="mt-1 text-xs font-semibold">{Meta.label}</div>
                  <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">{Meta.desc}</div>
                </button>
              );
            })}
          </div>

          {(triggerKind === "folder_watch" || triggerKind === "git_change") && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              <div className="flex gap-1.5 md:col-span-2">
                <input
                  value={watchPath}
                  onChange={(e) => setWatchPath(e.target.value)}
                  placeholder={triggerKind === "git_change" ? "选择本地 Git 仓库根目录" : "选择监听文件夹（如 ~/Downloads）"}
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const dir = await getBridge()?.pipelines?.pickDir?.();
                    if (dir) setWatchPath(dir);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs text-[var(--fg-primary)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  选目录
                </button>
              </div>
              {triggerKind === "folder_watch" && (
                <input
                  value={extensions}
                  onChange={(e) => setExtensions(e.target.value)}
                  placeholder="后缀过滤如 .md,.pdf（可留空）"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              )}
            </div>
          )}

          {/* 多智能体接力节点 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--fg-secondary)]">
                多智能体执行节点（支持变量 `{"{{trigger.payload}}"}` / `{"{{trigger.file}}"}` / `{"{{prev.output}}"}`）
              </span>
              <button
                type="button"
                onClick={() =>
                  setSteps((prev) => [
                    ...prev,
                    {
                      id: `st_${Date.now()}`,
                      title: `步骤 ${prev.length + 1} · 接力处理`,
                      botId: bots[0]?.id ?? "",
                      promptTemplate: "基于上一步产出继续完善并输出最终结论：\n\n{{prev.output}}",
                    },
                  ])
                }
                className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
              >
                + 添加接力节点
              </button>
            </div>
            {steps.map((st, idx) => (
              <div key={st.id} className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
                    #{idx + 1}
                  </span>
                  <input
                    value={st.title}
                    onChange={(e) =>
                      setSteps((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                    }
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none"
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
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                      className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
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

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--fg-muted)]">推送渠道：</span>
                <select
                  value={notifyChannelId}
                  onChange={(e) => setNotifyChannelId(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--fg-primary)] outline-none"
                >
                  <option value="">不推送外部渠道</option>
                  {channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name}（{ch.kind}）
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--fg-secondary)]">
                <input
                  type="checkbox"
                  checked={createIssueOnFinish}
                  onChange={(e) => setCreateIssueOnFinish(e.target.checked)}
                />
                <KanbanSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                完成后自动生成任务看板单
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
        </form>
      )}

      {/* 已创建的流水线列表 */}
      <div className="space-y-2.5">
        {list.length === 0 ? (
          <div className="craft-card rounded-2xl p-6 text-center text-xs text-[var(--fg-muted)]">
            还没有事件流水线——点击上方任意蓝图「一键启用」或载入微调即可 5 秒装配。
          </div>
        ) : (
          list.map((p) => {
            const tMeta = TRIGGER_META[p.trigger.kind];
            const webhookUrl = p.trigger.webhookToken
              ? `http://127.0.0.1:${gwPort}/pipelines/${p.trigger.webhookToken}`
              : null;
            return (
              <div key={p.id} className="craft-card rounded-2xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--fg-primary)]">{p.name}</span>
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {tMeta?.label}
                      </span>
                      {p.createIssueOnFinish && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">
                          自动建单
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-[var(--fg-muted)]">累计 {p.runCount} 次</span>
                    </div>
                    {p.description && <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{p.description}</p>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={runningId === p.id}
                      onClick={() => void handleRunNow(p)}
                      className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                    >
                      {runningId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                      立即运行
                    </button>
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

                {/* 节点流览（点击任意节点直达对应会话！） */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                    {p.trigger.watchPath || (webhookUrl ? "POST /pipelines/..." : "手动触发")}
                  </span>
                  {p.steps.map((s) => {
                    const botName = bots.find((b) => b.id === s.botId)?.name || "主控";
                    return (
                      <React.Fragment key={s.id}>
                        <ArrowRight className="h-3 w-3 text-[var(--fg-muted)]" />
                        <button
                          type="button"
                          onClick={() => void jumpToPipelineSession(p.id, s.botId)}
                          title="点击查看该节点的完整历史对话记录"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 py-0.5 text-[var(--fg-primary)] hover:border-[var(--accent)]"
                        >
                          <span>{s.title}</span>
                          <span className="text-[var(--accent)]">@{botName}</span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>

                {webhookUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                    <span className="min-w-0 truncate">{webhookUrl}</span>
                    <div className="flex items-center gap-1.5 font-sans">
                      {!gwRunning && (
                        <button
                          type="button"
                          onClick={() => void ensureGatewayOnline()}
                          className="inline-flex cursor-pointer items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-medium text-amber-300 ring-1 ring-amber-400/40"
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

      {/* 最近执行追踪（支持点击展开每步详细产出 + 直达执行会话） */}
      {runs.length > 0 && (
        <div className="craft-card rounded-2xl p-4 space-y-2.5">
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
                        className={`h-3.5 w-3.5 shrink-0 ${r.status === "ok" ? "text-emerald-400" : "text-rose-400"}`}
                      />
                      <span className="truncate font-medium text-[var(--fg-primary)]">{r.pipelineName}</span>
                      <span className="text-[10.5px] text-[var(--fg-muted)]">{r.steps.length} 步</span>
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
                                  onClick={() => void jumpToPipelineSession(r.pipelineId, st.botId)}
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
