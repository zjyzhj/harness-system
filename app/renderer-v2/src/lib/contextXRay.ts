/**
 * Harness OS v5 — 上下文 X 光手术刀分析引擎（纯函数，零外部依赖）
 * 按消息结构估算各类别 Token 占比并定位“最吃上下文”的重型消息，支持精准剪裁。
 */

export interface XRayMessageInput {
  id?: number;
  role: "user" | "assistant" | "system";
  content: string | any[];
  createdAt?: number;
}

export interface XRaySegment {
  key: "summary" | "user" | "assistant" | "tools" | "thinking" | "media";
  label: string;
  tokens: number;
  pct: number;
  color: string;
}

export interface XRayHeavyItem {
  id?: number;
  role: "user" | "assistant" | "system";
  category: "tools" | "assistant" | "user" | "media" | "thinking";
  tokens: number;
  preview: string;
  toolNames: string[];
}

export interface ContextXRayReport {
  totalTokens: number;
  budgetTokens: number;
  ratio: number;
  segments: XRaySegment[];
  heaviest: XRayHeavyItem[];
  prunableToolTokens: number;
}

/** 轻量中英文混合 Token 估算器（中文 ~1.5 字/tok，英文/代码 ~3.8 字符/tok） */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const rest = text.length - cjk;
  return Math.max(1, Math.ceil(cjk / 1.45 + rest / 3.8));
}

export function analyzeContextXRay(
  messages: XRayMessageInput[],
  opts?: { summaryTokens?: number; budgetTokens?: number; liveTokens?: number },
): ContextXRayReport {
  const buckets = {
    summary: Math.max(0, Math.round(opts?.summaryTokens || 0)),
    user: 0,
    assistant: 0,
    tools: 0,
    thinking: 0,
    media: 0,
  };

  const heavy: XRayHeavyItem[] = [];

  for (const m of messages) {
    let msgUser = 0;
    let msgAsst = 0;
    let msgTools = 0;
    let msgThink = 0;
    let msgMedia = 0;
    const toolNames: string[] = [];
    let preview = "";

    if (typeof m.content === "string") {
      const t = estimateTextTokens(m.content);
      if (m.role === "user") msgUser += t;
      else msgAsst += t;
      preview = m.content.trim().slice(0, 96);
    } else if (Array.isArray(m.content)) {
      for (const blk of m.content) {
        if (!blk || typeof blk !== "object") continue;
        if (blk.type === "text" && typeof blk.text === "string") {
          const t = estimateTextTokens(blk.text);
          if (m.role === "user") msgUser += t;
          else msgAsst += t;
          if (!preview && blk.text.trim()) preview = blk.text.trim().slice(0, 96);
        } else if (blk.type === "code" && typeof blk.code === "string") {
          const t = estimateTextTokens(blk.code);
          if (m.role === "user") msgUser += t;
          else msgAsst += t;
          if (!preview) preview = `[代码块] ${blk.code.trim().slice(0, 80)}`;
        } else if (blk.type === "thinking" && typeof blk.text === "string") {
          msgThink += estimateTextTokens(blk.text);
        } else if (blk.type === "tool_call") {
          const argsStr = blk.args ? JSON.stringify(blk.args) : "";
          const resStr = typeof blk.result === "string" ? blk.result : "";
          msgTools += estimateTextTokens(argsStr) + estimateTextTokens(resStr);
          if (typeof blk.tool === "string" && !toolNames.includes(blk.tool)) toolNames.push(blk.tool);
          if (!preview && blk.tool) preview = `工具 ${blk.tool} 返回 ${resStr.slice(0, 68)}`;
        } else if (blk.type === "image" || blk.type === "file") {
          // 单张视觉图按 ~765 token 估算，文件按路径与摘要估算
          msgMedia += blk.type === "image" ? 765 : Math.max(120, estimateTextTokens(String(blk.name || blk.path || "")));
          if (!preview) preview = blk.type === "image" ? "[图片附件]" : `[文件] ${blk.name || ""}`;
        }
      }
    }

    buckets.user += msgUser;
    buckets.assistant += msgAsst;
    buckets.tools += msgTools;
    buckets.thinking += msgThink;
    buckets.media += msgMedia;

    const msgTotal = msgUser + msgAsst + msgTools + msgThink + msgMedia;
    if (msgTotal >= 80) {
      let category: XRayHeavyItem["category"] = m.role === "user" ? "user" : "assistant";
      const maxPart = Math.max(msgTools, msgMedia, msgThink, msgAsst, msgUser);
      if (msgTools === maxPart && msgTools > 0) category = "tools";
      else if (msgMedia === maxPart && msgMedia > 0) category = "media";
      else if (msgThink === maxPart && msgThink > 0) category = "thinking";

      heavy.push({
        id: m.id,
        role: m.role,
        category,
        tokens: msgTotal,
        preview: preview || (toolNames.length ? `工具调用：${toolNames.join("、")}` : "长消息"),
        toolNames,
      });
    }
  }

  const estimatedSum =
    buckets.summary + buckets.user + buckets.assistant + buckets.tools + buckets.thinking + buckets.media;
  const totalTokens = Math.max(estimatedSum, Math.round(opts?.liveTokens || 0));
  const budgetTokens = Math.max(1000, Math.round(opts?.budgetTokens || 128_000));
  const denom = Math.max(1, estimatedSum);

  const rawSegments: Array<Omit<XRaySegment, "pct">> = [
    { key: "summary", label: "历史摘要", tokens: buckets.summary, color: "#64748b" },
    { key: "user", label: "用户指令", tokens: buckets.user, color: "#3b82f6" },
    { key: "assistant", label: "助手回复", tokens: buckets.assistant, color: "#10b981" },
    { key: "tools", label: "工具返回", tokens: buckets.tools, color: "#f59e0b" },
    { key: "thinking", label: "深度思考", tokens: buckets.thinking, color: "#8b5cf6" },
    { key: "media", label: "图片与附件", tokens: buckets.media, color: "#ec4899" },
  ];

  const segments: XRaySegment[] = rawSegments
    .filter((s) => s.tokens > 0)
    .map((s) => ({
      ...s,
      pct: Math.round((s.tokens / denom) * 100),
    }));

  heavy.sort((a, b) => b.tokens - a.tokens);

  return {
    totalTokens,
    budgetTokens,
    ratio: Math.min(1, totalTokens / budgetTokens),
    segments,
    heaviest: heavy.slice(0, 6),
    prunableToolTokens: buckets.tools,
  };
}
