/**
 * 影子演练模式（Dry-Run）真实暂存与预览引擎：
 * - 在 dryRunMode 下拦截写入/删除/Shell/CLI 操作时，不直接修改磁盘
 * - 对 fs.write / fs.edit 在内存中计算目标内容并生成标准 Unified Diff 预览
 * - 支持用户在界面中审阅 Diff/命令后「一键批准并真实执行」或「丢弃」
 */
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { computeLineDiff } from "./file-checkpoint";
import { summarizeToolCall } from "./runtime/native-schemas";

export type DryRunStatus = "pending" | "applied" | "rejected";

export interface DryRunItem {
  id: string;
  sessionId: string;
  botId: string;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  path?: string;
  previewDiff?: string;
  added?: number;
  removed?: number;
  status: DryRunStatus;
  createdAt: number;
  settledAt?: number;
  result?: string;
}

const MAX_STAGED = 120;

export class DryRunStage {
  private items: DryRunItem[] = [];

  stage(input: {
    sessionId: string;
    botId: string;
    tool: string;
    args: Record<string, unknown>;
  }): DryRunItem {
    const id = `dry_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const args = { ...(input.args ?? {}) };
    const rawPath = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
    const path = rawPath
      ? rawPath === "~"
        ? homedir()
        : rawPath.startsWith("~/")
          ? join(homedir(), rawPath.slice(2))
          : rawPath
      : undefined;
    let previewDiff: string | undefined;
    let added: number | undefined;
    let removed: number | undefined;

    if ((input.tool === "fs.write" || input.tool === "fs.edit") && path) {
      const before = existsSync(path) ? (() => {
        try { return readFileSync(path, "utf8"); } catch { return ""; }
      })() : "";
      let after = before;
      if (input.tool === "fs.write") {
        after = String(args.content ?? "");
      } else {
        const oldStr = args.old != null ? String(args.old) : args.old_string != null ? String(args.old_string) : undefined;
        const newStr = args.new != null ? String(args.new) : args.new_string != null ? String(args.new_string) : undefined;
        if (oldStr !== undefined && newStr !== undefined) {
          const replaceAll = Boolean(args.replaceAll ?? args.replace_all);
          after = replaceAll ? before.split(oldStr).join(newStr) : before.replace(oldStr, newStr);
        } else if (args.content != null) {
          after = String(args.content);
        }
      }
      const d = computeLineDiff(before, after, 120, 3);
      previewDiff = d.lines.join("\n");
      added = d.added;
      removed = d.removed;
    } else if (input.tool === "fs.delete" && path) {
      previewDiff = `--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n- [将删除路径：${path}${args.recursive ? " (递归目录)" : ""}]`;
    } else if (input.tool === "bash.run") {
      previewDiff = `$ ${String(args.command ?? "")}`;
    } else if (input.tool === "cli.agent") {
      previewDiff = `[Coding CLI ${String(args.cli ?? "auto")}] cwd=${String(args.cwd ?? "(默认)")}\n${String(args.task ?? "")}`;
    }

    const item: DryRunItem = {
      id,
      sessionId: input.sessionId,
      botId: input.botId,
      tool: input.tool,
      args,
      summary: summarizeToolCall(input.tool, args) || input.tool,
      path,
      previewDiff,
      added,
      removed,
      status: "pending",
      createdAt: Date.now(),
    };
    this.items.unshift(item);
    if (this.items.length > MAX_STAGED) this.items.length = MAX_STAGED;
    return item;
  }

  list(sessionId?: string): DryRunItem[] {
    if (!sessionId) return [...this.items];
    return this.items.filter((i) => i.sessionId === sessionId);
  }

  get(id: string): DryRunItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  reject(id: string): DryRunItem | null {
    const item = this.items.find((i) => i.id === id);
    if (!item || item.status !== "pending") return null;
    item.status = "rejected";
    item.settledAt = Date.now();
    return item;
  }

  markApplied(id: string, result: string): DryRunItem | null {
    const item = this.items.find((i) => i.id === id);
    if (!item) return null;
    item.status = "applied";
    item.settledAt = Date.now();
    item.result = result.slice(0, 1000);
    return item;
  }

  clear(sessionId?: string): void {
    if (!sessionId) {
      this.items = [];
      return;
    }
    this.items = this.items.filter((i) => i.sessionId !== sessionId);
  }
}
