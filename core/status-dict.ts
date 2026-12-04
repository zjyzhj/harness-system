/**
 * G14 Wave 0 — 显示态词典（G13 §5.3）。
 * 唯一中文忙/闲文案源；renderer 经 IIFE 安装到 globalThis.statusLabelOf。
 */

export const STATUS_LABELS = {
  waiting: "等你",
  error: "失败",
  running: "工作中",
  voice: "通话中",
  exclusive: "接管中",
  held: "搁置",
  stopped: "已停止",
  idle: "空闲",
} as const;

export type DisplayState = keyof typeof STATUS_LABELS;

/** 卡上一点 / 多信号合并：高 → 低（G13 §6.2） */
export const STATUS_MERGE_ORDER: readonly DisplayState[] = [
  "waiting",
  "error",
  "voice",
  "exclusive",
  "running",
  "held",
  "stopped",
  "idle",
] as const;

export function isDisplayState(s: string): s is DisplayState {
  return Object.prototype.hasOwnProperty.call(STATUS_LABELS, s);
}

/** 接受 state 字符串或 `{ state }`；未知态返回 "" */
export function statusLabelOf(st: string | { state?: string } | null | undefined): string {
  const s = typeof st === "string" ? st : st?.state;
  if (!s || !isDisplayState(s)) return "";
  return STATUS_LABELS[s];
}

/** 多信号合并为单一显示态；空列表 → idle */
export function mergeDisplayStates(states: Iterable<string | null | undefined>): DisplayState {
  const set = new Set<string>();
  for (const s of states) if (s) set.add(s);
  for (const key of STATUS_MERGE_ORDER) {
    if (set.has(key)) return key;
  }
  return "idle";
}

/** BusyLabel 投影用：state + 中文 label */
export function busyLabelOf(st: string | { state?: string } | null | undefined): {
  state: DisplayState | "";
  label: string;
} {
  const raw = typeof st === "string" ? st : st?.state;
  if (!raw || !isDisplayState(raw)) return { state: "", label: "" };
  return { state: raw, label: STATUS_LABELS[raw] };
}

/** 安装到 globalThis，供非 module 的 renderer 脚本调用 */
export function installStatusDict(g: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
  g.STATUS_LABELS = STATUS_LABELS;
  g.STATUS_MERGE_ORDER = STATUS_MERGE_ORDER;
  g.statusLabelOf = statusLabelOf;
  g.mergeDisplayStates = mergeDisplayStates;
  g.busyLabelOf = busyLabelOf;
  g.isDisplayState = isDisplayState;
}

installStatusDict();
