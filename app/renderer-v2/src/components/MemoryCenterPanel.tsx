import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Check,
  Download,
  FileText,
  Globe,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { MemoryBrainGraphView } from "./MemoryBrainGraphView";

interface MemoryRow {
  id: string;
  kind: "rule" | "preference" | "fact" | "note" | "summary" | "event";
  content: string;
  tags?: string[];
  source?: string;
  createdAt?: number;
  updatedAt?: number;
}

const KIND_META: Record<string, { label: string; badge: string }> = {
  rule: { label: "行为铁律", badge: "border-amber-500/35 bg-amber-500/12 text-amber-300" },
  preference: { label: "用户偏好", badge: "border-pink-500/35 bg-pink-500/12 text-pink-300" },
  fact: { label: "背景事实", badge: "border-blue-500/35 bg-blue-500/12 text-blue-300" },
  note: { label: "工作备忘", badge: "border-cyan-500/35 bg-cyan-500/12 text-cyan-300" },
  summary: { label: "阶段摘要", badge: "border-emerald-500/35 bg-emerald-500/12 text-emerald-300" },
  event: { label: "事件记录", badge: "border-violet-500/35 bg-violet-500/12 text-violet-300" },
};

export function MemoryCenterPanel() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const pushToast = useAppStore((s) => s.pushToast);

  // 支持三层命名空间：global（全队共享） / group:<name> / bot:<id>
  const [selectedNs, setSelectedNs] = useState<string>("global");
  const [nsCounts, setNsCounts] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<MemoryRow[]>([]);
  const [viewMode, setViewMode] = useState<"graph" | "list" | "memo">("graph");

  // 新增表单（与图谱图例 100% 对齐）
  const [memKind, setMemKind] = useState<"rule" | "preference" | "fact" | "note">("rule");
  const [memContent, setMemContent] = useState("");
  const [listFilterKind, setListFilterKind] = useState<string>("all");

  // 列表原地编辑状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editKind, setEditKind] = useState<"rule" | "preference" | "fact" | "note">("rule");

  // MEMORY.md 权威总结状态
  const [memoText, setMemoText] = useState("");
  const [memoSaving, setMemoSaving] = useState(false);
  const [memoRewriting, setMemoRewriting] = useState(false);

  // 批量导入弹层
  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [importing, setImporting] = useState(false);

  // 可用命名空间清单：全队共享 + 全部群组 + 全部智能体
  const namespaceOptions = useMemo(() => {
    const list: Array<{ ns: string; label: string; scope: "global" | "group" | "bot" }> = [
      { ns: "global", label: "全队共享记忆（global）", scope: "global" },
    ];
    const seen = new Set<string>(["global"]);
    for (const g of groups) {
      const ns = `group:${g.name || g.id}`;
      if (!seen.has(ns)) {
        seen.add(ns);
        list.push({ ns, label: `群聊 #${g.name || g.id}`, scope: "group" });
      }
    }
    for (const b of bots) {
      const ns = `bot:${b.id}`;
      if (!seen.has(ns)) {
        seen.add(ns);
        list.push({ ns, label: `@${b.name} 私有记忆`, scope: "bot" });
      }
    }
    return list;
  }, [bots, groups]);

  // 首次打开时，若 global 为空但当前活跃 Bot 有记忆则自动定位到有数据的命名空间
  const [didInitPick, setDidInitPick] = useState(false);

  const loadCounts = useCallback(async () => {
    const api = getBridge();
    if (!api) return {};
    const counts: Record<string, number> = {};
    await Promise.all(
      namespaceOptions.map(async (opt) => {
        const list = (await api.memory.list(opt.ns).catch(() => [])) as MemoryRow[];
        counts[opt.ns] = Array.isArray(list) ? list.length : 0;
      }),
    );
    setNsCounts(counts);
    return counts;
  }, [namespaceOptions]);

  const load = useCallback(async () => {
    const api = getBridge();
    if (!api) return;
    const [list, memo, counts] = await Promise.all([
      api.memory.list(selectedNs).catch(() => []) as Promise<MemoryRow[]>,
      api.memory.memo(selectedNs).catch(() => "") as Promise<string>,
      loadCounts(),
    ]);
    setRows(Array.isArray(list) ? list : []);
    setMemoText(typeof memo === "string" ? memo : "");

    if (!didInitPick) {
      setDidInitPick(true);
      if ((counts["global"] ?? 0) === 0 && activeBotId && (counts[`bot:${activeBotId}`] ?? 0) > 0) {
        setSelectedNs(`bot:${activeBotId}`);
      }
    }
  }, [selectedNs, loadCounts, didInitPick, activeBotId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e?: React.FormEvent, custom?: { kind: "rule" | "preference" | "fact" | "note"; content: string }) => {
    e?.preventDefault();
    const text = (custom?.content ?? memContent).trim();
    const kind = custom?.kind ?? memKind;
    if (!text) return;
    try {
      await getBridge()?.memory.add(selectedNs, {
        kind,
        content: text,
        source: "manual",
        namespace: selectedNs,
      });
      if (!custom) setMemContent("");
      await load();
      pushToast({ tone: "success", title: "已写入长期记忆" });
    } catch (err) {
      pushToast({ tone: "error", title: "写入记忆失败", detail: formatError(err) });
    }
  };

  const handleSaveMemo = async () => {
    setMemoSaving(true);
    try {
      await getBridge()?.memory.setMemo(selectedNs, memoText);
      await load();
      pushToast({ tone: "success", title: "MEMORY.md 权威档案已保存" });
    } catch (err) {
      pushToast({ tone: "error", title: "保存 MEMORY.md 失败", detail: formatError(err) });
    } finally {
      setMemoSaving(false);
    }
  };

  const handleRewriteMemo = async () => {
    setMemoRewriting(true);
    try {
      const next = (await getBridge()?.memory.rewriteMemo(selectedNs)) as string;
      if (typeof next === "string") setMemoText(next);
      await load();
      pushToast({ tone: "success", title: "AI 已将当前记忆蒸馏更新至 MEMORY.md" });
    } catch (err) {
      pushToast({ tone: "error", title: "AI 蒸馏失败", detail: formatError(err) });
    } finally {
      setMemoRewriting(false);
    }
  };

  const handleBatchImport = async () => {
    if (!importDraft.trim() || importing) return;
    setImporting(true);
    try {
      const res = (await getBridge()?.memory.import(selectedNs, importDraft.trim(), { namespace: selectedNs })) as { added?: number };
      setImportDraft("");
      setShowImport(false);
      await load();
      pushToast({ tone: "success", title: `已批量导入 ${res?.added ?? 0} 条长期记忆` });
    } catch (err) {
      pushToast({ tone: "error", title: "批量导入失败", detail: formatError(err) });
    } finally {
      setImporting(false);
    }
  };

  const handleExportJson = async () => {
    const api = getBridge();
    if (!api) return;
    const payload = JSON.stringify(
      rows.map(({ kind, content, tags }) => ({ kind, content, ...(tags?.length ? { tags } : {}) })),
      null,
      2,
    );
    await api.system.copy(payload);
    pushToast({ tone: "success", title: `已复制 ${rows.length} 条记忆 JSON 到剪贴板` });
  };

  const filteredList = useMemo(
    () => (listFilterKind === "all" ? rows : rows.filter((r) => r.kind === listFilterKind)),
    [rows, listFilterKind],
  );

  const currentNsLabel = namespaceOptions.find((o) => o.ns === selectedNs)?.label || selectedNs;
  const totalAllMemories = Object.values(nsCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4">
      {/* 顶栏：命名空间切换 + 视图切换 + 批量导入/导出 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-semibold text-[var(--fg-primary)]">记忆中心</h2>
          <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
            全库 {totalAllMemories} 条
          </span>
          <select
            value={selectedNs}
            onChange={(e) => {
              setSelectedNs(e.target.value);
              setEditingId(null);
            }}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          >
            <optgroup label="全队共享层（所有智能体自动继承）">
              <option value="global">全队共享记忆 ({nsCounts["global"] ?? 0})</option>
            </optgroup>
            {groups.length > 0 && (
              <optgroup label="群聊协作记忆">
                {namespaceOptions
                  .filter((o) => o.scope === "group")
                  .map((o) => (
                    <option key={o.ns} value={o.ns}>
                      {o.label} ({nsCounts[o.ns] ?? 0})
                    </option>
                  ))}
              </optgroup>
            )}
            <optgroup label="智能体私有记忆">
              {namespaceOptions
                .filter((o) => o.scope === "bot")
                .map((o) => (
                  <option key={o.ns} value={o.ns}>
                    {o.label} ({nsCounts[o.ns] ?? 0})
                  </option>
                ))}
            </optgroup>
          </select>

          {/* 3 视图分段切换 */}
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
            {([
              { id: "graph", label: "记忆图谱" },
              { id: "list", label: `列表 (${rows.length})` },
              { id: "memo", label: "MEMORY.md 档案" },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  viewMode === tab.id ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Upload className="h-3.5 w-3.5" />
            批量导入
          </button>
          {rows.length > 0 && (
            <button
              type="button"
              onClick={() => void handleExportJson()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
              title="复制当前命名空间记忆 JSON"
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs hover:bg-[var(--bg-elevated)]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </button>
        </div>
      </div>

      {/* 命名空间作用域说明条 */}
      <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-3.5 py-2 text-[11px] text-[var(--fg-muted)]">
        {selectedNs === "global" ? (
          <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        ) : selectedNs.startsWith("group:") ? (
          <Users className="h-3.5 w-3.5 shrink-0 text-violet-400" />
        ) : (
          <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
        )}
        <span>
          当前正在管理 <b className="text-[var(--fg-primary)]">{currentNsLabel}</b>：
          {selectedNs === "global"
            ? "存放在此处的铁律、个人偏好与稳定事实，会被所有智能体在对话时自动级联继承。"
            : selectedNs.startsWith("group:")
              ? "存放在此处的共识与规范，将在该群聊内的所有成员间共享。"
              : "仅对该智能体私有生效（运行时会自动级联叠加群聊记忆与全队共享记忆）。"}
        </span>
      </div>

      {/* 批量导入抽屉（支持从 ChatGPT / Claude 复制的每行记忆或 JSON 一键迁入） */}
      {showImport && (
        <div className="craft-card space-y-2.5 rounded-2xl p-4 text-xs ring-1 ring-[var(--border-strong)]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--fg-primary)]">
              批量导入到「{currentNsLabel}」（支持每行一条文本，或 JSON 数组）
            </span>
            <button type="button" onClick={() => setShowImport(false)} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <textarea
            rows={4}
            value={importDraft}
            onChange={(e) => setImportDraft(e.target.value)}
            placeholder={"直接粘贴从 ChatGPT / Claude 导出的记忆条目，每行一条；或粘贴 JSON：\n- 称呼我为 Alex，回复保持简洁\n- 提交代码前务必运行 bun test"}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[11.5px] text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[var(--fg-secondary)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!importDraft.trim() || importing}
              onClick={() => void handleBatchImport()}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3.5 py-1.5 font-semibold disabled:opacity-45"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              立即导入
            </button>
          </div>
        </div>
      )}

      {/* 长期记忆新增表单（4 类与星云图谱完全统一） */}
      {viewMode !== "memo" && (
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="flex flex-wrap gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs"
        >
          <select
            value={memKind}
            onChange={(e) => setMemKind(e.target.value as any)}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none"
          >
            <option value="rule">行为铁律 (Rule)</option>
            <option value="preference">用户偏好 (Preference)</option>
            <option value="fact">背景事实 (Fact)</option>
            <option value="note">工作备忘 (Note)</option>
          </select>
          <input
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="输入要长期记住的规范、偏好或事实（如：提交代码前务必运行 bun test）"
            required
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3.5 py-1.5 font-medium"
          >
            <Plus className="h-3.5 w-3.5" /> 记住
          </button>
        </form>
      )}

      {/* 视图 1：记忆图谱 + AutoDream 诊断台 */}
      {viewMode === "graph" && (
        <MemoryBrainGraphView
          namespaceKey={selectedNs}
          memories={rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            content: r.content,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            source: r.source,
          }))}
          onChanged={load}
          onQuickAddSample={(kind, content) => handleAdd(undefined, { kind, content })}
        />
      )}

      {/* 视图 2：结构化列表（支持按分类筛选、原地编辑与删除） */}
      {viewMode === "list" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {[
              { id: "all", label: `全部 (${rows.length})` },
              { id: "rule", label: "行为铁律" },
              { id: "preference", label: "用户偏好" },
              { id: "fact", label: "背景事实" },
              { id: "note", label: "工作备忘" },
              { id: "summary", label: "阶段摘要" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setListFilterKind(f.id)}
                className={`cursor-pointer rounded-full border px-2.5 py-0.5 transition-colors ${
                  listFilterKind === f.id
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] py-8 text-center text-xs text-[var(--fg-muted)]">
              当前筛选下暂无记忆条目
            </div>
          ) : (
            <div className="space-y-2">
              {filteredList.map((r) => {
                const km = KIND_META[r.kind] || { label: r.kind, badge: "bg-[var(--bg-elevated)] text-[var(--fg-muted)]" };
                const isEditing = editingId === r.id;
                return (
                  <div
                    key={r.id}
                    className="craft-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex w-full flex-wrap items-center gap-2">
                        <select
                          value={editKind}
                          onChange={(e) => setEditKind(e.target.value as any)}
                          className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-xs outline-none"
                        >
                          <option value="rule">行为铁律</option>
                          <option value="preference">用户偏好</option>
                          <option value="fact">背景事实</option>
                          <option value="note">工作备忘</option>
                        </select>
                        <input
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          className="min-w-0 flex-1 rounded-lg border border-[var(--accent)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            if (!editText.trim()) return;
                            await getBridge()?.memory.update(selectedNs, r.id, editText.trim(), editKind);
                            setEditingId(null);
                            await load();
                            pushToast({ tone: "success", title: "已更新记忆内容" });
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white"
                        >
                          <Check className="h-3.5 w-3.5" /> 保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[var(--fg-muted)]"
                        >
                          <X className="h-3.5 w-3.5" /> 取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${km.badge}`}>
                              {km.label}
                            </span>
                            {r.source && (
                              <span className="font-mono text-[10px] text-[var(--fg-muted)]">来源：{r.source}</span>
                            )}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-[var(--fg-primary)]">{r.content}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(r.id);
                              setEditText(r.content);
                              setEditKind(
                                r.kind === "rule" || r.kind === "preference" || r.kind === "fact" || r.kind === "note"
                                  ? r.kind
                                  : "fact",
                              );
                            }}
                            className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)]"
                            title="编辑记忆"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await getBridge()?.memory.remove(selectedNs, r.id);
                              await load();
                              pushToast({ tone: "info", title: "已删除该条记忆" });
                            }}
                            className="cursor-pointer rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                            title="遗忘删除"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 视图 3：MEMORY.md 权威总结档案编辑器 + 一键 AI 蒸馏 */}
      {viewMode === "memo" && (
        <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[var(--accent)]" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">
                  MEMORY.md 权威总结档案（{currentNsLabel}）
                </div>
                <div className="text-[11px] text-[var(--fg-muted)]">
                  由零散事实与规范蒸馏而成的精简常驻档案；对话相关时优先注入，避免长上下文臃肿。
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={memoRewriting || rows.length === 0}
                onClick={() => void handleRewriteMemo()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-45"
              >
                {memoRewriting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {memoRewriting ? "AI 蒸馏中…" : "AI 一键蒸馏生成"}
              </button>
              <button
                type="button"
                disabled={memoSaving}
                onClick={() => void handleSaveMemo()}
                className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
              >
                {memoSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                保存 MEMORY.md
              </button>
            </div>
          </div>

          <textarea
            rows={12}
            value={memoText}
            onChange={(e) => setMemoText(e.target.value)}
            placeholder={"尚未生成 MEMORY.md 权威档案。\n你可以直接手写 Markdown 要点，或在积累 2 条以上长期记忆后点击右上角「AI 一键蒸馏生成」。"}
            className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 font-mono text-xs leading-relaxed text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
        </div>
      )}
    </div>
  );
}
