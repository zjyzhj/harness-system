/**
 * G12 G：消息反应 — 一个表情；👍/👎 可回答提问或同意卡；其余作反馈。
 */

export const REACTION_EMOJIS = ["👍", "👎", "❤️", "😂", "🎉", "👀"] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export function isReactionEmoji(s: string): s is ReactionEmoji {
  return (REACTION_EMOJIS as readonly string[]).includes(s);
}

/** 再点同一个取消；换一个则替换 */
export function toggleReaction(current: string | undefined | null, emoji: string): string | undefined {
  if (!isReactionEmoji(emoji)) return current ?? undefined;
  return current === emoji ? undefined : emoji;
}

export type ChoiceLike = {
  type: "choice";
  id: string;
  question: string;
  options: string[];
  mode?: "choice" | "confirm";
  answer?: string;
};

/** 消息上第一个未答的 choice / confirm */
export function pendingChoice(content: unknown): ChoiceLike | null {
  if (!Array.isArray(content)) return null;
  for (const b of content) {
    if (b && typeof b === "object" && (b as ChoiceLike).type === "choice" && !(b as ChoiceLike).answer) {
      return b as ChoiceLike;
    }
  }
  return null;
}

export type ReactionEffect =
  | { kind: "noop" }
  | { kind: "cancel-queued" }
  | { kind: "consent"; decision: "allow-once" | "deny" }
  | { kind: "choice"; choiceId: string; answer: string; sendText: string }
  | { kind: "feedback"; emoji: string };

/**
 * 根据切换后的表情决定副作用。
 * - 取消（next 为空）且曾排队送达 → cancel-queued
 * - 👍/👎 + 未答 choice → 继续 / 停下
 * - 👍/👎 + 有未决同意（且无 choice）→ 允许一次 / 拒绝
 * - 其它表情 → 仅反馈
 */
export function reactionEffect(opts: {
  next: string | undefined;
  prev?: string | null;
  choice: ChoiceLike | null;
  /** 本会话有未决同意卡（且反应落在助手消息上） */
  hasPendingConsent?: boolean;
  /** 同一种回答是否已送达过 */
  alreadyDelivered?: boolean;
}): ReactionEffect {
  const { next, prev, choice, hasPendingConsent, alreadyDelivered } = opts;
  if (!next) {
    // 取消反应：若之前是会触发送达的 👍/👎，收回排队
    if (prev === "👍" || prev === "👎") return { kind: "cancel-queued" };
    return { kind: "noop" };
  }
  if (next !== "👍" && next !== "👎") {
    return { kind: "feedback", emoji: next };
  }
  if (alreadyDelivered && next === prev) return { kind: "noop" };

  if (choice) {
    if (alreadyDelivered) return { kind: "noop" };
    if (choice.mode === "confirm") {
      return next === "👍"
        ? { kind: "choice", choiceId: choice.id, answer: "确认", sendText: "确认，执行吧" }
        : { kind: "choice", choiceId: choice.id, answer: "取消", sendText: "取消，先不要执行" };
    }
    return next === "👍"
      ? { kind: "choice", choiceId: choice.id, answer: "👍 继续", sendText: "继续" }
      : { kind: "choice", choiceId: choice.id, answer: "👎 停下", sendText: "停下" };
  }

  if (hasPendingConsent) {
    if (alreadyDelivered) return { kind: "noop" };
    return { kind: "consent", decision: next === "👍" ? "allow-once" : "deny" };
  }

  return { kind: "feedback", emoji: next };
}
