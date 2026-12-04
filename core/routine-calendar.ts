/**
 * G12 L：例行日历格子 + 运行状态归类。
 */
import { nextCronTime } from "./scheduler";
import type { ScheduledTask, TaskRunLog } from "./types";

export type CalView = "day" | "three" | "week";
export type RoutineRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "done"
  | "missed"
  | "failed"
  | "cancelled"
  | "quiet";

export const CATCH_UP_AFTER_MS = 12 * 3600_000;
export const LAST_CONCLUSION_CAP = 2000;

export function viewSpanMs(view: CalView): number {
  if (view === "day") return 24 * 3600_000;
  if (view === "three") return 3 * 24 * 3600_000;
  return 7 * 24 * 3600_000;
}

/** 历史条目 → 状态（L2） */
export function statusFromHistory(h: TaskRunLog): RoutineRunStatus {
  if (h.status === "quiet") return "quiet";
  if (h.status === "error" || h.ok === false) {
    if (h.error && /取消|abort|停止/i.test(h.error)) return "cancelled";
    return "failed";
  }
  if (h.status === "ok" || h.ok) return "done";
  return "done";
}

/** 例行当前态 → 状态文案用 */
export function statusFromTask(t: Pick<ScheduledTask, "enabled" | "lastResult" | "pausedReason" | "nextRunAt">, now = Date.now()): RoutineRunStatus {
  if (t.pausedReason === "away" && t.enabled === false) return "cancelled";
  if (t.lastResult === "running") return "running";
  if (t.lastResult === "quiet") return "quiet";
  if (t.lastResult === "error") return "failed";
  if (t.enabled && t.nextRunAt && t.nextRunAt <= now) return "queued";
  if (t.lastResult === "ok") return "done";
  return "queued";
}

export function statusLabel(s: RoutineRunStatus): string {
  return ({
    queued: "排队",
    running: "工作中",
    waiting: "等你",
    done: "完成",
    missed: "错过",
    failed: "失败",
    cancelled: "取消",
    quiet: "没有新内容",
  })[s];
}

/**
 * 在 [from, to) 内枚举一条例行的触发点（最多 64 个，防每分钟刷爆）。
 */
export function occurrencesInRange(
  cron: string,
  from: number,
  to: number,
  timeZone?: string,
  cap = 64,
): number[] {
  const out: number[] = [];
  let t = nextCronTime(cron, from - 60_000, timeZone);
  while (t < to && out.length < cap) {
    if (t >= from) out.push(t);
    const n = nextCronTime(cron, t, timeZone);
    if (n <= t) break;
    t = n;
  }
  return out;
}

export type CalEvent = {
  taskId: string;
  botId: string;
  name: string;
  at: number;
  status: RoutineRunStatus;
};

/** 为日历拼事件：未来点用排队/工作中；过去点对照 history，对不上且已过期标错过 */
export function buildCalendarEvents(
  tasks: ScheduledTask[],
  opts: { view: CalView; now?: number; botId?: string | null; startOfDay?: number },
): CalEvent[] {
  const now = opts.now ?? Date.now();
  const start = opts.startOfDay ?? startOfLocalDay(now);
  const end = start + viewSpanMs(opts.view);
  const list = opts.botId ? tasks.filter((t) => t.botId === opts.botId) : tasks;
  const events: CalEvent[] = [];

  for (const t of list) {
    if (t.kind === "once") {
      const at = t.nextRunAt ?? t.alarmAt ?? t.lastRunAt;
      if (at == null || at < start || at >= end) continue;
      events.push({
        taskId: t.id, botId: t.botId, name: t.name, at,
        status: statusFromTask(t, now),
      });
      continue;
    }
    if (t.schedule === false) continue;
    for (const at of occurrencesInRange(t.cron, start, end, t.timezone)) {
      const hist = (t.history ?? []).find((h) => Math.abs(h.ranAt - at) < 3 * 60_000);
      let status: RoutineRunStatus;
      if (hist) status = statusFromHistory(hist);
      else if (t.lastResult === "running" && Math.abs((t.lastRunAt ?? 0) - at) < 5 * 60_000) status = "running";
      else if (at > now) status = "queued";
      else if (t.enabled === false) status = "cancelled";
      else status = "missed";
      events.push({ taskId: t.id, botId: t.botId, name: t.name, at, status });
    }
  }
  return events.sort((a, b) => a.at - b.at);
}

export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 严格小于 before 的最近一次 cron 触发；找不到返回 0（回溯最多 14 天，够 L3 的 12 小时门槛） */
export function previousCronTime(cron: string, before: number, timeZone?: string): number {
  let lo = before - 14 * 24 * 3600_000;
  let last = 0;
  let t = nextCronTime(cron, lo, timeZone);
  let guard = 0;
  while (t < before && t > last && guard++ < 20_000) {
    last = t;
    const n = nextCronTime(cron, t, timeZone);
    if (n <= t) break;
    t = n;
  }
  return last;
}

/**
 * 启动补跑候选：开启了 catchUpOnStart、启用中、非暂停、错过的上一拍已超过 12 小时。
 */
export function shouldCatchUpOnStart(t: ScheduledTask, now = Date.now()): boolean {
  if (!t.catchUpOnStart) return false;
  if (!t.enabled || t.pausedReason === "away") return false;
  if (t.kind === "once" || t.schedule === false) return false;
  if (t.lastResult === "running") return false;
  const prev = previousCronTime(t.cron, now, t.timezone);
  if (!prev) return false;
  if (now - prev < CATCH_UP_AFTER_MS) return false;
  if (t.lastRunAt && t.lastRunAt >= prev) return false;
  return true;
}

export function withRememberedConclusion(prompt: string, conclusion?: string | null): string {
  const clip = (conclusion ?? "").trim().slice(0, LAST_CONCLUSION_CAP);
  if (!clip) return prompt;
  return `${prompt}\n\n（上次结论，仅供参考，前 ${LAST_CONCLUSION_CAP} 字：）\n${clip}`;
}
