/**
 * Harness OS v5 M6 — 「黑匣子」视频级时光机回放帧引擎（纯函数，零外部依赖）
 * 把分散的消息、思考、工具调用与文件 Diff 快照压缩为一条同步可拖动的时间轴帧序列。
 */

export interface ReplayMessageInput {
  id?: number;
  role: "user" | "assistant" | "system";
  content: string | any[];
  createdAt: number;
}

export interface ReplayCheckpointInput {
  id: string;
  path: string;
  added: number;
  removed: number;
  createdAt?: number;
  undone?: boolean;
}

export interface TimeTravelFrame {
  index: number;
  msgId?: number;
  at: number;
  kind: "user" | "thinking" | "tool" | "diff" | "reply" | "error";
  title: string;
  detail: string;
  toolName?: string;
  durationMs?: number;
  cumulativeFiles: Array<{ path: string; added: number; removed: number }>;
  totalAdded: number;
  totalRemoved: number;
}

export function buildTimeTravelFrames(
  messages: ReplayMessageInput[],
  checkpoints: ReplayCheckpointInput[],
): TimeTravelFrame[] {
  const frames: TimeTravelFrame[] = [];
  const activeCps = [...checkpoints]
    .filter((c) => !c.undone)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  const filesMap = new Map<string, { added: number; removed: number }>();
  let cpCursor = 0;

  const advanceCheckpointsUntil = (ts: number) => {
    while (cpCursor < activeCps.length && (activeCps[cpCursor]!.createdAt || 0) <= ts) {
      const cp = activeCps[cpCursor]!;
      const prev = filesMap.get(cp.path) || { added: 0, removed: 0 };
      filesMap.set(cp.path, {
        added: prev.added + Math.max(0, Number(cp.added) || 0),
        removed: prev.removed + Math.max(0, Number(cp.removed) || 0),
      });
      cpCursor++;
    }
  };

  const snapshotFiles = () => {
    let totalAdded = 0;
    let totalRemoved = 0;
    const cumulativeFiles: Array<{ path: string; added: number; removed: number }> = [];
    for (const [path, st] of filesMap.entries()) {
      totalAdded += st.added;
      totalRemoved += st.removed;
      cumulativeFiles.push({ path, added: st.added, removed: st.removed });
    }
    return { cumulativeFiles, totalAdded, totalRemoved };
  };

  for (const m of messages) {
    const ts = m.createdAt || Date.now();
    advanceCheckpointsUntil(ts);

    if (m.role === "user") {
      const text =
        typeof m.content === "string"
          ? m.content
          : Array.isArray(m.content)
            ? m.content.filter((b) => b?.type === "text").map((b) => String(b.text || "")).join("\n")
            : "";
      const snap = snapshotFiles();
      frames.push({
        index: frames.length,
        msgId: m.id,
        at: ts,
        kind: "user",
        title: "用户下达指令",
        detail: text.trim().slice(0, 320) || "（带附件消息）",
        ...snap,
      });
      continue;
    }

    if (typeof m.content === "string") {
      const snap = snapshotFiles();
      frames.push({
        index: frames.length,
        msgId: m.id,
        at: ts,
        kind: "reply",
        title: "智能体回复",
        detail: m.content.trim().slice(0, 420),
        ...snap,
      });
      continue;
    }

    if (Array.isArray(m.content)) {
      for (const blk of m.content) {
        if (!blk || typeof blk !== "object") continue;
        if (blk.type === "thinking" && blk.text) {
          const snap = snapshotFiles();
          frames.push({
            index: frames.length,
            msgId: m.id,
            at: ts,
            kind: "thinking",
            title: "深度推演思考",
            detail: String(blk.text).trim().slice(0, 380),
            ...snap,
          });
        } else if (blk.type === "tool_call") {
          const isErr = blk.status === "error" || String(blk.result || "").startsWith("❌");
          const isDiff = blk.tool === "fs.write" || blk.tool === "fs.edit" || !!blk.checkpoint;
          if (blk.checkpoint?.path) {
            const prev = filesMap.get(blk.checkpoint.path) || { added: 0, removed: 0 };
            filesMap.set(blk.checkpoint.path, {
              added: prev.added + Math.max(0, Number(blk.checkpoint.added) || 0),
              removed: prev.removed + Math.max(0, Number(blk.checkpoint.removed) || 0),
            });
          }
          const snap = snapshotFiles();
          frames.push({
            index: frames.length,
            msgId: m.id,
            at: ts,
            kind: isErr ? "error" : isDiff ? "diff" : "tool",
            title: `${blk.tool || "工具调用"}${blk.summary ? ` · ${blk.summary}` : ""}`,
            detail: String(blk.result || JSON.stringify(blk.args || {})).slice(0, 420),
            toolName: blk.tool,
            durationMs: typeof blk.durationMs === "number" ? blk.durationMs : undefined,
            ...snap,
          });
        } else if (blk.type === "text" && String(blk.text || "").trim()) {
          const snap = snapshotFiles();
          frames.push({
            index: frames.length,
            msgId: m.id,
            at: ts,
            kind: "reply",
            title: "阶段回复 / 交付结论",
            detail: String(blk.text).trim().slice(0, 420),
            ...snap,
          });
        }
      }
    }
  }

  return frames;
}
