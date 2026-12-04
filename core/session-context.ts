import { estimateTokens, type Store } from "./store";
import { contentText, type ChatMessage, type Provider } from "./types";
import { contextWindowOf, historyBudgetOf } from "./runtime/turn-helpers";

export interface SessionContextStats {
  sessionId: string;
  liveTokens: number;
  summaryTokens: number;
  budgetTokens: number;
  windowTokens: number;
  ratio: number;
  totalMessages: number;
  liveMessages: number;
  compactedMessages: number;
  hasSummary: boolean;
  canCompact: boolean;
}

export interface CompactSessionResult {
  ok: boolean;
  reason?: string;
  compactedMessages?: number;
  beforeTokens?: number;
  afterTokens?: number;
  savedTokens?: number;
  summaryPreview?: string;
}

const seqOf = (m: ChatMessage): number => Number((m as { id?: number }).id) || 0;

export function getSessionContextStats(
  store: Store,
  sessionId: string,
  modelName?: string,
  provider?: Provider,
): SessionContextStats {
  const session = store.getSession(sessionId);
  const all = store.listMessages(sessionId);
  const lastSeq = session?.lastSeq ?? 0;
  const prevSummary = session?.summary?.trim() || "";
  const live = all.filter((m) => seqOf(m) > lastSeq);
  const summaryTokens = prevSummary ? estimateTokens(prevSummary) : 0;
  const liveTokens = live.reduce((n, m) => n + estimateTokens(m.content), 0) + summaryTokens;
  const prov: Provider = provider ?? { id: "default", name: "default", kind: "openai-compat", model: modelName, isDefault: false, createdAt: 0 };
  const windowTokens = contextWindowOf(prov, modelName);
  const budgetTokens = historyBudgetOf(windowTokens);
  const ratio = budgetTokens > 0 ? liveTokens / budgetTokens : 0;
  return {
    sessionId,
    liveTokens,
    summaryTokens,
    budgetTokens,
    windowTokens,
    ratio,
    totalMessages: all.length,
    liveMessages: live.length,
    compactedMessages: Math.max(0, all.length - live.length),
    hasSummary: !!prevSummary,
    canCompact: live.length >= 6,
  };
}

/** 离线/无模型时的确定性提取摘要兜底，保证 /compact 永远可靠 */
export function buildFallbackSummary(prevSummary: string, segment: ChatMessage[]): string {
  const bullets: string[] = [];
  if (prevSummary.trim()) {
    bullets.push(`既有背景：${prevSummary.trim().slice(0, 500)}`);
  }
  for (const m of segment) {
    const raw = contentText(m.content).replace(/\s+/g, " ").trim();
    if (!raw) continue;
    const who = m.role === "assistant" ? "助手" : "用户";
    bullets.push(`- ${who}：${raw.slice(0, 140)}${raw.length > 140 ? "…" : ""}`);
    if (bullets.length >= 16) break;
  }
  return bullets.join("\n").slice(0, 1800);
}

export async function compactSession(
  store: Store,
  sessionId: string,
  opts?: {
    keepRecent?: number;
    summarize?: (promptText: string) => Promise<string | null>;
  },
): Promise<CompactSessionResult> {
  const session = store.getSession(sessionId);
  if (!session) return { ok: false, reason: "找不到该会话" };
  const all = store.listMessages(sessionId);
  const lastSeq = session.lastSeq ?? 0;
  const prevSummary = session.summary?.trim() || "";
  const live = all.filter((m) => seqOf(m) > lastSeq);
  const keepRecent = Math.max(2, opts?.keepRecent ?? 4);
  if (live.length <= keepRecent + 1) {
    return { ok: false, reason: `当前仅 ${live.length} 条未压缩消息，暂无需压缩` };
  }

  const segment = live.slice(0, live.length - keepRecent);
  const kept = live.slice(live.length - keepRecent);
  const beforeTokens = live.reduce((n, m) => n + estimateTokens(m.content), 0) + (prevSummary ? estimateTokens(prevSummary) : 0);

  const transcript = [
    ...(prevSummary ? [`【已有历史摘要】\n${prevSummary}`] : []),
    ...segment.map((m) => `${m.role === "assistant" ? "助手" : "用户"}：${contentText(m.content).slice(0, 1200)}`),
  ].join("\n\n").slice(0, 18_000);

  let nextSummary = "";
  if (opts?.summarize) {
    try {
      const llm = await opts.summarize(transcript);
      if (llm && llm.trim().length > 12) nextSummary = llm.trim().slice(0, 2400);
    } catch { /* fallback below */ }
  }
  if (!nextSummary) {
    nextSummary = buildFallbackSummary(prevSummary, segment);
  }

  const boundary = Math.max(...segment.map(seqOf));
  store.markCompacted(sessionId, boundary, nextSummary);

  const afterTokens = kept.reduce((n, m) => n + estimateTokens(m.content), 0) + estimateTokens(nextSummary);
  return {
    ok: true,
    compactedMessages: segment.length,
    beforeTokens,
    afterTokens,
    savedTokens: Math.max(0, beforeTokens - afterTokens),
    summaryPreview: nextSummary.slice(0, 160),
  };
}
