import React, { useEffect, useMemo, useState } from "react";
import {
  Brain,
  Moon,
  Sparkles,
  Trash2,
  Search,
  CheckCircle2,
  Loader2,
  Pencil,
  Check,
  X,
  AlertTriangle,
} from "lucide-react";
import { analyzeAutoDream, buildMemoryGraph, type MemoryNodeInput, type MemoryGraphNode } from "../lib/memoryGraph";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface MemoryBrainGraphViewProps {
  /** 命名空间或 botId（支持 global / group:<name> / bot:<id>） */
  namespaceKey: string;
  memories: MemoryNodeInput[];
  onChanged: () => Promise<void>;
  onQuickAddSample?: (kind: "rule" | "preference" | "fact", content: string) => Promise<void>;
}

const KIND_LABEL: Record<string, string> = {
  rule: "行为铁律",
  preference: "用户偏好",
  fact: "背景事实",
  note: "工作备忘",
  summary: "阶段摘要",
  other: "其他记忆",
};

/**
 * 透明大脑 v2：可交互记忆星云图谱（支持节点原地编辑/遗忘）+ 真实后端 AutoDream 合并、冲突检测与蒸馏
 */
export function MemoryBrainGraphView({
  namespaceKey,
  memories,
  onChanged,
  onQuickAddSample,
}: MemoryBrainGraphViewProps) {
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [query, setQuery] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [editKind, setEditKind] = useState<"rule" | "preference" | "fact" | "note">("rule");
  const [dreaming, setDreaming] = useState(false);

  const graph = useMemo(() => buildMemoryGraph(memories), [memories]);
  const dreamReport = useMemo(() => analyzeAutoDream(memories), [memories]);
  const nodeMap = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const selectedNode: MemoryGraphNode | null = selectedNodeId ? (nodeMap.get(selectedNodeId) ?? null) : null;

  useEffect(() => {
    setSelectedNodeId(null);
    setEditing(false);
  }, [namespaceKey]);

  const lowerQ = query.trim().toLowerCase();

  const handleRunAutoDream = async () => {
    const api = getBridge();
    if (!api || !namespaceKey || dreamReport.total === 0 || dreaming) return;
    setDreaming(true);
    try {
      const res = await api.memory.autoDream(namespaceKey, {
        removeIds: dreamReport.duplicateIds,
        rewriteMemo: true,
      });
      await onChanged();
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: "AutoDream 深度整理完成",
        detail: `已合并去重 ${res?.merged ?? 0} 条${res?.conflicts?.length ? ` · 发现 ${res.conflicts.length} 组规则冲突` : ""}${res?.memoUpdated ? " · MEMORY.md 已同步蒸馏" : ""}`,
      });
    } catch (err) {
      pushToast({ tone: "error", title: "整理失败", detail: formatError(err) });
    } finally {
      setDreaming(false);
    }
  };

  const startEdit = (node: MemoryGraphNode) => {
    setEditText(node.content);
    setEditKind(
      node.kind === "rule" || node.kind === "preference" || node.kind === "fact" || node.kind === "note"
        ? node.kind
        : "fact",
    );
    setEditing(true);
  };

  const commitEdit = async () => {
    if (!selectedNode || !editText.trim()) return;
    try {
      await getBridge()?.memory.update(namespaceKey, selectedNode.id, editText.trim(), editKind);
      setEditing(false);
      await onChanged();
      pushToast({ tone: "success", title: "已更新该条记忆节点" });
    } catch (err) {
      pushToast({ tone: "error", title: "更新记忆失败", detail: formatError(err) });
    }
  };

  return (
    <div className="space-y-4">
      {/* AutoDream 睡眠期健康诊断卡（空态不再伪装 100/100） */}
      <div className="specular-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-400">
            <Moon className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>睡眠期计算（AutoDream）记忆诊断</span>
              {dreamReport.healthScore === null ? (
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                  待沉淀
                </span>
              ) : (
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${
                    dreamReport.healthScore >= 90
                      ? "bg-emerald-500/15 text-emerald-400"
                      : dreamReport.healthScore >= 75
                        ? "bg-amber-500/15 text-amber-300"
                        : "bg-rose-500/15 text-rose-400"
                  }`}
                >
                  {dreamReport.healthScore} / 100
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              {dreamReport.total === 0
                ? "当前命名空间尚未沉淀长期记忆；上方添加或对话自动记住后将实时评估去重与冲突"
                : `共 ${dreamReport.total} 条记忆 · 重复碎片 ${dreamReport.duplicateIds.length} 条 · 规则冲突 ${dreamReport.conflicts.length} 组`}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={dreamReport.total === 0 || dreaming}
          onClick={() => void handleRunAutoDream()}
          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45"
        >
          {dreaming ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : dreamReport.total === 0 ? (
            <Moon className="h-3.5 w-3.5" />
          ) : dreamReport.duplicateIds.length === 0 ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {dreamReport.total === 0
            ? "等待记忆沉淀"
            : dreamReport.duplicateIds.length > 0
              ? `一键整理 ${dreamReport.duplicateIds.length} 条冗余并蒸馏`
              : "执行整理并更新 MEMORY.md"}
        </button>
      </div>

      {/* 冲突规则告警区 */}
      {dreamReport.conflicts.length > 0 && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>侦测到 {dreamReport.conflicts.length} 组潜在矛盾规范（AutoDream 不会静默删除，请手动裁决）</span>
          </div>
          <div className="mt-2 space-y-2">
            {dreamReport.conflicts.map((c, idx) => (
              <div key={idx} className="rounded-xl border border-amber-500/20 bg-[var(--bg-canvas)]/70 p-2.5 text-[11px]">
                <div className="font-medium text-amber-300">{c.reason}</div>
                <div className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(c.aId)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left text-[var(--fg-secondary)] hover:border-[var(--accent)]"
                  >
                    A：{c.aContent}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(c.bId)}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left text-[var(--fg-secondary)] hover:border-[var(--accent)]"
                  >
                    B：{c.bContent}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 交互式记忆星云图谱 */}
      <div className="specular-card overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
              <Brain className="h-4 w-4 text-[var(--accent)]" />
              记忆星云图谱
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
              <span className="h-2 w-2 rounded-full bg-amber-500" />铁律
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
              <span className="h-2 w-2 rounded-full bg-pink-500" />偏好
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
              <span className="h-2 w-2 rounded-full bg-blue-500" />事实
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
              <span className="h-2 w-2 rounded-full bg-cyan-500" />备忘
            </span>
            <span className="inline-flex items-center gap-1 text-[var(--fg-muted)]">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />摘要
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1">
            <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="高亮检索记忆节点…"
              className="w-40 bg-transparent text-xs outline-none"
            />
          </div>
        </div>

        {graph.nodes.length === 0 ? (
          <div className="flex min-h-60 flex-col items-center justify-center gap-3 px-6 py-8 text-center text-xs text-[var(--fg-muted)]">
            <p>该命名空间暂无记忆节点。对话中说「记住…」或点击下方快速写入即可点亮记忆星云：</p>
            {onQuickAddSample && (
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  { kind: "rule" as const, text: "修改代码后务必先运行类型检查和单测再汇报" },
                  { kind: "preference" as const, text: "回答保持简洁直接，优先给结论和关键路径" },
                  { kind: "fact" as const, text: "日常开发环境为 macOS Apple Silicon + Bun + TypeScript" },
                ].map((s) => (
                  <button
                    key={s.text}
                    type="button"
                    onClick={() => void onQuickAddSample(s.kind, s.text)}
                    className="cursor-pointer rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    + {s.text.slice(0, 18)}…
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="holo-dot-grid relative overflow-x-auto">
            <svg viewBox={`0 0 ${graph.width} ${graph.height}`} className="h-[380px] w-full">
              {graph.edges.map((e, i) => {
                const a = nodeMap.get(e.from);
                const b = nodeMap.get(e.to);
                if (!a || !b) return null;
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="var(--accent)"
                    strokeOpacity={Math.min(0.55, 0.16 + e.weight * 0.6)}
                    strokeWidth={1 + e.weight * 1.6}
                  />
                );
              })}

              {graph.nodes.map((n) => {
                const hit = !lowerQ || n.content.toLowerCase().includes(lowerQ);
                const selected = selectedNode?.id === n.id;
                const r = Math.min(20, 10 + n.degree * 1.5);
                return (
                  <g
                    key={n.id}
                    transform={`translate(${n.x}, ${n.y})`}
                    className="cursor-pointer"
                    opacity={hit ? 1 : 0.2}
                    onClick={() => {
                      playSound("tick", soundEnabled);
                      setSelectedNodeId(n.id);
                      setEditing(false);
                    }}
                  >
                    <circle r={r + (selected ? 5 : 2)} fill={n.color} fillOpacity={selected ? 0.28 : 0.12} />
                    <circle
                      r={r}
                      fill={n.color}
                      stroke={selected ? "#ffffff" : "rgba(255,255,255,0.45)"}
                      strokeWidth={selected ? 2.5 : 1.2}
                    />
                    <text
                      y={r + 14}
                      textAnchor="middle"
                      fill="var(--fg-primary)"
                      fontSize="10.5"
                      fontWeight={selected ? "700" : "500"}
                    >
                      {n.shortLabel}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* 节点详情与原地编辑/删除底栏 */}
        {selectedNode && (
          <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
            {editing ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={editKind}
                    onChange={(e) => setEditKind(e.target.value as any)}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1 text-xs outline-none"
                  >
                    <option value="rule">行为铁律 (Rule)</option>
                    <option value="preference">用户偏好 (Preference)</option>
                    <option value="fact">背景事实 (Fact)</option>
                    <option value="note">工作备忘 (Note)</option>
                  </select>
                  <input
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--accent)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void commitEdit()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white"
                  >
                    <Check className="h-3.5 w-3.5" /> 保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[var(--fg-muted)]"
                  >
                    <X className="h-3.5 w-3.5" /> 取消
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: selectedNode.color }} />
                    <span className="font-semibold text-[var(--fg-primary)]">
                      {KIND_LABEL[selectedNode.kind] || selectedNode.kind}
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                      关联 {selectedNode.degree} 条记忆
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-[var(--fg-secondary)]">{selectedNode.content}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => startEdit(selectedNode)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.memory.remove(namespaceKey, selectedNode.id);
                      setSelectedNodeId(null);
                      await onChanged();
                      pushToast({ tone: "info", title: "已移除该条记忆节点" });
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/8 px-2.5 py-1.5 text-[11px] font-medium text-rose-500 hover:bg-rose-500/15 dark:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    遗忘
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
