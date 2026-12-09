import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  Clock,
  Radio,
  BookOpen,
  Brain,
  Sparkles,
  Plug,
  Sliders,
  Shield,
  KeyRound,
  Info,
  Plus,
  Trash2,
  RefreshCw,
  Play,
  Check,
  Search,
  Cpu,
  Palette,
  Download,
  Loader2,
  Pencil,
  X,
  Smartphone,
  LayoutGrid,
  Terminal,
  Blocks,
  Workflow,
  AudioLines,
  Copy,
} from "lucide-react";
import { useAppStore, type SpaceId } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { RoutineCalendar } from "./RoutineCalendar";
import { LocalMcpServerCard } from "./ExtremePanels";
import { SectionAbout, SectionGeneral, SectionSecurity } from "./SystemSettingsSections";
import { MemoryBrainGraphView } from "./MemoryBrainGraphView";
import { TeamPlaybooksStudio } from "./TeamPlaybooksStudio";
import { ComputeMeshPanel } from "./ComputeMeshPanel";
import { MobileCompanionPanel } from "./MobileCompanionPanel";
import { CodingCliHub } from "./CodingCliHub";
import { IntegrationsHub } from "./IntegrationsHub";
import { AutomationPipelinesPanel } from "./AutomationPipelinesPanel";
import { VoiceAndVectorSection } from "./VoiceAndVectorSection";

interface ProviderRow {
  id: string;
  name: string;
  kind?: string;
  model?: string;
  baseUrl?: string;
  isDefault?: boolean;
}

interface DiscoveredModel {
  id: string;
  source: "ollama" | "lmstudio";
  name: string;
  model: string;
  baseUrl: string;
}

interface DiscoveryReport {
  ollama?: { online: boolean; models: DiscoveredModel[] };
  lmstudio?: { online: boolean; models: DiscoveredModel[] };
  codingClis?: Array<{ id: string; label: string; installed: boolean }>;
}

interface RoutineTaskRow {
  id: string;
  name: string;
  cron?: string;
  prompt?: string;
  enabled?: boolean;
}

interface ChannelRow {
  id: string;
  name: string;
  kind: "telegram" | "feishu" | "dingtalk" | "wecom" | "slack" | "discord" | "email";
  botId?: string;
  enabled?: boolean;
  supportsInbound?: boolean;
  running?: boolean;
  transportLabel?: string;
  lastError?: string;
}

interface KbFolderRow {
  id: string;
  name: string;
  path: string;
  fileCount?: number;
  chunkCount?: number;
}

interface KbHitRow {
  relPath: string;
  startLine: number;
  endLine: number;
  score: number;
  snippet: string;
}

interface GenericHubRow {
  id?: string;
  key?: string;
  name?: string;
  label?: string;
  kind?: string;
  content?: string;
  description?: string;
  value?: string;
  command?: string;
  url?: string;
  note?: string;
  botId?: string;
  enabled?: boolean;
  builtin?: boolean;
}

interface AuditRow {
  action?: string;
  cap?: string;
  args?: string;
  detail?: string;
  granted?: boolean;
}

interface AppInfoMeta {
  version: string;
  channel: string;
  schema: number;
  update?: { available: boolean; message: string };
}

interface UpdateResultState {
  available: boolean;
  currentVersion?: string;
  latestVersion?: string;
  releaseUrl?: string;
  notes?: string;
  message: string;
}

interface HubSpec {
  title: string;
  desc: string;
  items: Array<{ id: string; label: string; Icon: React.ComponentType<{ className?: string }> }>;
}

const HUB_SPECS: Record<Exclude<SpaceId, "chat" | "mission" | "inbox" | "board">, HubSpec> = {
  automation: {
    title: "自动化",
    desc: "事件驱动多智能体流水线、定时例行与 7 渠道双向远程遥控",
    items: [
      { id: "pipelines", label: "事件触发流水线", Icon: Workflow },
      { id: "tasks", label: "例行定时任务", Icon: Clock },
      { id: "channels", label: "7 渠道双向遥控", Icon: Radio },
    ],
  },
  assets: {
    title: "资产库",
    desc: "本地知识库倒排索引与长期记忆",
    items: [
      { id: "kb", label: "本地知识库", Icon: BookOpen },
      { id: "memory", label: "记忆中心", Icon: Brain },
    ],
  },
  capabilities: {
    title: "能力中心",
    desc: "全域应用集成、Coding CLI 生态、组织剧本、多机算力与 MCP",
    items: [
      { id: "integrations", label: "应用集成中心", Icon: Blocks },
      { id: "cli", label: "Coding CLI 引擎", Icon: Terminal },
      { id: "playbooks", label: "组织剧本画廊", Icon: LayoutGrid },
      { id: "compute", label: "多机算力机房", Icon: Cpu },
      { id: "skills", label: "技能管理", Icon: Sparkles },
      { id: "mcp", label: "MCP 生态", Icon: Plug },
    ],
  },
  settings: {
    title: "设置中心",
    desc: "模型、语音向量、外观通知、安全雷达、手机伴侣与同步备份",
    items: [
      { id: "models", label: "模型与供应商", Icon: Sliders },
      { id: "voice", label: "语音、向量与项目", Icon: AudioLines },
      { id: "general", label: "外观与通知", Icon: Palette },
      { id: "security", label: "权限、密钥与安全", Icon: Shield },
      { id: "mobile", label: "手机伴侣与同步", Icon: Smartphone },
      { id: "env", label: "环境变量", Icon: KeyRound },
      { id: "about", label: "备份与关于", Icon: Info },
    ],
  },
};

function SectionModels() {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const [list, setList] = useState<ProviderRow[]>([]);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gpt-4o-mini");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [testingNew, setTestingNew] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "info" | "ok" | "err"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveryReport | null>(null);

  const load = async () => {
    const res = (await getBridge()?.providers.list()) ?? [];
    setList(res as ProviderRow[]);
  };
  useEffect(() => { void load(); }, []);

  const runScan = async () => {
    setScanning(true);
    try {
      const r = await getBridge()?.discovery.scan();
      setDiscovered(r);
    } finally {
      setScanning(false);
    }
  };

  const [editingKind, setEditingKind] = useState<string>("openai-compat");
  const resetForm = () => {
    setEditingId(null);
    setEditingKind("openai-compat");
    setName("");
    setBaseUrl("https://api.openai.com/v1");
    setApiKey("");
    setModel("gpt-4o-mini");
  };

  const startEdit = (p: ProviderRow) => {
    setEditingId(p.id);
    setEditingKind(p.kind || "openai-compat");
    setName(p.name || "");
    setBaseUrl(p.kind === "cli" ? (p.baseUrl || "") : (p.baseUrl || "https://api.openai.com/v1"));
    setModel(p.model || "");
    setApiKey("");
    setMsg({ tone: "info", text: `正在编辑「${p.name}」（API Key 留空则保持原密钥不变）` });
  };

  const handleTestDraft = async () => {
    if (!baseUrl.trim() || !model.trim() || testingNew) return;
    setTestingNew(true);
    try {
      const r = (await getBridge()?.providers.testConfig({
        kind: "openai-compat",
        name: name.trim() || "测试配置",
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
      })) as { ok?: boolean; detail?: string; error?: string } | undefined;
      setMsg(
        r?.ok
          ? { tone: "ok", text: r?.detail || "连接测试通过，可放心保存" }
          : { tone: "err", text: `连接失败：${r?.detail || r?.error || "未知错误"}` },
      );
    } catch (err) {
      setMsg({ tone: "err", text: formatError(err) });
    } finally {
      setTestingNew(false);
    }
  };

  const saveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !model.trim()) return;
    try {
      if (editingId) {
        const cleanUrl = baseUrl.trim();
        await getBridge()?.providers.update(editingId, {
          name: name.trim(),
          ...(editingKind === "cli" ? (cleanUrl ? { baseUrl: cleanUrl } : {}) : { baseUrl: cleanUrl }),
          model: model.trim(),
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        });
        pushToast({ tone: "success", title: `已更新模型供应商「${name.trim()}」` });
        resetForm();
      } else {
        await getBridge()?.providers.add({
          kind: "openai-compat",
          name: name.trim(),
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
          model: model.trim(),
        });
        pushToast({ tone: "success", title: `已添加模型供应商「${name.trim()}」` });
        resetForm();
      }
      setMsg(null);
      await load();
    } catch (err) {
      setMsg({ tone: "err", text: formatError(err) });
    }
  };

  const localModels = [
    ...(discovered?.ollama?.models ?? []),
    ...(discovered?.lmstudio?.models ?? []),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">模型与供应商</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">API Key 通过系统钥匙串安全加密存储（拒绝明文降级）；支持添加、编辑与连通性预检。</p>
        </div>
        <button
          type="button"
          onClick={() => void runScan()}
          disabled={scanning}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]"
        >
          <Cpu className={`h-3.5 w-3.5 text-[var(--accent)] ${scanning ? "animate-spin" : ""}`} />
          {scanning ? "探测中…" : "一键探测本机 Ollama / CLI"}
        </button>
      </div>
      {msg && (
        <div
          className={`rounded-xl px-3.5 py-2 text-xs ${
            msg.tone === "ok"
              ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
              : msg.tone === "err"
              ? "bg-rose-500/12 text-rose-500"
              : "bg-[var(--accent-soft)] text-[var(--accent)]"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* 零配置探测结果 */}
      {discovered && (
        <div className="space-y-2.5 rounded-2xl border border-[var(--accent)]/30 bg-[var(--bg-surface)] p-4 text-xs">
          <div className="flex items-center justify-between font-semibold">
            <span>本机零配置探测结果</span>
            <span className="font-mono text-[11px] text-[var(--fg-muted)]">
              Ollama: {discovered.ollama?.online ? `${discovered.ollama.models.length} 模型` : "未运行"} · LM Studio: {discovered.lmstudio?.online ? `${discovered.lmstudio.models.length} 模型` : "未运行"}
            </span>
          </div>
          {localModels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {localModels.map((m: any) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={async () => {
                    const r = await getBridge()?.discovery.importProvider(m);
                    if (r?.ok) {
                      pushToast({ tone: "success", title: r.existed ? `${m.name} 已在供应商列表中` : `已一键导入 ${m.name}` });
                      await load();
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)]"
                >
                  <Download className="h-3 w-3 text-[var(--accent)]" />
                  导入 {m.name}
                </button>
              ))}
            </div>
          )}
          {Array.isArray(discovered.codingClis) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
              <div className="flex flex-wrap gap-1.5">
                {discovered.codingClis.filter((c: any) => c.installed).map((c: any) => (
                  <span key={c.id} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                    ✓ {c.label}
                  </span>
                ))}
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                  共探测 {discovered.codingClis.length} 款 Coding CLI
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSpace("capabilities", "cli")}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:opacity-85"
              >
                <Terminal className="h-3 w-3" />
                管理 15+ Coding CLI 与一键接入 →
              </button>
            </div>
          )}
        </div>
      )}

      <form onSubmit={saveProvider} className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
        <div className="col-span-2 flex items-center justify-between text-xs font-semibold text-[var(--fg-primary)]">
          <span>{editingId ? "编辑模型供应商" : "新增 OpenAI 兼容供应商"}</span>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] font-normal text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              <X className="h-3 w-3" /> 取消编辑
            </button>
          )}
        </div>
        <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="名称（如 DeepSeek）" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]" />
        <input value={model} onChange={(e) => setModel(e.target.value)} required placeholder="模型名（如 deepseek-chat）" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]" />
        <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Base URL" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]" />
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={editingId ? "API Key（留空保持原密钥）" : "API Key"}
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
        />
        <div className="col-span-2 flex items-center justify-end gap-2">
          {!editingId && (
            <button
              type="button"
              disabled={testingNew || !baseUrl.trim() || !model.trim()}
              onClick={() => void handleTestDraft()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
            >
              {testingNew && <Loader2 className="h-3 w-3 animate-spin" />}
              {testingNew ? "测试中…" : "测试配置"}
            </button>
          )}
          <button type="submit" className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]">
            {editingId ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {editingId ? "保存修改" : "添加供应商"}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        {list.map((p) => {
          const confirmingDel = confirmDelId === p.id;
          const isTesting = testingId === p.id;
          return (
            <div
              key={p.id}
              onMouseLeave={() => { if (confirmingDel) setConfirmDelId(null); }}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold">
                  <span className="truncate">{p.name}</span>
                  {p.isDefault && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">默认</span>}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--fg-muted)]">{p.model} · {p.baseUrl || p.kind}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!p.isDefault && (
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.providers.setDefault(p.id);
                      await load();
                      pushToast({ tone: "success", title: `已将 ${p.name} 设为默认模型` });
                    }}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)]"
                  >
                    设为默认
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  title="编辑配置"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 hover:bg-[var(--bg-elevated)]"
                >
                  <Pencil className="h-3 w-3" /> 编辑
                </button>
                <button
                  type="button"
                  disabled={isTesting}
                  onClick={async () => {
                    setTestingId(p.id);
                    try {
                      const r = (await getBridge()?.providers.test(p.id)) as
                        | { ok?: boolean; detail?: string; error?: string }
                        | undefined;
                      setMsg(
                        r?.ok
                          ? { tone: "ok", text: `${p.name} 连通正常${r?.detail ? `（${r.detail}）` : ""}` }
                          : { tone: "err", text: `${p.name} 失败：${r?.detail || r?.error || "未知错误"}` },
                      );
                    } finally {
                      setTestingId(null);
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                >
                  {isTesting && <Loader2 className="h-3 w-3 animate-spin" />}
                  {isTesting ? "测试中" : "测试"}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirmingDel) {
                      setConfirmDelId(p.id);
                      return;
                    }
                    setConfirmDelId(null);
                    await getBridge()?.providers.remove(p.id);
                    if (editingId === p.id) resetForm();
                    await load();
                    pushToast({ tone: "info", title: `已删除供应商 ${p.name}` });
                  }}
                  title={confirmingDel ? "再次点击确认删除该供应商" : "删除供应商"}
                  className={`cursor-pointer rounded-lg px-2 py-1 transition-colors ${
                    confirmingDel ? "bg-rose-600 text-white" : "p-1.5 text-rose-500 hover:bg-rose-500/10"
                  }`}
                >
                  {confirmingDel ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SectionTasks() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const notifyStatus = useAppStore((s) => s.notifyStatus);
  const [tasks, setTasks] = useState<RoutineTaskRow[]>([]);
  const [calendarRev, setCalendarRev] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCron, setNewCron] = useState("0 9 * * *");
  const [newPrompt, setNewPrompt] = useState("");
  const [newBotId, setNewBotId] = useState("");
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setTasks(((await getBridge()?.tasks.list()) as RoutineTaskRow[]) ?? []);
    setCalendarRev((n) => n + 1);
  };
  useEffect(() => { void load(); }, []);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPrompt.trim() || creating) return;
    const targetBotId = newBotId || bots.find((b) => b.isMaster)?.id || bots[0]?.id;
    if (!targetBotId) {
      pushToast({ tone: "warn", title: "请先创建至少一个智能体" });
      return;
    }
    setCreating(true);
    try {
      await getBridge()?.tasks.create({
        botId: targetBotId,
        name: newName.trim(),
        cron: newCron.trim() || "0 9 * * *",
        prompt: newPrompt.trim(),
      });
      setNewName("");
      setNewPrompt("");
      setShowCreate(false);
      await load();
      pushToast({ tone: "success", title: "已创建例行定时任务" });
    } catch (err) {
      pushToast({ tone: "error", title: "创建失败", detail: formatError(err) });
    } finally {
      setCreating(false);
    }
  };

  const handleCopyWebhook = async (taskId: string) => {
    try {
      const r = (await getBridge()?.tasks.ensureWebhook?.(taskId)) as { url?: string; token?: string; error?: string } | undefined;
      const url = r?.url;
      if (!url) {
        pushToast({ tone: "warn", title: r?.error || "请先在「能力中心 → 网关」启动本地入站网关" });
        return;
      }
      await navigator.clipboard?.writeText?.(url);
      pushToast({ tone: "success", title: "已复制入站 Webhook URL", detail: url });
    } catch (err) {
      pushToast({ tone: "error", title: "生成 Webhook 失败", detail: formatError(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">例行定时任务</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">无人值守自动执行并汇报，敏感操作停在批准点。</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" /> 新建例行
          </button>
          <button type="button" onClick={() => void load()} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs hover:bg-[var(--bg-elevated)]">
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </button>
        </div>
      </div>

      {showCreate && (
        <form onSubmit={(e) => void handleCreateTask(e)} className="craft-card space-y-2.5 rounded-2xl p-4 text-xs">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="任务名称（如：每日代码巡检）"
              required
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
            />
            <input
              value={newCron}
              onChange={(e) => setNewCron(e.target.value)}
              placeholder="Cron（如 0 9 * * *）"
              required
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
            />
            <select
              value={newBotId}
              onChange={(e) => setNewBotId(e.target.value)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            >
              <option value="">默认主控智能体</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <textarea
            rows={2}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="到点后要智能体执行什么指令？"
            required
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer rounded-lg px-3 py-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button type="submit" disabled={creating} className="btn-apex-primary cursor-pointer rounded-lg px-3.5 py-1 font-medium disabled:opacity-45">
              {creating ? "创建中…" : "保存并启用"}
            </button>
          </div>
        </form>
      )}

      {notifyStatus?.state === "blocked" && !notifyStatus.muted && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs">
          <span className="text-[var(--fg-primary)]">
            系统通知当前发不出（macOS 设置中查找「{notifyStatus.appLabel || "harness-bot"}」），到期提醒仅在对话内可见。
          </span>
          <button
            type="button"
            onClick={() => setSpace("settings", "general")}
            className="cursor-pointer rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/30 dark:text-amber-300"
          >
            去开启通知 →
          </button>
        </div>
      )}
      <RoutineCalendar
        key={calendarRev}
        onRunTask={async (taskId) => {
          await getBridge()?.tasks.runNow(taskId);
          await load();
          pushToast({ tone: "success", title: "已触发例行任务立即执行" });
        }}
      />
      {tasks.length === 0 ? (
        <div className="craft-card flex flex-col items-center rounded-2xl px-6 py-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Clock className="h-5 w-5" />
          </div>
          <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">让智能体每天按时替你巡检与汇报</p>
          <p className="mt-1 max-w-md text-[11px] leading-relaxed text-[var(--fg-muted)]">
            点击右上角「新建例行」或在对话里直接说「每天早 9 点帮我巡检 GitHub Issues 并生成日报」。
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-4 cursor-pointer rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            立即创建例行任务
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map((t: any) => (
            <div key={t.id} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold">
                  <span>{t.name}</span>
                  <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                    {t.kind === "once" ? "单次提醒" : t.cron || "单次"}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{t.prompt}</div>
              </div>
              <div className="ml-3 flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyWebhook(t.id)}
                  title="复制该任务的入站 Webhook URL"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Copy className="h-3 w-3" />
                  Webhook
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await (getBridge()?.tasks.setEnabled?.(t.id, !t.enabled) ??
                      getBridge()?.tasks.update(t.id, { enabled: !t.enabled }));
                    await load();
                  }}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium ${t.enabled ? "bg-emerald-500/15 text-emerald-600" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}
                >
                  {t.enabled ? "已启用" : "已暂停"}
                </button>
                <button type="button" onClick={async () => { await getBridge()?.tasks.runNow(t.id); await load(); }} title="立即运行" className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]">
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={async () => { await getBridge()?.tasks.remove(t.id); await load(); }} title="删除任务" className="cursor-pointer rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SectionChannels() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);
  const [list, setList] = useState<ChannelRow[]>([]);
  const [msg, setMsg] = useState("");
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<ChannelRow["kind"]>("feishu");
  const [name, setName] = useState("");
  const [botId, setBotId] = useState("");
  const [botToken, setBotToken] = useState("");
  const [appToken, setAppToken] = useState("");
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [allowedChatIds, setAllowedChatIds] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [signSecret, setSignSecret] = useState("");
  const [targetEmail, setTargetEmail] = useState("");
  const [gwPort, setGwPort] = useState(8787);

  const load = async () => {
    const [rows, gw] = await Promise.all([
      getBridge()?.channels.list().catch(() => []),
      getBridge()?.connect?.gateway?.().catch(() => null),
    ]);
    setList((rows as ChannelRow[]) ?? []);
    if (gw?.port) setGwPort(Number(gw.port) || 8787);
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!botId && bots.length > 0) setBotId(bots.find((b) => b.isMaster)?.id || bots[0]!.id);
  }, [bots, botId]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBot = botId || bots[0]?.id;
    if (!name.trim() || !targetBot) return;
    try {
      await getBridge()?.channels.upsert({
        kind,
        name: name.trim(),
        botId: targetBot,
        enabled: true,
        botToken: botToken.trim() || undefined,
        appToken: appToken.trim() || undefined,
        appId: appId.trim() || undefined,
        appSecret: appSecret.trim() || undefined,
        allowedChatIds: allowedChatIds
          .split(/[,，\s]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        webhookUrl: webhookUrl.trim() || undefined,
        signSecret: signSecret.trim() || undefined,
        targetEmail: targetEmail.trim() || undefined,
      });
      setName("");
      setBotToken("");
      setAppToken("");
      setAppId("");
      setAppSecret("");
      setAllowedChatIds("");
      setWebhookUrl("");
      setSignSecret("");
      setTargetEmail("");
      setAdding(false);
      await load();
      pushToast({ tone: "success", title: "渠道桥接已加密保存并激活" });
    } catch (err) {
      setMsg(formatError(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="craft-card rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--fg-primary)]">7 渠道双向远程遥控桥接</h2>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              Telegram 长轮询 / Slack Socket Mode / Discord Gateway WS 支持零公网域名双向手机遥控；飞书 / 钉钉 / 企业微信支持加签推送 + OpenAPI 双向网关回调；全链路自动 DLP 脱敏与 0600 加密落盘。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" /> 新建渠道
          </button>
        </div>
      </div>

      {msg && <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">{msg}</div>}

      {adding && (
        <form onSubmit={handleAdd} className="craft-card space-y-3 rounded-2xl p-4 text-xs ring-1 ring-[var(--border-strong)]">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as ChannelRow["kind"])}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            >
              <option value="feishu">飞书（OpenAPI 双向 / 签名推送）</option>
              <option value="dingtalk">钉钉（加签推送 / 开放平台双向）</option>
              <option value="wecom">企业微信（Markdown 推送 / 回调）</option>
              <option value="slack">Slack（Socket Mode 零域名双向 / Webhook）</option>
              <option value="discord">Discord（Gateway WS 零域名双向 / Webhook）</option>
              <option value="telegram">Telegram（长轮询零域名双向）</option>
              <option value="email">Email 简报（Resend API / 中继）</option>
            </select>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="渠道名称（如：研发飞书群 / 手机遥控）"
              required
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
            />
            <select
              value={botId}
              onChange={(e) => setBotId(e.target.value)}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>绑定 @{b.name}</option>
              ))}
            </select>
          </div>

          {kind === "telegram" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="Telegram Bot Token（@BotFather 获取）" required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="允许的 Chat ID（逗号分隔，建议填写）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "slack" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input type="password" value={appToken} onChange={(e) => setAppToken(e.target.value)} placeholder="Socket Mode App Token（xapp-...，填此项即开启零域名双向）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="Bot Token（xoxb-...，用于双向回发消息）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="或仅填出站 Webhook URL（https://hooks.slack.com/...）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="允许的 Channel ID 白名单（可选）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "discord" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="Discord Bot Token（填此项即开启零域名 Gateway WS 双向）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="频道 ID（用于测试发送或白名单限制）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="或仅填出站 Discord Webhook URL" className="sm:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {(kind === "feishu" || kind === "dingtalk") && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder={kind === "feishu" ? "飞书群机器人 Webhook URL（可选）" : "钉钉群机器人 Webhook URL"} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input type="password" value={signSecret} onChange={(e) => setSignSecret(e.target.value)} placeholder="加签密钥 Secret（推荐，自动 HMAC-SHA256 验签）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="OpenAPI App ID / Client ID（双向回复可选）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder="OpenAPI App Secret（双向回复可选）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "wecom" && (
            <div className="grid grid-cols-1 gap-2.5">
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="企业微信群机器人 Webhook URL" required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "email" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input value={targetEmail} onChange={(e) => setTargetEmail(e.target.value)} placeholder="收件人邮箱（如 you@company.com）" required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder="Resend API Key（re_...）或留空走下方中继 Webhook" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="自定义邮件中继 Webhook URL（可选）" className="sm:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setAdding(false)} className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button type="submit" className="btn-apex-primary cursor-pointer rounded-xl px-4 py-1.5 font-semibold">
              加密保存渠道
            </button>
          </div>
        </form>
      )}

      {list.length === 0 ? (
        <div className="craft-card rounded-2xl border-dashed py-10 text-center text-xs text-[var(--fg-muted)]">
          暂无已配置的外部消息渠道，点击右上角「新建渠道」接入飞书、钉钉、企微、Slack、Discord、Telegram 或邮件
        </div>
      ) : (
        <div className="space-y-2.5">
          {list.map((c) => {
            const callbackUrl = `http://127.0.0.1:${gwPort}/channels/${c.id}/inbound`;
            return (
              <div key={c.id} className="craft-card rounded-2xl px-4 py-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span className="text-[var(--fg-primary)]">{c.name}</span>
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {c.transportLabel || (c.supportsInbound ? "双向在线" : "出站推送")}
                      </span>
                      {c.running && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-400">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                          长连接在线
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                      {c.kind.toUpperCase()} {c.lastError ? `· 异常：${c.lastError}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(c.kind === "feishu" || c.kind === "dingtalk" || c.kind === "wecom") && (
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.system?.copy?.(callbackUrl);
                          pushToast({ tone: "success", title: "已复制本地网关入站回调地址" });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                      >
                        <Copy className="h-3 w-3" />
                        回调地址
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await getBridge()?.channels.test(c.id);
                        setMsg(r?.ok ? `${c.name} 测试发送成功` : `发送失败：${r?.error}`);
                      }}
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      测试推送
                    </button>
                    <button
                      type="button"
                      onClick={async () => { await getBridge()?.channels.setEnabled(c.id, !c.enabled); await load(); }}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 ${c.enabled ? "bg-emerald-500/15 text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}
                    >
                      {c.enabled ? "开启" : "关闭"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => { await getBridge()?.channels.remove(c.id); await load(); }}
                      className="cursor-pointer rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SectionKb() {
  const [folders, setFolders] = useState<KbFolderRow[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<KbHitRow[]>([]);

  const load = async () => setFolders(((await getBridge()?.kb.list()) as KbFolderRow[]) ?? []);
  useEffect(() => { void load(); }, []);

  const addFolder = async () => {
    const dir = await getBridge()?.kb.pickFolder();
    if (!dir) return;
    await getBridge()?.kb.addFolder(dir);
    await load();
  };

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) { setHits([]); return; }
    const res = (await getBridge()?.kb.search(query.trim(), { limit: 10 })) as KbHitRow[];
    setHits(res ?? []);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">本地知识库（BM25 倒排索引）</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">增量扫描文档与源码目录，毫秒级召回精确行号片段。</p>
        </div>
        <button type="button" onClick={() => void addFolder()} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white">
          <Plus className="h-3.5 w-3.5" /> 添加目录
        </button>
      </div>
      <form onSubmit={runSearch} className="flex gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="检索知识库关键词…" className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]" />
        <button type="submit" className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-elevated)]">
          <Search className="h-3.5 w-3.5" /> 搜索
        </button>
      </form>
      {hits.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          {hits.map((h, i) => (
            <div key={i} className="rounded-lg bg-[var(--bg-canvas)] p-2.5 text-xs">
              <div className="flex items-center justify-between font-mono text-[11px] text-[var(--accent)]">
                <span>{h.relPath}:L{h.startLine}-{h.endLine}</span>
                <span className="text-[var(--fg-muted)]">score {h.score}</span>
              </div>
              <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-[11px] text-[var(--fg-secondary)]">{h.snippet}</pre>
            </div>
          ))}
        </div>
      )}
      <div className="space-y-2">
        {folders.length === 0 ? (
          <div className="craft-card flex flex-col items-center rounded-2xl px-6 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <BookOpen className="h-5 w-5" />
            </div>
            <p className="mt-3 text-xs font-semibold text-[var(--fg-primary)]">把你的文档与代码仓库接入本地 BM25 知识库</p>
            <p className="mt-1 max-w-md text-[11px] leading-relaxed text-[var(--fg-muted)]">
              纯本地增量倒排索引，不上传云端；所有智能体回答时可毫秒级召回精确行号上下文。
            </p>
            <button
              type="button"
              onClick={() => void addFolder()}
              className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" /> 选择本地目录开始索引
            </button>
          </div>
        ) : (
        folders.map((f) => (
          <div key={f.id} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
            <div>
              <div className="font-semibold">{f.name}</div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--fg-muted)]">{f.path} · {f.fileCount} 文件 / {f.chunkCount} 片段</div>
            </div>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={async () => { await getBridge()?.kb.reindex(f.id); await load(); }} className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]" title="重新索引">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={async () => { await getBridge()?.kb.removeFolder(f.id); await load(); }} className="cursor-pointer rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )))}
      </div>
    </div>
  );
}

function SectionSimpleList({ kind }: { kind: "memory" | "skills" | "mcp" | "env" }) {
  const bots = useAppStore((s) => s.bots);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const setSpace = useAppStore((s) => s.setSpace);
  const pushToast = useAppStore((s) => s.pushToast);

  const [selectedBotId, setSelectedBotId] = useState<string>(activeBotId || "");
  const [rows, setRows] = useState<GenericHubRow[]>([]);
  const [confirmDelKey, setConfirmDelKey] = useState<string | null>(null);

  // 表单状态：Env / Memory / Skills
  const [envKey, setEnvKey] = useState("");
  const [envVal, setEnvVal] = useState("");
  const [envNote, setEnvNote] = useState("");
  const [memKind, setMemKind] = useState<"fact" | "rule" | "note">("rule");
  const [memViewMode, setMemViewMode] = useState<"graph" | "list">("graph");
  const [memContent, setMemContent] = useState("");
  const [skillPrompt, setSkillPrompt] = useState("");
  const [creatingSkill, setCreatingSkill] = useState(false);

  useEffect(() => {
    if (activeBotId && !selectedBotId) setSelectedBotId(activeBotId);
    else if (!selectedBotId && bots.length > 0) setSelectedBotId(bots[0]!.id);
  }, [activeBotId, bots, selectedBotId]);

  const memBotId = selectedBotId || activeBotId || bots[0]?.id || "";

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    if (kind === "memory" && memBotId) setRows(((await api.memory.list(memBotId)) as GenericHubRow[]) ?? []);
    else if (kind === "skills") setRows(((await api.skills.list()) as GenericHubRow[]) ?? []);
    else if (kind === "mcp") setRows(((await api.mcp.serversAll()) as GenericHubRow[]) ?? []);
    else if (kind === "env") setRows(((await api.env.list()) as GenericHubRow[]) ?? []);
  };

  useEffect(() => { void load(); }, [kind, memBotId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base font-semibold">
            {{ memory: "记忆中心", skills: "技能管理", mcp: "MCP 生态", env: "环境变量（非敏感配置）" }[kind]}
          </h2>
          {kind === "memory" && bots.length > 0 && (
            <>
              <select
                value={memBotId}
                onChange={(e) => setSelectedBotId(e.target.value)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs outline-none"
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>@{b.name} 的长期记忆</option>
                ))}
              </select>
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMemViewMode("graph")}
                  className={`cursor-pointer rounded-md px-2 py-0.5 font-medium ${memViewMode === "graph" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)]"}`}
                >
                  记忆图谱
                </button>
                <button
                  type="button"
                  onClick={() => setMemViewMode("list")}
                  className={`cursor-pointer rounded-md px-2 py-0.5 font-medium ${memViewMode === "list" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)]"}`}
                >
                  列表
                </button>
              </div>
            </>
          )}
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs hover:bg-[var(--bg-elevated)]">
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </button>
      </div>

      {/* 环境变量新增表单（明确区分非敏感配置与加密密钥库，防止用户填入 Token 撞墙） */}
      {kind === "env" && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-[11px] text-[var(--fg-muted)]">
            <span>
              仅用于存放非敏感环境参数（如 <code className="font-mono">HTTP_PROXY</code>、<code className="font-mono">NODE_ENV</code>、接口地址）。密码与 Token 请存入钥匙串。
            </span>
            <button
              type="button"
              onClick={() => setSpace("settings", "security")}
              className="shrink-0 cursor-pointer font-medium text-[var(--accent)] hover:underline"
            >
              前往加密密钥库 →
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!envKey.trim() || !envVal.trim()) return;
              try {
                await getBridge()?.env.set({ key: envKey.trim(), value: envVal.trim(), note: envNote.trim() || undefined });
                setEnvKey(""); setEnvVal(""); setEnvNote("");
                await load();
                pushToast({ tone: "success", title: "环境变量已保存" });
              } catch (err) {
                pushToast({ tone: "error", title: "保存环境变量失败", detail: formatError(err) });
              }
            }}
            className="grid grid-cols-1 gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs sm:grid-cols-12"
          >
            <input value={envKey} onChange={(e) => setEnvKey(e.target.value)} placeholder="KEY（如 HTTP_PROXY / NODE_ENV）" required className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)] sm:col-span-4" />
            <input type="text" value={envVal} onChange={(e) => setEnvVal(e.target.value)} placeholder="配置值（如 http://127.0.0.1:7890）" required className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)] sm:col-span-4" />
            <input value={envNote} onChange={(e) => setEnvNote(e.target.value)} placeholder="用途备注（可选）" className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-2" />
            <button type="submit" className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white sm:col-span-2">
              <Plus className="h-3.5 w-3.5" /> 添加
            </button>
          </form>
        </div>
      )}

      {/* 长期记忆新增表单 */}
      {kind === "memory" && memBotId && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!memContent.trim()) return;
            try {
              await getBridge()?.memory.add(memBotId, { kind: memKind, content: memContent.trim() });
              setMemContent("");
              await load();
              pushToast({ tone: "success", title: "已写入智能体长期记忆" });
            } catch (err) {
              pushToast({ tone: "error", title: "写入记忆失败", detail: formatError(err) });
            }
          }}
          className="flex flex-wrap gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs"
        >
          <select value={memKind} onChange={(e) => setMemKind(e.target.value as "fact" | "rule" | "note")} className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none">
            <option value="rule">行为规范 (Rule)</option>
            <option value="fact">背景事实 (Fact)</option>
            <option value="note">工作备忘 (Note)</option>
          </select>
          <input
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="输入要长期记住的规范或事实（如：提交代码前务必运行 bun test）"
            required
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
          />
          <button type="submit" className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white">
            <Plus className="h-3.5 w-3.5" /> 记住
          </button>
        </form>
      )}

      {/* M6 透明记忆大脑图谱 + 睡眠期 AutoDream 诊断台 */}
      {kind === "memory" && memBotId && memViewMode === "graph" && (
        <MemoryBrainGraphView
          botId={memBotId}
          memories={rows.map((r, i) => ({
            id: String(r.id || `m-${i}`),
            kind: r.kind,
            content: String(r.content || r.name || ""),
          }))}
          onChanged={load}
        />
      )}

      {/* 一句话建技能表单 */}
      {kind === "skills" && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!skillPrompt.trim() || creatingSkill) return;
            setCreatingSkill(true);
            try {
              await getBridge()?.skills.create(skillPrompt.trim());
              setSkillPrompt("");
              await load();
              pushToast({ tone: "success", title: "新技能已生成并安装" });
            } catch (err) {
              pushToast({ tone: "error", title: "创建技能失败", detail: formatError(err) });
            } finally {
              setCreatingSkill(false);
            }
          }}
          className="flex gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs"
        >
          <input
            value={skillPrompt}
            onChange={(e) => setSkillPrompt(e.target.value)}
            placeholder="一句话新建技能（如：每次发布前自动检查 package.json 版本并生成 Changelog）"
            required
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={creatingSkill || !skillPrompt.trim()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white disabled:opacity-50"
          >
            {creatingSkill ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {creatingSkill ? "生成中…" : "一句话建技能"}
          </button>
        </form>
      )}

      {(kind !== "memory" || memViewMode === "list") && (
      <div className="space-y-2">
        {rows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-8 text-center text-xs text-[var(--fg-muted)]">暂无记录</div>
        ) : (
          rows.map((r, i) => {
            const skillKey = r.key || r.id || r.name || "";
            const isEnabled = r.enabled !== false;
            return (
              <div key={r.id || r.key || r.name || i} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold">{r.name || r.key || r.label || r.kind || "条目"}</span>
                    {kind === "memory" && r.kind && (
                      <span className="rounded-full bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">{r.kind}</span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">
                    {r.content || r.description || r.value || r.command || r.url || r.note || ""}
                  </div>
                </div>
                {kind === "skills" && skillKey && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.skills.setEnabled(skillKey, !isEnabled);
                        await load();
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                        isEnabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                      }`}
                    >
                      {isEnabled && <Check className="h-3 w-3" />}
                      {isEnabled ? "已启用" : "已停用"}
                    </button>
                    {!r.builtin && (
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.skills.remove(skillKey);
                          await load();
                          pushToast({ tone: "info", title: `已删除技能 ${r.name || skillKey}` });
                        }}
                        title="删除技能"
                        className="cursor-pointer rounded-lg p-1 text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
                {kind === "memory" && r.id && memBotId && (
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.memory.remove(memBotId, r.id!);
                      await load();
                      pushToast({ tone: "info", title: "已删除该条记忆" });
                    }}
                    title="删除记忆"
                    className="ml-2 cursor-pointer rounded-lg p-1 text-rose-500 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {kind === "env" && r.key && (
                  <button
                    type="button"
                    onMouseLeave={() => { if (confirmDelKey === r.key) setConfirmDelKey(null); }}
                    onClick={async () => {
                      if (confirmDelKey !== r.key) {
                        setConfirmDelKey(r.key!);
                        return;
                      }
                      setConfirmDelKey(null);
                      await getBridge()?.env.remove(r.key!, r.botId);
                      await load();
                      pushToast({ tone: "info", title: `已移除环境变量 ${r.key}` });
                    }}
                    title={confirmDelKey === r.key ? "再次点击确认删除环境变量" : "删除环境变量"}
                    className={`ml-2 shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                      confirmDelKey === r.key ? "bg-rose-600 text-white" : "p-1 text-rose-500 hover:bg-rose-500/10"
                    }`}
                  >
                    {confirmDelKey === r.key ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                )}
                {kind === "mcp" && r.id && !r.builtin && (
                  <button
                    type="button"
                    onClick={async () => {
                      const all = ((await (getBridge()?.mcp.serversAll?.() ?? getBridge()?.mcp.servers())) as GenericHubRow[]) ?? [];
                      const userServers = all.filter((x) => !x.builtin && x.id !== r.id);
                      await getBridge()?.mcp.saveServers(userServers);
                      await load();
                      pushToast({ tone: "info", title: `已移除 MCP 服务 ${r.name || r.id}` });
                    }}
                    title="移除 MCP 服务"
                    className="ml-2 cursor-pointer rounded-lg p-1 text-rose-500 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      )}
      {kind === "mcp" && (
        <div className="space-y-4 pt-2">
          <LocalMcpServerCard />
          <div className="space-y-2">
          <h3 className="text-xs font-semibold text-[var(--fg-muted)]">MCP 一键商店预设</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              { id: "playwright", name: "Playwright 浏览器自动化", command: "npx", args: ["-y", "@playwright/mcp@latest"], desc: "专业级网页自动化、抓图与 E2E" },
              { id: "chrome-devtools", name: "Chrome DevTools", command: "npx", args: ["-y", "chrome-devtools-mcp@latest"], desc: "直连本机 Chrome 读 Console/DOM/网络" },
              { id: "github", name: "GitHub 仓库与 PR", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], desc: "读写 Issue、PR、Commit 与代码搜索" },
              { id: "sqlite", name: "SQLite 本地数据库", command: "npx", args: ["-y", "@modelcontextprotocol/server-sqlite"], desc: "查询与分析本地 SQLite 数据" },
            ].map((preset) => {
              const installed = rows.some((r) => r.id === preset.id || r.name === preset.name);
              return (
                <div key={preset.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{preset.name}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{preset.desc}</div>
                  </div>
                  <button
                    type="button"
                    disabled={installed}
                    onClick={async () => {
                      const all = ((await (getBridge()?.mcp.serversAll?.() ?? getBridge()?.mcp.servers())) as GenericHubRow[]) ?? [];
                      const userServers = all.filter((x) => !x.builtin);
                      await getBridge()?.mcp.saveServers([
                        ...userServers,
                        { id: preset.id, name: preset.name, command: preset.command, args: preset.args, enabled: true },
                      ]);
                      await load();
                      pushToast({ tone: "success", title: `已接入 MCP：${preset.name}` });
                    }}
                    className="shrink-0 cursor-pointer rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] disabled:opacity-50"
                  >
                    {installed ? "已安装" : "一键接入"}
                  </button>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function StudioHub() {
  const space = useAppStore((s) => s.space);
  const hubSection = useAppStore((s) => s.hubSection);
  const setSpace = useAppStore((s) => s.setSpace);

  if (space === "chat" || space === "mission" || space === "inbox" || space === "board") return null;
  const spec = HUB_SPECS[space];

  return (
    <div className="flex min-w-0 flex-1 bg-[var(--bg-canvas)]">
      <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
        <div>
          <div className="pt-4">
            <h1 className="text-base font-semibold">{spec.title}</h1>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">{spec.desc}</p>
          </div>
          <div className="mt-5 space-y-1">
            {spec.items.map(({ id, label, Icon }) => {
              const active = hubSection === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSpace(space, id)}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSpace("chat")}
          className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <ArrowLeft className="h-3.5 w-3.5" />
            返回对话
          </span>
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px]">Esc</kbd>
        </button>
      </aside>

      <section className="flex-1 overflow-y-auto px-8 py-7">
        <div className={`mx-auto ${hubSection === "cli" || hubSection === "integrations" || hubSection === "pipelines" ? "max-w-5xl" : "max-w-3xl"}`}>
          {hubSection === "models" && <SectionModels />}
          {hubSection === "voice" && <VoiceAndVectorSection />}
          {hubSection === "general" && <SectionGeneral />}
          {hubSection === "security" && <SectionSecurity />}
          {hubSection === "mobile" && <MobileCompanionPanel />}
          {hubSection === "about" && <SectionAbout />}
          {hubSection === "pipelines" && <AutomationPipelinesPanel />}
          {hubSection === "tasks" && <SectionTasks />}
          {hubSection === "channels" && <SectionChannels />}
          {hubSection === "kb" && <SectionKb />}
          {hubSection === "integrations" && <IntegrationsHub />}
          {hubSection === "cli" && <CodingCliHub />}
          {hubSection === "playbooks" && <TeamPlaybooksStudio />}
          {hubSection === "compute" && <ComputeMeshPanel />}
          {(hubSection === "memory" || hubSection === "skills" || hubSection === "mcp" || hubSection === "env") && (
            <SectionSimpleList kind={hubSection} />
          )}
          {![
            "models", "voice", "general", "security", "mobile", "about",
            "pipelines", "tasks", "channels", "kb",
            "integrations", "cli", "playbooks", "compute",
            "memory", "skills", "mcp", "env",
          ].includes(hubSection) && <SectionGeneral />}
        </div>
      </section>
    </div>
  );
}
