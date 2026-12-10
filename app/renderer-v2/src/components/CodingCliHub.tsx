import React, { useEffect, useMemo, useState } from "react";
import {
  Terminal,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  CircleDashed,
  Copy,
  ExternalLink,
  Play,
  SlidersHorizontal,
  Plus,
  Trash2,
  FolderOpen,
  Star,
  Sparkles,
  Search,
  Loader2,
  Link2,
  Check,
  X,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

interface CodingCliEntry {
  id: string;
  bin: string;
  resolvedPath?: string;
  label: string;
  vendor?: string;
  tagline?: string;
  category?: "flagship" | "opensource" | "enterprise" | "custom";
  installCmd?: string;
  loginCmd?: string;
  docsUrl?: string;
  envHints?: string[];
  supportsResume?: boolean;
  supportsStream?: boolean;
  isCustom?: boolean;
  argsTemplate?: string;
  binOverride?: string;
  extraArgs?: string;
  disabled?: boolean;
  isDefault?: boolean;
  installed: boolean;
  version?: string;
  account?: string;
  chat: boolean;
  agent: boolean;
  ready: boolean;
}

type FilterTab = "all" | "installed" | "flagship" | "opensource" | "enterprise" | "custom";

const CATEGORY_LABEL: Record<string, string> = {
  flagship: "旗舰官方",
  opensource: "开源热门",
  enterprise: "企业专项",
  custom: "自定义",
};

export function CodingCliHub({ onSwitchToProviders }: { onSwitchToProviders?: () => void } = {}) {
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const [items, setItems] = useState<CodingCliEntry[]>([]);
  const [defaultCli, setDefaultCli] = useState<string | null>(null);
  const [linkedIds, setLinkedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);

  const [filter, setFilter] = useState<FilterTab>("all");
  const [query, setQuery] = useState("");
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; detail: string; latencyMs: number }>>({});

  // 展开单项配置抽屉
  const [configOpenId, setConfigOpenId] = useState<string | null>(null);
  const [cfgBin, setCfgBin] = useState("");
  const [cfgExtraArgs, setCfgExtraArgs] = useState("");
  const [cfgDisabled, setCfgDisabled] = useState(false);
  const [cfgModel, setCfgModel] = useState("");
  const [cfgBaseUrl, setCfgBaseUrl] = useState("");
  const [cfgApiKey, setCfgApiKey] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);

  // 注册自定义 CLI 表单
  const [customOpen, setCustomOpen] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [customBin, setCustomBin] = useState("");
  const [customArgs, setCustomArgs] = useState("--cwd {cwd} {prompt}");
  const [customTagline, setCustomTagline] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  const load = async (force = false, opts?: { silent?: boolean }) => {
    const api = getBridge();
    if (!api?.codingCli) return;
    if (force) setProbing(true);
    else if (!opts?.silent && items.length === 0) setLoading(true);
    try {
      const res = await api.codingCli.list(force);
      setItems(res?.items ?? []);
      setDefaultCli(res?.defaultAgentCli ?? null);
      setLinkedIds(new Set(res?.linkedCliIds ?? []));
    } catch (err) {
      pushToast({ tone: "error", title: "探测 Coding CLI 失败", detail: formatError(err) });
    } finally {
      setLoading(false);
      setProbing(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, []);

  const stats = useMemo(() => {
    const ready = items.filter((x) => x.ready).length;
    const installed = items.filter((x) => x.installed).length;
    const custom = items.filter((x) => x.isCustom).length;
    return { total: items.length, ready, installed, custom };
  }, [items]);

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    return items.filter((x) => {
      if (filter === "installed" && !x.installed) return false;
      if (filter === "flagship" && x.category !== "flagship") return false;
      if (filter === "opensource" && x.category !== "opensource") return false;
      if (filter === "enterprise" && x.category !== "enterprise") return false;
      if (filter === "custom" && !x.isCustom) return false;
      if (!kw) return true;
      return (
        x.id.toLowerCase().includes(kw) ||
        x.label.toLowerCase().includes(kw) ||
        x.bin.toLowerCase().includes(kw) ||
        (x.vendor ?? "").toLowerCase().includes(kw) ||
        (x.tagline ?? "").toLowerCase().includes(kw)
      );
    });
  }, [items, filter, query]);

  const openConfig = (item: CodingCliEntry) => {
    if (configOpenId === item.id) {
      setConfigOpenId(null);
      return;
    }
    setConfigOpenId(item.id);
    setCfgBin(item.binOverride || "");
    setCfgExtraArgs(item.extraArgs || "");
    setCfgDisabled(Boolean(item.disabled));
    setCfgModel("");
    setCfgBaseUrl("");
    setCfgApiKey("");
  };

  const handleSaveConfig = async (item: CodingCliEntry) => {
    const api = getBridge();
    if (!api?.codingCli || savingCfg) return;
    setSavingCfg(true);
    try {
      await api.codingCli.saveConfig(item.id, {
        binOverride: cfgBin,
        extraArgs: cfgExtraArgs,
        disabled: cfgDisabled,
      });
      if (cfgModel.trim() || cfgBaseUrl.trim() || cfgApiKey.trim()) {
        await api.codingCli.linkProvider(item.id, {
          model: cfgModel.trim() || undefined,
          baseUrl: cfgBaseUrl.trim() || undefined,
          apiKey: cfgApiKey.trim() || undefined,
        });
      }
      pushToast({ tone: "success", title: `已保存 ${item.label} 配置并重新探测` });
      setConfigOpenId(null);
      await load(true);
    } catch (err) {
      pushToast({ tone: "error", title: "保存配置失败", detail: formatError(err) });
    } finally {
      setSavingCfg(false);
    }
  };

  const handleTest = async (item: CodingCliEntry) => {
    const api = getBridge();
    if (!api?.codingCli || testingId) return;
    setTestingId(item.id);
    try {
      const r = await api.codingCli.test(item.id);
      setTestResults((prev) => ({
        ...prev,
        [item.id]: { ok: r.ok, detail: r.detail, latencyMs: r.latencyMs },
      }));
      // 原地更新当前卡片探测结果，不卸载整页卡片也不重跑其余 14 款 CLI 探测
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? {
                ...x,
                resolvedPath: r.resolvedPath ?? x.resolvedPath,
                version: r.version ?? x.version,
                account: r.account ?? x.account,
                installed: r.ok ? true : x.installed,
                ready: r.ok && !x.disabled && x.agent,
              }
            : x,
        ),
      );
      pushToast({
        tone: r.ok ? "success" : "warn",
        title: r.ok ? `${item.label} 连通正常（${r.latencyMs}ms）` : `${item.label} 尚未就绪`,
        detail: r.detail,
      });
    } catch (err) {
      pushToast({ tone: "error", title: `测试 ${item.label} 失败`, detail: formatError(err) });
    } finally {
      setTestingId(null);
    }
  };

  const handleSetDefault = async (id: string | null) => {
    const api = getBridge();
    if (!api?.codingCli) return;
    try {
      await api.codingCli.setDefault(id);
      setDefaultCli(id);
      setItems((prev) => prev.map((x) => ({ ...x, isDefault: x.id === id })));
      pushToast({
        tone: "success",
        title: id ? `已将「${items.find((x) => x.id === id)?.label || id}」设为全队默认派工 CLI` : "已恢复自动按优先级选择就绪 CLI",
      });
    } catch (err) {
      pushToast({ tone: "error", title: "设置默认失败", detail: formatError(err) });
    }
  };

  const handleOpenDocs = async (url: string) => {
    const api = getBridge();
    if (api?.browser?.openExternal) {
      await api.browser.openExternal(url);
    } else if (api?.system?.openPath) {
      await api.system.openPath(url);
    }
  };

  const handleLinkProvider = async (item: CodingCliEntry) => {
    const api = getBridge();
    if (!api?.codingCli) return;
    try {
      const r = await api.codingCli.linkProvider(item.id);
      if (r?.ok) {
        setLinkedIds((prev) => new Set([...prev, item.id]));
        pushToast({
          tone: "success",
          title: r.existed ? `${item.label} 已在模型供应商列表中` : `已将 ${item.label} 一键接入对话模型供应商`,
          detail: "现在任意智能体都可以直接选用它作为对话或派工引擎",
          action: {
            label: "查看已接入模型列表",
            onClick: () => {
              if (onSwitchToProviders) onSwitchToProviders();
              else setSpace("settings", "models");
            },
          },
        });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "接入模型供应商失败", detail: formatError(err) });
    }
  };

  const handleRunCmd = async (cmd: string, label: string) => {
    const api = getBridge();
    if (!api?.codingCli) return;
    const r = await api.codingCli.runInTerminal(cmd);
    if (r?.ok) {
      pushToast({
        tone: "info",
        title: r.copied ? `已复制「${label}」命令到剪贴板` : `已在 macOS 终端打开「${label}」`,
        detail: `${cmd} · 完成后点击「重新探测全部」即可立即生效`,
      });
    } else {
      await api.system?.copy?.(cmd);
      pushToast({ tone: "info", title: `已复制命令：${cmd}` });
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = getBridge();
    if (!api?.codingCli || addingCustom) return;
    setAddingCustom(true);
    try {
      await api.codingCli.addCustom({
        id: customId.trim(),
        label: customLabel.trim() || customId.trim(),
        bin: customBin.trim(),
        argsTemplate: customArgs.trim() || "{prompt}",
        tagline: customTagline.trim() || undefined,
        chat: true,
      });
      pushToast({ tone: "success", title: `已注册自定义 Coding CLI「${customLabel.trim() || customId.trim()}」` });
      setCustomOpen(false);
      setCustomId("");
      setCustomLabel("");
      setCustomBin("");
      setCustomArgs("--cwd {cwd} {prompt}");
      setCustomTagline("");
      await load(true);
    } catch (err) {
      pushToast({ tone: "error", title: "注册自定义 CLI 失败", detail: formatError(err) });
    } finally {
      setAddingCustom(false);
    }
  };

  const handleRemoveCustom = async (item: CodingCliEntry) => {
    const api = getBridge();
    if (!api?.codingCli) return;
    await api.codingCli.removeCustom(item.id);
    pushToast({ tone: "info", title: `已移除自定义 CLI「${item.label}」` });
    await load(true);
  };

  return (
    <div className="space-y-5">
      {/* 顶部态势总览与一键操作 */}
      <div className="specular-card rounded-3xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--holo-cyan)] ring-1 ring-[var(--border-strong)]">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--fg-primary)]">Coding CLI 引擎生态中心</h2>
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-500">
                  {stats.ready} 已就绪
                </span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                  共适配 {stats.total} 款（内置 15 + 自定义 {stats.custom}）
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                统一编排 Claude Code、Codex、Cursor、Antigravity、Gemini、OpenCode、Qwen、Aider、Copilot 等终端代理：支持一键探测、终端安装登录、对话模型挂载、路径覆盖与自定义 CLI 接入。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={probing}
              onClick={() => void load(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[var(--accent)] ${probing ? "animate-spin" : ""}`} />
              {probing ? "正在探测…" : "重新探测全部"}
            </button>
            <button
              type="button"
              onClick={() => setCustomOpen((v) => !v)}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              注册自定义 CLI
            </button>
          </div>
        </div>

        {/* 全局默认派工引擎选择器 */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Star className="h-3.5 w-3.5 text-amber-400" />
            <span className="font-medium text-[var(--fg-secondary)]">全队默认派工 CLI：</span>
            <select
              value={defaultCli ?? ""}
              onChange={(e) => void handleSetDefault(e.target.value || null)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            >
              <option value="">自动（按就绪优先级选择）</option>
              {items
                .filter((x) => x.installed && !x.disabled)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label} ({x.bin}){x.version ? ` · ${x.version.split(/\s+/)[0]}` : ""}
                  </option>
                ))}
            </select>
            <span className="text-[11px] text-[var(--fg-muted)]">（也可在每个智能体的「配置」中单独指定专属 CLI 与续接策略）</span>
          </div>
        </div>
      </div>

      {/* 注册自定义 CLI 表单 */}
      {customOpen && (
        <form onSubmit={(e) => void handleAddCustom(e)} className="specular-card anim-enter space-y-3 rounded-2xl p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              零代码接入任意本地 / 自研 Coding CLI
            </span>
            <button type="button" onClick={() => setCustomOpen(false)} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">唯一 ID（英文/数字/短横线）</label>
              <input
                required
                value={customId}
                onChange={(e) => setCustomId(e.target.value)}
                placeholder="如：deepseek-cli 或 my-coder"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">显示名称</label>
              <input
                required
                value={customLabel}
                onChange={(e) => setCustomLabel(e.target.value)}
                placeholder="如：内部代码助手 CLI"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">可执行命令名或绝对路径</label>
              <div className="flex gap-1.5">
                <input
                  required
                  value={customBin}
                  onChange={(e) => setCustomBin(e.target.value)}
                  placeholder="如：my-coder 或 /usr/local/bin/my-coder"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const p = await getBridge()?.codingCli?.pickBin();
                    if (p) setCustomBin(p);
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] px-2.5 py-1.5 hover:bg-[var(--bg-elevated)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  选文件
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">派工参数模板（支持 {"{cwd}"} 与 {"{prompt}"}）</label>
              <input
                value={customArgs}
                onChange={(e) => setCustomArgs(e.target.value)}
                placeholder="run --yes --cwd {cwd} {prompt}"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">简介说明（可选）</label>
              <input
                value={customTagline}
                onChange={(e) => setCustomTagline(e.target.value)}
                placeholder="描述该 CLI 的擅长场景与模型能力"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCustomOpen(false)} className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button type="submit" disabled={addingCustom} className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 font-medium disabled:opacity-50">
              {addingCustom && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存并探测
            </button>
          </div>
        </form>
      )}

      {/* 分类过滤 + 搜索 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs">
          {([
            { id: "all", label: `全部 (${stats.total})` },
            { id: "installed", label: `已安装 (${stats.installed})` },
            { id: "flagship", label: "旗舰官方" },
            { id: "opensource", label: "开源热门" },
            { id: "enterprise", label: "企业专项" },
            ...(stats.custom > 0 ? [{ id: "custom" as const, label: `自定义 (${stats.custom})` }] : []),
          ] as Array<{ id: FilterTab; label: string }>).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`cursor-pointer rounded-xl px-3 py-1 font-medium transition-all ${
                filter === tab.id ? "btn-apex-primary" : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 CLI、厂商或命令名…"
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      {/* CLI 空间玻璃卡片矩阵 */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 rounded-2xl skeleton-shimmer" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((item) => {
            const linked = linkedIds.has(item.id);
            const isDefault = defaultCli === item.id;
            const isCfgOpen = configOpenId === item.id;
            const isTesting = testingId === item.id;
            const testRes = testResults[item.id];
            const needsLogin = item.installed && !item.ready && !item.disabled;

            return (
              <article key={item.id} className="specular-card flex flex-col justify-between overflow-hidden rounded-2xl p-4 text-xs">
                {/* 顶部状态极光细线 */}
                <div
                  className="pointer-events-none absolute inset-x-4 top-0 h-[2px] rounded-full"
                  style={{
                    background: item.ready
                      ? "linear-gradient(90deg, transparent, #34d399, #38bdf8, transparent)"
                      : needsLogin
                        ? "linear-gradient(90deg, transparent, #fbbf24, transparent)"
                        : "linear-gradient(90deg, transparent, rgba(148,163,184,0.35), transparent)",
                  }}
                />

                <div>
                  {/* 标题与状态灯 */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-[var(--fg-primary)]">{item.label}</h3>
                        <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
                          {item.bin}
                        </span>
                        {item.category && (
                          <span className="rounded-md border border-[var(--border-subtle)] px-1.5 py-0.5 text-[9.5px] text-[var(--fg-muted)]">
                            {CATEGORY_LABEL[item.category] || item.category}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{item.vendor || "Coding Agent"}</div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {item.disabled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          已停用
                        </span>
                      ) : item.ready ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" />
                          已就绪
                        </span>
                      ) : needsLogin ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-400">
                          <AlertTriangle className="h-3 w-3" />
                          需登录
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          <CircleDashed className="h-3 w-3" />
                          未安装
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 定位简介 */}
                  <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">
                    {item.tagline || "本地终端 Coding Agent 引擎"}
                  </p>

                  {/* 能力徽章与版本/路径 */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                    {item.version && (
                      <span className="rounded-md bg-sky-500/12 px-1.5 py-0.5 font-mono text-sky-400">
                        {item.version.slice(0, 28)}
                      </span>
                    )}
                    {item.supportsStream && (
                      <span className="rounded-md bg-violet-500/12 px-1.5 py-0.5 text-violet-400">流式对话</span>
                    )}
                    {item.supportsResume && (
                      <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-emerald-400">断点续接</span>
                    )}
                    {linked && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                        <Link2 className="h-2.5 w-2.5" /> 已挂载模型
                      </span>
                    )}
                    {isDefault && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-amber-400">
                        <Star className="h-2.5 w-2.5" /> 默认派工
                      </span>
                    )}
                  </div>

                  {/* 解析路径 / 登录账号 / 测试结果 */}
                  {(item.resolvedPath || item.account) && (
                    <div className="mt-2 space-y-0.5 rounded-xl bg-[var(--bg-canvas)]/70 px-2.5 py-1.5 font-mono text-[10px] text-[var(--fg-muted)]">
                      {item.resolvedPath && <div className="truncate">路径：{item.resolvedPath}</div>}
                      {item.account && <div className="truncate text-sky-400">身份：{item.account}</div>}
                    </div>
                  )}

                  {testRes && (
                    <div
                      className={`mt-2 rounded-xl px-2.5 py-1.5 text-[10.5px] ${
                        testRes.ok ? "bg-emerald-500/12 text-emerald-400" : "bg-amber-500/12 text-amber-400"
                      }`}
                    >
                      {testRes.detail}（{testRes.latencyMs}ms）
                    </div>
                  )}

                  {/* 未安装时直接给出官方一键安装命令 */}
                  {!item.installed && item.installCmd && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[#060913] px-2.5 py-1.5 font-mono text-[10.5px] text-sky-300">
                      <span className="min-w-0 truncate">$ {item.installCmd}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await getBridge()?.system?.copy?.(item.installCmd!);
                          pushToast({ tone: "success", title: `已复制 ${item.label} 安装命令` });
                        }}
                        title="复制安装命令"
                        className="shrink-0 cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                {/* 底部快捷操作栏 */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.installed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleSetDefault(isDefault ? null : item.id)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                            isDefault
                              ? "bg-amber-500/15 text-amber-400"
                              : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          }`}
                        >
                          <Star className="h-3 w-3" />
                          {isDefault ? "默认派工" : "设为默认"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLinkProvider(item)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                            linked
                              ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          }`}
                        >
                          {linked ? <Check className="h-3 w-3" /> : <Link2 className="h-3 w-3" />}
                          {linked ? "已接入模型" : "接入对话模型"}
                        </button>
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={() => void handleTest(item)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)] disabled:opacity-50"
                        >
                          {isTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3 text-emerald-400" />}
                          测试
                        </button>
                        {needsLogin && item.loginCmd && (
                          <button
                            type="button"
                            onClick={() => void handleRunCmd(item.loginCmd!, `${item.label} 登录`)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500/18 px-2 py-1 text-[11px] font-medium text-amber-400 hover:bg-amber-500/25"
                          >
                            <Terminal className="h-3 w-3" />
                            终端登录
                          </button>
                        )}
                        {item.docsUrl && (
                          <button
                            type="button"
                            onClick={() => void handleOpenDocs(item.docsUrl!)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            文档
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {item.installCmd && (
                          <button
                            type="button"
                            onClick={() => void handleRunCmd(item.installCmd!, `安装 ${item.label}`)}
                            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                          >
                            <Terminal className="h-3 w-3" />
                            终端一键安装
                          </button>
                        )}
                        {item.docsUrl && (
                          <button
                            type="button"
                            onClick={() => void handleOpenDocs(item.docsUrl!)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)]"
                          >
                            <ExternalLink className="h-3 w-3" />
                            文档
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openConfig(item)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                        isCfgOpen
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      }`}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      配置
                    </button>
                    {item.isCustom && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveCustom(item)}
                        title="删除自定义 CLI"
                        className="cursor-pointer rounded-lg p-1 text-rose-400 hover:bg-rose-500/12"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 内联高阶配置抽屉（路径覆盖 / 附加启动参数 / API 透传 / 停用开关） */}
                {isCfgOpen && (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]/90 p-3">
                    <div>
                      <label className="mb-1 block text-[10.5px] font-medium text-[var(--fg-muted)]">
                        自定义可执行路径覆盖（留空自动探测）
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          value={cfgBin}
                          onChange={(e) => setCfgBin(e.target.value)}
                          placeholder={item.resolvedPath || item.bin}
                          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const p = await getBridge()?.codingCli?.pickBin();
                            if (p) setCfgBin(p);
                          }}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <FolderOpen className="h-3 w-3" />
                          浏览
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[10.5px] font-medium text-[var(--fg-muted)]">
                        附加启动参数（可选，派工时自动注入，如 --model sonnet）
                      </label>
                      <input
                        value={cfgExtraArgs}
                        onChange={(e) => setCfgExtraArgs(e.target.value)}
                        placeholder="留空使用内置最佳默认参数"
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        value={cfgModel}
                        onChange={(e) => setCfgModel(e.target.value)}
                        placeholder="覆盖模型名（可选）"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[10.5px] outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        value={cfgBaseUrl}
                        onChange={(e) => setCfgBaseUrl(e.target.value)}
                        placeholder="透传 Base URL（可选）"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[10.5px] outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        type="password"
                        value={cfgApiKey}
                        onChange={(e) => setCfgApiKey(e.target.value)}
                        placeholder="透传 API Key（可选）"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[10.5px] outline-none focus:border-[var(--accent)]"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--fg-secondary)]">
                        <input
                          type="checkbox"
                          checked={cfgDisabled}
                          onChange={(e) => setCfgDisabled(e.target.checked)}
                        />
                        暂停自动调度此 CLI
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfigOpenId(null)}
                          className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={savingCfg}
                          onClick={() => void handleSaveConfig(item)}
                          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          {savingCfg && <Loader2 className="h-3 w-3 animate-spin" />}
                          保存生效
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
