/**
 * 全局异步人工拍板收件箱（Universal DecisionInboxStore）
 * - 支持一等公民工具 `human.decision`：Bot 遇到高危边界、A/B/C 业务口径或越界审批时不再仅吐纯文本干等，
 *   而是落盘结构化决策卡并触发非阻塞 DAG 绕行。
 * - 用户在聊天卡或全局拍板箱一键点选后，立即回调解除挂起并唤醒 Autopilot 断点续跑。
 */
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export interface DecisionOption {
  id: string;
  label: string;
  impact?: string;
}

export interface HumanDecisionItem {
  id: string;
  missionId?: string;
  sessionId: string;
  botId: string;
  botName: string;
  deliverableId?: string;
  title: string;
  context: string;
  options: DecisionOption[];
  blocking: boolean;
  status: "pending" | "resolved" | "dismissed";
  chosenOptionId?: string;
  chosenLabel?: string;
  note?: string;
  createdAt: number;
  resolvedAt?: number;
}

export class DecisionInboxStore {
  private filePath: string;
  private items: HumanDecisionItem[] = [];
  private listeners: Array<(item: HumanDecisionItem) => void> = [];

  constructor(homeDir: string) {
    this.filePath = join(homeDir, "decision-inbox.json");
    this.items = readJsonSafe<HumanDecisionItem[]>(this.filePath, []);
  }

  private persist(): void {
    // 最多保留最近 120 条决策记录
    if (this.items.length > 120) {
      const pending = this.items.filter((x) => x.status === "pending");
      const done = this.items.filter((x) => x.status !== "pending").slice(-Math.max(40, 120 - pending.length));
      this.items = [...done, ...pending].sort((a, b) => a.createdAt - b.createdAt);
    }
    writeJsonAtomic(this.filePath, this.items);
  }

  onResolved(cb: (item: HumanDecisionItem) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((x) => x !== cb);
    };
  }

  create(input: {
    missionId?: string;
    sessionId: string;
    botId: string;
    botName: string;
    deliverableId?: string;
    title: string;
    context: string;
    options: DecisionOption[];
    blocking?: boolean;
  }): HumanDecisionItem {
    const cleanOpts: DecisionOption[] = (input.options ?? [])
      .map((o, idx) => ({
        id: String(o?.id || String.fromCharCode(65 + idx)).trim(),
        label: String(o?.label || "").trim(),
        ...(o?.impact ? { impact: String(o.impact).trim().slice(0, 160) } : {}),
      }))
      .filter((o) => o.label.length > 0)
      .slice(0, 6);

    const item: HumanDecisionItem = {
      id: `dec_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
      ...(input.missionId ? { missionId: input.missionId } : {}),
      sessionId: input.sessionId,
      botId: input.botId,
      botName: input.botName,
      ...(input.deliverableId ? { deliverableId: input.deliverableId } : {}),
      title: String(input.title || "待确认决策").trim().slice(0, 120),
      context: String(input.context || "").trim().slice(0, 1200),
      options: cleanOpts.length
        ? cleanOpts
        : [
            { id: "approve", label: "批准并继续执行" },
            { id: "reject", label: "拒绝并调整方案" },
          ],
      blocking: input.blocking !== false,
      status: "pending",
      createdAt: Date.now(),
    };
    this.items.push(item);
    this.persist();
    return item;
  }

  get(id: string): HumanDecisionItem | null {
    return this.items.find((x) => x.id === id) ?? null;
  }

  list(opts?: { status?: HumanDecisionItem["status"]; sessionId?: string; missionId?: string }): HumanDecisionItem[] {
    return this.items
      .filter((x) => {
        if (opts?.status && x.status !== opts.status) return false;
        if (opts?.sessionId && x.sessionId !== opts.sessionId) return false;
        if (opts?.missionId && x.missionId !== opts.missionId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  resolve(id: string, chosenOptionId: string, note?: string): HumanDecisionItem | null {
    const item = this.items.find((x) => x.id === id);
    if (!item || item.status !== "pending") return item ?? null;
    const hitOpt = item.options.find((o) => o.id.toLowerCase() === chosenOptionId.trim().toLowerCase());
    item.status = "resolved";
    item.chosenOptionId = hitOpt?.id ?? chosenOptionId.trim();
    item.chosenLabel = hitOpt?.label ?? chosenOptionId.trim();
    if (note?.trim()) item.note = note.trim().slice(0, 400);
    item.resolvedAt = Date.now();
    this.persist();
    for (const cb of this.listeners) {
      try {
        cb(item);
      } catch { /* ignore */ }
    }
    return item;
  }

  dismiss(id: string): boolean {
    const item = this.items.find((x) => x.id === id);
    if (!item) return false;
    item.status = "dismissed";
    item.resolvedAt = Date.now();
    this.persist();
    return true;
  }
}
