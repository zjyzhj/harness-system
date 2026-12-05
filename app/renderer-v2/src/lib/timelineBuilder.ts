export interface TimelineMsgLike {
  id?: number;
  role: string;
  kind?: string;
  content: string | any[];
  createdAt: number;
  meta?: Record<string, any>;
}

export interface TimelineCheckpointLike {
  path: string;
  undone?: boolean;
}

export interface TimelineLiveDraftLike {
  startedAt: number;
  blocks: any[];
}

export interface RawInspectorEvent {
  id: string;
  botId?: string;
  kind: string;
  title: string;
  detail?: string;
  status?: string;
  tool?: string;
  callId?: string;
  createdAt?: number;
  at?: number;
  durationMs?: number;
}

export type TimelineSpanCategory = "thinking" | "tool" | "delegate" | "wait" | "diag" | "error" | "reply";

export interface TimelineSpan {
  id: string;
  category: TimelineSpanCategory;
  title: string;
  subtitle?: string;
  tool?: string;
  callId?: string;
  status: "running" | "done" | "error";
  startMs: number;
  durationMs: number;
  /** 相对于所属轮次的偏移百分比 (0..100) */
  offsetPct: number;
  /** 相对于所属轮次的宽度百分比 (2..100) */
  widthPct: number;
  argsText?: string;
  resultText?: string;
  detail?: string;
  filePath?: string;
  hasCheckpoint?: boolean;
  msgIdx?: number;
}

export interface TimelineTurn {
  turnIndex: number;
  id: string;
  prompt: string;
  startedAt: number;
  totalDurationMs: number;
  model?: string;
  tokensUsed?: number;
  isLive?: boolean;
  msgIdx?: number;
  toolCount: number;
  errorCount: number;
  spans: TimelineSpan[];
}

export interface SessionTimeline {
  turns: TimelineTurn[];
  totalSpans: number;
  totalTools: number;
  totalErrors: number;
  totalDurationMs: number;
  totalTokens: number;
  liveRunningCount: number;
}

function summarizeArgsShort(tool: string, args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const a = args as Record<string, unknown>;
  const pickStr = (...keys: string[]) => {
    for (const k of keys) {
      const v = a[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  const fp = pickStr("path", "filePath", "file", "targetPath", "cwd", "dir");
  if (fp) {
    const parts = fp.split("/").filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : fp;
  }
  const cmd = pickStr("command", "cmd", "script");
  if (cmd) {
    const one = cmd.replace(/\s+/g, " ");
    return one.length > 56 ? `${one.slice(0, 55)}…` : one;
  }
  const url = pickStr("url", "query", "pattern", "to", "message", "title");
  if (url) return url.length > 56 ? `${url.slice(0, 55)}…` : url;
  if (tool.includes("bot")) {
    const target = pickStr("botId", "target", "name");
    if (target) return target;
  }
  return "";
}

function extractFilePathFromArgs(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const a = args as Record<string, unknown>;
  for (const k of ["path", "filePath", "file", "targetPath"]) {
    if (typeof a[k] === "string" && a[k].trim()) return String(a[k]).trim();
  }
  return undefined;
}

function classifyTool(tool: string, status?: string): TimelineSpanCategory {
  if (status === "error") return "error";
  if (/^(?:bot\.|b2b|delegate|group\.|agent\.)|delegate|ask_bot/i.test(tool)) return "delegate";
  if (/consent|takeover|ask_user|confirm/i.test(tool)) return "wait";
  return "tool";
}

function extractPlainText(content: TimelineMsgLike["content"]): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b: any) => b?.type === "text")
    .map((b: any) => String(b.text ?? ""))
    .join("\n");
}

/**
 * 将「落盘消息历史 + 实时流式草稿 + 内存 RunInspector 事件」融合去重，
 * 构建按对话轮次（Turn）隔离时间轴的精准执行瀑布流。
 *
 * 解决原有 3 个核心问题：
 * 1. Electron 重启或切换历史会话后，内存 runInspector 为空导致瀑布流空白；
 * 2. 同一个 callId 在 runInspector 中存在 running + done 两条重复事件；
 * 3. 多轮对话之间间隔数十分钟时，`nextTs - ts` 会把单步耗时算成几十分钟并压扁所有真实条形图。
 */
export function buildSessionTimeline(
  messages: TimelineMsgLike[],
  liveDraft?: TimelineLiveDraftLike,
  inspectorEvents: RawInspectorEvent[] = [],
  checkpoints: TimelineCheckpointLike[] = [],
): SessionTimeline {
  // 1) 将 runInspector 中同一 callId 的 running/done 折叠成精确时间跨度索引
  const inspByCallId = new Map<string, { startAt: number; endAt?: number; durationMs?: number; status?: string; detail?: string }>();
  const orphanDiagEvents: RawInspectorEvent[] = [];

  for (const ev of inspectorEvents) {
    const ts = ev.at ?? ev.createdAt ?? 0;
    if (ev.callId) {
      const prev = inspByCallId.get(ev.callId);
      if (!prev) {
        inspByCallId.set(ev.callId, {
          startAt: ts,
          endAt: ev.status && ev.status !== "running" ? ts : undefined,
          durationMs: ev.durationMs,
          status: ev.status,
          detail: ev.detail,
        });
      } else {
        const startAt = prev.startAt && ts ? Math.min(prev.startAt, ts) : prev.startAt || ts;
        const endAt = ev.status && ev.status !== "running" ? Math.max(prev.endAt ?? 0, ts) : prev.endAt;
        const computedDur =
          ev.durationMs ??
          (endAt && startAt && endAt >= startAt ? Math.max(1, endAt - startAt) : prev.durationMs);
        inspByCallId.set(ev.callId, {
          startAt,
          endAt,
          durationMs: computedDur,
          status: ev.status || prev.status,
          detail: ev.detail || prev.detail,
        });
      }
    } else if (ev.kind !== "tool") {
      orphanDiagEvents.push(ev);
    }
  }

  const checkpointPaths = new Set(checkpoints.filter((c) => !c.undone && c.path).map((c) => c.path));
  const usedCallIds = new Set<string>();
  const rawTurns: Array<{
    id: string;
    prompt: string;
    startedAt: number;
    model?: string;
    tokensUsed?: number;
    metaLatencyMs?: number;
    isLive?: boolean;
    msgIdx?: number;
    spans: Array<Omit<TimelineSpan, "offsetPct" | "widthPct">>;
  }> = [];

  let currentTurn: (typeof rawTurns)[number] | null = null;

  const ensureTurn = (fallbackTs: number, msgIdx?: number) => {
    if (!currentTurn) {
      currentTurn = {
        id: `turn-${rawTurns.length + 1}`,
        prompt: "会话执行",
        startedAt: fallbackTs,
        msgIdx,
        spans: [],
      };
      rawTurns.push(currentTurn);
    }
    return currentTurn;
  };

  const ingestAssistantBlocks = (
    blocks: any[],
    turn: (typeof rawTurns)[number],
    msgIdx: number | undefined,
    baseTs: number,
    meta?: Record<string, any>,
    isLiveTurn = false,
  ) => {
    let cursorMs = 0;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      if (!b || typeof b !== "object") continue;

      if (b.type === "thinking") {
        const text = String(b.text ?? "").trim();
        const dur = typeof b.ms === "number" && b.ms > 0 ? b.ms : Math.max(300, Math.min(8000, text.length * 12));
        turn.spans.push({
          id: `think-${msgIdx ?? "live"}-${bi}`,
          category: "thinking",
          title: "深度推理思考",
          subtitle: text ? (text.length > 64 ? `${text.slice(0, 63)}…` : text) : undefined,
          status: isLiveTurn && bi === blocks.length - 1 ? "running" : "done",
          startMs: cursorMs,
          durationMs: dur,
          detail: text.slice(0, 1200) || undefined,
          msgIdx,
        });
        cursorMs += dur;
      } else if (b.type === "tool_call" && b.tool) {
        const callId = typeof b.callId === "string" ? b.callId : undefined;
        if (callId) usedCallIds.add(callId);
        const insp = callId ? inspByCallId.get(callId) : undefined;
        const status: "running" | "done" | "error" =
          b.status === "error" ? "error" : b.status === "running" ? "running" : "done";
        const dur =
          (typeof b.durationMs === "number" && b.durationMs > 0 ? b.durationMs : undefined) ??
          (typeof insp?.durationMs === "number" && insp.durationMs > 0 ? insp.durationMs : undefined) ??
          (status === "running" && insp?.startAt ? Math.max(200, Date.now() - insp.startAt) : 450);
        const subtitle =
          (typeof b.summary === "string" && b.summary.trim()) || summarizeArgsShort(String(b.tool), b.args);
        const fp = (typeof b.checkpoint?.path === "string" && b.checkpoint.path) || extractFilePathFromArgs(b.args);
        const argsText = b.args && typeof b.args === "object" ? JSON.stringify(b.args, null, 2).slice(0, 1400) : undefined;
        const resultText = typeof b.result === "string" && b.result.trim() ? b.result.slice(0, 1800) : insp?.detail;
        turn.spans.push({
          id: callId || `tool-${msgIdx ?? "live"}-${bi}`,
          category: classifyTool(String(b.tool), status),
          title: String(b.tool),
          subtitle: subtitle || undefined,
          tool: String(b.tool),
          callId,
          status,
          startMs: cursorMs,
          durationMs: dur,
          argsText,
          resultText,
          filePath: fp,
          hasCheckpoint: !!(b.checkpoint || (fp && checkpointPaths.has(fp))),
          msgIdx,
        });
        cursorMs += dur;
      } else if (b.type === "takeover") {
        const dur = 1200;
        turn.spans.push({
          id: `takeover-${msgIdx ?? "live"}-${bi}`,
          category: "wait",
          title: "等待人工接管",
          subtitle: String(b.reason || b.title || "浏览器登录或人工确认"),
          status: b.resolved ? "done" : "running",
          startMs: cursorMs,
          durationMs: dur,
          detail: String(b.reason || ""),
          msgIdx,
        });
        cursorMs += dur;
      }
    }

    // 若本轮包含文本回复且有总耗时，补足「回答生成」收尾跨度
    const textLen = blocks
      .filter((b: any) => b?.type === "text")
      .reduce((n: number, b: any) => n + String(b.text ?? "").length, 0);
    const metaLatency = typeof meta?.latencyMs === "number" && meta.latencyMs > 0 ? meta.latencyMs : undefined;
    if (metaLatency) {
      turn.metaLatencyMs = (turn.metaLatencyMs ?? 0) + metaLatency;
    }
    if (textLen > 0) {
      const remain = metaLatency && metaLatency > cursorMs ? metaLatency - cursorMs : Math.max(240, Math.min(4000, textLen * 4));
      turn.spans.push({
        id: `reply-${msgIdx ?? "live"}-${baseTs}`,
        category: "reply",
        title: isLiveTurn ? "正在生成回答…" : "生成最终回答",
        subtitle: `${textLen} 字符`,
        status: isLiveTurn ? "running" : "done",
        startMs: cursorMs,
        durationMs: remain,
        msgIdx,
      });
    }
  };

  // 2) 遍历落盘消息构造轮次
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    // 跳过仍在流式中的尾部 partial 草稿，交由 liveDraft 渲染
    if (liveDraft && i === messages.length - 1 && m.meta?.partial && m.role === "assistant") {
      continue;
    }

    if (m.role === "user") {
      const rawPrompt = extractPlainText(m.content).replace(/\s+/g, " ").trim();
      currentTurn = {
        id: `turn-msg-${m.id ?? i}`,
        prompt: rawPrompt ? (rawPrompt.length > 52 ? `${rawPrompt.slice(0, 51)}…` : rawPrompt) : "[附件消息]",
        startedAt: m.createdAt || 0,
        msgIdx: i,
        spans: [],
      };
      rawTurns.push(currentTurn);
      continue;
    }

    if (m.role === "assistant") {
      if (m.kind === "event") {
        const turn = ensureTurn(m.createdAt || 0, i);
        const text = extractPlainText(m.content).trim();
        const isErr = /失败|错误|拦截|error|denied|超限/i.test(text);
        const startMs = turn.spans.reduce((acc, s) => Math.max(acc, s.startMs + s.durationMs), 0);
        turn.spans.push({
          id: `evt-${m.id ?? i}`,
          category: isErr ? "error" : "diag",
          title: isErr ? "系统告警事件" : "系统事件",
          subtitle: text.slice(0, 72),
          status: isErr ? "error" : "done",
          startMs,
          durationMs: 220,
          detail: text,
          msgIdx: i,
        });
        continue;
      }

      const turn = ensureTurn(m.createdAt || 0, i);
      if (m.meta?.model) turn.model = String(m.meta.model);
      if (typeof m.meta?.tokensUsed === "number") {
        turn.tokensUsed = (turn.tokensUsed ?? 0) + m.meta.tokensUsed;
      }
      const blocks = Array.isArray(m.content)
        ? m.content
        : typeof m.content === "string" && m.content.trim()
        ? [{ type: "text", text: m.content }]
        : [];
      ingestAssistantBlocks(blocks, turn, i, m.createdAt || 0, m.meta, false);
    }
  }

  // 3) 注入正在运行中的实时流式草稿
  if (liveDraft && liveDraft.blocks.length > 0) {
    const lastTurn = rawTurns[rawTurns.length - 1];
    const targetTurn =
      lastTurn && lastTurn.spans.length === 0
        ? lastTurn
        : ensureTurn(liveDraft.startedAt, undefined);
    targetTurn.isLive = true;
    ingestAssistantBlocks(liveDraft.blocks, targetTurn, undefined, liveDraft.startedAt, undefined, true);
  }

  // 4) 把尚未匹配到消息块的 inspector 诊断/工具事件并入最近对应轮次
  const extraInspectorEvents: RawInspectorEvent[] = [
    ...orphanDiagEvents,
    ...inspectorEvents.filter((e) => e.callId && !usedCallIds.has(e.callId)),
  ];
  const dedupedExtra = new Map<string, RawInspectorEvent>();
  for (const ev of extraInspectorEvents) {
    const key = ev.callId || ev.id;
    const prev = dedupedExtra.get(key);
    if (!prev || (ev.status && ev.status !== "running")) {
      dedupedExtra.set(key, ev);
    }
  }
  for (const ev of dedupedExtra.values()) {
    const ts = ev.at ?? ev.createdAt ?? Date.now();
    // 找时间戳最接近的前一个 turn
    let target = rawTurns[rawTurns.length - 1];
    for (let t = rawTurns.length - 1; t >= 0; t--) {
      if (rawTurns[t]!.startedAt <= ts) {
        target = rawTurns[t]!;
        break;
      }
    }
    if (!target) {
      target = {
        id: "turn-live-insp",
        prompt: "实时运行诊断",
        startedAt: ts,
        spans: [],
      };
      rawTurns.push(target);
    }
    const startMs = target.spans.reduce((acc, s) => Math.max(acc, s.startMs + s.durationMs), 0);
    const inspDur = ev.callId ? inspByCallId.get(ev.callId)?.durationMs : ev.durationMs;
    const isErr = ev.status === "error" || ev.kind === "error";
    target.spans.push({
      id: ev.callId || ev.id,
      category: isErr ? "error" : ev.kind === "tool" ? classifyTool(ev.tool || ev.title, ev.status) : "diag",
      title: ev.title || ev.kind,
      tool: ev.tool,
      callId: ev.callId,
      status: isErr ? "error" : ev.status === "running" ? "running" : "done",
      startMs,
      durationMs: Math.max(80, inspDur ?? 300),
      detail: ev.detail,
    });
  }

  // 5) 过滤空轮次并计算每轮独立归一化瀑布条坐标
  const turns: TimelineTurn[] = [];
  let totalSpans = 0;
  let totalTools = 0;
  let totalErrors = 0;
  let totalDurationMs = 0;
  let totalTokens = 0;
  let liveRunningCount = 0;

  for (const rt of rawTurns) {
    if (rt.spans.length === 0) continue;
    const maxEnd = rt.spans.reduce((m, s) => Math.max(m, s.startMs + s.durationMs), 0);
    const turnDur = Math.max(200, rt.metaLatencyMs ?? maxEnd, maxEnd);
    const spans: TimelineSpan[] = rt.spans.map((s) => {
      const offsetPct = Math.min(94, Math.max(0, (s.startMs / turnDur) * 100));
      const rawWidth = (s.durationMs / turnDur) * 100;
      const widthPct = Math.max(3, Math.min(100 - offsetPct, rawWidth));
      return { ...s, offsetPct, widthPct };
    });

    const toolCount = spans.filter((s) => !!s.tool || s.category === "tool" || s.category === "delegate").length;
    const errorCount = spans.filter((s) => s.status === "error" || s.category === "error").length;
    const runningCount = spans.filter((s) => s.status === "running").length;

    totalSpans += spans.length;
    totalTools += toolCount;
    totalErrors += errorCount;
    totalDurationMs += turnDur;
    totalTokens += rt.tokensUsed ?? 0;
    liveRunningCount += runningCount;

    turns.push({
      turnIndex: turns.length + 1,
      id: rt.id,
      prompt: rt.prompt,
      startedAt: rt.startedAt,
      totalDurationMs: turnDur,
      model: rt.model,
      tokensUsed: rt.tokensUsed,
      isLive: rt.isLive || runningCount > 0,
      msgIdx: rt.msgIdx,
      toolCount,
      errorCount,
      spans,
    });
  }

  return {
    turns,
    totalSpans,
    totalTools,
    totalErrors,
    totalDurationMs,
    totalTokens,
    liveRunningCount,
  };
}
