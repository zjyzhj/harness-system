/**
 * Manus 风格 Context Offloading（文件系统即外部工作内存）
 * - 任何领域（网页抓取、长文档读取、财报/表格、命令日志、子 Bot 长回执）产生超大工具输出时，
 *   自动将完整原件落盘到当前任务的 offload 工作区，主上下文只保留关键头尾 + 文件指针，
 *   从根源消灭上下文腐烂（Context Rot）、截断丢尾与 KV-Cache 浪费。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface OffloadOptions {
  workspaceRoot?: string;
  sessionId?: string;
  toolName: string;
  /** 超过该字符数触发外部落盘（默认 6500） */
  thresholdChars?: number;
  headChars?: number;
  tailChars?: number;
}

export interface OffloadResult {
  offloaded: boolean;
  text: string;
  filePath?: string;
  originalLength: number;
}

export function offloadLargeOutput(raw: string, opts: OffloadOptions): OffloadResult {
  const clean = raw.includes("\0") ? raw.replace(/\0/g, "") : raw;
  const threshold = opts.thresholdChars ?? 6500;
  if (clean.length <= threshold || !opts.workspaceRoot) {
    return { offloaded: false, text: clean, originalLength: clean.length };
  }
  // 已经包含归档指针时避免重复二次落盘
  if (clean.includes("已自动归档：") || clean.includes("Context Offload：完整输出")) {
    return { offloaded: false, text: clean, originalLength: clean.length };
  }
  try {
    const safeSid = (opts.sessionId || "shared").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
    const safeTool = opts.toolName.replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_").slice(0, 32) || "output";
    const dir = join(opts.workspaceRoot, "offload", safeSid);
    mkdirSync(dir, { recursive: true });
    const filePath = join(dir, `${safeTool}-${Date.now().toString(36)}.txt`);
    writeFileSync(filePath, clean, "utf8");

    const headLen = opts.headChars ?? 3000;
    const tailLen = opts.tailChars ?? 1600;
    const omitted = Math.max(0, clean.length - headLen - tailLen);
    const head = clean.slice(0, headLen).trimEnd();
    const tail = clean.slice(-tailLen).trimStart();
    const summaryText =
      `${head}\n\n…（中间共省略 ${omitted} 字）…\n\n${tail}\n\n` +
      `[📦 Context Offload：完整输出（共 ${clean.length} 字）已无损落盘至 ${filePath}；需查中间细节请用 fs.read(path, startLine, endLine) 按行精准读取]`;
    return { offloaded: true, text: summaryText, filePath, originalLength: clean.length };
  } catch {
    return { offloaded: false, text: clean, originalLength: clean.length };
  }
}
