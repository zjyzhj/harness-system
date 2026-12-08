import React, { useMemo, useState } from "react";
import { Brain, Moon, Sparkles, Trash2, Search, CheckCircle2, Loader2 } from "lucide-react";
import { analyzeAutoDream, buildMemoryGraph, type MemoryNodeInput, type MemoryGraphNode } from "../lib/memoryGraph";
import { getBridge } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface MemoryBrainGraphViewProps {
  botId: string;
  memories: MemoryNodeInput[];
  onChanged: () => Promise<void>;
}

const KIND_LABEL: Record<string, string> = {
  rule: "行为铁律",
  preference: "用户偏好",
  fact: "长期事实",
  summary: "阶段摘要",
  other: "其他记忆",
};

/**
 * 透明大脑：可交互力导向记忆知识图谱 + 睡眠期 AutoDream 去重整理报告
 */
export function MemoryBrainGraphView({ botId, memories, onChanged }: MemoryBrainGraphViewProps) {
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [query, setQuery] = useState("");
  const [selectedNode, setSelectedNode] = useState<MemoryGraphNode | null>(null);
  const [dreaming, setDreaming] = useState(false);

  const graph = useMemo(() => buildMemoryGraph(memories), [memories]);
  const dreamReport = useMemo(() => analyzeAutoDream(memories), [memories]);
  const nodeMap = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  const lowerQ = query.trim().toLowerCase();

  const handleRunAutoDream = async () => {
    const api = getBridge();
    if (!api || !botId || dreamReport.duplicateIds.length === 0 || dreaming) return;
    setDreaming(true);
    try {
      for (const id of dreamReport.duplicateIds) {
        await api.memory.remove(botId, id).catch(() => {});
      }
      await onChanged();
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: `AutoDream 睡眠整理完成`,
        detail: `已合并清理 ${dreamReport.duplicateIds.length} 条重复记忆碎片`,
      });
    } finally {
      setDreaming(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* AutoDream 睡眠期健康诊断卡 */}
      <div className="specular-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-500">
            <Moon className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-primary)]">
              <span>睡眠期计算（AutoDream）记忆健康度</span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                {dreamReport.healthScore} / 100
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              共 {dreamReport.total} 条长期记忆 · 侦测到 {dreamReport.duplicateIds.length} 条高相似重复碎片
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={dreamReport.duplicateIds.length === 0 || dreaming}
          onClick={() => void handleRunAutoDream()}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-white shadow-xs hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {dreaming ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : dreamReport.duplicateIds.length === 0 ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {dreamReport.duplicateIds.length === 0 ? "记忆结构非常健康" : `一键整理 ${dreamReport.duplicateIds.length} 条冗余碎片`}
        </button>
      </div>

      {/* 交互式记忆星云图谱 */}
      <div className="specular-card overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-3 text-[11px]">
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
          <div className="flex h-64 flex-col items-center justify-center text-xs text-[var(--fg-muted)]">
            该智能体暂无记忆节点，对话或手动添加后将自动点亮知识星云
          </div>
        ) : (
          <div className="holo-dot-grid relative overflow-x-auto">
            <svg viewBox={`0 0 ${graph.width} ${graph.height}`} className="h-[400px] w-full">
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
                    strokeOpacity={Math.min(0.55, 0.15 + e.weight * 0.6)}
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
                      setSelectedNode(n);
                    }}
                  >
                    <circle
                      r={r + (selected ? 5 : 2)}
                      fill={n.color}
                      fillOpacity={selected ? 0.28 : 0.12}
                    />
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

        {/* 节点详情与原地删改底栏 */}
        {selectedNode && (
          <div className="flex items-start justify-between gap-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-xs">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: selectedNode.color }} />
                <span className="font-semibold text-[var(--fg-primary)]">{KIND_LABEL[selectedNode.kind] || selectedNode.kind}</span>
                <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">关联 {selectedNode.degree} 条记忆</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[var(--fg-secondary)]">{selectedNode.content}</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await getBridge()?.memory.remove(botId, selectedNode.id);
                setSelectedNode(null);
                await onChanged();
                pushToast({ tone: "info", title: "已移除该条记忆节点" });
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/8 px-2.5 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/15 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              遗忘此记忆
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
