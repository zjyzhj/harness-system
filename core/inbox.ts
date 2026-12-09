/**
 * G12：收件箱索引 — 不复制决定，只从同意请求与未答 choice 块生成行。
 */
import { statusLabelOf } from "./status-dict";
import { contentText, type ChatMessage, type ContentBlock, type MessageContent } from "./types";

export type InboxTab = "needs" | "info" | "done";
export type InboxKind =
  | "consent"
  | "choice"
  | "confirm"
  | "routine-wait"
  | "routine-result"
  | "brief"
  | "notice";

export interface InboxConsentSource {
  id: string;
  botId: string;
  botName?: string;
  sessionId?: string | null;
  description: string;
  capLabel?: string;
  at?: number;
}

export interface InboxItem {
  id: string;
  tab: InboxTab;
  kind: InboxKind;
  botId: string;
  sessionId: string;
  title: string;
  preview: string;
  at: number;
  consentId?: string;
  msgId?: number;
  blockIdx?: number;
  choiceId?: string;
  options?: string[];
  mode?: "choice" | "confirm";
  doneAt?: number;
}

/** 未答 choice 超过此时长 → 收件箱与卡片视为过期（默认 7 天） */
export const CHOICE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function blocksOf(c: MessageContent): ContentBlock[] {
  if (typeof c === "string") return [];
  return c;
}

function botIdOfMessage(m: ChatMessage, fallback?: string): string {
  if (fallback) return fallback;
  // 助手消息 from=bot；少数旧数据 to=bot / from=user
  if (m.role === "assistant" && m.from && m.from !== "user") return m.from;
  if (m.to && m.to !== "user") return m.to;
  if (m.from && m.from !== "user") return m.from;
  return m.to || m.from || "";
}

export type ChoiceExpiry = { expired: boolean; reason?: "continued" | "ttl" };

/**
 * 选项卡过期：
 * - continued：同会话在该消息之后又有用户或助手的发言。系统事件（批准记录、例行）不算。
 * - ttl：超过 CHOICE_TTL_MS 仍未答
 * 已答不算过期。
 */
export function choiceExpiry(
  m: ChatMessage,
  sessionMessages: ChatMessage[],
  now = Date.now(),
  ttlMs = CHOICE_TTL_MS,
): ChoiceExpiry {
  const blocks = blocksOf(m.content);
  const hasOpen = blocks.some((b) => b.type === "choice" && !b.answer);
  if (!hasOpen) return { expired: false };

  const mid = m.id;
  const at = m.createdAt || 0;
  for (const n of sessionMessages) {
    if (n.sessionId !== m.sessionId) continue;
    if (n.id != null && mid != null) {
      if (n.id <= mid) continue;
    } else if ((n.createdAt || 0) <= at) {
      continue;
    }
    // 系统事件（批准记录、例行标记）不是用户或助手又说了一句，不能把未答选项卡作废
    if (n.kind === "event") continue;
    return { expired: true, reason: "continued" };
  }
  if (at && now - at > ttlMs) return { expired: true, reason: "ttl" };
  return { expired: false };
}

export function pendingChoiceItems(
  messages: ChatMessage[],
  opts?: { botId?: string; sessionId?: string; now?: number; ttlMs?: number },
): InboxItem[] {
  const out: InboxItem[] = [];
  const now = opts?.now ?? Date.now();
  const ttlMs = opts?.ttlMs ?? CHOICE_TTL_MS;
  for (const m of messages) {
    if (opts?.sessionId && m.sessionId !== opts.sessionId) continue;
    if (opts?.botId && m.to !== opts.botId && m.from !== opts.botId) continue;
    if (choiceExpiry(m, messages, now, ttlMs).expired) continue;
    const blocks = blocksOf(m.content);
    blocks.forEach((b, blockIdx) => {
      if (b.type !== "choice" || b.answer) return;
      const kind: InboxKind = b.mode === "confirm" ? "confirm" : "choice";
      out.push({
        id: `msg:${m.sessionId}:${m.id ?? 0}:${blockIdx}`,
        tab: "needs",
        kind,
        botId: botIdOfMessage(m, opts?.botId),
        sessionId: m.sessionId,
        title: String(b.question || (kind === "confirm" ? "请确认" : "请选择")).slice(0, 80),
        preview: contentText(m.content).slice(0, 120),
        at: m.createdAt,
        msgId: m.id,
        blockIdx,
        choiceId: b.id,
        options: Array.isArray(b.options) ? b.options.slice(0, 8) : [],
        mode: b.mode === "confirm" ? "confirm" : "choice",
      });
    });
  }
  return out;
}

export function consentItems(pending: InboxConsentSource[]): InboxItem[] {
  return pending.map((p) => ({
    id: `consent:${p.id}`,
    tab: "needs" as const,
    kind: "consent" as const,
    botId: p.botId,
    sessionId: p.sessionId || "",
    title: p.botName ? `${p.botName} 请求批准` : "请求批准",
    preview: [p.capLabel, p.description].filter(Boolean).join(" · ").slice(0, 160),
    at: p.at ?? Date.now(),
    consentId: p.id,
  }));
}

/** A5：例行结果 / 失败 / 晨间简报等「仅通知」行（quiet 例行不进，避免噪音） */
export function infoItemsFromMessages(messages: ChatMessage[], botId: string): InboxItem[] {
  const out: InboxItem[] = [];
  for (const m of messages) {
    if (m.meta?.quiet) continue;
    const text = contentText(m.content).replace(/\s+/g, " ").trim();
    if (!text) continue;
    // 已决同意结果不是「仅通知」
    if (/^🔐/.test(text) || /批准了|拒绝了|已允许|已拒绝|语音决定/.test(text)) continue;
    const scheduled = m.meta?.scheduled ? String(m.meta.scheduled) : "";
    const isEvent = m.kind === "event";
    const isBrief = /晨间简报|早报|大家怎样了/.test(text);
    if (!scheduled && !isBrief && !isEvent) continue;
    if (!scheduled && isEvent && !isBrief && !/^⏰|^❌|^例行/.test(text)) continue;

    let kind: InboxKind = "notice";
    let title = text.slice(0, 80);
    if (scheduled) {
      kind = /失败|❌/.test(text) ? "notice" : "routine-result";
      title = /失败|❌/.test(text) ? `例行失败 · ${scheduled}` : `例行 · ${scheduled}`;
    } else if (isBrief) {
      kind = "brief";
      title = "晨间简报";
    }

    out.push({
      id: `info:${m.sessionId}:${m.id ?? 0}`,
      tab: "info",
      kind,
      botId: botIdOfMessage(m, botId) || botId,
      sessionId: m.sessionId,
      title,
      preview: text.slice(0, 120),
      at: m.createdAt,
      msgId: m.id,
    });
  }
  return out;
}

function waitTitle(title?: string): string {
  const raw = String(title || "").replace(/^(?:⏰|🤝|🪝)\s*/, "").trim();
  if (!raw || raw === "等待你确认") return statusLabelOf("waiting");
  return raw.slice(0, 80);
}

/** A2：等用户的运行（无同意卡覆盖时） */
export function waitingRunItems(
  rows: { botId: string; botName?: string; sessionId: string; title?: string; at?: number }[],
): InboxItem[] {
  return rows
    .filter((r) => r.botId && r.sessionId)
    .map((r) => ({
      id: `wait:${r.sessionId}`,
      tab: "needs" as const,
      kind: "routine-wait" as const,
      botId: r.botId,
      sessionId: r.sessionId,
      title: waitTitle(r.title),
      preview: r.botName ? `${r.botName} · ${statusLabelOf("waiting")}` : statusLabelOf("waiting"),
      at: r.at ?? Date.now(),
    }));
}

export function buildInbox(args: {
  consents: InboxConsentSource[];
  messagesBySession: Iterable<ChatMessage[]>;
  infoItems?: InboxItem[];
  extraNeeds?: InboxItem[];
  doneIds?: Set<string> | string[];
}): { needs: InboxItem[]; info: InboxItem[]; done: InboxItem[] } {
  const doneSet = args.doneIds instanceof Set ? args.doneIds : new Set(args.doneIds ?? []);
  const rawNeeds = [
    ...consentItems(args.consents),
    ...[...args.messagesBySession].flatMap((msgs) => pendingChoiceItems(msgs)),
    ...(args.extraNeeds ?? []),
  ];
  const needs: InboxItem[] = [];
  const doneFromNeeds: InboxItem[] = [];
  for (const item of rawNeeds) {
    if (item.kind !== "consent" && doneSet.has(item.id)) {
      doneFromNeeds.push({ ...item, tab: "done", doneAt: item.doneAt ?? Date.now() });
    } else {
      needs.push(item);
    }
  }
  needs.sort((a, b) => b.at - a.at);

  const infoRaw = (args.infoItems ?? []).filter(
    (x) => x.tab === "info" || x.kind === "routine-result" || x.kind === "brief" || x.kind === "notice",
  );
  const info: InboxItem[] = [];
  const done: InboxItem[] = [...doneFromNeeds];
  for (const item of infoRaw) {
    if (doneSet.has(item.id)) done.push({ ...item, tab: "done", doneAt: item.doneAt ?? Date.now() });
    else info.push({ ...item, tab: "info" });
  }
  info.sort((a, b) => b.at - a.at);
  done.sort((a, b) => (b.doneAt ?? b.at) - (a.doneAt ?? a.at));
  return { needs, info, done };
}

export function needsCount(inbox: { needs: InboxItem[] }): number {
  return inbox.needs.length;
}
