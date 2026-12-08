import React, { useMemo, useState } from "react";
import { Sparkles, CheckSquare, Square, Send, Search, ArrowUpRight } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { playSound } from "../../lib/soundscape";

export interface GenerativeWidgetSpec {
  widget: "comparison" | "table" | "checklist" | "metrics";
  title?: string;
  subtitle?: string;
  items?: Array<Record<string, any>>;
  columns?: string[];
}

/** 识别 JSON 是否为声明式 Generative UI 交互微组件 */
export function parseGenerativeWidget(code: string): GenerativeWidgetSpec | null {
  try {
    const obj = JSON.parse(code);
    if (obj && typeof obj === "object" && ["comparison", "table", "checklist", "metrics"].includes(obj.widget)) {
      return obj as GenerativeWidgetSpec;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Live Stage 2.0 — Generative UI 双向交互微组件宿主
 * 用户在微组件中的筛选、勾选与方案决策可直接回传给当前智能体触发下一步执行。
 */
export function GenerativeWidgetHost({ spec }: { spec: GenerativeWidgetSpec }) {
  const sendMessage = useAppStore((s) => s.sendMessage);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  const items = Array.isArray(spec.items) ? spec.items : [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => JSON.stringify(it).toLowerCase().includes(q));
  }, [items, query]);

  const sendBack = async (msg: string) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      playSound("dispatch", soundEnabled);
      await sendMessage(msg);
      pushToast({ tone: "success", title: "交互决策已回传给智能体" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 p-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="text-sm font-semibold text-[var(--fg-primary)]">{spec.title || "生成式交互微应用"}</div>
            {spec.subtitle && <div className="text-[11px] text-[var(--fg-muted)]">{spec.subtitle}</div>}
          </div>
        </div>
        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
          双向交互画布
        </span>
      </div>

      {/* 1. 方案对比决策矩阵 */}
      {spec.widget === "comparison" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map((opt, idx) => (
            <div key={idx} className="specular-card flex flex-col justify-between rounded-2xl p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--fg-primary)]">{String(opt.name || opt.title || `方案 ${idx + 1}`)}</span>
                  {opt.tag && (
                    <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                      {String(opt.tag)}
                    </span>
                  )}
                </div>
                {opt.summary && <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">{String(opt.summary)}</p>}
                {Array.isArray(opt.pros) && (
                  <ul className="mt-2 space-y-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                    {opt.pros.map((p: any, i: number) => (
                      <li key={i}>+ {String(p)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void sendBack(`我在交互对比画布中选择了「${String(opt.name || opt.title || `方案 ${idx + 1}`)}」，请按此方案继续落地实施。`)}
                className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-45"
              >
                采纳此方案并继续
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 2. 可筛选交互数据表 */}
      {spec.widget === "table" && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="实时筛选表格行…"
              className="w-full bg-transparent text-xs outline-none"
            />
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--fg-muted)]">
                <tr>
                  {(spec.columns || Object.keys(items[0] || {})).map((col) => (
                    <th key={col} className="px-3 py-2 font-semibold">{col}</th>
                  ))}
                  <th className="px-3 py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[var(--bg-elevated)]/50">
                    {(spec.columns || Object.keys(items[0] || {})).map((col) => (
                      <td key={col} className="px-3 py-2 text-[var(--fg-primary)]">{String(row[col] ?? "")}</td>
                    ))}
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void sendBack(`请针对表格第 ${idx + 1} 行（${JSON.stringify(row)}）做深入展开或执行下一步。`)}
                        className="cursor-pointer font-medium text-[var(--accent)] hover:underline"
                      >
                        深入分析
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. 可勾选行动清单（一键回传勾选结果） */}
      {spec.widget === "checklist" && (
        <div className="space-y-2">
          {items.map((it, idx) => {
            const on = checked.has(idx);
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  const next = new Set(checked);
                  if (on) next.delete(idx);
                  else next.add(idx);
                  setChecked(next);
                }}
                className={`flex w-full cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                  on ? "border-[var(--accent)] bg-[var(--accent-soft)]/50" : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                }`}
              >
                {on ? <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" /> : <Square className="mt-0.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />}
                <div>
                  <div className="font-medium text-[var(--fg-primary)]">{String(it.title || it.label || it)}</div>
                  {it.detail && <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{String(it.detail)}</div>}
                </div>
              </button>
            );
          })}
          <button
            type="button"
            disabled={checked.size === 0 || submitting}
            onClick={() => {
              const picked = [...checked].map((i) => String(items[i]?.title || items[i]?.label || items[i])).join("；");
              void sendBack(`我已在交互清单中勾选以下 ${checked.size} 项，请优先执行：${picked}`);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-white disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            回传已选 {checked.size} 项并执行
          </button>
        </div>
      )}

      {/* 4. 交互式指标卡片 */}
      {spec.widget === "metrics" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {items.map((m, idx) => (
            <div key={idx} className="specular-card rounded-2xl p-3.5">
              <div className="text-[11px] text-[var(--fg-muted)]">{String(m.label || m.name || "")}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[var(--fg-primary)]">{String(m.value ?? "")}</div>
              {m.delta && <div className="mt-0.5 font-mono text-[10.5px] text-emerald-500">{String(m.delta)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
