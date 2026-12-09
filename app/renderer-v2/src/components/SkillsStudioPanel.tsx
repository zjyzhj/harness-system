import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  FileUp,
  Layers,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

interface SkillRow {
  key: string;
  name: string;
  description: string;
  body: string;
  path?: string;
  enabled: boolean;
  always?: boolean;
  requires?: string[];
  owner?: string;
  isBuiltinTemplate?: boolean;
  requiresStatus?: Array<{ bin: string; ok: boolean }>;
}

interface SkillTemplateRow {
  key: string;
  name: string;
  description: string;
  installed: boolean;
}

const GROK_SECTIONS = [
  "何时使用",
  "所需输入与权限",
  "工作步骤",
  "如何验收",
  "交回什么",
  "需要批准",
];

function serializeForExport(s: SkillRow): string {
  const fm = [
    `name: ${s.name}`,
    `description: ${s.description}`,
    s.owner ? `owner: ${s.owner}` : "",
    s.enabled === false ? "enabled: false" : "",
    s.always ? "always: true" : "",
    s.requires?.length ? `requires: [${s.requires.join(", ")}]` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `---\n${fm}\n---\n${s.body}`;
}

export function SkillsStudioPanel() {
  const bots = useAppStore((s) => s.bots);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const pushToast = useAppStore((s) => s.pushToast);

  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [templates, setTemplates] = useState<SkillTemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "private" | "always">("all");

  // One-sentence AI generator
  const [skillPrompt, setSkillPrompt] = useState("");
  const [creatingSkill, setCreatingSkill] = useState(false);

  // Drawers
  const [showTemplates, setShowTemplates] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRow | "new" | null>(null);
  const [assignKey, setAssignKey] = useState<string | null>(null);
  const [confirmDelKey, setConfirmDelKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Editor state
  const [edName, setEdName] = useState("");
  const [edDesc, setEdDesc] = useState("");
  const [edBody, setEdBody] = useState("");
  const [edOwner, setEdOwner] = useState("");
  const [edAlways, setEdAlways] = useState(false);
  const [edRequires, setEdRequires] = useState("");
  const [savingEd, setSavingEd] = useState(false);

  const botNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of bots) map.set(b.id, b.name);
    return map;
  }, [bots]);

  const load = async () => {
    setLoading(true);
    try {
      const api = getBridge();
      if (!api?.skills) return;
      const [list, tpls] = await Promise.all([
        api.skills.list().catch(() => []),
        api.skills.templates?.().catch(() => []),
      ]);
      setSkills(Array.isArray(list) ? (list as SkillRow[]) : []);
      setTemplates(Array.isArray(tpls) ? (tpls as SkillTemplateRow[]) : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      if (scopeFilter === "global" && s.owner) return false;
      if (scopeFilter === "private" && !s.owner) return false;
      if (scopeFilter === "always" && !s.always) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.key.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q)
      );
    });
  }, [skills, query, scopeFilter]);

  const openEditor = (target: SkillRow | "new") => {
    setEditingSkill(target);
    if (target === "new") {
      setEdName("");
      setEdDesc("");
      setEdBody(
        `# 新技能名称\n\n## 何时使用\n- 描述触发该技能的场景。\n\n## 所需输入与权限\n- 需要的参数与工具。\n\n## 工作步骤\n1. 第一步\n2. 第二步\n\n## 如何验收\n- 给出可核验的验收标准。\n\n## 交回什么\n- 说明输出产物与格式。\n\n## 需要批准\n- 外部发送或高风险写入前先征得用户同意。\n`,
      );
      setEdOwner("");
      setEdAlways(false);
      setEdRequires("");
    } else {
      setEdName(target.name);
      setEdDesc(target.description);
      setEdBody(target.body || "");
      setEdOwner(target.owner || "");
      setEdAlways(Boolean(target.always));
      setEdRequires((target.requires ?? []).join(", "));
    }
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edName.trim() || !edDesc.trim()) return;
    setSavingEd(true);
    try {
      const reqs = edRequires
        .split(/[,，\s]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      await getBridge()?.skills.save({
        ...(editingSkill && editingSkill !== "new" ? { key: editingSkill.key, enabled: editingSkill.enabled } : { enabled: true }),
        name: edName.trim(),
        description: edDesc.trim(),
        body: edBody,
        owner: edOwner || "",
        always: edAlways,
        requires: reqs,
      });
      await load();
      pushToast({ tone: "success", title: editingSkill === "new" ? `已创建技能「${edName.trim()}」` : `已保存技能「${edName.trim()}」` });
      setEditingSkill(null);
    } catch (err) {
      pushToast({ tone: "error", title: "保存技能失败", detail: formatError(err) });
    } finally {
      setSavingEd(false);
    }
  };

  const handleToggleBotSkill = async (botId: string, skillKey: string, currentlyAllowed: boolean) => {
    const bot = bots.find((b) => b.id === botId);
    if (!bot) return;
    const prev = new Set(bot.disabledSkills ?? []);
    if (currentlyAllowed) prev.add(skillKey);
    else prev.delete(skillKey);
    await getBridge()?.bots.update(botId, { disabledSkills: [...prev] });
    await refreshBots();
    pushToast({
      tone: "success",
      title: `已为 @${bot.name} ${currentlyAllowed ? "关闭" : "开启"}技能`,
    });
  };

  const handleImportFile = async () => {
    try {
      const r = (await getBridge()?.skills.importFile?.()) as { canceled?: boolean; ok?: boolean; skill?: SkillRow } | undefined;
      if (r?.canceled) return;
      if (r?.ok && r.skill) {
        await load();
        pushToast({ tone: "success", title: `已导入技能「${r.skill.name}」` });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "导入技能失败", detail: formatError(e) });
    }
  };

  const handleDownloadSkill = (s: SkillRow) => {
    const md = serializeForExport(s);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.key}-SKILL.md`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ tone: "success", title: `已导出 ${s.key}-SKILL.md` });
  };

  const grokPresent = useMemo(
    () => GROK_SECTIONS.map((sec) => ({ sec, ok: edBody.includes(`## ${sec}`) })),
    [edBody],
  );

  const missingTemplatesCount = useMemo(() => templates.filter((t) => !t.installed).length, [templates]);

  return (
    <div className="space-y-4">
      {/* 顶部全景工坊横幅 */}
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">技能工坊（Skills Studio）</h2>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500 dark:text-emerald-400">
                  {skills.filter((s) => s.enabled).length}/{skills.length} 已启用
                </span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--fg-secondary)]">
                  渐进披露 · Grok 六段规范
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                支持一句话 AI 编写技能、在线阅读/编辑 SKILL.md、按智能体精细授权、系统依赖体检、模板恢复与 Markdown 导入导出
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              刷新
            </button>
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showTemplates
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              内置模板库
              {missingTemplatesCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-400">
                  +{missingTemplatesCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleImportFile()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
            >
              <FileUp className="h-3.5 w-3.5 text-[var(--accent)]" />
              导入 .md
            </button>
            <button
              type="button"
              onClick={() => openEditor("new")}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              手动新建
            </button>
          </div>
        </div>

        {/* 一句话 AI 新建技能条 */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!skillPrompt.trim() || creatingSkill) return;
            setCreatingSkill(true);
            try {
              const created = (await getBridge()?.skills.create(skillPrompt.trim())) as SkillRow | undefined;
              setSkillPrompt("");
              await load();
              pushToast({ tone: "success", title: created?.name ? `已生成并安装「${created.name}」` : "新技能已生成并安装" });
            } catch (err) {
              pushToast({ tone: "error", title: "创建技能失败", detail: formatError(err) });
            } finally {
              setCreatingSkill(false);
            }
          }}
          className="mt-4 flex gap-2 border-t border-[var(--border-subtle)] pt-3.5 text-xs"
        >
          <input
            value={skillPrompt}
            onChange={(e) => setSkillPrompt(e.target.value)}
            placeholder="一句话 AI 生成规范技能（如：每次发布前自动检查 package.json 版本、跑测试并生成中文 Changelog）"
            required
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={creatingSkill || !skillPrompt.trim()}
            className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 font-semibold disabled:opacity-50"
          >
            {creatingSkill ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {creatingSkill ? "AI 编写中…" : "一句话建技能"}
          </button>
        </form>
      </div>

      {/* 内置官方模板库（可一键恢复被误删的内置技能，或克隆给单个 Bot） */}
      {showTemplates && (
        <div className="craft-card space-y-2.5 rounded-2xl p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <Layers className="h-4 w-4 text-[var(--accent)]" />
              <span>官方内置技能模板库（误删可随时一键恢复）</span>
            </div>
            <button type="button" onClick={() => setShowTemplates(false)} className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t) => (
              <div key={t.key} className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 p-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--fg-primary)]">{t.name}</span>
                    <span className="font-mono text-[10px] text-[var(--fg-muted)]">{t.key}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-[var(--fg-muted)]">{t.description}</p>
                </div>
                <button
                  type="button"
                  disabled={t.installed || busyKey === `tpl:${t.key}`}
                  onClick={async () => {
                    setBusyKey(`tpl:${t.key}`);
                    try {
                      await getBridge()?.skills.installTemplate?.(t.key);
                      await load();
                      pushToast({ tone: "success", title: `已恢复内置技能「${t.name}」` });
                    } catch (e) {
                      pushToast({ tone: "error", title: "恢复失败", detail: formatError(e) });
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--accent-soft)] py-1 text-[11px] font-medium text-[var(--accent)] disabled:opacity-50"
                >
                  {t.installed ? (
                    <>
                      <CheckCircle2 className="h-3 w-3 text-emerald-400" /> 已在列表中
                    </>
                  ) : (
                    <>
                      <Plus className="h-3 w-3" /> 一键安装/恢复
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 在线 SKILL.md 编辑器抽屉 */}
      {editingSkill && (
        <form onSubmit={(e) => void handleSaveEditor(e)} className="craft-card space-y-3 rounded-2xl border-[var(--accent)]/40 p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <BookOpen className="h-4 w-4 text-[var(--accent)]" />
              <span>{editingSkill === "new" ? "新建技能说明书（SKILL.md）" : `编辑技能：${editingSkill.name} (${editingSkill.key})`}</span>
            </div>
            <button type="button" onClick={() => setEditingSkill(null)} className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">技能名称 *</label>
              <input
                value={edName}
                onChange={(e) => setEdName(e.target.value)}
                required
                placeholder="如：代码安全审计"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">归属范围（共享或某智能体私有）</label>
              <select
                value={edOwner}
                onChange={(e) => setEdOwner(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
              >
                <option value="">全局共享（所有智能体可见，可单独禁用）</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>仅 @{b.name} 私有</option>
                ))}
              </select>
            </div>
            <div className="flex items-end sm:col-span-3">
              <label className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5">
                <span className="text-[11px] text-[var(--fg-secondary)]">常驻注入 (always)</span>
                <input type="checkbox" checked={edAlways} onChange={(e) => setEdAlways(e.target.checked)} className="accent-[var(--accent)]" />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <div className="sm:col-span-8">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">触发描述 (description，模型靠它决定何时自动加载正文) *</label>
              <input
                value={edDesc}
                onChange={(e) => setEdDesc(e.target.value)}
                required
                placeholder="如：当用户要求审阅 PR 或排查安全漏洞时使用。"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">命令行依赖 (requires，逗号分隔)</label>
              <input
                value={edRequires}
                onChange={(e) => setEdRequires(e.target.value)}
                placeholder="如：git, curl, python3"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] text-[var(--fg-secondary)]">技能指令正文（Markdown，保存时自动补齐缺失的 Grok 六段）</label>
              <div className="flex flex-wrap items-center gap-1">
                {grokPresent.map((g) => (
                  <span
                    key={g.sec}
                    className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                      g.ok ? "bg-emerald-500/15 text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                    }`}
                  >
                    {g.ok ? "✓ " : "○ "}
                    {g.sec}
                  </span>
                ))}
              </div>
            </div>
            <textarea
              value={edBody}
              onChange={(e) => setEdBody(e.target.value)}
              rows={12}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-[11.5px] leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setEditingSkill(null)} className="cursor-pointer rounded-xl px-3 py-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]">
              取消
            </button>
            <button
              type="submit"
              disabled={savingEd}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 font-semibold disabled:opacity-50"
            >
              {savingEd && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存 SKILL.md
            </button>
          </div>
        </form>
      )}

      {/* 筛选 + 搜索栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {([
            ["all", `全部 (${skills.length})`],
            ["global", `全局共享 (${skills.filter((s) => !s.owner).length})`],
            ["private", `Bot 私有 (${skills.filter((s) => Boolean(s.owner)).length})`],
            ["always", `常驻注入 (${skills.filter((s) => s.always).length})`],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setScopeFilter(id)}
              className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-all ${
                scopeFilter === id
                  ? "bg-[var(--accent)] text-white"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex w-60 items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 focus-within:border-[var(--accent)]">
          <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索技能名、触发场景或正文..."
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />
        </div>
      </div>

      {/* 技能卡片网格 */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-8 text-center text-xs text-[var(--fg-muted)]">
          没有匹配的技能，试试清空筛选或在上方一句话生成新技能
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((s) => {
            const ownerName = s.owner ? botNameById.get(s.owner) || s.owner : null;
            const enabledBotsCount = s.owner
              ? 1
              : bots.filter((b) => !(b.disabledSkills ?? []).includes(s.key)).length;
            const isAssignOpen = assignKey === s.key;
            const missingBins = (s.requiresStatus ?? []).filter((r) => !r.ok);

            return (
              <div
                key={s.key}
                className={`craft-card rounded-2xl p-4 text-xs transition-all ${
                  s.enabled ? "ring-1 ring-emerald-500/20" : "opacity-75"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditor(s)}
                        className="cursor-pointer truncate text-left text-[13px] font-semibold text-[var(--fg-primary)] hover:text-[var(--accent)]"
                      >
                        {s.name}
                      </button>
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                        {s.key}
                      </span>
                      {ownerName ? (
                        <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-400">
                          @{ownerName} 私有
                        </span>
                      ) : (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-400">
                          全局 · {enabledBotsCount}/{bots.length} 智能体可用
                        </span>
                      )}
                      {s.always && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                          <Pin className="h-2.5 w-2.5" /> 常驻
                        </span>
                      )}
                      {s.isBuiltinTemplate && (
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          官方模板
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">{s.description}</p>

                    {(s.requiresStatus?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {s.requiresStatus!.map((r) => (
                          <span
                            key={r.bin}
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${
                              r.ok
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                            }`}
                          >
                            {r.ok ? <Check className="h-2.5 w-2.5" /> : <AlertTriangle className="h-2.5 w-2.5" />}
                            {r.bin}
                            {!r.ok && "（未检测到）"}
                          </span>
                        ))}
                      </div>
                    )}
                    {missingBins.length > 0 && (
                      <div className="mt-1 text-[10.5px] text-amber-400/90">
                        本机 PATH 缺少依赖：{missingBins.map((m) => m.bin).join(", ")}，执行该技能时可能受限
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditor(s)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Edit3 className="h-3 w-3" />
                      阅读/编辑
                    </button>

                    {!s.owner && bots.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAssignKey(isAssignOpen ? null : s.key)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                          isAssignOpen
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <Users className="h-3 w-3" />
                        分配智能体
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.system?.copy?.(serializeForExport(s));
                        pushToast({ tone: "success", title: `已复制「${s.name}」SKILL.md` });
                      }}
                      title="复制 Markdown"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-muted)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDownloadSkill(s)}
                      title="导出 .md 文件"
                      className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1.5 text-[var(--fg-muted)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        await getBridge()?.skills.setEnabled(s.key, !s.enabled);
                        await load();
                      }}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-medium ${
                        s.enabled
                          ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-400"
                          : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                      }`}
                    >
                      {s.enabled && <Check className="h-3 w-3" />}
                      {s.enabled ? "已启用" : "已停用"}
                    </button>

                    <button
                      type="button"
                      onMouseLeave={() => { if (confirmDelKey === s.key) setConfirmDelKey(null); }}
                      onClick={async () => {
                        if (confirmDelKey !== s.key) {
                          setConfirmDelKey(s.key);
                          return;
                        }
                        setConfirmDelKey(null);
                        await getBridge()?.skills.remove(s.key);
                        await load();
                        pushToast({
                          tone: "info",
                          title: `已删除技能「${s.name}」`,
                          detail: s.isBuiltinTemplate ? "属于官方模板，随时可在右上角「内置模板库」一键恢复" : undefined,
                        });
                      }}
                      title={confirmDelKey === s.key ? "再次点击确认删除该技能" : "删除技能"}
                      className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                        confirmDelKey === s.key
                          ? "bg-rose-600 text-white"
                          : "p-1.5 text-rose-500 hover:bg-rose-500/10"
                      }`}
                    >
                      {confirmDelKey === s.key ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {/* 技能 × 智能体精细分配矩阵 */}
                {isAssignOpen && !s.owner && (
                  <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                    <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                      <span>勾选哪些智能体允许调用「{s.name}」（立即同步到各智能体配置）</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            for (const b of bots) {
                              if ((b.disabledSkills ?? []).includes(s.key)) {
                                await getBridge()?.bots.update(b.id, {
                                  disabledSkills: (b.disabledSkills ?? []).filter((k) => k !== s.key),
                                });
                              }
                            }
                            await refreshBots();
                            pushToast({ tone: "success", title: `已为全队开启「${s.name}」` });
                          }}
                          className="cursor-pointer text-[var(--accent)] hover:underline"
                        >
                          全队启用
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            for (const b of bots) {
                              const next = new Set(b.disabledSkills ?? []);
                              next.add(s.key);
                              await getBridge()?.bots.update(b.id, { disabledSkills: [...next] });
                            }
                            await refreshBots();
                            pushToast({ tone: "info", title: `已为全队禁用「${s.name}」` });
                          }}
                          className="cursor-pointer text-[var(--fg-muted)] hover:text-rose-400"
                        >
                          全队禁用
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {bots.map((b) => {
                        const allowed = !(b.disabledSkills ?? []).includes(s.key);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => void handleToggleBotSkill(b.id, s.key, allowed)}
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-all ${
                              allowed
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-muted)] line-through opacity-65"
                            }`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${allowed ? "bg-emerald-400" : "bg-slate-500"}`} />
                            <span>@{b.name}</span>
                            {b.section && <span className="text-[9.5px] opacity-70">· {b.section}</span>}
                          </button>
                        );
                      })}
                    </div>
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
