import React, { useEffect, useState } from "react";
import { X, SlidersHorizontal, FolderOpen, Shield, Trash2, Crown, Check } from "lucide-react";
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
  const [providerId, setProviderId] = useState("");
  const [agentCwd, setAgentCwd] = useState("");
  const [isMaster, setIsMaster] = useState(false);
  const [permMode, setPermMode] = useState<"ask" | "auto" | "always">("auto");
  const [providers, setProviders] = useState<ProviderOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!bot) return;
    setName(bot.name || "");
    setRole(bot.role || "");
    setPersona(bot.persona || "");
    setProviderId(bot.providerId || "");
    setAgentCwd(bot.agentCwd || "");
    setIsMaster(!!bot.isMaster);
    setConfirmDelete(false);

    const api = getBridge();
    if (!api) return;
    void api.providers.list().then((r) => setProviders((r as ProviderOption[]) ?? [])).catch(() => {});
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
        providerId: providerId || undefined,
        agentCwd: agentCwd.trim() || null,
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
            <label className="mb-1 block font-medium text-[var(--fg-secondary)]">人设与行为指令（Persona）</label>
            <textarea
              rows={4}
              value={persona}
              onChange={(e) => setPersona(e.target.value)}
              placeholder="描述该智能体的专业背景、工作原则、汇报风格与约束…"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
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
