/**
 * Wave 2：确定性断点续跑日志（Durable Run Journal）
 * - 记录每个活跃对话/看板派工/例行任务的执行步进与进程 PID
 * - App 崩溃、断电或重启后自动识别未完成任务，支持一键从断点继续执行
 */
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type JournalRunKind = "chat" | "issue" | "routine";
export type JournalRunStatus = "running" | "completed" | "failed" | "cancelled" | "interrupted";

export interface JournalStep {
  at: number;
  phase: string;
  tool?: string;
  callId?: string;
  status?: string;
  summary?: string;
}

export interface DurableRunRecord {
  runId: string;
  pid: number;
  kind: JournalRunKind;
  botId: string;
  sessionId: string;
  issueId?: string;
  prompt: string;
  status: JournalRunStatus;
  startedAt: number;
  updatedAt: number;
  steps: JournalStep[];
  error?: string;
}

interface JournalFile {
  runs: DurableRunRecord[];
}

const MAX_RECORDS = 80;

export class DurableRunJournal {
  private file: string;
  private pid: number;

  constructor(homeDir: string, pid = process.pid) {
    this.file = join(homeDir, "run-journal.json");
    this.pid = pid;
    this.markStaleRunsInterrupted();
  }

  private read(): JournalFile {
    return readJsonSafe<JournalFile>(this.file, { runs: [] });
  }

  private write(data: JournalFile): void {
    const trimmed = data.runs.slice(-MAX_RECORDS);
    writeJsonAtomic(this.file, { runs: trimmed });
  }

  /** 启动时把历史非当前 PID 的 running 记录标为 interrupted（可断点续跑） */
  markStaleRunsInterrupted(): number {
    const data = this.read();
    let count = 0;
    for (const r of data.runs) {
      if (r.status === "running" && r.pid !== this.pid) {
        r.status = "interrupted";
        r.updatedAt = Date.now();
        count++;
      }
    }
    if (count > 0) this.write(data);
    return count;
  }

  startRun(input: {
    kind: JournalRunKind;
    botId: string;
    sessionId: string;
    issueId?: string;
    prompt: string;
  }): DurableRunRecord {
    const data = this.read();
    const now = Date.now();
    const rec: DurableRunRecord = {
      runId: `run_${now.toString(36)}_${randomUUID().slice(0, 6)}`,
      pid: this.pid,
      kind: input.kind,
      botId: input.botId,
      sessionId: input.sessionId,
      issueId: input.issueId,
      prompt: input.prompt.slice(0, 1200),
      status: "running",
      startedAt: now,
      updatedAt: now,
      steps: [{ at: now, phase: "started" }],
    };
    data.runs.push(rec);
    this.write(data);
    return rec;
  }

  recordStep(runId: string, step: Omit<JournalStep, "at">): void {
    const data = this.read();
    const rec = data.runs.find((r) => r.runId === runId);
    if (!rec) return;
    const now = Date.now();
    const cleanSummary = step.summary ? step.summary.replace(/\s+/g, " ").trim().slice(0, 120) : undefined;
    const prev = rec.steps[rec.steps.length - 1];
    // 同一工具 callId 在 running 进度刷新时绝不重复刷盘洗空 40 步历史缓冲；状态迁移（running→ok/error）时原地更新
    if (step.callId && prev?.callId === step.callId) {
      if (prev.status === step.status) return;
      prev.status = step.status;
      if (cleanSummary) prev.summary = cleanSummary;
      prev.at = now;
      rec.updatedAt = now;
      this.write(data);
      return;
    }
    // 同 callId 历史条目存在（乱序并行完成）时就地更新状态而非重复追加
    if (step.callId) {
      const existing = rec.steps.find((s) => s.callId === step.callId);
      if (existing) {
        if (existing.status === step.status) return;
        existing.status = step.status;
        if (cleanSummary) existing.summary = cleanSummary;
        existing.at = now;
        rec.updatedAt = now;
        this.write(data);
        return;
      }
    }
    rec.steps.push({ at: now, ...step, ...(cleanSummary ? { summary: cleanSummary } : {}) });
    if (rec.steps.length > 40) rec.steps = rec.steps.slice(-40);
    rec.updatedAt = now;
    this.write(data);
  }

  finishRun(runId: string, status: "completed" | "failed" | "cancelled", error?: string): void {
    const data = this.read();
    const rec = data.runs.find((r) => r.runId === runId);
    if (!rec) return;
    rec.status = status;
    rec.error = error;
    rec.updatedAt = Date.now();
    this.write(data);
  }

  listInterrupted(): DurableRunRecord[] {
    return this.read()
      .runs.filter((r) => r.status === "interrupted")
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  dismiss(runId: string): boolean {
    const data = this.read();
    const rec = data.runs.find((r) => r.runId === runId);
    if (!rec) return false;
    rec.status = "cancelled";
    rec.updatedAt = Date.now();
    this.write(data);
    return true;
  }

  buildResumePrompt(rec: DurableRunRecord): string {
    const doneTools = rec.steps
      .filter((s) => s.tool)
      .map((s) => `${s.tool}${s.summary ? `（${s.summary.slice(0, 40)}）` : ""}`)
      .slice(-8);
    return [
      `【断点续跑恢复 · ${rec.runId}】上一轮执行因软件重启或中断停在第 ${rec.steps.length} 步，请勿重复已完成的工作，检查现状后直接从断点继续完成。`,
      `原始任务：${rec.prompt}`,
      doneTools.length ? `中断前已执行步骤：${doneTools.join(" → ")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
}
