/**
 * bot.ask 委派留痕：同一目标多阶段合成一张卡（sent → cancelled×N → replied/failed）。
 */
import type { ChatMessage, MessageMeta } from "./types";

export type DelegatePhase = NonNullable<MessageMeta["delegate"]>["phase"];
export type DelegateStage = { phase: DelegatePhase; text: string; at: number };

export type DelegateMeta = {
  to: string;
  phase: DelegatePhase;
  runId?: string;
  stages?: DelegateStage[];
};

export function isTerminalDelegatePhase(phase: DelegatePhase | undefined): boolean {
  return phase === "replied" || phase === "failed";
}

/** 会话里该目标是否还有未收口的委派卡（sent / cancelled） */
export function findOpenDelegateMessage(
  messages: ChatMessage[],
  toName: string,
): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const d = messages[i]?.meta?.delegate;
    if (!d || d.to !== toName) continue;
    if (isTerminalDelegatePhase(d.phase)) return null;
    if (d.phase === "sent" || d.phase === "cancelled") return messages[i];
  }
  return null;
}

export function stagesOfDelegate(m: ChatMessage): DelegateStage[] {
  const d = m.meta?.delegate;
  if (!d) return [];
  if (d.stages?.length) return d.stages;
  const text = typeof m.content === "string" ? m.content : "";
  return [{ phase: d.phase, text: text || `已交给 ${d.to}`, at: m.createdAt || Date.now() }];
}

export function contentFromStages(stages: DelegateStage[]): string {
  return stages.map((s) => s.text).filter(Boolean).join("\n");
}

export function appendDelegateStage(
  prev: ChatMessage | null,
  args: { to: string; phase: DelegatePhase; text: string; runId?: string; at?: number },
): { content: string; delegate: DelegateMeta } {
  const at = args.at ?? Date.now();
  const stage: DelegateStage = { phase: args.phase, text: args.text, at };
  const prevStages = prev ? stagesOfDelegate(prev) : [];
  const stages = [...prevStages, stage];
  return {
    content: contentFromStages(stages),
    delegate: {
      to: args.to,
      phase: args.phase,
      runId: prev?.meta?.delegate?.runId || args.runId,
      stages,
    },
  };
}

/**
 * 渲染前折叠：相邻、同目标、旧版单阶段 event 合成一张（带 stages）。
 * 已带 stages 的新卡不拆不并（除非后一条是同目标续写的 legacy 单阶段）。
 */
export function foldDelegateTrailMessages<T extends ChatMessage>(msgs: T[]): T[] {
  const out: T[] = [];
  for (const m of msgs) {
    const d = m.meta?.delegate;
    const prev = out.at(-1);
    const pd = prev?.meta?.delegate;
    if (
      m.kind === "event" &&
      d &&
      prev?.kind === "event" &&
      pd &&
      pd.to === d.to &&
      !isTerminalDelegatePhase(pd.phase) &&
      // 两条都是 sent：并行/重复，不合
      !(d.phase === "sent" && pd.phase === "sent") &&
      (d.phase === "cancelled" || d.phase === "replied" || d.phase === "failed" || d.phase === "sent")
    ) {
      // 同目标未收口：并入上一张（legacy 散行；cancelled 后续写）
      const incomingStages = d.stages?.length ? d.stages : null;
      const stages = incomingStages
        ? [...stagesOfDelegate(prev), ...incomingStages]
        : appendDelegateStage(prev, {
            to: d.to,
            phase: d.phase,
            text: typeof m.content === "string" ? m.content : stagesOfDelegate(m)[0]?.text || "",
            runId: d.runId || pd.runId,
            at: m.createdAt,
          }).delegate.stages!;
      out[out.length - 1] = {
        ...prev,
        content: contentFromStages(stages),
        meta: {
          ...prev.meta,
          delegate: {
            to: d.to,
            phase: d.phase,
            runId: pd.runId || d.runId,
            stages,
          },
        },
      };
      continue;
    }
    out.push(m);
  }
  return out;
}

/** 取消行是否划掉：不是整张卡的当前终态 */
export function shouldStrikeDelegateStage(stage: DelegateStage, stages: DelegateStage[], index: number): boolean {
  if (stage.phase !== "cancelled") return false;
  const final = stages.at(-1);
  if (!final) return false;
  if (final.phase === "cancelled" && index === stages.length - 1) return false;
  return true;
}
