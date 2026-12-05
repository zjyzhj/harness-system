import React, { useEffect, useMemo, useState } from "react";
import { CalendarDays, Play, RefreshCw } from "lucide-react";
import { getBridge } from "../lib/bridge";

interface CalendarEventRow {
  taskId: string;
  botId: string;
  name: string;
  at: number;
  status: string;
  statusLabel: string;
}

const DAY_MS = 86_400_000;

function formatDayLabel(ts: number): string {
  const d = new Date(ts);
  const w = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()];
  return `${d.getMonth() + 1}/${d.getDate()} ${w}`;
}

function formatHHMM(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function statusPillClass(status: string): string {
  if (/ok|done|success/.test(status)) return "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400";
  if (/fail|error/.test(status)) return "border-rose-500/30 bg-rose-500/12 text-rose-500";
  if (/run|live/.test(status)) return "border-blue-500/35 bg-blue-500/12 text-blue-500";
  if (/miss|warn|pause/.test(status)) return "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400";
  return "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)]";
}

export function RoutineCalendar({ onRunTask }: { onRunTask: (taskId: string) => Promise<void> }) {
  const [view, setView] = useState<"day" | "three" | "week">("three");
  const [start, setStart] = useState<number>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  });
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async (v = view) => {
    const api = getBridge();
    if (!api) return;
    setLoading(true);
    try {
      const r = await api.tasks.calendar({ view: v });
      if (r) {
        setStart(r.start);
        setEvents(r.events ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(view);
  }, [view]);

  const dayCount = view === "day" ? 1 : view === "three" ? 3 : 7;
  const columns = useMemo(() => {
    const cols: Array<{ dayStart: number; label: string; items: CalendarEventRow[] }> = [];
    for (let i = 0; i < dayCount; i++) {
      const ds = start + i * DAY_MS;
      const de = ds + DAY_MS;
      const items = events
        .filter((e) => e.at >= ds && e.at < de)
        .sort((a, b) => a.at - b.at);
      cols.push({ dayStart: ds, label: formatDayLabel(ds), items });
    }
    return cols;
  }, [start, dayCount, events]);

  return (
    <div className="craft-card rounded-2xl p-4 text-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
          <CalendarDays className="h-4 w-4 text-[var(--accent)]" />
          <span>例行排期时间轴</span>
          <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] font-normal text-[var(--fg-muted)]">
            {events.length} 次触发
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
            {(
              [
                { id: "day", label: "今日" },
                { id: "three", label: "三日" },
                { id: "week", label: "一周" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setView(opt.id)}
                className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors ${
                  view === opt.id ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load(view)}
            className="cursor-pointer rounded-lg border border-[var(--border-subtle)] p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            title="刷新日历"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div
        className={`grid gap-2 ${
          dayCount === 1 ? "grid-cols-1" : dayCount === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4 lg:grid-cols-7"
        }`}
      >
        {columns.map((col) => (
          <div key={col.dayStart} className="flex min-h-24 flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-2">
            <div className="mb-1.5 border-b border-[var(--border-subtle)] pb-1 font-mono text-[10.5px] font-semibold text-[var(--fg-muted)]">
              {col.label}
            </div>
            {col.items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-[10.5px] text-[var(--fg-muted)]/60">无排期</div>
            ) : (
              <div className="space-y-1.5">
                {col.items.map((ev, idx) => (
                  <div
                    key={`${ev.taskId}-${ev.at}-${idx}`}
                    className={`group flex items-center justify-between gap-1 rounded-lg border px-2 py-1 text-[11px] ${statusPillClass(ev.status)}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 font-mono text-[10px]">
                        <span>{formatHHMM(ev.at)}</span>
                        <span className="opacity-75">· {ev.statusLabel || ev.status}</span>
                      </div>
                      <div className="truncate font-medium">{ev.name}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onRunTask(ev.taskId)}
                      title="立即运行此例行"
                      className="shrink-0 cursor-pointer rounded p-1 opacity-0 transition-opacity hover:bg-black/10 group-hover:opacity-100"
                    >
                      <Play className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
