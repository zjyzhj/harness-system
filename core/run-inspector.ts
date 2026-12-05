/**
 * G12-M：运行检查器 — 跟当前这一轮的工具 / 重连 / 引擎输出。
 * 原始日志只进这里，不灌气泡；同意卡和工具卡仍在对话里。
 */

export type InspectorKind = "tool" | "reconnect" | "engine" | "progress" | "error" | "note";

export type InspectorEvent = {
  id: string;
  sessionId: string;
  botId: string;
  at: number;
  kind: InspectorKind;
  title: string;
  detail?: string;
  status?: string;
  tool?: string;
  callId?: string;
  durationMs?: number;
};

const CAP = 200;

export class RunInspector {
  private bySession = new Map<string, InspectorEvent[]>();
  private seq = 0;

  push(input: Omit<InspectorEvent, "id" | "at"> & { at?: number; id?: string }): InspectorEvent {
    const ev: InspectorEvent = {
      id: input.id ?? `insp-${Date.now()}-${++this.seq}`,
      at: input.at ?? Date.now(),
      sessionId: input.sessionId,
      botId: input.botId,
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      status: input.status,
      tool: input.tool,
      callId: input.callId,
      durationMs: input.durationMs,
    };
    const list = this.bySession.get(ev.sessionId) ?? [];
    list.push(ev);
    while (list.length > CAP) list.shift();
    this.bySession.set(ev.sessionId, list);
    return ev;
  }

  list(sessionId: string, limit = 80): InspectorEvent[] {
    const list = this.bySession.get(sessionId) ?? [];
    return list.slice(-Math.max(1, limit));
  }

  /** 含截断信息：UI 可显示「仅最近 N 条」 */
  listPage(sessionId: string, limit = 80): { events: InspectorEvent[]; total: number; truncated: boolean } {
    const all = this.bySession.get(sessionId) ?? [];
    const lim = Math.max(1, limit);
    const events = all.slice(-lim);
    return { events, total: all.length, truncated: all.length > lim };
  }

  clear(sessionId: string) {
    this.bySession.delete(sessionId);
  }

  /** 从流式 tool_call 块提炼一条检查器事件（同 callId 结束时自动结算真实耗时） */
  fromToolBlock(
    sessionId: string,
    botId: string,
    b: { tool?: string; callId?: string; status?: string; result?: string; args?: Record<string, unknown>; durationMs?: number },
  ): InspectorEvent | null {
    if (!b.tool) return null;
    const now = Date.now();
    let durationMs = typeof b.durationMs === "number" && b.durationMs >= 0 ? b.durationMs : undefined;
    if (durationMs === undefined && b.callId && b.status && b.status !== "running") {
      const list = this.bySession.get(sessionId);
      if (list) {
        for (let i = list.length - 1; i >= 0; i--) {
          const prev = list[i];
          if (prev?.callId === b.callId && prev.status === "running") {
            durationMs = Math.max(1, now - prev.at);
            break;
          }
        }
      }
    }
    const argHint = toolArgHint(b.tool, b.args);
    const title = b.status === "running"
      ? `工具 ${b.tool}${argHint ? ` · ${argHint}` : ""}`
      : b.status === "error"
        ? `工具失败 ${b.tool}${argHint ? ` · ${argHint}` : ""}`
        : `工具完成 ${b.tool}${argHint ? ` · ${argHint}` : ""}`;
    return this.push({
      sessionId,
      botId,
      at: now,
      kind: "tool",
      title,
      detail: b.result?.slice(0, 800) || (b.args ? JSON.stringify(b.args).slice(0, 400) : undefined),
      status: b.status,
      tool: b.tool,
      callId: b.callId,
      durationMs,
    });
  }
}

function toolArgHint(tool: string, args?: Record<string, unknown>): string {
  if (!args) return "";
  const pick = (k: string) => {
    const v = args[k];
    return typeof v === "string" ? v.slice(0, 48) : "";
  };
  return pick("path") || pick("command") || pick("url") || pick("query") || pick("message") || pick("to") || "";
}

/** 口头批准：只认明确是 / 否（及英中同义），其它一律不算决定 */
export function parseSpokenConsent(text: string): "allow-once" | "deny" | null {
  const t = text.trim().toLowerCase().replace(/[。.！!？?\s]+$/g, "");
  if (!t) return null;
  const yes = new Set(["是", "好", "好的", "允许", "同意", "批准", "可以", "yes", "y", "ok", "okay", "allow", "approve"]);
  const no = new Set(["否", "不", "不行", "拒绝", "不允许", "不同意", "no", "n", "deny", "reject"]);
  if (yes.has(t)) return "allow-once";
  if (no.has(t)) return "deny";
  // 整句恰好是「是的 / 对 / 嗯」等极短确认
  if (/^(是的|对|对的|嗯|嗯嗯|行|可以的)$/i.test(t)) return "allow-once";
  if (/^(不要|别|算了|取消)$/i.test(t)) return "deny";
  return null;
}

export function formatCallSummary(input: {
  botName: string;
  durationMs: number;
  steps: string[];
  decisions: Array<{ action: string; decision: string; viaVoice?: boolean }>;
}): string {
  const secs = Math.max(1, Math.round(input.durationMs / 1000));
  const mm = Math.floor(secs / 60);
  const ss = secs % 60;
  const dur = mm > 0 ? `${mm}:${String(ss).padStart(2, "0")}` : `${ss} 秒`;
  const steps = input.steps.length ? input.steps.slice(0, 8).join("、") : "无步骤";
  const dec = input.decisions.length
    ? input.decisions.map((d) => `${d.action}→${d.decision}${d.viaVoice ? "（语音）" : ""}`).join("；")
    : "无批准";
  return `通话结束 · 与 ${input.botName} · ${dur} · 步骤：${steps} · 批准：${dec}`;
}
