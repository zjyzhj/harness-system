/**
 * 群内单人搁置：停 / 恢复 @某 bot（G12 D）。
 * 搁置名单落在 Group.settings.heldBotIds，跨重启保留。
 */

export type HoldAction = { kind: "hold" | "resume"; names: string[] };

/** 解析「停 @甲」「暂停 乙」「恢复 @甲 @乙」；不是搁置口令则返回 null */
export function parseHoldCommand(text: string): HoldAction | null {
  const line = text.trim().split(/\n/)[0]?.trim() ?? "";
  const hold = line.match(/^(?:停|暂停|搁置)\s+(.+)$/u);
  if (hold?.[1]) return { kind: "hold", names: splitHoldNames(hold[1]) };
  const resume = line.match(/^(?:恢复|继续)\s+(.+)$/u);
  if (resume?.[1]) return { kind: "resume", names: splitHoldNames(resume[1]) };
  return null;
}

function splitHoldNames(raw: string): string[] {
  return raw
    .split(/[\s,，、]+/)
    .map((s) => s.replace(/^@/, "").trim())
    .filter(Boolean);
}

/** 在群成员里按名字解析 bot id；认不全则返回空 */
export function resolveHoldBotIds(
  names: string[],
  bots: { id: string; name: string }[],
  memberIds: string[],
): string[] {
  const room = bots.filter((b) => memberIds.includes(b.id));
  const out: string[] = [];
  for (const name of names) {
    const hit =
      room.find((b) => b.name === name) ??
      room.find((b) => b.name.includes(name) || name.includes(b.name));
    if (hit && !out.includes(hit.id)) out.push(hit.id);
  }
  return out;
}

export function heldSet(heldBotIds?: string[] | null): Set<string> {
  return new Set(heldBotIds ?? []);
}

export function withHeldBotIds(prev: string[] | undefined, ids: string[], hold: boolean): string[] {
  const next = new Set(prev ?? []);
  for (const id of ids) {
    if (hold) next.add(id);
    else next.delete(id);
  }
  return [...next];
}

/** 干活中间笔记收成「忙了…」+ 最终正文；没有正文则标「没有摘要」 */
export function foldGroupBusy(blocks: { type: string; text?: string }[]): {
  folded: { type: string; text?: string; [k: string]: unknown }[];
  hadWork: boolean;
  emptyFinal: boolean;
} {
  const work = blocks.some((b) => b.type === "thinking" || b.type === "tool_call");
  const text = blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("\n")
    .trim();
  const emptyFinal = !text;
  if (!work && !emptyFinal) return { folded: blocks as any, hadWork: false, emptyFinal: false };
  if (!work && emptyFinal) {
    return { folded: [{ type: "text", text: "没有摘要" }], hadWork: false, emptyFinal: true };
  }
  const media = blocks.filter((b) => b.type === "image" || b.type === "file" || b.type === "audio");
  const folded: { type: string; text?: string; [k: string]: unknown }[] = [
    { type: "text", text: "忙了…" },
    { type: "text", text: emptyFinal ? "没有摘要" : text },
    ...media,
  ];
  return { folded, hadWork: true, emptyFinal };
}
