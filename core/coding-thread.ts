/**
 * 编码工作线：按 bot + 工程目录记住进度和各家 CLI 的会话号。
 * 不挂在某次聊天上。新会话不清。换 CLI 时旧会话号留着，切回去还能续。
 */
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type AgentResumePref = "auto" | "always" | "once";

export interface CodingThread {
  botId: string;
  cwd: string;
  /** 最近一次实质性任务，供聊天短摘要 */
  goal: string;
  /** CLI 输出尾部，不另开模型总结 */
  lastSummary: string;
  updatedAt: number;
  /** cli id → 我们记下的会话号。不用「最近一次」。 */
  sessions: Record<string, string>;
}

const STUB_MAX = 400;
const BRIEF_MAX = 4096;
const SUMMARY_MAX = 1500;

export class CodingThreadStore {
  private file: string;
  private threads: CodingThread[] = [];

  constructor(home: string) {
    this.file = join(home, "coding-threads.json");
    const raw = readJsonSafe<CodingThread[]>(this.file, []);
    this.threads = Array.isArray(raw) ? raw.filter((t) => t?.botId && t?.cwd) : [];
  }

  get(botId: string, cwd: string): CodingThread | undefined {
    return this.threads.find((t) => t.botId === botId && t.cwd === cwd);
  }

  save(thread: CodingThread): CodingThread {
    const next = { ...thread, sessions: { ...thread.sessions }, updatedAt: Date.now() };
    const i = this.threads.findIndex((t) => t.botId === next.botId && t.cwd === next.cwd);
    if (i >= 0) this.threads[i] = next;
    else this.threads.push(next);
    writeJsonAtomic(this.file, this.threads);
    return next;
  }
}

/** 聊天每轮易变上下文：只带短摘要，不进稳定系统提示 */
export function threadStub(thread: CodingThread | undefined): string {
  if (!thread || (!thread.goal && !thread.lastSummary)) return "";
  const body = [
    `【编码工作线】${thread.cwd}`,
    thread.goal ? `目标：${thread.goal}` : "",
    thread.lastSummary ? `上次：${thread.lastSummary}` : "",
  ].filter(Boolean).join("\n");
  return body.length <= STUB_MAX ? body : `${body.slice(0, STUB_MAX - 1)}…`;
}

/** 新开进程时塞进 CLI 提示；续会话时不要带，避免和 CLI 自己的历史重复 */
export function threadBrief(thread: CodingThread | undefined): string {
  if (!thread || (!thread.goal && !thread.lastSummary)) return "";
  const body = [
    thread.goal ? `目标：${thread.goal}` : "",
    thread.lastSummary ? `上次结果：${thread.lastSummary}` : "",
  ].filter(Boolean).join("\n");
  return body.length <= BRIEF_MAX ? body : `${body.slice(0, BRIEF_MAX - 1)}…`;
}

const FRESH_RE = /重新做|从头开始|从头来|另起|新开一条|不要续|别续/;

export function wantsFreshTask(task: string): boolean {
  return FRESH_RE.test(task);
}

/** 有会话号才可能续。once 强制新开；always 忽略「重新做」；auto 遇到重新做则新开。 */
export function shouldResume(opts: { pref?: AgentResumePref; task: string; sessionId?: string }): boolean {
  if (!opts.sessionId) return false;
  if (opts.pref === "once") return false;
  if (opts.pref === "always") return true;
  if (wantsFreshTask(opts.task)) return false;
  return true;
}

export function clipSummary(text: string): string {
  const t = text.trim();
  if (t.length <= SUMMARY_MAX) return t;
  return t.slice(-SUMMARY_MAX);
}

export function nextCodingThread(
  prev: CodingThread | undefined,
  patch: { botId: string; cwd: string; cli: string; task: string; summary: string; sessionId?: string; keepGoal?: boolean },
): CodingThread {
  const sessions = { ...(prev?.sessions ?? {}) };
  if (patch.sessionId) sessions[patch.cli] = patch.sessionId;
  const goal = patch.keepGoal && prev?.goal ? prev.goal : patch.task.trim().slice(0, 280);
  return {
    botId: patch.botId,
    cwd: patch.cwd,
    goal: goal || prev?.goal || "",
    lastSummary: clipSummary(patch.summary),
    updatedAt: Date.now(),
    sessions,
  };
}

const RESUME_MISSING_RE = /no conversation found|could not resume|chat not found|no such session|session .{0,80}not found|thread .{0,80}not found|resume failed|no saved session/i;

export interface ParsedAgentOutput {
  text: string;
  sessionId?: string;
  resumeMissing: boolean;
}

/** 从 text / json / jsonl（含夹杂普通启动提示行或警告行的混合流）里抽出给人看的正文和会话号 */
export function parseAgentOutput(raw: string, exitCode: number): ParsedAgentOutput {
  const resumeMissing = exitCode !== 0 && RESUME_MISSING_RE.test(raw);
  const trimmed = raw.trim();
  if (!trimmed) return { text: "", resumeMissing };

  // 先尝试整体作为单个多行 JSON 对象解析
  let chunks: string[] = [];
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      JSON.parse(trimmed);
      chunks = [trimmed];
    } catch {
      /* 说明是多行 JSONL 或混合输出，走逐行扫描 */
    }
  }
  const nonJsonLines: string[] = [];
  if (!chunks.length) {
    for (const rawLine of trimmed.split(/\r?\n/)) {
      const l = rawLine.trim();
      if (!l) continue;
      if (l.startsWith("{") && l.endsWith("}")) {
        chunks.push(l);
      } else {
        nonJsonLines.push(rawLine);
      }
    }
  }

  const ids: string[] = [];
  const texts: string[] = [];
  let parsedJsonCount = 0;
  for (const chunk of chunks) {
    try {
      const j = JSON.parse(chunk) as Record<string, unknown>;
      parsedJsonCount += 1;
      const nested = j.result && typeof j.result === "object" && !Array.isArray(j.result)
        ? (j.result as Record<string, unknown>)
        : undefined;
      const id =
        firstString(j, ["conversation_id", "conversationId", "session_id", "sessionId", "sessionID", "chatId", "chat_id", "thread_id", "threadId"]) ??
        (nested ? firstString(nested, ["conversation_id", "conversationId", "session_id", "sessionId", "sessionID"]) : undefined);
      if (id) ids.push(id);
      if (typeof j.result === "string" && j.result.trim()) texts.push(j.result.trim());
      if (typeof j.response === "string" && j.response.trim()) texts.push(j.response.trim());
      if (typeof nested?.response === "string" && nested.response.trim()) texts.push(nested.response.trim());
      // Claude stream-json assistant message blocks
      if (j.type === "assistant" && j.message && typeof j.message === "object") {
        const contentArr = (j.message as { content?: unknown }).content;
        if (Array.isArray(contentArr)) {
          for (const blk of contentArr) {
            if (blk && typeof blk === "object" && (blk as { type?: string }).type === "text" && typeof (blk as { text?: string }).text === "string") {
              const t = (blk as { text: string }).text.trim();
              if (t) texts.push(t);
            }
          }
        }
      }
      // OpenCode JSON lines: { type: "text", part: { text: "..." }, sessionID: "..." }
      const part = j.part as { text?: string } | undefined;
      if (j.type === "text" && typeof part?.text === "string" && part.text) texts.push(part.text);
      // Cline / generic JSON: { text: "..." } when type === "say" | "completion_result"
      if ((j.type === "say" || j.type === "completion_result") && typeof j.text === "string" && j.text) texts.push(j.text);
      const item = j.item as { type?: string; text?: string } | undefined;
      if (j.type === "item.completed" && item?.type === "agent_message" && typeof item.text === "string") texts.push(item.text);
    } catch {
      nonJsonLines.push(chunk);
    }
  }

  // 若成功提取出 JSON 结构化正文，去重相邻完全相同的段落（例如 stream-json 最终 result 与最后一条 assistant 重复）
  const dedupTexts: string[] = [];
  for (const t of texts) {
    if (dedupTexts.at(-1) !== t) dedupTexts.push(t);
  }
  const fallbackPlain = parsedJsonCount > 0 ? nonJsonLines.join("\n").trim() : trimmed;
  return {
    text: dedupTexts.length ? dedupTexts.join("\n") : fallbackPlain || "（已完成执行）",
    sessionId: ids.at(-1),
    resumeMissing,
  };
}

/** 将 CLI 实时流式输出（JSONL 事件或带 ANSI 控制码的终端日志）转译为用户易读的一句话实时动态 */
export function formatCliProgressTail(raw: string): string {
  const cleanAnsi = raw
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
    .trim();
  if (!cleanAnsi) return "";
  const lines = cleanAnsi.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    const line = lines[i]!;
    if (line.startsWith("{") && line.endsWith("}")) {
      try {
        const j = JSON.parse(line) as Record<string, unknown>;
        const item = (j.item && typeof j.item === "object" ? j.item : null) as Record<string, unknown> | null;
        if (item) {
          if (item.type === "command_execution" && typeof item.command === "string") {
            return `💻 执行命令：${item.command.replace(/\s+/g, " ").slice(0, 120)}`;
          }
          if (item.type === "file_change" || item.type === "patch_apply") {
            const changes = Array.isArray(item.changes) ? item.changes : [];
            const firstPath = changes[0] && typeof (changes[0] as any).path === "string" ? (changes[0] as any).path : "";
            return `📝 修改文件${firstPath ? `：${firstPath}` : `（${changes.length || 1} 处）`}`;
          }
          if ((item.type === "agent_message" || item.type === "reasoning") && typeof item.text === "string" && item.text.trim()) {
            return `💭 ${item.text.replace(/\s+/g, " ").trim().slice(0, 140)}`;
          }
        }
        // Cursor stream-json tool_call 事件（shellToolCall / editToolCall / writeToolCall / readToolCall 等）
        if (j.type === "tool_call" && j.tool_call && typeof j.tool_call === "object") {
          const tc = j.tool_call as Record<string, Record<string, unknown> | undefined>;
          const shellArgs = (tc.shellToolCall?.args ?? tc.runTerminalCmdToolCall?.args) as Record<string, unknown> | undefined;
          if (shellArgs && typeof shellArgs.command === "string") {
            return `💻 执行命令：${shellArgs.command.replace(/\s+/g, " ").slice(0, 120)}`;
          }
          const editArgs = (tc.editToolCall?.args ?? tc.writeToolCall?.args ?? tc.strReplaceToolCall?.args) as Record<string, unknown> | undefined;
          if (editArgs && typeof (editArgs.path ?? editArgs.file_path ?? editArgs.target_file) === "string") {
            return `📝 修改文件：${String(editArgs.path ?? editArgs.file_path ?? editArgs.target_file)}`;
          }
          const readArgs = (tc.readToolCall?.args ?? tc.grepToolCall?.args ?? tc.globToolCall?.args) as Record<string, unknown> | undefined;
          if (readArgs && typeof (readArgs.path ?? readArgs.pattern ?? readArgs.target_file) === "string") {
            return `📖 检索/读取：${String(readArgs.path ?? readArgs.pattern ?? readArgs.target_file).slice(0, 120)}`;
          }
          const firstKey = Object.keys(tc)[0];
          if (firstKey) return `🔧 调用工具：${firstKey.replace(/ToolCall$/i, "")}`;
        }
        // Agy stream-json step_update 事件
        if (j.event === "step_update" && j.step_update && typeof j.step_update === "object") {
          const su = j.step_update as Record<string, unknown>;
          const stepType = String(su.step_type || "");
          if (stepType && !["user_input", "agent_response", "thinking", "thought"].includes(stepType)) {
            return `🔧 Agy 执行步骤：${stepType}`;
          }
          const td = String(su.text_delta ?? su.response_delta ?? su.thinking_delta ?? "").replace(/\s+/g, " ").trim();
          if (td.length >= 6) return `💭 ${td.slice(0, 140)}`;
        }
        // Gemini / Qwen stream-json tool_use / message 事件
        if (j.type === "tool_use" && typeof j.tool_name === "string") {
          return `🔧 调用工具：${j.tool_name}`;
        }
        if (j.type === "message" && j.role === "assistant" && typeof j.content === "string" && j.content.trim().length >= 6) {
          return `💭 ${j.content.replace(/\s+/g, " ").trim().slice(0, 140)}`;
        }
        if (j.type === "thinking" && typeof j.text === "string" && j.text.trim().length >= 6) {
          return `🧠 ${j.text.replace(/\s+/g, " ").trim().slice(0, 120)}`;
        }
        if (typeof j.result === "string" && j.result.trim()) {
          return `✅ ${j.result.replace(/\s+/g, " ").trim().slice(0, 140)}`;
        }
        if (typeof j.response === "string" && j.response.trim()) {
          return `💭 ${j.response.replace(/\s+/g, " ").trim().slice(0, 140)}`;
        }
        if (j.type === "assistant" && j.message && typeof j.message === "object") {
          const contentArr = (j.message as { content?: unknown }).content;
          if (Array.isArray(contentArr)) {
            for (const blk of contentArr) {
              if (!blk || typeof blk !== "object") continue;
              const rec = blk as Record<string, unknown>;
              if (rec.type === "tool_use" && typeof rec.name === "string") {
                return `🔧 调用工具：${rec.name}`;
              }
              if (rec.type === "text" && typeof rec.text === "string" && rec.text.trim()) {
                return `💭 ${rec.text.replace(/\s+/g, " ").trim().slice(0, 140)}`;
              }
            }
          }
        }
        continue;
      } catch {
        /* 普通文本行 */
      }
    }
    return line.slice(-220);
  }
  return "";
}

function firstString(j: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = j[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}
