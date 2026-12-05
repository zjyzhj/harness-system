/**
 * 流式消息草稿纯函数状态机（与后端 core/bot-runtime.ts `absorbLive` 同构）：
 * - 保持 text / thinking / tool_call / rich blocks 真实到达顺序
 * - `retract` 仅撤回当前轮次（roundAt 之后）尚未落定的尾部正文，绝不误删前轮内容
 * - `tool_call` 按 callId 就地更新并推进 roundAt，同时兼容 result / output / summary 字段
 */

export interface StreamDraft {
  sessionId: string;
  botId: string;
  /** 与落盘 ChatMsg.content 完全同构的有序块数组，杜绝流式结束时排版大变样 */
  blocks: any[];
  /** 当前模型输出轮次在 blocks 中的起点；retract 仅撤回该起点之后的尾部正文 */
  roundAt: number;
  /** 便捷统计字段（用于滚动监听与阶段指示） */
  textLen: number;
  thinkingLen: number;
  toolCount: number;
  startedAt: number;
}

export function createEmptyStreamDraft(sessionId: string, botId: string): StreamDraft {
  return {
    sessionId,
    botId,
    blocks: [],
    roundAt: 0,
    textLen: 0,
    thinkingLen: 0,
    toolCount: 0,
    startedAt: Date.now(),
  };
}

function summarizeDraftMetrics(blocks: any[]): { textLen: number; thinkingLen: number; toolCount: number } {
  let textLen = 0;
  let thinkingLen = 0;
  let toolCount = 0;
  for (const b of blocks) {
    if (!b) continue;
    if (b.type === "text" && b.text) textLen += String(b.text).length;
    else if (b.type === "thinking" && b.text) thinkingLen += String(b.text).length;
    else if (b.type === "tool_call") toolCount += 1;
  }
  return { textLen, thinkingLen, toolCount };
}

export function applyStreamBlockToDraft(prev: StreamDraft, chunk: any): StreamDraft {
  const incomingBot = chunk?.botId || prev.botId;
  const blocks = prev.blocks.slice();
  let roundAt = prev.roundAt;

  if (chunk?.type === "retract") {
    while (blocks.length > roundAt && blocks[blocks.length - 1]?.type === "text") {
      blocks.pop();
    }
    if (typeof chunk.text === "string" && chunk.text) {
      blocks.push({ type: "text", text: chunk.text });
    }
  } else if (chunk?.type === "text") {
    if (!chunk.text) return incomingBot !== prev.botId ? { ...prev, botId: incomingBot } : prev;
    const last = blocks[blocks.length - 1];
    if (last?.type === "text" && blocks.length - 1 >= roundAt) {
      blocks[blocks.length - 1] = { ...last, text: `${last.text ?? ""}${chunk.text}` };
    } else {
      blocks.push({ type: "text", text: chunk.text });
    }
  } else if (chunk?.type === "thinking") {
    if (!chunk.text) return incomingBot !== prev.botId ? { ...prev, botId: incomingBot } : prev;
    const last = blocks[blocks.length - 1];
    if (last?.type === "thinking" && !last.ms && !chunk.ms && blocks.length - 1 >= roundAt) {
      blocks[blocks.length - 1] = { ...last, text: `${last.text ?? ""}${chunk.text}` };
    } else {
      blocks.push({ type: "thinking", text: chunk.text, ...(chunk.ms ? { ms: chunk.ms } : {}) });
    }
  } else if (chunk?.type === "tool_call" && chunk.tool) {
    const outVal = chunk.output ?? chunk.result;
    const item = {
      type: "tool_call",
      callId: chunk.callId,
      tool: chunk.tool,
      args: chunk.args,
      status: chunk.status,
      summary: chunk.summary,
      result: outVal,
      output: outVal,
      durationMs: chunk.durationMs,
      batchId: chunk.batchId,
      checkpoint: chunk.checkpoint,
    };
    const idx = chunk.callId ? blocks.findIndex((b) => b?.type === "tool_call" && b.callId === chunk.callId) : -1;
    if (idx >= 0) {
      const old = blocks[idx];
      blocks[idx] = {
        ...old,
        ...item,
        args: item.args ?? old.args,
        summary: item.summary ?? old.summary,
        result: item.result ?? old.result,
        output: item.output ?? old.output,
        checkpoint: item.checkpoint ?? old.checkpoint,
      };
    } else {
      blocks.push(item);
    }
    roundAt = blocks.length;
  } else if (chunk?.type && chunk.type !== "stream_end") {
    const { sessionId: _s, botId: _b, ...rest } = chunk;
    blocks.push(rest);
    roundAt = blocks.length;
  } else {
    return incomingBot !== prev.botId ? { ...prev, botId: incomingBot } : prev;
  }

  return {
    ...prev,
    botId: incomingBot,
    blocks,
    roundAt,
    ...summarizeDraftMetrics(blocks),
  };
}
