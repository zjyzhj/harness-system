/**
 * Wave 4：返工自进化闭环（Correction → Rule）+ 脱敏时间胶囊导出（Time-Capsule Export）
 */
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";
import type { DlpGuard } from "./dlp-guard";

export interface CorrectionSignal {
  id: string;
  botId: string;
  kind: "diff_rework" | "undo" | "steer";
  note: string;
  path?: string;
  createdAt: number;
}

export interface RuleCandidate {
  id: string;
  botId: string;
  rule: string;
  sourceKind: CorrectionSignal["kind"];
  status: "pending" | "promoted" | "dismissed";
  createdAt: number;
}

interface EvolveStoreFile {
  signals: CorrectionSignal[];
  candidates: RuleCandidate[];
}

export class SelfEvolveLoop {
  private file: string;

  constructor(homeDir: string) {
    this.file = join(homeDir, "self-evolve.json");
  }

  private read(): EvolveStoreFile {
    return readJsonSafe<EvolveStoreFile>(this.file, { signals: [], candidates: [] });
  }

  private write(data: EvolveStoreFile): void {
    writeJsonAtomic(this.file, {
      signals: data.signals.slice(-120),
      candidates: data.candidates.slice(-60),
    });
  }

  /** 记录一次人工修正信号，并自动提炼可沉淀的候选行为规范 */
  recordCorrection(input: {
    botId: string;
    kind: CorrectionSignal["kind"];
    note: string;
    path?: string;
  }): RuleCandidate | null {
    const clean = input.note.trim().replace(/\s+/g, " ");
    if (!clean || clean.length < 4) return null;
    const data = this.read();
    const now = Date.now();
    data.signals.push({
      id: `sig_${now.toString(36)}_${randomUUID().slice(0, 5)}`,
      botId: input.botId,
      kind: input.kind,
      note: clean.slice(0, 300),
      path: input.path,
      createdAt: now,
    });

    const distilled =
      input.kind === "diff_rework"
        ? `修改代码时务必遵守：${clean.slice(0, 140)}${input.path ? `（参考 ${input.path.split("/").pop()}）` : ""}`
        : input.kind === "steer"
        ? `执行任务时注意用户偏好：${clean.slice(0, 140)}`
        : `避免重复触发回滚操作：${clean.slice(0, 140)}`;

    const duplicate = data.candidates.find(
      (c) => c.botId === input.botId && c.status === "pending" && c.rule === distilled,
    );
    if (duplicate) {
      this.write(data);
      return duplicate;
    }

    const cand: RuleCandidate = {
      id: `rule_${now.toString(36)}_${randomUUID().slice(0, 5)}`,
      botId: input.botId,
      rule: distilled,
      sourceKind: input.kind,
      status: "pending",
      createdAt: now,
    };
    data.candidates.push(cand);
    this.write(data);
    return cand;
  }

  listPending(botId?: string): RuleCandidate[] {
    return this.read()
      .candidates.filter((c) => c.status === "pending" && (!botId || c.botId === botId))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  setStatus(id: string, status: "promoted" | "dismissed"): RuleCandidate | null {
    const data = this.read();
    const cand = data.candidates.find((c) => c.id === id);
    if (!cand) return null;
    cand.status = status;
    this.write(data);
    return cand;
  }
}

/** 构造脱敏后的运行时间胶囊（Time-Capsule .harness-trace.json） */
export function buildTimeCapsuleTrace(input: {
  sessionId: string;
  title: string;
  botName?: string;
  messages: unknown[];
  checkpoints: unknown[];
  inspectorEvents: unknown[];
  usage?: unknown;
  dlp: DlpGuard;
}): {
  schema: "harness-trace/v1";
  exportedAt: string;
  redactedSecretsCount: number;
  sessionId: string;
  title: string;
  botName?: string;
  messages: unknown[];
  checkpoints: unknown[];
  inspectorEvents: unknown[];
  usage?: unknown;
} {
  const scrubbed = input.dlp.scrubObject({
    title: input.title,
    messages: input.messages,
    checkpoints: input.checkpoints,
    inspectorEvents: input.inspectorEvents,
    usage: input.usage,
  });

  return {
    schema: "harness-trace/v1",
    exportedAt: new Date().toISOString(),
    redactedSecretsCount: scrubbed.redactedCount,
    sessionId: input.sessionId,
    title: scrubbed.value.title,
    botName: input.botName,
    messages: scrubbed.value.messages,
    checkpoints: scrubbed.value.checkpoints,
    inspectorEvents: scrubbed.value.inspectorEvents,
    usage: scrubbed.value.usage,
  };
}
