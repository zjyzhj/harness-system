/**
 * G12 H：从某条用户消息分叉出新线程（旧分支保留）。
 */

export function branchMessagesBefore(
  messages: { id?: number; role: string }[],
  rootMsgId: number,
): { before: typeof messages; root: (typeof messages)[number] | null; index: number } {
  const index = messages.findIndex((m) => m.id === rootMsgId);
  if (index < 0) return { before: [], root: null, index: -1 };
  return { before: messages.slice(0, index), root: messages[index], index };
}

export function branchSessionTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 28);
  return t ? `分支 · ${t}` : "分支";
}
