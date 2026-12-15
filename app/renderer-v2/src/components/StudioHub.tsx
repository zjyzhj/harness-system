import React, { Suspense, useEffect, useState, useTransition } from "react";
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
  CheckCircle2,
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
  ChevronDown,
  ChevronRight,
  History,
  Cat,
} from "lucide-react";
import { useAppStore, type SpaceId } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { lazyWithChunkRecovery } from "../lib/lazyWithChunkRecovery";
import { describeCronHuman } from "../lib/cronHuman";

// 按需代码拆分 StudioHub 全部 16+ 重型子面板，首进任意 Hub 空间只加载当前子页签分包
const RoutineCalendar = lazyWithChunkRecovery(() =>
  import("./RoutineCalendar").then((m) => ({ default: m.RoutineCalendar })),
);
const LocalMcpServerCard = lazyWithChunkRecovery(() =>
  import("./ExtremePanels").then((m) => ({ default: m.LocalMcpServerCard })),
);
const SectionAbout = lazyWithChunkRecovery(() =>
  import("./SystemSettingsSections").then((m) => ({ default: m.SectionAbout })),
);
const SectionGeneral = lazyWithChunkRecovery(() =>
  import("./SystemSettingsSections").then((m) => ({ default: m.SectionGeneral })),
);
const SectionSecurity = lazyWithChunkRecovery(() =>
  import("./SystemSettingsSections").then((m) => ({ default: m.SectionSecurity })),
);
const KnowledgeBasePanel = lazyWithChunkRecovery(() =>
  import("./KnowledgeBasePanel").then((m) => ({ default: m.KnowledgeBasePanel })),
);
const MemoryCenterPanel = lazyWithChunkRecovery(() =>
  import("./MemoryCenterPanel").then((m) => ({ default: m.MemoryCenterPanel })),
);
const TeamPlaybooksStudio = lazyWithChunkRecovery(() =>
  import("./TeamPlaybooksStudio").then((m) => ({ default: m.TeamPlaybooksStudio })),
);
const ComputeMeshPanel = lazyWithChunkRecovery(() =>
  import("./ComputeMeshPanel").then((m) => ({ default: m.ComputeMeshPanel })),
);
const MobileCompanionPanel = lazyWithChunkRecovery(() =>
  import("./MobileCompanionPanel").then((m) => ({ default: m.MobileCompanionPanel })),
);
const CodingCliHub = lazyWithChunkRecovery(() =>
  import("./CodingCliHub").then((m) => ({ default: m.CodingCliHub })),
);
const IntegrationsHub = lazyWithChunkRecovery(() =>
  import("./IntegrationsHub").then((m) => ({ default: m.IntegrationsHub })),
);
const AutomationPipelinesPanel = lazyWithChunkRecovery(() =>
  import("./AutomationPipelinesPanel").then((m) => ({ default: m.AutomationPipelinesPanel })),
);
const McpEcosystemPanel = lazyWithChunkRecovery(() =>
  import("./McpEcosystemPanel").then((m) => ({ default: m.McpEcosystemPanel })),
);
const SkillsStudioPanel = lazyWithChunkRecovery(() =>
  import("./SkillsStudioPanel").then((m) => ({ default: m.SkillsStudioPanel })),
);
const PluginMarketplaceHub = lazyWithChunkRecovery(() =>
  import("./PluginMarketplaceHub").then((m) => ({ default: m.PluginMarketplaceHub })),
);
const VoiceAndVectorSection = lazyWithChunkRecovery(() =>
  import("./VoiceAndVectorSection").then((m) => ({ default: m.VoiceAndVectorSection })),
);
const PetStudioPanel = lazyWithChunkRecovery(() =>
  import("./PetStudioPanel").then((m) => ({ default: m.PetStudioPanel })),
);

function HubSectionFallback() {
  return (
    <div className="space-y-4 py-2">
      <div className="h-7 w-48 rounded-xl skeleton-shimmer" />
      <div className="h-28 w-full rounded-2xl skeleton-shimmer" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="h-24 rounded-2xl skeleton-shimmer" />
        <div className="h-24 rounded-2xl skeleton-shimmer" />
      </div>
    </div>
  );
}

interface ProviderRow {
  id: string;
  name: string;
  kind?: string;
  model?: string;
  thinkModel?: string;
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
  botId?: string;
  name: string;
  cron?: string;
  kind?: "cron" | "once";
  prompt?: string;
  enabled?: boolean;
  nextRunAt?: number;
  lastRunAt?: number;
  lastResult?: "ok" | "error" | "running" | "quiet";
  lastError?: string;
  runCount?: number;
  rememberLast?: boolean;
  schedule?: boolean;
  alarmAt?: number;
  maxRetries?: number;
  catchUpOnStart?: boolean;
  notifyChannelIds?: string[];
  history?: Array<{ at: number; ok?: boolean; result?: string; durationMs?: number; error?: string; summary?: string }>;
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
  lastMessageAt?: number;
  allowedChatIds?: string[];
  webhookUrl?: string;
  appId?: string;
  targetEmail?: string;
  hasToken?: boolean;
  hasSignSecret?: boolean;
  hasAppToken?: boolean;
  hasAppSecret?: boolean;
  remoteApproval?: boolean;
  requireMention?: boolean;
  inboundCount?: number;
  outboundCount?: number;
  reconnectAttempts?: number;
  lastConnectedAt?: number;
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

const HUB_SPECS: Record<Exclude<SpaceId, "chat" | "mission" | "inbox" | "board" | "realm">, HubSpec> = {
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
    desc: "开放插件市场与工坊、全域应用集成、组织剧本、多机算力、技能与 MCP 生态",
    items: [
      { id: "pets", label: "桌宠舞台与衣橱", Icon: Cat },
      { id: "plugins", label: "插件市场与工坊", Icon: Blocks },
      { id: "integrations", label: "应用集成中心", Icon: Blocks },
      { id: "playbooks", label: "组织剧本画廊", Icon: LayoutGrid },
      { id: "compute", label: "多机算力机房", Icon: Cpu },
      { id: "skills", label: "技能管理", Icon: Sparkles },
      { id: "mcp", label: "MCP 生态", Icon: Plug },
    ],
  },
  settings: {
    title: "设置中心",
    desc: "模型与 Coding CLI、语音向量、外观通知、安全雷达、手机伴侣与同步备份",
    items: [
      { id: "models", label: "模型与 Coding CLI", Icon: Sliders },
      { id: "pets", label: "桌面宠物智能", Icon: Cat },
      { id: "voice", label: "语音、向量与项目", Icon: AudioLines },
      { id: "general", label: "外观与通知", Icon: Palette },
      { id: "security", label: "权限、密钥与安全", Icon: Shield },
      { id: "mobile", label: "手机伴侣与同步", Icon: Smartphone },
      { id: "env", label: "环境变量", Icon: KeyRound },
      { id: "about", label: "备份与关于", Icon: Info },
    ],
  },
};

function SectionModels({ initialTab = "providers" }: { initialTab?: "providers" | "cli" }) {
  const pushToast = useAppStore((s) => s.pushToast);
  const [subTab, setSubTab] = useState<"providers" | "cli">(initialTab);
  const [list, setList] = useState<ProviderRow[]>([]);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gpt-4o-mini");
  const [thinkModel, setThinkModel] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [testingNew, setTestingNew] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "info" | "ok" | "err"; text: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveryReport | null>(null);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const res = (await getBridge()?.providers.list()) ?? [];
    setList(res as ProviderRow[]);
  };
  useEffect(() => {
    void load();
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "providers") void load();
    });
    return () => { unsub?.(); };
  }, []);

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
    setThinkModel("");
  };

  const startEdit = (p: ProviderRow) => {
    setEditingId(p.id);
    setEditingKind(p.kind || "openai-compat");
    setName(p.name || "");
    setBaseUrl(p.kind === "cli" ? (p.baseUrl || "") : (p.baseUrl || "https://api.openai.com/v1"));
    setModel(p.model || "");
    setThinkModel(p.thinkModel || "");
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
          ...(editingKind === "cli" ? {} : { thinkModel: thinkModel.trim() || undefined }),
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
          ...(thinkModel.trim() ? { thinkModel: thinkModel.trim() } : {}),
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">模型、供应商与 Coding CLI</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            一站式管理云端 OpenAI 兼容接口、本地 Ollama / LM Studio 模型与 15+ 本机 Coding CLI 引擎（API Key 经系统钥匙串加密存储）。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                void load();
                setSubTab("providers");
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                subTab === "providers"
                  ? "bg-[var(--accent)] text-white shadow-xs"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>模型与 API 供应商</span>
              <span className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${subTab === "providers" ? "bg-white/20 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                {list.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab("cli")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                subTab === "cli"
                  ? "bg-[var(--accent)] text-white shadow-xs"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Coding CLI 引擎 (15+)</span>
            </button>
          </div>

          {subTab === "providers" && (
            <button
              type="button"
              onClick={() => void runScan()}
              disabled={scanning}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]"
            >
              <Cpu className={`h-3.5 w-3.5 text-[var(--accent)] ${scanning ? "animate-spin" : ""}`} />
              {scanning ? "探测中…" : "一键探测本机 Ollama / CLI"}
            </button>
          )}
        </div>
      </div>

      {subTab === "cli" ? (
        <Suspense fallback={<HubSectionFallback />}>
          <CodingCliHub
            onSwitchToProviders={() => {
              void load();
              setSubTab("providers");
            }}
          />
        </Suspense>
      ) : (
        <>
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
                onClick={() => setSubTab("cli")}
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
        {editingKind !== "cli" && (
          <input
            value={thinkModel}
            onChange={(e) => setThinkModel(e.target.value)}
            placeholder="深度思考推理模型（可选，如 deepseek-reasoner；DeepSeek 留空自动切换）"
            className="col-span-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
          />
        )}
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
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--fg-muted)]">
                  {p.model}
                  {p.thinkModel ? ` · 推理 ${p.thinkModel}` : ""}
                  {` · ${p.baseUrl || p.kind}`}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {p.kind === "cli" && (
                  <button
                    type="button"
                    onClick={() => setSubTab("cli")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    <Terminal className="h-3 w-3" /> 管理 CLI
                  </button>
                )}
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
        </>
      )}
    </div>
  );
}

const CRON_PRESETS = [
  { label: "每天 9:00", cron: "0 9 * * *" },
  { label: "工作日 9:00", cron: "0 9 * * 1-5" },
  { label: "每小时整点", cron: "0 * * * *" },
  { label: "每 30 分钟", cron: "*/30 * * * *" },
  { label: "每周五 17:00", cron: "0 17 * * 5" },
  { label: "每周一 10:00", cron: "0 10 * * 1" },
] as const;

const ROUTINE_TEMPLATES = [
  {
    id: "morning-brief",
    icon: "☀️",
    name: "每日晨间待办与焦点简报",
    tag: "工作日 9:00",
    mode: "cron" as const,
    cron: "0 9 * * 1-5",
    rememberLast: true,
    prompt: "汇总我今天最重要的 3 件待办事项、昨日未闭环任务以及需要注意的截止时间，用简洁清单汇报。",
  },
  {
    id: "repo-patrol",
    icon: "🔍",
    name: "代码仓库每日巡检日报",
    tag: "工作日 10:00",
    mode: "cron" as const,
    cron: "0 10 * * 1-5",
    rememberLast: true,
    prompt: "巡检当前工程最近 24 小时的 git 提交记录、未提交改动与潜在风险点，生成 5 行以内的精炼日报；若无变更回复没有新内容。",
  },
  {
    id: "weekly-report",
    icon: "📊",
    name: "每周五工作成果自动周报",
    tag: "每周五 17:00",
    mode: "cron" as const,
    cron: "0 17 * * 5",
    rememberLast: false,
    prompt: "回顾本周已完成的任务与关键产出，按「本周成果 / 下周计划 / 风险阻塞」三段生成可直接发送的周报。",
  },
  {
    id: "health-check",
    icon: "🛡️",
    name: "MCP 与插件运行态健康巡检",
    tag: "每天 9:00",
    mode: "cron" as const,
    cron: "0 9 * * *",
    rememberLast: true,
    prompt: "检查当前已接入的 MCP 服务和插件运行状态，如全部健康回复没有新内容，仅在发现异常或报错时汇报排查建议。",
  },
  {
    id: "tech-radar",
    icon: "📰",
    name: "AI 与研发热点早报",
    tag: "每天 8:30",
    mode: "cron" as const,
    cron: "30 8 * * *",
    rememberLast: true,
    prompt: "联网检索过去 24 小时 AI Agent、MCP 生态与开源工具领域最值得关注的 3 条动态，每条附一句话影响评估与链接。",
  },
  {
    id: "once-reminder",
    icon: "⏰",
    name: "一次性定时提醒 / 倒计时",
    tag: "单次触发",
    mode: "once" as const,
    cron: "0 9 * * *",
    rememberLast: false,
    prompt: "到点提醒我检查上线发布进度，并确认监控指标是否正常。",
  },
];

function formatDefaultAlarmLocal(): string {
  const d = new Date(Date.now() + 30 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function SectionTasks() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const notifyStatus = useAppStore((s) => s.notifyStatus);
  const [tasks, setTasks] = useState<RoutineTaskRow[]>([]);
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [calendarRev, setCalendarRev] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [triggerMode, setTriggerMode] = useState<"cron" | "once" | "webhook">("cron");
  const [newCron, setNewCron] = useState("0 9 * * *");
  const [alarmAtLocal, setAlarmAtLocal] = useState(formatDefaultAlarmLocal);
  const [newPrompt, setNewPrompt] = useState("");
  const [newBotId, setNewBotId] = useState("");
  const [rememberLast, setRememberLast] = useState(false);
  const [catchUpOnStart, setCatchUpOnStart] = useState(false);
  const [maxRetries, setMaxRetries] = useState(1);
  const [notifyChannelIds, setNotifyChannelIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const api = getBridge();
    const [taskRows, chRows] = await Promise.all([
      api?.tasks.list().catch(() => []),
      api?.channels.list().catch(() => []),
    ]);
    setTasks(((taskRows as RoutineTaskRow[]) ?? []));
    setChannels(((chRows as ChannelRow[]) ?? []));
    setCalendarRev((n) => n + 1);
  };
  useEffect(() => { void load(); }, []);

  const resetForm = () => {
    setEditingId(null);
    setNewName("");
    setTriggerMode("cron");
    setNewCron("0 9 * * *");
    setAlarmAtLocal(formatDefaultAlarmLocal());
    setNewPrompt("");
    setNewBotId("");
    setRememberLast(false);
    setCatchUpOnStart(false);
    setMaxRetries(1);
    setNotifyChannelIds([]);
  };

  const applyRoutineTemplate = (tpl: (typeof ROUTINE_TEMPLATES)[number]) => {
    resetForm();
    setNewName(tpl.name);
    setTriggerMode(tpl.mode);
    setNewCron(tpl.cron);
    setNewPrompt(tpl.prompt);
    setRememberLast(tpl.rememberLast);
    setShowCreate(true);
    setShowTemplates(false);
  };

  const startEditTask = (t: RoutineTaskRow) => {
    setEditingId(t.id);
    setNewName(t.name || "");
    setTriggerMode(t.kind === "once" ? "once" : t.schedule === false ? "webhook" : "cron");
    setNewCron(t.cron || "0 9 * * *");
    if (t.alarmAt) {
      const d = new Date(t.alarmAt);
      const pad = (n: number) => String(n).padStart(2, "0");
      setAlarmAtLocal(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    }
    setNewPrompt(t.prompt || "");
    setNewBotId(t.botId || "");
    setRememberLast(Boolean(t.rememberLast));
    setCatchUpOnStart(Boolean(t.catchUpOnStart));
    setMaxRetries(typeof t.maxRetries === "number" ? t.maxRetries : 1);
    setNotifyChannelIds(Array.isArray(t.notifyChannelIds) ? [...t.notifyChannelIds] : []);
    setShowCreate(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPrompt.trim() || saving) return;
    setSaving(true);
    try {
      const alarmTs = triggerMode === "once" ? new Date(alarmAtLocal).getTime() : undefined;
      if (triggerMode === "once" && (!alarmTs || Number.isNaN(alarmTs) || alarmTs <= Date.now())) {
        pushToast({ tone: "warn", title: "单次提醒时间须晚于当前时间" });
        setSaving(false);
        return;
      }
      if (editingId) {
        await getBridge()?.tasks.update(editingId, {
          name: newName.trim(),
          cron: triggerMode === "cron" ? (newCron.trim() || "0 9 * * *") : "0 9 * * *",
          schedule: triggerMode !== "webhook",
          ...(triggerMode === "once" && alarmTs ? { alarmAt: alarmTs } : {}),
          prompt: newPrompt.trim(),
          rememberLast,
          catchUpOnStart,
          maxRetries,
          notifyChannelIds,
        });
        pushToast({ tone: "success", title: `已更新例行任务「${newName.trim()}」` });
      } else {
        const targetBotId = newBotId || bots.find((b) => b.isMaster)?.id || bots[0]?.id;
        if (!targetBotId) {
          pushToast({ tone: "warn", title: "请先创建至少一个智能体" });
          return;
        }
        await (getBridge()?.tasks.create as any)({
          botId: targetBotId,
          name: newName.trim(),
          kind: triggerMode === "once" ? "once" : "cron",
          cron: triggerMode === "cron" ? (newCron.trim() || "0 9 * * *") : "0 9 * * *",
          schedule: triggerMode !== "webhook",
          webhook: triggerMode === "webhook",
          ...(triggerMode === "once" && alarmTs ? { alarmAt: alarmTs, runPrompt: true } : {}),
          prompt: newPrompt.trim(),
          rememberLast,
          catchUpOnStart,
          maxRetries,
          notifyChannelIds,
        });
        pushToast({
          tone: "success",
          title: triggerMode === "webhook" ? "已创建入站 Webhook 例行任务（可点击 Webhook 复制触发地址）" : "已创建并启用例行定时任务",
        });
      }
      resetForm();
      setShowCreate(false);
      await load();
    } catch (err) {
      pushToast({ tone: "error", title: editingId ? "更新失败" : "创建失败", detail: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyWebhook = async (taskId: string) => {
    try {
      const api = getBridge();
      if (!api) return;
      const gw = (await api.connect?.gateway?.().catch(() => null)) as { running?: boolean; port?: number } | null;
      let port = Number(gw?.port) || 8787;
      if (!gw?.running) {
        const started = await api.connect?.setGateway?.({ enabled: true, port, host: "127.0.0.1" }).catch(() => null);
        if (started?.info?.port) port = Number(started.info.port) || port;
      }
      const r = (await api.tasks.ensureWebhook?.(taskId)) as { webhookToken?: string; url?: string; error?: string } | undefined;
      const url = r?.url || (r?.webhookToken ? `http://127.0.0.1:${port}/routines/${r.webhookToken}` : "");
      if (!url) {
        pushToast({ tone: "warn", title: r?.error || "生成 Webhook 令牌失败，请稍后重试" });
        return;
      }
      try {
        await api.system?.copy?.(url);
      } catch {
        await navigator.clipboard?.writeText?.(url);
      }
      pushToast({ tone: "success", title: "已复制入站 Webhook URL（本地网关已就绪）", detail: url });
    } catch (err) {
      pushToast({ tone: "error", title: "生成 Webhook 失败", detail: formatError(err) });
    }
  };

  const enabledCount = tasks.filter((t) => t.enabled !== false).length;
  const totalRuns = tasks.reduce((acc, t) => acc + (t.runCount ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">例行定时任务</h2>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-500 dark:text-emerald-400">
                {enabledCount}/{tasks.length} 已启用
              </span>
              {totalRuns > 0 && (
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                  累计执行 {totalRuns} 次
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              无人值守自动巡检与汇报，敏感操作停在批准点；支持周期 Cron、单次提醒、入站 Webhook 触发及自动推送至 7 渠道手机端。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {tasks.length > 0 && (
              <button
                type="button"
                onClick={() => setShowTemplates((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {showTemplates ? "收起模板" : "模板库"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (showCreate && !editingId) {
                  setShowCreate(false);
                } else {
                  resetForm();
                  setShowCreate(true);
                }
              }}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 新建例行
            </button>
            <button type="button" onClick={() => void load()} className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs hover:bg-[var(--bg-elevated)]">
              <RefreshCw className="h-3.5 w-3.5" /> 刷新
            </button>
          </div>
        </div>
      </div>

      {showTemplates && tasks.length > 0 && (
        <div className="craft-card space-y-2.5 rounded-2xl p-4 text-xs">
          <div className="font-semibold text-[var(--fg-primary)]">高频例行模板（点选一键填入，微调即可启用）</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ROUTINE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyRoutineTemplate(tpl)}
                className="flex cursor-pointer flex-col items-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 p-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/25"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--fg-primary)]">{tpl.icon} {tpl.name}</span>
                  <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">{tpl.tag}</span>
                </div>
                <span className="mt-1 line-clamp-2 text-[11px] text-[var(--fg-muted)]">{tpl.prompt}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {showCreate && (
        <form onSubmit={(e) => void handleSaveTask(e)} className="craft-card space-y-3 rounded-2xl p-4 text-xs ring-1 ring-[var(--border-strong)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[var(--fg-primary)]">
              {editingId ? "编辑例行定时任务" : "新建例行定时任务"}
            </div>
            {/* 3 种触发模式分段切换 */}
            <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-canvas)] p-0.5 text-[11px]">
              {(
                [
                  ["cron", "🔁 周期定时"],
                  ["once", "⏰ 单次提醒"],
                  ["webhook", "🔗 仅 Webhook"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  disabled={!!editingId && m === "once"}
                  onClick={() => setTriggerMode(m)}
                  className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors disabled:opacity-45 ${
                    triggerMode === m
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="任务名称（如：每日代码巡检）"
              required
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
            />
            {triggerMode === "cron" ? (
              <input
                value={newCron}
                onChange={(e) => setNewCron(e.target.value)}
                placeholder="Cron（如 0 9 * * *）"
                required
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
              />
            ) : triggerMode === "once" ? (
              <input
                type="datetime-local"
                value={alarmAtLocal}
                onChange={(e) => setAlarmAtLocal(e.target.value)}
                required
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
              />
            ) : (
              <div className="flex items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[11px] text-[var(--fg-muted)]">
                保存后自动生成专属入站 Webhook 令牌
              </div>
            )}
            <select
              value={newBotId}
              disabled={!!editingId}
              onChange={(e) => setNewBotId(e.target.value)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none disabled:opacity-60"
            >
              <option value="">默认主控智能体</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>执行者：@{b.name}</option>
              ))}
            </select>
          </div>

          {triggerMode === "cron" && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] text-[var(--fg-muted)]">快捷周期：</span>
                {CRON_PRESETS.map((p) => (
                  <button
                    key={p.cron}
                    type="button"
                    onClick={() => setNewCron(p.cron)}
                    className={`cursor-pointer rounded-md border px-2 py-0.5 text-[10.5px] transition-colors ${
                      newCron.trim() === p.cron
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {(() => {
                const info = describeCronHuman(newCron);
                return (
                  <div className={`rounded-xl border px-2.5 py-1.5 text-[11px] ${
                    info.valid
                      ? "border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300"
                      : "border-rose-500/30 bg-rose-500/[0.06] text-rose-600 dark:text-rose-400"
                  }`}>
                    {info.summary}
                    {info.nextRunText ? ` · 下次执行：${info.nextRunText}` : ""}
                  </div>
                );
              })()}
            </>
          )}

          <textarea
            rows={3}
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
            placeholder="到点后要智能体执行什么指令？"
            required
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
          />

          {/* 联动外部 7 渠道推送 */}
          {channels.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[var(--fg-secondary)]">
                执行完成后自动同步推送摘要到外部渠道（可选）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {channels.map((ch) => {
                  const active = notifyChannelIds.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() =>
                        setNotifyChannelIds((prev) =>
                          prev.includes(ch.id) ? prev.filter((x) => x !== ch.id) : [...prev, ch.id],
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-muted)]"
                      }`}
                    >
                      <span>{active ? "✓" : "+"}</span>
                      <span>{ch.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--fg-secondary)]">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={rememberLast} onChange={(e) => setRememberLast(e.target.checked)} />
                <span>记住上次结论（仅报新增）</span>
              </label>
              {triggerMode === "cron" && (
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={catchUpOnStart} onChange={(e) => setCatchUpOnStart(e.target.checked)} />
                  <span>开机补跑错过任务</span>
                </label>
              )}
              <label className="inline-flex items-center gap-1">
                <span>失败重试</span>
                <select
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(Number(e.target.value))}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px]"
                >
                  <option value={0}>0 次</option>
                  <option value={1}>1 次</option>
                  <option value={2}>2 次</option>
                  <option value={3}>3 次</option>
                </select>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setShowCreate(false);
                }}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button type="submit" disabled={saving} className="btn-apex-primary cursor-pointer rounded-xl px-4 py-1.5 font-semibold disabled:opacity-45">
                {saving ? "保存中…" : editingId ? "保存修改" : "保存并启用"}
              </button>
            </div>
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
      <Suspense fallback={null}>
        <RoutineCalendar
          key={calendarRev}
          onRunTask={async (taskId) => {
            await getBridge()?.tasks.runNow(taskId);
            await load();
            pushToast({ tone: "success", title: "已触发例行任务立即执行" });
          }}
        />
      </Suspense>
      {tasks.length === 0 ? (
        <div className="craft-card space-y-4 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[var(--fg-primary)]">点选一个高频模板，30 秒让智能体按时替你巡检与汇报</p>
                <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  也可以直接在对话里说「每天早 9 点帮我巡检 GitHub Issues 并生成日报」，AI 会自动创建并排期。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowCreate(true);
              }}
              className="btn-apex-primary shrink-0 cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              自定义新建例行
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {ROUTINE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyRoutineTemplate(tpl)}
                className="group flex cursor-pointer flex-col items-start justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 p-3.5 text-left transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/20"
              >
                <div className="w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--fg-primary)] group-hover:text-[var(--accent)]">
                      {tpl.icon} {tpl.name}
                    </span>
                    <span className="shrink-0 rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                      {tpl.tag}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                    {tpl.prompt}
                  </p>
                </div>
                <span className="mt-2.5 text-[10.5px] font-medium text-[var(--accent)]">点击套用此模板 →</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map((t) => {
            const botName = bots.find((b) => b.id === t.botId)?.name;
            const hist = Array.isArray(t.history) ? [...t.history].reverse() : [];
            const histOpen = expandedHistoryId === t.id;
            return (
              <div key={t.id} className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span className="text-[var(--fg-primary)]">{t.name}</span>
                      <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                        {t.kind === "once" ? "单次提醒" : t.cron || "单次"}
                      </span>
                      {t.kind !== "once" && t.cron && describeCronHuman(t.cron).valid && (
                        <span className="text-[10.5px] font-normal text-[var(--fg-secondary)]">
                          {describeCronHuman(t.cron).summary}
                        </span>
                      )}
                      {botName && (
                        <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                          @{botName}
                        </span>
                      )}
                      {t.lastResult === "error" && (
                        <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-500 dark:text-rose-400">
                          上次失败
                        </span>
                      )}
                      {t.lastResult === "running" && (
                        <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-500 dark:text-sky-400">
                          执行中
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{t.prompt}</div>
                    {t.lastError && (
                      <div className="mt-0.5 truncate text-[10.5px] text-rose-500 dark:text-rose-400">
                        最近错误：{t.lastError}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {hist.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedHistoryId(histOpen ? null : t.id)}
                        title="展开最近运行历史"
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                      >
                        <History className="h-3 w-3" />
                        <span>{hist.length}</span>
                        {histOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditTask(t)}
                      title="编辑任务"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyWebhook(t.id)}
                      title="复制该任务的入站 Webhook URL（网关未启时自动拉起）"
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
                      className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium ${t.enabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}
                    >
                      {t.enabled ? "已启用" : "已暂停"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.tasks.runNow(t.id);
                        await load();
                        pushToast({ tone: "success", title: `已触发「${t.name}」立即执行` });
                      }}
                      title="立即运行"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]"
                    >
                      <Play className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onMouseLeave={() => { if (confirmDelId === t.id) setConfirmDelId(null); }}
                      onClick={async () => {
                        if (confirmDelId !== t.id) {
                          setConfirmDelId(t.id);
                          return;
                        }
                        setConfirmDelId(null);
                        await getBridge()?.tasks.remove(t.id);
                        await load();
                        pushToast({ tone: "info", title: `已删除例行任务「${t.name}」` });
                      }}
                      title={confirmDelId === t.id ? "再次点击确认删除" : "删除任务"}
                      className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                        confirmDelId === t.id ? "bg-rose-600 text-white" : "p-1.5 text-rose-500 hover:bg-rose-500/10"
                      }`}
                    >
                      {confirmDelId === t.id ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {histOpen && hist.length > 0 && (
                  <div className="space-y-1 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-4 py-2.5">
                    <div className="text-[10.5px] font-medium text-[var(--fg-muted)]">最近执行记录（最多保留 20 条）</div>
                    {hist.slice(0, 10).map((h, i) => {
                      const isOk = h.ok !== false && h.result !== "error";
                      return (
                        <div key={`${h.at}-${i}`} className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isOk ? "bg-emerald-400" : "bg-rose-400"}`} />
                            <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                              {h.at ? new Date(h.at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-"}
                            </span>
                            <span className={`truncate ${isOk ? "text-[var(--fg-secondary)]" : "text-rose-500 dark:text-rose-400"}`}>
                              {h.error || h.summary || (h.result === "quiet" ? "无新变化（静默跳过）" : isOk ? "执行成功" : "执行失败")}
                            </span>
                          </div>
                          {typeof h.durationMs === "number" && (
                            <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                              {(h.durationMs / 1000).toFixed(1)}s
                            </span>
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
      )}
    </div>
  );
}

const CHANNEL_SETUP_GUIDES: Record<ChannelRow["kind"], string[]> = {
  feishu: [
    "在飞书开放平台创建企业自建应用 → 复制 App ID 与 App Secret 填入下方（零公网域名双向长连接）。",
    "进入「事件与回调」→ 选择「使用长连接接收事件」→ 添加事件 im.message.receive_v1。",
    "保存后点击卡片上的「配对捕获 Chat ID」，在飞书发一句 hi 即可自动加入白名单。",
  ],
  dingtalk: [
    "在钉钉开放平台创建应用机器人 → 开启「Stream 模式」（无需公网域名）。",
    "复制 Client ID（AppKey）与 Client Secret 填入下方并保存，软件会自动建立 Stream WS 双向连接。",
    "若仅需单向群通知，也可只填群自定义机器人的 Webhook URL + 加签密钥。",
  ],
  telegram: [
    "在 Telegram 找 @BotFather 发送 /newbot，拿到形如 123456:ABC... 的 Bot Token。",
    "填好保存后点击卡片「配对捕获 Chat ID」→ 手机给机器人发一句 hi → 一键加入白名单即可远程遥控与审批。",
  ],
  slack: [
    "在 api.slack.com 创建 App → 开启 Socket Mode 生成 App Token（xapp-...）。",
    "在 OAuth & Permissions 添加 app_mentions:read、im:history、chat:write，安装后复制 Bot Token（xoxb-...）。",
    "启用 Event Subscriptions 订阅 message.im / app_mention，零域名双向即刻上线。",
  ],
  discord: [
    "在 Discord Developer Portal 创建 Bot → 开启 MESSAGE CONTENT INTENT。",
    "复制 Bot Token 填入下方，将机器人拉入你的服务器，点「配对捕获 Chat ID」发句 hi 自动锁定频道。",
  ],
  wecom: [
    "在企业微信群聊添加「群机器人」，复制 Webhook 地址即可秒通 Markdown 推送。",
    "如需接收群消息，可将本地网关回调地址通过内网穿透映射后填入企业微信回调配置。",
  ],
  email: [
    "填写收件人邮箱 + Resend API Key（re_...），或填写你自己的邮件中继 Webhook URL 即可接收定时简报。",
  ],
};

const CHANNEL_CARDS_META: Array<{
  kind: ChannelRow["kind"];
  label: string;
  icon: string;
  badge: string;
  zeroDomain: boolean;
  eta: string;
  desc: string;
  consoleUrl: string;
}> = [
  {
    kind: "feishu",
    label: "飞书 Feishu",
    icon: "🐦",
    badge: "零域名 WS 双向",
    zeroDomain: true,
    eta: "约 2 分钟",
    desc: "内置 Protobuf 长连接，免公网域名在飞书群/私聊遥控与拍板审批",
    consoleUrl: "https://open.feishu.cn/app",
  },
  {
    kind: "dingtalk",
    label: "钉钉 DingTalk",
    icon: "💬",
    badge: "零域名 Stream",
    zeroDomain: true,
    eta: "约 2 分钟",
    desc: "官方 Stream 模式直连双向问答，也支持群机器人加签推送",
    consoleUrl: "https://open-dev.dingtalk.com/",
  },
  {
    kind: "telegram",
    label: "Telegram",
    icon: "✈️",
    badge: "零域名长轮询",
    zeroDomain: true,
    eta: "约 1 分钟",
    desc: "找 @BotFather 拿 Token 即可零域名秒连，最适合个人手机遥控",
    consoleUrl: "https://t.me/BotFather",
  },
  {
    kind: "slack",
    label: "Slack",
    icon: "⚡",
    badge: "Socket Mode",
    zeroDomain: true,
    eta: "约 2 分钟",
    desc: "Socket Mode 零域名直连工作区频道，支持 @ 触发与审批",
    consoleUrl: "https://api.slack.com/apps",
  },
  {
    kind: "discord",
    label: "Discord",
    icon: "🎮",
    badge: "Gateway WS",
    zeroDomain: true,
    eta: "约 2 分钟",
    desc: "Gateway 长连接直连服务器频道，自动分片长回复与手机审批",
    consoleUrl: "https://discord.com/developers/applications",
  },
  {
    kind: "wecom",
    label: "企业微信",
    icon: "🏢",
    badge: "Markdown 推送",
    zeroDomain: false,
    eta: "约 30 秒",
    desc: "贴入群机器人 Webhook 秒通 Markdown 日报与巡检推送",
    consoleUrl: "https://developer.work.weixin.qq.com/",
  },
  {
    kind: "email",
    label: "Email 邮件",
    icon: "📧",
    badge: "定时简报送达",
    zeroDomain: false,
    eta: "约 1 分钟",
    desc: "通过 Resend API 或自建中继定时接收日报、周报与告警邮件",
    consoleUrl: "https://resend.com/api-keys",
  },
];

function SectionChannels() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);
  const [list, setList] = useState<ChannelRow[]>([]);
  const [events, setEvents] = useState<Array<{ id: string; channelId: string; channelName: string; kind: string; summary: string; at: number }>>([]);
  const [showEvents, setShowEvents] = useState(false);
  const [msg, setMsg] = useState("");
  const [adding, setAdding] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [kind, setKind] = useState<ChannelRow["kind"]>("feishu");
  const [connectMode, setConnectMode] = useState<"bidirectional" | "webhook">("bidirectional");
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
  const [remoteApproval, setRemoteApproval] = useState(true);
  const [requireMention, setRequireMention] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyRes, setVerifyRes] = useState<{ ok: boolean; detail: string } | null>(null);
  const [gwPort, setGwPort] = useState(8787);
  const [pairingStates, setPairingStates] = useState<
    Record<string, { active: boolean; expiresAt?: number; captured?: { chatId: string; senderName?: string; text?: string; at: number } }>
  >({});

  const load = async () => {
    const api = getBridge();
    const [rows, gw, evRows] = await Promise.all([
      api?.channels.list().catch(() => []),
      api?.connect?.gateway?.().catch(() => null),
      api?.channels.events?.(undefined, 30).catch(() => []),
    ]);
    const listRows = (rows as ChannelRow[]) ?? [];
    setList(listRows);
    setEvents(Array.isArray(evRows) ? evRows : []);
    if (gw?.port) setGwPort(Number(gw.port) || 8787);
    if (api?.channels.pairingState && listRows.length > 0) {
      const pairs = await Promise.all(
        listRows.map(async (c) => [c.id, await api.channels.pairingState!(c.id).catch(() => ({ active: false }))] as const),
      );
      setPairingStates(Object.fromEntries(pairs));
    }
  };
  useEffect(() => {
    void load();
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "channels") void load();
    });
    return () => { unsub?.(); };
  }, []);
  useEffect(() => {
    if (!botId && bots.length > 0) setBotId(bots.find((b) => b.isMaster)?.id || bots[0]!.id);
  }, [bots, botId]);
  const isChannelsVisible = useAppStore((s) => s.space === "automation" && s.hubSection === "channels");
  useEffect(() => {
    const anyActive = Object.values(pairingStates).some((s) => s.active);
    if (!anyActive || !isChannelsVisible) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [pairingStates, isChannelsVisible]);

  const supportsDualMode = kind === "feishu" || kind === "dingtalk" || kind === "slack" || kind === "discord";

  const resetChannelForm = (presetKind?: ChannelRow["kind"]) => {
    const nextKind = presetKind ?? kind;
    setEditingId(null);
    setKind(nextKind);
    setConnectMode(nextKind === "wecom" || nextKind === "email" ? "webhook" : "bidirectional");
    const meta = CHANNEL_CARDS_META.find((m) => m.kind === nextKind);
    setName(presetKind ? `${meta?.label.split(" ")[0] || nextKind}遥控` : "");
    setBotToken("");
    setAppToken("");
    setAppId("");
    setAppSecret("");
    setAllowedChatIds("");
    setWebhookUrl("");
    setSignSecret("");
    setTargetEmail("");
    setRemoteApproval(true);
    setRequireMention(false);
    setVerifyRes(null);
  };

  const startEditChannel = (c: ChannelRow) => {
    setEditingId(c.id);
    setKind(c.kind);
    setConnectMode(c.supportsInbound ? "bidirectional" : "webhook");
    setName(c.name || "");
    setBotId(c.botId || bots[0]?.id || "");
    setBotToken("");
    setAppToken("");
    setAppId(c.appId || "");
    setAppSecret("");
    setAllowedChatIds((c.allowedChatIds || []).join(", "));
    setWebhookUrl(c.webhookUrl || "");
    setSignSecret("");
    setTargetEmail(c.targetEmail || "");
    setRemoteApproval(c.remoteApproval !== false);
    setRequireMention(Boolean(c.requireMention));
    setVerifyRes(null);
    setAdding(true);
  };

  const editingRow = editingId ? list.find((x) => x.id === editingId) : undefined;

  const handleVerifyCredentials = async () => {
    const api = getBridge();
    if (!api?.channels?.verify) return;
    setVerifying(true);
    setVerifyRes(null);
    try {
      const r = await api.channels.verify({
        kind,
        botToken: connectMode === "bidirectional" || kind === "email" || kind === "telegram" ? botToken.trim() || undefined : undefined,
        appToken: connectMode === "bidirectional" ? appToken.trim() || undefined : undefined,
        appId: connectMode === "bidirectional" ? appId.trim() || undefined : undefined,
        appSecret: connectMode === "bidirectional" ? appSecret.trim() || undefined : undefined,
        webhookUrl: connectMode === "webhook" || kind === "wecom" || kind === "email" ? webhookUrl.trim() || undefined : undefined,
        targetEmail: targetEmail.trim() || undefined,
      });
      setVerifyRes(r);
      pushToast({ tone: r.ok ? "success" : "warn", title: r.ok ? "凭证在线验真通过" : "凭证校验未通过", detail: r.detail });
    } catch (e) {
      const d = formatError(e);
      setVerifyRes({ ok: false, detail: d });
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBot = botId || bots[0]?.id;
    if (!name.trim() || !targetBot) return;
    try {
      const useBidi = !supportsDualMode || connectMode === "bidirectional";
      await getBridge()?.channels.upsert({
        ...(editingId ? { id: editingId } : {}),
        kind,
        name: name.trim(),
        botId: targetBot,
        enabled: editingRow ? editingRow.enabled !== false : true,
        botToken: useBidi ? (botToken.trim() || (editingId ? "__keep__" : undefined)) : undefined,
        appToken: useBidi ? (appToken.trim() || (editingId ? "__keep__" : undefined)) : undefined,
        appId: useBidi ? (appId.trim() || undefined) : undefined,
        appSecret: useBidi ? (appSecret.trim() || (editingId ? "__keep__" : undefined)) : undefined,
        allowedChatIds: allowedChatIds
          .split(/[,，\s]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        webhookUrl: (!useBidi || kind === "wecom" || kind === "email") ? (webhookUrl.trim() || undefined) : undefined,
        signSecret: signSecret.trim() || (editingId ? "__keep__" : undefined),
        targetEmail: targetEmail.trim() || undefined,
        remoteApproval,
        requireMention,
      });
      resetChannelForm();
      setAdding(false);
      await load();
      pushToast({ tone: "success", title: editingId ? "渠道配置已更新" : "渠道桥接已加密保存并激活" });
    } catch (err) {
      setMsg(formatError(err));
    }
  };

  const handleApplyCapturedChatId = async (c: ChannelRow, chatId: string) => {
    const merged = Array.from(new Set([...(c.allowedChatIds || []), chatId]));
    await getBridge()?.channels.upsert({
      id: c.id,
      kind: c.kind,
      name: c.name,
      botId: c.botId || bots[0]?.id || "",
      enabled: c.enabled !== false,
      botToken: "__keep__",
      appToken: "__keep__",
      appSecret: "__keep__",
      signSecret: "__keep__",
      allowedChatIds: merged,
    });
    await getBridge()?.channels.stopPairing?.(c.id);
    await load();
    pushToast({ tone: "success", title: `已将 ${chatId} 加入「${c.name}」白名单` });
  };

  const activeMeta = CHANNEL_CARDS_META.find((m) => m.kind === kind)!;
  const onlineCount = list.filter((c) => c.running).length;
  const totalTraffic = list.reduce((acc, c) => acc + (c.inboundCount ?? 0) + (c.outboundCount ?? 0), 0);

  return (
    <div className="space-y-4">
      {/* 顶部全景状态横幅（修复布局：按钮稳钉右上角，不换行掉落左下） */}
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">7 渠道双向远程遥控与手机审批桥接</h2>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10.5px] font-medium text-emerald-500 dark:text-emerald-400">
                {onlineCount}/{list.length} 长连接在线
              </span>
              {totalTraffic > 0 && (
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                  累计收发 {totalTraffic} 条
                </span>
              )}
              <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                入站网关 :{gwPort}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--fg-muted)]">
              飞书 WS / 钉钉 Stream / Telegram / Slack Socket / Discord Gateway 全部支持零公网域名双向遥控；手机端发 <code className="rounded bg-[var(--bg-elevated)] px-1">允许/拒绝</code> 可远程拍板审批，发 <code className="rounded bg-[var(--bg-elevated)] px-1">/status</code> 随时查状态。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {events.length > 0 && (
              <button
                type="button"
                onClick={() => setShowEvents((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2.5 py-1.5 text-xs text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <History className="h-3.5 w-3.5" />
                活动流 ({events.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (adding && !editingId) {
                  setAdding(false);
                } else {
                  resetChannelForm();
                  setAdding(true);
                }
              }}
              className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 新建渠道
            </button>
          </div>
        </div>
      </div>

      {msg && <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">{msg}</div>}

      {/* 极简分步配置表单（按模式只展示必要项 + 保存前在线验真） */}
      {adding && (
        <form onSubmit={handleSaveChannel} className="craft-card space-y-3 rounded-2xl p-4 text-xs ring-1 ring-[var(--border-strong)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <span>{activeMeta.icon}</span>
              <span>
                {editingId ? `编辑渠道「${editingRow?.name || name}」（密钥留空保留原加密凭证）` : `接入 ${activeMeta.label}`}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <a
                href={activeMeta.consoleUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
              >
                前往开发者后台 →
              </a>
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="cursor-pointer font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              >
                {showGuide ? "隐藏配置指引" : "显示配置指引"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <select
              value={kind}
              disabled={!!editingId}
              onChange={(e) => {
                const nk = e.target.value as ChannelRow["kind"];
                setKind(nk);
                setConnectMode(nk === "wecom" || nk === "email" ? "webhook" : "bidirectional");
                setVerifyRes(null);
              }}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none disabled:opacity-60"
            >
              {CHANNEL_CARDS_META.map((m) => (
                <option key={m.kind} value={m.kind}>{m.icon} {m.label}（{m.badge}）</option>
              ))}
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
                <option key={b.id} value={b.id}>绑定智能体：@{b.name}</option>
              ))}
            </select>
          </div>

          {/* 双向零域名 vs 单向 Webhook 分段切换，彻底消除 5 个输入框堆砌 */}
          {supportsDualMode && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--fg-muted)]">接入方式：</span>
              <div className="inline-flex rounded-xl bg-[var(--bg-canvas)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => { setConnectMode("bidirectional"); setVerifyRes(null); }}
                  className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                    connectMode === "bidirectional" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"
                  }`}
                >
                  ⚡ 零公网域名双向遥控（推荐）
                </button>
                <button
                  type="button"
                  onClick={() => { setConnectMode("webhook"); setVerifyRes(null); }}
                  className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                    connectMode === "webhook" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"
                  }`}
                >
                  📤 仅单向 Webhook 推送
                </button>
              </div>
            </div>
          )}

          {showGuide && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2.5 text-[11px] text-[var(--fg-secondary)]">
              <div className="mb-1 font-semibold text-[var(--fg-primary)]">快速上手步骤（{activeMeta.eta}）</div>
              <ol className="list-decimal space-y-0.5 pl-4 text-[var(--fg-muted)]">
                {CHANNEL_SETUP_GUIDES[kind].map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
          )}

          {kind === "telegram" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="password"
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder={editingRow?.hasToken ? "已保存 Bot Token（留空保持不变）" : "Telegram Bot Token（@BotFather 获取）"}
                required={!editingId}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
              />
              <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="白名单 Chat ID（可留空，保存后点「配对捕获」）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "slack" && (
            connectMode === "bidirectional" ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input type="password" value={appToken} onChange={(e) => setAppToken(e.target.value)} placeholder={editingRow?.hasAppToken ? "已保存 App Token（留空保持不变）" : "Socket Mode App Token（xapp-...）"} required={!editingId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder={editingRow?.hasToken ? "已保存 Bot Token（留空保持不变）" : "Bot Token（xoxb-...）"} required={!editingId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="允许的 Channel ID 白名单（可留空，保存后一键配对）" className="sm:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              </div>
            ) : (
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="Slack Incoming Webhook URL（https://hooks.slack.com/...）" required className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            )
          )}

          {kind === "discord" && (
            connectMode === "bidirectional" ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder={editingRow?.hasToken ? "已保存 Bot Token（留空保持不变）" : "Discord Bot Token（Gateway WS 双向）"} required={!editingId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="频道 ID 白名单（可留空，保存后点「配对捕获」）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              </div>
            ) : (
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="Discord Webhook URL（https://discord.com/api/webhooks/...）" required className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            )
          )}

          {(kind === "feishu" || kind === "dingtalk") && (
            connectMode === "bidirectional" ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder={kind === "feishu" ? "飞书 App ID（cli_...）" : "钉钉 Client ID / AppKey"} required={!editingId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={editingRow?.hasAppSecret ? "已保存 App Secret（留空保持不变）" : "App Secret / Client Secret"} required={!editingId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="允许的群/会话 ID 白名单（可先留空，保存后点「配对捕获」）" className="sm:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder={kind === "feishu" ? "飞书群机器人 Webhook URL" : "钉钉群机器人 Webhook URL"} required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
                <input type="password" value={signSecret} onChange={(e) => setSignSecret(e.target.value)} placeholder={editingRow?.hasSignSecret ? "已保存加签密钥（留空保持不变）" : "加签密钥（可选）"} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              </div>
            )
          )}

          {kind === "wecom" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="企业微信群机器人 Webhook URL" required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={allowedChatIds} onChange={(e) => setAllowedChatIds(e.target.value)} placeholder="允许的 Chat ID 白名单（可选）" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {kind === "email" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input value={targetEmail} onChange={(e) => setTargetEmail(e.target.value)} placeholder="收件人邮箱（如 you@company.com）" required className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input type="password" value={botToken} onChange={(e) => setBotToken(e.target.value)} placeholder={editingRow?.hasToken ? "已保存 Resend API Key（留空保持不变）" : "Resend API Key（re_...）或留空走下方中继"} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
              <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="自定义邮件中继 Webhook URL（可选）" className="sm:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]" />
            </div>
          )}

          {verifyRes && (
            <div className={`rounded-xl border px-3 py-2 text-[11px] ${verifyRes.ok ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400" : "border-amber-500/35 bg-amber-500/10 text-amber-400"}`}>
              {verifyRes.ok ? "✅ " : "⚠️ "}
              {verifyRes.detail}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--fg-secondary)]">
              {kind !== "email" && (
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={remoteApproval} onChange={(e) => setRemoteApproval(e.target.checked)} />
                  <Shield className="h-3.5 w-3.5 text-amber-500" />
                  <span>推送高危审批到此渠道（手机回复「允许/拒绝」）</span>
                </label>
              )}
              {kind !== "email" && kind !== "wecom" && connectMode === "bidirectional" && (
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={requireMention} onChange={(e) => setRequireMention(e.target.checked)} />
                  <span>群聊防误触（仅含 @ 时触发）</span>
                </label>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={verifying}
                onClick={() => void handleVerifyCredentials()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                {verifying ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
                验证凭证
              </button>
              <button
                type="button"
                onClick={() => {
                  resetChannelForm();
                  setAdding(false);
                }}
                className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button type="submit" className="btn-apex-primary cursor-pointer rounded-xl px-4 py-1.5 font-semibold">
                {editingId ? "保存渠道修改" : "加密保存并激活"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* 已配置渠道运行列表 */}
      {list.length > 0 && (
        <div className="space-y-2.5">
          {list.map((c) => {
            const callbackUrl = `http://127.0.0.1:${gwPort}/channels/${c.id}/inbound`;
            const boundBotName = bots.find((b) => b.id === c.botId)?.name;
            const pair = pairingStates[c.id];
            const cardMeta = CHANNEL_CARDS_META.find((m) => m.kind === c.kind);
            return (
              <div key={c.id} className="craft-card space-y-2 rounded-2xl px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>{cardMeta?.icon || "📡"}</span>
                      <span className="text-[var(--fg-primary)]">{c.name}</span>
                      {boundBotName && (
                        <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-secondary)]">
                          @{boundBotName}
                        </span>
                      )}
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                        {c.transportLabel || (c.supportsInbound ? "双向在线" : "出站推送")}
                      </span>
                      {c.running && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                          长连接在线
                        </span>
                      )}
                      {c.supportsInbound && c.remoteApproval !== false && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          <Shield className="h-2.5 w-2.5" />
                          远程审批
                        </span>
                      )}
                      {c.requireMention && (
                        <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          仅 @ 触发
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                      {c.kind.toUpperCase()}
                      {c.allowedChatIds?.length ? ` · 白名单 ${c.allowedChatIds.length} 项` : " · 未设白名单（点「配对捕获」自动锁定）"}
                      {` · 收 ${c.inboundCount ?? 0} / 回 ${c.outboundCount ?? 0}`}
                      {c.lastError ? ` · 异常：${c.lastError}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.supportsInbound && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            await getBridge()?.channels.reconnect?.(c.id);
                            await load();
                            pushToast({ tone: "info", title: `已触发「${c.name}」立即重连` });
                          }}
                          title="重置退避并立即重连长连接"
                          className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (pair?.active) {
                              await getBridge()?.channels.stopPairing?.(c.id);
                            } else {
                              await getBridge()?.channels.startPairing?.(c.id);
                              pushToast({ tone: "info", title: "已开启 90 秒配对监听", detail: `请在手机上向「${c.name}」发送任意消息（如 hi）自动捕获会话 ID` });
                            }
                            await load();
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                            pair?.active
                              ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                              : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          }`}
                        >
                          <Smartphone className="h-3 w-3" />
                          {pair?.active ? "等待配对中…" : "配对捕获 ID"}
                        </button>
                      </>
                    )}
                    {(c.kind === "feishu" || c.kind === "dingtalk" || c.kind === "wecom") && (
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.system?.copy?.(callbackUrl);
                          pushToast({
                            tone: "success",
                            title: "已复制本地网关入站回调地址",
                            detail: c.supportsInbound ? "当前已启用零域名长连接，此回调地址仅作备用" : "如需反向接收群消息，请通过内网穿透转发到此地址",
                          });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                      >
                        <Copy className="h-3 w-3" />
                        回调地址
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditChannel(c)}
                      title="编辑渠道与白名单（留空保留原密钥）"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await getBridge()?.channels.test(c.id);
                        pushToast({ tone: r?.ok ? "success" : "error", title: r?.ok ? `${c.name} 测试推送成功` : `测试发送失败`, detail: r?.error });
                        await load();
                      }}
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      测试推送
                    </button>
                    <button
                      type="button"
                      onClick={async () => { await getBridge()?.channels.setEnabled(c.id, !c.enabled); await load(); }}
                      className={`cursor-pointer rounded-lg px-2.5 py-1 ${c.enabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}
                    >
                      {c.enabled ? "开启" : "关闭"}
                    </button>
                    <button
                      type="button"
                      onMouseLeave={() => { if (confirmDelId === c.id) setConfirmDelId(null); }}
                      onClick={async () => {
                        if (confirmDelId !== c.id) {
                          setConfirmDelId(c.id);
                          return;
                        }
                        setConfirmDelId(null);
                        await getBridge()?.channels.remove(c.id);
                        await load();
                        pushToast({ tone: "info", title: `已移除渠道「${c.name}」` });
                      }}
                      className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                        confirmDelId === c.id ? "bg-rose-600 text-white" : "p-1.5 text-rose-400 hover:bg-rose-500/10"
                      }`}
                    >
                      {confirmDelId === c.id ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {pair?.active && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在监听配对（90s）：请在手机给该机器人发送任意消息（如 hi），收到后会自动抓取会话 ID…
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.channels.stopPairing?.(c.id);
                        await load();
                      }}
                      className="cursor-pointer underline"
                    >
                      取消
                    </button>
                  </div>
                )}
                {pair?.captured && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                    <span>
                      已捕获「{pair.captured.senderName || "用户"}」会话 ID：
                      <code className="mx-1 rounded bg-black/15 px-1.5 py-0.5 font-mono">{pair.captured.chatId}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleApplyCapturedChatId(c, pair.captured!.chatId)}
                      className="cursor-pointer rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                    >
                      一键加入白名单
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 7 大渠道快速接入可视化矩阵（彻底消灭空洞黑框，点哪张卡片直接预选开配） */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[var(--fg-primary)]">
              {list.length === 0 ? "选择你的常用通讯工具，1 分钟接入手机双向遥控" : "继续添加更多外部消息渠道"}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              标有「零域名」的 5 大渠道全部在本地直连官方长连接网关，无需公网 IP、无需域名备案、无需内网穿透。
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {CHANNEL_CARDS_META.map((m) => {
            const count = list.filter((x) => x.kind === m.kind).length;
            return (
              <button
                key={m.kind}
                type="button"
                onClick={() => {
                  resetChannelForm(m.kind);
                  setAdding(true);
                }}
                className="group flex cursor-pointer flex-col items-start justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 p-3.5 text-left transition-all hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/20"
              >
                <div className="w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--fg-primary)] group-hover:text-[var(--accent)]">
                      {m.icon} {m.label}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        m.zeroDomain
                          ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-400"
                          : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                      }`}
                    >
                      {m.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                    {m.desc}
                  </p>
                </div>
                <div className="mt-2.5 flex w-full items-center justify-between text-[10.5px]">
                  <span className="text-[var(--fg-muted)]">{m.eta}</span>
                  <span className="font-medium text-[var(--accent)]">
                    {count > 0 ? `已接 ${count} 个 · 再添一个 →` : "点击配置 →"}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 实时收发与审批活动流（排障与审计透明可见） */}
      {showEvents && events.length > 0 && (
        <div className="craft-card space-y-2 rounded-2xl p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--fg-primary)]">实时收发与审批活动流（最近 {events.length} 条）</span>
            <button type="button" onClick={() => setShowEvents(false)} className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
              收起
            </button>
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {events.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-canvas)]/70 px-2.5 py-1.5 text-[11px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      ev.kind === "error"
                        ? "bg-rose-500/15 text-rose-400"
                        : ev.kind === "approval"
                          ? "bg-amber-500/15 text-amber-400"
                          : ev.kind === "blocked"
                            ? "bg-slate-500/20 text-slate-400"
                            : "bg-emerald-500/15 text-emerald-400"
                    }`}
                  >
                    {ev.kind}
                  </span>
                  <span className="shrink-0 font-medium text-[var(--fg-primary)]">{ev.channelName}</span>
                  <span className="truncate text-[var(--fg-secondary)]">{ev.summary}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                  {new Date(ev.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </span>
              </div>
            ))}
          </div>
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

      {/* 记忆图谱已迁至独立 MemoryCenterPanel */}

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
          <Suspense fallback={null}>
            <LocalMcpServerCard />
          </Suspense>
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

type HubSpaceId = Exclude<SpaceId, "chat" | "mission" | "inbox" | "board" | "realm">;

function isHubSpaceId(s: SpaceId): s is HubSpaceId {
  return s === "automation" || s === "assets" || s === "capabilities" || s === "settings";
}

export function StudioHub() {
  const space = useAppStore((s) => s.space);
  const hubSection = useAppStore((s) => s.hubSection);
  const setSpace = useAppStore((s) => s.setSpace);

  const [renderedSpace, setRenderedSpace] = useState<HubSpaceId>(() => (isHubSpaceId(space) ? space : "settings"));
  const [renderedSection, setRenderedSection] = useState<string>(hubSection);
  const [isSectionPending, startSectionTransition] = useTransition();

  useEffect(() => {
    if (!isHubSpaceId(space)) return;
    if (space === renderedSpace && hubSection === renderedSection) return;
    startSectionTransition(() => {
      setRenderedSpace(space);
      setRenderedSection(hubSection);
    });
  }, [space, hubSection, renderedSpace, renderedSection]);

  const activeNavSpace: HubSpaceId = isHubSpaceId(space) ? space : renderedSpace;
  const spec = HUB_SPECS[activeNavSpace];

  return (
    <div className="relative flex min-w-0 flex-1 bg-[var(--bg-canvas)]">
      {isSectionPending && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 overflow-hidden bg-transparent"
        >
          <div className="h-full w-1/2 animate-pulse bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent" />
        </div>
      )}
      <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
        <div>
          <div className="pt-4">
            <h1 className="text-base font-semibold">{spec.title}</h1>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">{spec.desc}</p>
          </div>
          <div className="mt-5 space-y-1">
            {spec.items.map(({ id, label, Icon }) => {
              const active = hubSection === id || (id === "models" && hubSection === "cli");
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSpace(activeNavSpace, id)}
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
        <div
          className={`mx-auto ${
            ["pets", "plugins", "models", "cli", "integrations", "pipelines", "mcp", "skills", "compute"].includes(
              renderedSection,
            )
              ? "max-w-5xl"
              : "max-w-3xl"
          }`}
        >
          <Suspense fallback={<HubSectionFallback />}>
            {renderedSection === "pets" && <PetStudioPanel />}
            {renderedSection === "plugins" && <PluginMarketplaceHub />}
            {(renderedSection === "models" || renderedSection === "cli") && (
              <SectionModels initialTab={renderedSection === "cli" ? "cli" : "providers"} />
            )}
            {renderedSection === "voice" && <VoiceAndVectorSection />}
            {renderedSection === "general" && <SectionGeneral />}
            {renderedSection === "security" && <SectionSecurity />}
            {renderedSection === "mobile" && <MobileCompanionPanel />}
            {renderedSection === "about" && <SectionAbout />}
            {renderedSection === "pipelines" && <AutomationPipelinesPanel />}
            {renderedSection === "tasks" && <SectionTasks />}
            {renderedSection === "channels" && <SectionChannels />}
            {renderedSection === "kb" && <KnowledgeBasePanel />}
            {renderedSection === "integrations" && <IntegrationsHub />}
            {renderedSection === "playbooks" && <TeamPlaybooksStudio />}
            {renderedSection === "compute" && <ComputeMeshPanel />}
            {renderedSection === "mcp" && <McpEcosystemPanel />}
            {renderedSection === "skills" && <SkillsStudioPanel />}
            {renderedSection === "memory" && <MemoryCenterPanel />}
            {renderedSection === "env" && <SectionSimpleList kind="env" />}
            {![
              "pets", "plugins", "models", "voice", "general", "security", "mobile", "about",
              "pipelines", "tasks", "channels", "kb",
              "integrations", "cli", "playbooks", "compute",
              "memory", "skills", "mcp", "env",
            ].includes(renderedSection) && <SectionGeneral />}
          </Suspense>
        </div>
      </section>
    </div>
  );
}
