/**
 * 会话级结构化工程进度账本（Session Todo Ledger）
 *
 * 解决长周期多步开发任务在经历数十轮工具调用或上下文压缩（Compaction）后“忘步骤、漏验证”的通病：
 * - 支持 todo.write / todo.read 原生工具，并与前端顶部进度条（plan.update）双向打通
 * - 存在未完结步骤（pending / in_progress / failed）时自动注入 volatileContext，全部完成后自动静默零 Token 占用
 */

import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type TodoStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed";

export interface TodoStepItem {
  id: string;
  title: string;
  status: TodoStepStatus;
  note?: string;
  engine?: string;
}

export interface SessionTodoPlan {
  sessionId: string;
  botId: string;
  title?: string;
  steps: TodoStepItem[];
  updatedAt: number;
}

const VALID_STATUS = new Set<TodoStepStatus>(["pending", "in_progress", "done", "skipped", "failed"]);
const MAX_STORED_SESSIONS = 120;

export class SessionTodoLedger {
  private file?: string;
  private plans = new Map<string, SessionTodoPlan>();

  constructor(homeDir?: string) {
    if (homeDir) {
      this.file = join(homeDir, "session-todos.json");
      const saved = readJsonSafe<SessionTodoPlan[]>(this.file, []);
      if (Array.isArray(saved)) {
        for (const p of saved) {
          if (p?.sessionId && Array.isArray(p.steps)) {
            this.plans.set(p.sessionId, p);
          }
        }
      }
    }
  }

  private persist(): void {
    if (!this.file) return;
    const all = Array.from(this.plans.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STORED_SESSIONS);
    writeJsonAtomic(this.file, all);
  }

  upsert(
    sessionId: string,
    botId: string,
    input: {
      title?: string;
      steps: Array<{
        id?: string;
        title?: string;
        text?: string;
        status?: string;
        note?: string;
        engine?: string;
      }>;
    },
  ): SessionTodoPlan {
    const sid = sessionId.trim() || "default";
    const prev = this.plans.get(sid);
    const normalized: TodoStepItem[] = input.steps
      .map((raw, idx) => {
        const title = String(raw?.title ?? raw?.text ?? "").trim().slice(0, 180);
        if (!title) return null;
        const stRaw = String(raw?.status ?? "pending").trim() as TodoStepStatus;
        const status: TodoStepStatus = VALID_STATUS.has(stRaw) ? stRaw : "pending";
        const note = raw?.note ? String(raw.note).trim().slice(0, 200) : undefined;
        const engine = raw?.engine ? String(raw.engine).trim().slice(0, 48) : undefined;
        return {
          id: String(raw?.id ?? `step-${idx + 1}`).trim() || `step-${idx + 1}`,
          title,
          status,
          ...(note ? { note } : {}),
          ...(engine ? { engine } : {}),
        };
      })
      .filter((x): x is TodoStepItem => Boolean(x))
      .slice(0, 16);

    const plan: SessionTodoPlan = {
      sessionId: sid,
      botId,
      title: input.title?.trim().slice(0, 80) || prev?.title,
      steps: normalized,
      updatedAt: Date.now(),
    };
    this.plans.set(sid, plan);
    this.persist();
    return plan;
  }

  get(sessionId?: string): SessionTodoPlan | null {
    if (!sessionId) return null;
    return this.plans.get(sessionId.trim()) ?? null;
  }

  clear(sessionId: string): void {
    if (this.plans.delete(sessionId.trim())) {
      this.persist();
    }
  }

  hasActiveSteps(sessionId?: string): boolean {
    const plan = this.get(sessionId);
    if (!plan || !plan.steps.length) return false;
    return plan.steps.some((s) => s.status === "pending" || s.status === "in_progress" || s.status === "failed");
  }

  /** 注入每轮易变上下文：仅在存在未完成项时注入，全部 done/skipped 后自动隐身不烧 Token */
  formatForPrompt(sessionId?: string): string {
    if (!this.hasActiveSteps(sessionId)) return "";
    const plan = this.get(sessionId)!;
    const doneCount = plan.steps.filter((s) => s.status === "done" || s.status === "skipped").length;
    const iconOf = (st: TodoStepStatus) =>
      st === "done" ? "[✓]" : st === "in_progress" ? "[▶]" : st === "failed" ? "[✗]" : st === "skipped" ? "[-]" : "[ ]";
    const lines = plan.steps.map(
      (s, i) =>
        `  ${i + 1}. ${iconOf(s.status)} ${s.title}${s.engine ? ` (${s.engine})` : ""}${s.note ? ` — ${s.note}` : ""}`,
    );
    return (
      `【当前会话结构化进度账本${plan.title ? ` · ${plan.title}` : ""}（已完成 ${doneCount}/${plan.steps.length}，完成每步后用 todo.write 核销，严禁漏掉最终验证步骤）】\n` +
      lines.join("\n")
    );
  }

  formatSummaryOutput(plan: SessionTodoPlan): string {
    const done = plan.steps.filter((s) => s.status === "done").length;
    const active = plan.steps.filter((s) => s.status === "in_progress").length;
    const failed = plan.steps.filter((s) => s.status === "failed").length;
    const iconOf = (st: TodoStepStatus) =>
      st === "done" ? "✅" : st === "in_progress" ? "⏳" : st === "failed" ? "❌" : st === "skipped" ? "⏭️" : "⬜";
    const body = plan.steps
      .map(
        (s, i) =>
          `${i + 1}. ${iconOf(s.status)} ${s.title}${s.engine ? ` [${s.engine}]` : ""}${s.note ? ` — ${s.note}` : ""}`,
      )
      .join("\n");
    return (
      `📋 任务账本${plan.title ? `「${plan.title}」` : ""}已更新（完成 ${done}/${plan.steps.length}` +
      `${active ? ` · 进行中 ${active}` : ""}${failed ? ` · 失败 ${failed}` : ""}）\n${body}`
    );
  }
}
