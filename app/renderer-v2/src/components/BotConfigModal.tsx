import React, { useEffect, useState } from "react";
import { X, SlidersHorizontal, FolderOpen, Shield, Trash2, Crown, Check, Terminal } from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";

interface ProviderOption {
  id: string;
  name: string;
  model?: string;
  isDefault?: boolean;
}

const PERM_OPTIONS: Array<{ id: "ask" | "auto" | "always"; label: string; desc: string }> = [
  { id: "ask", label: "每次询问", desc: "写文件/命令均需人工确认" },
  { id: "auto", label: "安全自动", desc: "工作区内自动，敏感项确认" },
  { id: "always", label: "全自动信任", desc: "除高危密钥外尽量直接执行" },
];

const RESUME_OPTIONS: Array<{ id: "auto" | "always" | "once"; label: string; desc: string }> = [
  { id: "auto", label: "智能续接", desc: "默认续上次会话，说「重做」时新开" },
  { id: "always", label: "始终续接", desc: "持续沿用同目录 CLI 上下文" },
  { id: "once", label: "每次新开", desc: "单次执行后不自动复用旧会话" },
];

export function BotConfigModal() {
  const editingBotId = useAppStore((s) => s.editingBotId);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const bots = useAppStore((s) => s.bots);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const deleteBot = useAppStore((s) => s.deleteBot);
  const pushToast = useAppStore((s) => s.pushToast);

  const bot = editingBotId ? bots.find((b) => b.id === editingBotId) ?? null : null;

  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [persona, setPersona] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [providerId, setProviderId] = useState("");
  const [modelOverride, setModelOverride] = useState("");
  const [agentCwd, setAgentCwd] = useState("");
  const [agentCli, setAgentCli] = useState("");
  const [agentResume, setAgentResume] = useState<"auto" | "always" | "once">("auto");
  const [isMaster, setIsMaster] = useState(false);
  const [permMode, setPermMode] = useState<"ask" | "auto" | "always">("auto");
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [cliOptions, setCliOptions] = useState<Array<{ id: string; label: string; bin: string; ready: boolean; installed: boolean; version?: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!bot) return;
    setName(bot.name || "");
    setRole(bot.role || "");
    setPersona(bot.persona || "");
    setSystemPrompt(bot.systemPrompt || "");
    setProviderId(bot.providerId || "");
    setModelOverride(bot.model || "");
    setAgentCwd(bot.agentCwd || "");
    setAgentCli(bot.agentCli || "");
    setAgentResume(bot.agentResume || "auto");
    setIsMaster(!!bot.isMaster);
    setConfirmDelete(false);

    const api = getBridge();
    if (!api) return;
    void api.providers.list().then((r) => setProviders((r as ProviderOption[]) ?? [])).catch(() => {});
    void api.codingCli?.list?.(false).then((r) => setCliOptions(r?.items ?? [])).catch(() => {});
    void api.consent.mode(bot.id).then((m) => { if (m) setPermMode(m); }).catch(() => {});
  }, [bot]);

  useEffect(() => {
    if (!editingBotId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditingBotId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingBotId, setEditingBotId]);

  if (!bot) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    const api = getBridge();
    if (!api) return;
    setSaving(true);
    try {
      await api.bots.update(bot.id, {
        name: name.trim(),
        role: role.trim(),
        persona: persona.trim(),
        systemPrompt: systemPrompt.trim() || null,
        providerId: providerId || "",
        model: modelOverride.trim(),
        agentCwd: agentCwd.trim() || null,
        agentCli: agentCli || null,
        agentResume,
        isMaster,
      });
      await api.consent.setMode(bot.id, permMode);
      await refreshBots();
      pushToast({ tone: "success", title: `已保存「${name.trim()}」的配置` });
      setEditingBotId(null);
    } catch (err) {
      pushToast({ tone: "error", title: "保存配置失败", detail: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    const ok = await deleteBot(bot.id);
    if (ok) {
      pushToast({ tone: "info", title: `已删除智能体「${bot.name}」` });
      setEditingBotId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={() => setEditingBotId(null)}
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="craft-float anim-enter flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white"
              style={{ backgroundColor: bot.avatar?.color || "#4f46e5" }}
            >
              {(name || bot.name).slice(0, 1)}
            </div>
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--fg-primary)]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" />
                配置智能体
              </h2>
              <p className="text-[11px] text-[var(--fg-muted)]">模型绑定、角色人设、工作目录与执行权限</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingBotId(null)}
            className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">岗位角色</label>
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="如：全栈架构师 / 研究员"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">绑定模型供应商</label>
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              >
                <option value="">跟随系统默认供应商</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.model ? `· ${p.model}` : ""} {p.isDefault ? "（默认）" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[var(--fg-secondary)]">专属模型覆盖（可选）</label>
              <input
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                placeholder="留空则沿用供应商默认模型"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">专属代码工作目录（可选）</label>
            <div className="flex gap-2">
              <input
                value={agentCwd}
                onChange={(e) => setAgentCwd(e.target.value)}
                placeholder="留空则使用默认工作区"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await getBridge()?.coding.pickDir();
                  if (dir) setAgentCwd(dir);
                }}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs hover:bg-[var(--bg-elevated)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                选目录
              </button>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
                <Terminal className="h-3.5 w-3.5 text-[var(--accent)]" />
                专属 Coding CLI 外包引擎偏好
              </label>
              <select
                value={agentCli}
                onChange={(e) => setAgentCli(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
              >
                <option value="">跟随全队默认 / 自动选用已就绪 CLI</option>
                {cliOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.bin}) — {c.ready ? `✓ 已就绪${c.version ? ` ${c.version.split(/\s+/)[0]}` : ""}` : c.installed ? "已装待登录" : "未安装"}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[var(--fg-muted)]">CLI 会话连续性策略</label>
              <div className="grid grid-cols-3 gap-1.5">
                {RESUME_OPTIONS.map((opt) => {
                  const active = agentResume === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAgentResume(opt.id)}
                      className={`cursor-pointer rounded-xl border p-2 text-left transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span>{opt.label}</span>
                        {active && <Check className="h-3 w-3 text-[var(--accent)]" />}
                      </div>
                      <div className="mt-0.5 text-[9.5px] leading-snug text-[var(--fg-muted)]">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 font-medium text-[var(--fg-secondary)]">
              <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
              执行权限策略
            </label>
            <div className="grid grid-cols-3 gap-2">
              {PERM_OPTIONS.map((opt) => {
                const active = permMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPermMode(opt.id)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span>{opt.label}</span>
                      {active && <Check className="h-3 w-3 text-[var(--accent)]" />}
                    </div>
                    <div className="mt-1 text-[10px] leading-snug text-[var(--fg-muted)]">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">人设简述（Persona）</label>
            <textarea
              rows={2}
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              placeholder="一句概括该智能体的风格与核心特质…"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">
              系统提示词（System Prompt · 留空将按角色与人设自动生成）
            </label>
            <textarea
              rows={4}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="详细定义该智能体的专业职责、边界规范、输出格式与验收标准…"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11.5px] leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-xs text-[var(--fg-secondary)]">
            <input type="checkbox" checked={isMaster} onChange={(e) => setIsMaster(e.target.checked)} />
            <Crown className="h-3.5 w-3.5 text-amber-500" />
            <span>设为主控智能体（可优先调度与统筹团队成员）</span>
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
          <button
            type="button"
            onClick={() => void handleDelete()}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
              confirmDelete
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "text-rose-500 hover:bg-rose-500/10"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmDelete ? "再次点击确认删除" : "删除智能体"}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingBotId(null)}
              className="cursor-pointer rounded-xl px-3 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="cursor-pointer rounded-xl bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存配置"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
