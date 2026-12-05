/**
 * LiveTurn 草稿落盘与旁白去重（从 core/bot-runtime.ts 拆出）
 */
import type { ContentBlock } from "../types";

export type LiveTurn = {
  sessionId: string;
  botId: string;
  from: string;
  kind: "chat" | "bot-to-bot";
  blocks: ContentBlock[];
  /** 这一轮模型输出在 blocks 里的起点，撤回只丢掉这之后的正文 */
  roundAt: number;
  draftId?: number;
  timer?: ReturnType<typeof setTimeout>;
  /** 退出时已经落盘，后到的收尾不再覆盖 */
  sealed: boolean;
  userSaved: boolean;
};

/** 两段旁白是否像同一段话的复述（工具轮前后模型常把结论再说一遍） */
export function narrationOverlap(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 40 && y.includes(x)) return true;
  if (y.length >= 40 && x.includes(y)) return true;
  const lines = (s: string) => s.split(/\n+/).map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter((l) => l.length >= 8);
  const A = new Set(lines(x)), B = lines(y);
  if (A.size < 2 || B.length < 2) return false;
  const hit = B.filter((l) => A.has(l) || [...A].some((aLine) => aLine.includes(l) || l.includes(aLine))).length;
  return hit / Math.max(A.size, B.length) >= 0.6;
}

/** 保留工具卡 / 例行卡；丢掉被后文复述的旁白，减轻「流式好看、落盘一跳像重复」 */
export function coalesceNarrationBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const out: ContentBlock[] = [];
  for (const b of blocks) {
    if (b.type !== "text") { out.push(b); continue; }
    const text = String(b.text ?? "").trim();
    if (!text) continue;
    let prevIdx = -1;
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].type === "text") { prevIdx = i; break; }
      if (out[i].type !== "tool_call" && out[i].type !== "thinking") break;
    }
    if (prevIdx >= 0 && narrationOverlap(String((out[prevIdx] as { text?: string }).text ?? ""), text)) {
      const prev = String((out[prevIdx] as { text?: string }).text ?? "");
      if (text.length >= prev.trim().length) out[prevIdx] = b;
      continue;
    }
    out.push(b);
  }
  return out;
}
