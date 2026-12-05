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
} from "lucide-react";
import { useAppStore, type SpaceId } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { RoutineCalendar } from "./RoutineCalendar";
import { LocalMcpServerCard } from "./ExtremePanels";
import { SectionAbout, SectionGeneral, SectionSecurity } from "./SystemSettingsSections";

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
  kind: "telegram" | "feishu" | "wecom" | "slack";
  botId?: string;
  enabled?: boolean;
  supportsInbound?: boolean;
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

const HUB_SPECS: Record<Exclude<SpaceId, "chat" | "mission" | "board">, HubSpec> = {
  automation: {
    title: "自动化",
    desc: "定时例行任务与外部消息渠道桥接",
    items: [
      { id: "tasks", label: "例行定时任务", Icon: Clock },
      { id: "channels", label: "远程消息桥接", Icon: Radio },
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
    desc: "技能插件与 MCP 工具生态",
    items: [
      { id: "skills", label: "技能管理", Icon: Sparkles },
      { id: "mcp", label: "MCP 生态", Icon: Plug },
    ],
  },
  settings: {
    title: "设置中心",
    desc: "模型、外观通知、系统权限安全、环境变量与备份",
    items: [
      { id: "models", label: "模型与供应商", Icon: Sliders },
      { id: "general", label: "外观与通知", Icon: Palette },
      { id: "security", label: "权限、密钥与安全", Icon: Shield },
      { id: "env", label: "环境变量", Icon: KeyRound },
      { id: "about", label: "备份与关于", Icon: Info },
    ],
  },
};

function SectionModels() {
  const pushToast = useAppStore((s) => s.pushToast);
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

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setBaseUrl("https://api.openai.com/v1");
    setApiKey("");
    setModel("gpt-4o-mini");
  };

  const startEdit = (p: ProviderRow) => {
    setEditingId(p.id);
    setName(p.name || "");
    setBaseUrl(p.baseUrl || "https://api.openai.com/v1");
    setModel(p.model || "");
    setApiKey("");
    setMsg({ tone: "info", text: `正在编辑「${p.name}」（API Key 留空则保持原密钥不变）` });
  };

  const handleTestDraft = async () => {
    if (!baseUrl.trim() || !model.trim() || testingNew) return;
    setTestingNew(true);
    try {
      const r = await getBridge()?.providers.testConfig({
        kind: "openai-compat",
        name: name.trim() || "测试配置",
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
      });
      setMsg(r?.ok ? { tone: "ok", text: "连接测试通过，可放心保存" } : { tone: "err", text: `连接失败：${r?.error || "未知错误"}` });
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
        await getBridge()?.providers.update(editingId, {
          name: name.trim(),
          baseUrl: baseUrl.trim(),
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
            <div className="flex flex-wrap gap-1.5 pt-1">
              {discovered.codingClis.map((c: any) => (
                <span key={c.id} className={`rounded-full px-2 py-0.5 text-[10px] ${c.installed ? "bg-emerald-500/15 text-emerald-500" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                  {c.label}: {c.installed ? "已安装" : "未装"}
                </span>
              ))}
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
                      const r = await getBridge()?.providers.test(p.id);
                      setMsg(r?.ok ? { tone: "ok", text: `${p.name} 连通正常` } : { tone: "err", text: `${p.name} 失败：${r?.error || "未知"}` });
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
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);
  const [tasks, setTasks] = useState<RoutineTaskRow[]>([]);
  const load = async () => setTasks(((await getBridge()?.tasks.list()) as RoutineTaskRow[]) ?? []);
  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">例行定时任务</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">无人值守自动执行并汇报，敏感操作停在批准点。</p>
        </div>
        <button type="button" onClick={() => void load()} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs hover:bg-[var(--bg-elevated)]">
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </button>
      </div>
      <RoutineCalendar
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
            在对话里直接说「每天早 9 点帮我巡检 GitHub Issues 并生成日报」，或在任务运行后用 Webhook 接入外部事件触发。
          </p>
          <button
            type="button"
            onClick={() => setSpace("chat")}
            className="mt-4 cursor-pointer rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            前往对话一句话创建例行 →
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map((t) => (
            <div key={t.id} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold">
                  <span>{t.name}</span>
                  <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">{t.cron || "单次"}</span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{t.prompt}</div>
              </div>
              <div className="ml-3 flex items-center gap-1.5">
                <button type="button" onClick={async () => { await getBridge()?.tasks.update(t.id, { enabled: !t.enabled }); await load(); }} className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${t.enabled ? "bg-emerald-500/15 text-emerald-600" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                  {t.enabled ? "已启用" : "已暂停"}
                </button>
                <button type="button" onClick={async () => { await getBridge()?.tasks.runNow(t.id); await load(); }} title="立即运行" className="rounded-lg border border-[var(--border-subtle)] p-1.5 hover:bg-[var(--bg-elevated)]">
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={async () => { await getBridge()?.tasks.remove(t.id); await load(); }} className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10">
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
  const [kind, setKind] = useState<"telegram" | "feishu" | "wecom" | "slack">("telegram");
  const [name, setName] = useState("");
  const [botId, setBotId] = useState("");
  const [botToken, setBotToken] = useState("");
  const [allowedChatIds, setAllowedChatIds] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [signSecret, setSignSecret] = useState("");

  const load = async () => setList(((await getBridge()?.channels.list()) as ChannelRow[]) ?? []);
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
        ...(kind === "telegram"
          ? {
              botToken: botToken.trim() || undefined,
              allowedChatIds: allowedChatIds
                .split(/[,，\s]+/)
                .map((x) => x.trim())
                .filter(Boolean),
            }
          : {
              webhookUrl: webhookUrl.trim() || undefined,
              signSecret: signSecret.trim() || undefined,
            }),
      });
      setName("");
      setBotToken("");
      setAllowedChatIds("");
      setWebhookUrl("");
      setSignSecret("");
      setAdding(false);
      await load();
      pushToast({ tone: "success", title: "渠道桥接已加密保存" });
    } catch (err) {
      setMsg(formatError(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">远程消息桥接</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">Telegram 支持双向长轮询遥控；飞书 / 企业微信 / Slack 为出站 Webhook 推送。所有 Token 已加密并 0600 落盘。</p>
        </div>
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-3.5 w-3.5" /> 新建渠道
        </button>
      </div>
      {msg && <div className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]">{msg}</div>}
      {adding && (
        <form onSubmit={handleAdd} className="space-y-2.5 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 text-xs">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as "telegram" | "feishu" | "wecom" | "slack")}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            >
              <option value="telegram">Telegram（双向长轮询）</option>
              <option value="feishu">飞书 Webhook（出站推送）</option>
              <option value="wecom">企业微信 Webhook（出站推送）</option>
              <option value="slack">Slack Webhook（出站推送）</option>
            </select>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="渠道名称（如：研发飞书群）"
              required
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
            />
            <select
              value={botId}
              onChange={(e) => setBotId(e.target.value)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>绑定 @{b.name}</option>
              ))}
            </select>
          </div>
          {kind === "telegram" ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="password"
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder="Telegram Bot Token（@BotFather 获取）"
                required
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
              />
              <input
                value={allowedChatIds}
                onChange={(e) => setAllowedChatIds(e.target.value)}
                placeholder="允许的 Chat ID（逗号分隔，强烈建议填写）"
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="Webhook URL（https://...）"
                required
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
              />
              <input
                type="password"
                value={signSecret}
                onChange={(e) => setSignSecret(e.target.value)}
                placeholder="签名密钥（可选，用于飞书等验签）"
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="cursor-pointer rounded-lg px-3 py-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-3.5 py-1 font-medium text-white">
              保存渠道
            </button>
          </div>
        </form>
      )}
      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-10 text-center text-xs text-[var(--fg-muted)]">暂无已配置的外部消息渠道，点击右上角「新建渠道」开始接入</div>
      ) : (
        <div className="space-y-2">
          {list.map((c) => (
            <div key={c.id} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
              <div>
                <div className="flex items-center gap-2 font-semibold">
                  <span>{c.name}</span>
                  <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                    {c.supportsInbound ? "双向长轮询" : "出站推送"}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{c.kind}{c.lastError ? ` · 错误：${c.lastError}` : ""}</div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const r = await getBridge()?.channels.test(c.id);
                    setMsg(r?.ok ? `${c.name} 测试发送成功` : `发送失败：${r?.error}`);
                  }}
                  className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)]"
                >
                  测试推送
                </button>
                <button type="button" onClick={async () => { await getBridge()?.channels.setEnabled(c.id, !c.enabled); await load(); }} className={`cursor-pointer rounded-lg px-2.5 py-1 ${c.enabled ? "bg-emerald-500/15 text-emerald-600" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
                  {c.enabled ? "开启" : "关闭"}
                </button>
                <button type="button" onClick={async () => { await getBridge()?.channels.remove(c.id); await load(); }} className="cursor-pointer rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10">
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
            <select
              value={memBotId}
              onChange={(e) => setSelectedBotId(e.target.value)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs outline-none"
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>@{b.name} 的长期记忆</option>
              ))}
            </select>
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
                      const cur = ((await getBridge()?.mcp.servers()) as GenericHubRow[]) ?? [];
                      await getBridge()?.mcp.saveServers(cur.filter((x) => x.id !== r.id));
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
                      const cur = ((await getBridge()?.mcp.servers()) as GenericHubRow[]) ?? [];
                      await getBridge()?.mcp.saveServers([...cur, { id: preset.id, name: preset.name, command: preset.command, args: preset.args, enabled: true }]);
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

  if (space === "chat" || space === "mission" || space === "board") return null;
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
        <div className="mx-auto max-w-3xl">
          {hubSection === "models" && <SectionModels />}
          {hubSection === "general" && <SectionGeneral />}
          {hubSection === "security" && <SectionSecurity />}
          {hubSection === "about" && <SectionAbout />}
          {hubSection === "tasks" && <SectionTasks />}
          {hubSection === "channels" && <SectionChannels />}
          {hubSection === "kb" && <SectionKb />}
          {(hubSection === "memory" || hubSection === "skills" || hubSection === "mcp" || hubSection === "env") && (
            <SectionSimpleList kind={hubSection} />
          )}
        </div>
      </section>
    </div>
  );
}
