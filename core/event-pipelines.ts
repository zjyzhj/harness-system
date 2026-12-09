/**
 * 事件驱动多智能体自动化流水线引擎（Event-Driven Multi-Agent Pipelines）
 * 支持触发器：
 * - folder_watch：监听本地文件夹变动（丢进合同/设计稿/代码自动触发）
 * - git_change：监听 Git 仓库新提交（自动触发 Code Review 流水线）
 * - webhook_inbound：生成唯一入站能力链接（对接 GitHub Actions / n8n / Zapier / 告警）
 * - manual：手动一键 / ⌘K 触发
 * 每个流水线由多步智能体节点串联，支持 {{trigger.payload}} / {{trigger.file}} / {{prev.output}} 变量插值，
 * 并在执行完毕后自动回推到指定消息渠道（飞书/钉钉/企微/Slack/Telegram/Discord）。
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type PipelineTriggerKind = "folder_watch" | "git_change" | "webhook_inbound" | "manual";

export interface PipelineTriggerConfig {
  kind: PipelineTriggerKind;
  /** folder_watch / git_change 监听路径 */
  watchPath?: string;
  /** 文件扩展名过滤（如 ".pdf,.md,.ts"），留空不限制 */
  extensions?: string;
  /** webhook_inbound 专属触发令牌 */
  webhookToken?: string;
  /** 防抖毫秒数（默认 2500ms） */
  debounceMs?: number;
}

export interface PipelineStepConfig {
  id: string;
  title: string;
  botId: string;
  promptTemplate: string;
}

export interface EventPipelineConfig {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  trigger: PipelineTriggerConfig;
  steps: PipelineStepConfig[];
  /** 执行完毕后自动推送结果的外部渠道 ID（可选） */
  notifyChannelId?: string;
  /** 执行完毕后自动将产出沉淀为任务看板单（可选） */
  createIssueOnFinish?: boolean;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
  lastStatus?: "ok" | "error" | "running";
  runCount: number;
}

export interface PipelineStepRun {
  stepId: string;
  title: string;
  botId: string;
  status: "ok" | "error";
  outputPreview: string;
  durationMs: number;
  error?: string;
}

export interface PipelineRunRecord {
  id: string;
  pipelineId: string;
  pipelineName: string;
  triggerKind: PipelineTriggerKind;
  triggerSummary: string;
  startedAt: number;
  finishedAt: number;
  status: "ok" | "error";
  steps: PipelineStepRun[];
  notifiedChannel?: boolean;
  error?: string;
}

export interface PipelineBlueprint {
  id: string;
  name: string;
  description: string;
  badge: string;
  trigger: Omit<PipelineTriggerConfig, "webhookToken">;
  steps: Array<{ title: string; roleHint: string; promptTemplate: string }>;
}

export const PIPELINE_BLUEPRINTS: PipelineBlueprint[] = [
  {
    id: "bp-git-review",
    name: "Git 提交自动代码审查流水线",
    description: "监听仓库新提交，先由代码执行手生成 Diff 摘要，再由审阅员检查安全隐患并推送结论",
    badge: "研发闭环",
    trigger: { kind: "git_change", watchPath: "", debounceMs: 4000 },
    steps: [
      {
        title: "提取最新提交变更",
        roleHint: "代码",
        promptTemplate: "检测到仓库 {{trigger.path}} 有新变动（{{trigger.payload}}）。请检查最近一次 git commit diff，列出关键改动文件与逻辑摘要。",
      },
      {
        title: "安全与质量深度审阅",
        roleHint: "审阅",
        promptTemplate: "基于以下提交变更摘要，从边界条件、安全漏洞与性能角度给出审查报告与行动建议：\n\n{{prev.output}}",
      },
    ],
  },
  {
    id: "bp-folder-ingest",
    name: "文件夹新文件自动解析入库",
    description: "丢入新文档/需求稿/发票到指定文件夹后，自动读取提炼要点并拆解成可执行任务",
    badge: "文档自动化",
    trigger: { kind: "folder_watch", watchPath: "~/Downloads", extensions: ".md,.txt,.pdf,.json,.csv", debounceMs: 3000 },
    steps: [
      {
        title: "解析新文件要点",
        roleHint: "架构",
        promptTemplate: "目录 {{trigger.path}} 新增或更新了文件：{{trigger.file}}。\n请读取并提炼核心要点、关键指标与风险项。",
      },
      {
        title: "输出行动清单",
        roleHint: "通用",
        promptTemplate: "请根据以下文件解析结果，整理 3-5 条优先级清晰的待办行动清单（可直接同步到看板或团队群）：\n\n{{prev.output}}",
      },
    ],
  },
  {
    id: "bp-webhook-triage",
    name: "外部 Webhook 告警自动分诊修复",
    description: "接收来自 GitHub Actions / Sentry / n8n / 监控系统的入站 Webhook，自动诊断根因并输出修复方案",
    badge: "运维响应",
    trigger: { kind: "webhook_inbound" },
    steps: [
      {
        title: "告警根因分诊",
        roleHint: "架构",
        promptTemplate: "收到外部系统 Webhook 事件：\n{{trigger.payload}}\n\n请判断影响范围、紧急等级与最可能的根因。",
      },
      {
        title: "生成修复补丁建议",
        roleHint: "代码",
        promptTemplate: "针对以下诊断结论，给出具体的代码修复思路、验证命令与回滚预案：\n\n{{prev.output}}",
      },
    ],
  },
  {
    id: "bp-daily-brief",
    name: "全队项目进展一键巡检简报",
    description: "手动或定时一键拉齐全队任务看板与近期进度，汇总成高管级简报并推送飞书/钉钉群",
    badge: "协同简报",
    trigger: { kind: "manual" },
    steps: [
      {
        title: "汇总任务与阻塞项",
        roleHint: "架构",
        promptTemplate: "请盘点当前任务看板状态与最近推进成果，输出一份精炼的「进展 / 阻塞 / 下一步」结构化简报（触发上下文：{{trigger.payload}}）。",
      },
    ],
  },
];

export function renderPipelineTemplate(
  template: string,
  vars: {
    payload?: string;
    file?: string;
    path?: string;
    prevOutput?: string;
    stepOutputs?: string[];
  },
): string {
  return String(template || "")
    .replace(/\{\{\s*trigger\.payload\s*\}\}/g, vars.payload ?? "")
    .replace(/\{\{\s*trigger\.file\s*\}\}/g, vars.file ?? "")
    .replace(/\{\{\s*trigger\.path\s*\}\}/g, vars.path ?? "")
    .replace(/\{\{\s*prev\.output\s*\}\}/g, vars.prevOutput ?? "")
    .replace(/\{\{\s*steps\.(\d+)\.output\s*\}\}/g, (_m, idx) => vars.stepOutputs?.[Number(idx)] ?? "");
}

export interface PipelineRunnerCallbacks {
  runStep: (input: {
    pipelineId: string;
    pipelineName: string;
    step: PipelineStepConfig;
    prompt: string;
  }) => Promise<string>;
  notifyChannel?: (channelId: string, text: string) => Promise<boolean>;
  createIssue?: (input: { title: string; description: string; assigneeBotId?: string }) => Promise<void>;
  onChange?: () => void;
}

export class EventPipelineManager {
  private file: string;
  private runsFile: string;
  private items: EventPipelineConfig[] = [];
  private runs: PipelineRunRecord[] = [];
  private watchers = new Map<string, FSWatcher>();
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(homeDir: string, private callbacks: PipelineRunnerCallbacks) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "event-pipelines.json");
    this.runsFile = join(homeDir, "event-pipeline-runs.json");
    this.items = existsSync(this.file) ? readJsonSafe<EventPipelineConfig[]>(this.file, []) : [];
    this.runs = existsSync(this.runsFile) ? readJsonSafe<PipelineRunRecord[]>(this.runsFile, []) : [];
    if (!Array.isArray(this.items)) this.items = [];
    if (!Array.isArray(this.runs)) this.runs = [];
  }

  private persist(): void {
    writeJsonAtomic(this.file, this.items, { mode: 0o600 });
  }

  private persistRuns(): void {
    writeJsonAtomic(this.runsFile, this.runs.slice(0, 80), { mode: 0o600 });
  }

  list(): EventPipelineConfig[] {
    return [...this.items].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  listRuns(pipelineId?: string, limit = 30): PipelineRunRecord[] {
    const filtered = pipelineId ? this.runs.filter((r) => r.pipelineId === pipelineId) : this.runs;
    return filtered.slice(0, Math.max(1, limit));
  }

  getByWebhookToken(token: string): EventPipelineConfig | undefined {
    const t = String(token || "").trim();
    if (!t) return undefined;
    return this.items.find((p) => p.enabled && p.trigger.kind === "webhook_inbound" && p.trigger.webhookToken === t);
  }

  upsert(input: {
    id?: string;
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: PipelineTriggerConfig;
    steps: PipelineStepConfig[];
    notifyChannelId?: string;
    createIssueOnFinish?: boolean;
  }): EventPipelineConfig {
    const now = Date.now();
    const existing = input.id ? this.items.find((x) => x.id === input.id) : undefined;
    const cleanSteps = (input.steps || [])
      .filter((s) => s && s.promptTemplate?.trim())
      .map((s, idx) => ({
        id: s.id || `st_${randomUUID().slice(0, 6)}`,
        title: s.title?.trim() || `步骤 ${idx + 1}`,
        botId: s.botId || "",
        promptTemplate: s.promptTemplate.trim(),
      }));
    if (cleanSteps.length === 0) throw new Error("至少需要配置 1 个执行步骤");

    const trigger: PipelineTriggerConfig = {
      ...input.trigger,
      watchPath: input.trigger.watchPath?.trim() || undefined,
      extensions: input.trigger.extensions?.trim() || undefined,
      debounceMs: Math.max(500, Number(input.trigger.debounceMs) || 2500),
      webhookToken:
        input.trigger.kind === "webhook_inbound"
          ? input.trigger.webhookToken || existing?.trigger.webhookToken || `pl_${randomBytes(12).toString("hex")}`
          : undefined,
    };

    if (existing) {
      existing.name = input.name.trim() || existing.name;
      existing.description = input.description?.trim() || undefined;
      existing.enabled = input.enabled ?? existing.enabled;
      existing.trigger = trigger;
      existing.steps = cleanSteps;
      existing.notifyChannelId = input.notifyChannelId?.trim() || undefined;
      existing.createIssueOnFinish = !!input.createIssueOnFinish;
      existing.updatedAt = now;
      this.persist();
      this.syncWatcher(existing);
      this.callbacks.onChange?.();
      return existing;
    }

    const created: EventPipelineConfig = {
      id: `pipe_${randomUUID().slice(0, 8)}`,
      name: input.name.trim() || "未命名流水线",
      description: input.description?.trim() || undefined,
      enabled: input.enabled ?? true,
      trigger,
      steps: cleanSteps,
      notifyChannelId: input.notifyChannelId?.trim() || undefined,
      createIssueOnFinish: !!input.createIssueOnFinish,
      createdAt: now,
      updatedAt: now,
      runCount: 0,
    };
    this.items.push(created);
    this.persist();
    this.syncWatcher(created);
    this.callbacks.onChange?.();
    return created;
  }

  setEnabled(id: string, enabled: boolean): EventPipelineConfig | null {
    const p = this.items.find((x) => x.id === id);
    if (!p) return null;
    p.enabled = enabled;
    p.updatedAt = Date.now();
    this.persist();
    this.syncWatcher(p);
    this.callbacks.onChange?.();
    return p;
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this.stopWatcher(id);
    this.items.splice(idx, 1);
    this.persist();
    this.callbacks.onChange?.();
    return true;
  }

  startAll(): void {
    for (const p of this.items) this.syncWatcher(p);
  }

  stopAll(): void {
    for (const id of [...this.watchers.keys()]) this.stopWatcher(id);
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
    this.debounceTimers.clear();
  }

  private stopWatcher(id: string): void {
    const w = this.watchers.get(id);
    if (w) {
      try { w.close(); } catch { /* ignore */ }
      this.watchers.delete(id);
    }
    const t = this.debounceTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.debounceTimers.delete(id);
    }
  }

  private syncWatcher(p: EventPipelineConfig): void {
    this.stopWatcher(p.id);
    if (!p.enabled) return;
    if (p.trigger.kind !== "folder_watch" && p.trigger.kind !== "git_change") return;

    const rawPath = (p.trigger.watchPath || "").replace(/^~(?=\/|$)/, process.env.HOME || "");
    if (!rawPath) return;

    let gitDir = join(rawPath, ".git");
    if (p.trigger.kind === "git_change" && existsSync(gitDir)) {
      try {
        const rawDotGit = readFileSync(gitDir, "utf8").trim();
        const m = rawDotGit.match(/^gitdir:\s*(.+)$/i);
        if (m?.[1]) gitDir = m[1].startsWith("/") ? m[1].trim() : join(rawPath, m[1].trim());
      } catch { /* normal .git directory */ }
    }
    const gitHeadLog = join(gitDir, "logs", "HEAD");
    const gitRefsDir = join(gitDir, "refs", "heads");
    const targetPath =
      p.trigger.kind === "git_change"
        ? existsSync(gitHeadLog)
          ? gitHeadLog
          : existsSync(gitRefsDir)
            ? gitRefsDir
            : gitDir
        : rawPath;
    if (!existsSync(targetPath)) return;

    const allowedExts = (p.trigger.extensions || "")
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
      .map((x) => (x.startsWith(".") ? x : `.${x}`));

    try {
      const watchOpts: { persistent: boolean; recursive?: boolean } = {
        persistent: false,
        ...(p.trigger.kind === "git_change" && targetPath === gitRefsDir ? { recursive: true } : {}),
      };
      const watcher = watch(targetPath, watchOpts, (eventType, filename) => {
        const fname = filename ? String(filename) : "";
        if (p.trigger.kind === "folder_watch") {
          if (!fname || fname.startsWith(".")) return;
          if (allowedExts.length > 0 && !allowedExts.some((ext) => fname.toLowerCase().endsWith(ext))) return;
          // 忽略文件被删除（unlink）触发的 rename 事件
          if (!existsSync(join(rawPath, fname))) return;
        }
        const prev = this.debounceTimers.get(p.id);
        if (prev) clearTimeout(prev);
        const waitMs = Math.max(500, p.trigger.debounceMs ?? 2500);
        const timer = setTimeout(() => {
          this.debounceTimers.delete(p.id);
          const triggerFile = p.trigger.kind === "git_change" ? rawPath : fname ? join(rawPath, fname) : rawPath;
          void this.triggerPipeline(p.id, {
            payload: p.trigger.kind === "git_change" ? `git ${eventType}: ${rawPath}` : `${eventType}: ${fname || targetPath}`,
            file: triggerFile,
            path: rawPath,
          });
        }, waitMs);
        this.debounceTimers.set(p.id, timer);
      });
      watcher.on("error", () => {
        this.stopWatcher(p.id);
      });
      this.watchers.set(p.id, watcher);
    } catch {
      // Directory unreadable or watch unsupported — stay safe without crashing main process
    }
  }

  async triggerByWebhook(token: string, body: unknown): Promise<{ ok: boolean; runId?: string; pipelineName?: string; error?: string }> {
    const p = this.getByWebhookToken(token);
    if (!p) return { ok: false, error: "无效或未启用的流水线 Webhook 令牌" };
    const payload = typeof body === "string" ? body : JSON.stringify(body ?? {}, null, 2);
    const rec = await this.triggerPipeline(p.id, { payload: payload.slice(0, 6000) });
    return { ok: rec.status === "ok", runId: rec.id, pipelineName: p.name, error: rec.error };
  }

  async triggerPipeline(
    id: string,
    ctx: { payload?: string; file?: string; path?: string } = {},
  ): Promise<PipelineRunRecord> {
    const p = this.items.find((x) => x.id === id);
    if (!p) throw new Error("找不到指定流水线");

    const startedAt = Date.now();
    p.lastStatus = "running";
    p.lastRunAt = startedAt;
    this.persist();
    this.callbacks.onChange?.();

    const stepRuns: PipelineStepRun[] = [];
    const stepOutputs: string[] = [];
    let prevOutput = "";
    let overallError: string | undefined;

    for (const step of p.steps) {
      const st0 = Date.now();
      const prompt = renderPipelineTemplate(step.promptTemplate, {
        payload: ctx.payload || "手动触发",
        file: ctx.file || "",
        path: ctx.path || p.trigger.watchPath || "",
        prevOutput,
        stepOutputs,
      });
      try {
        const out = await this.callbacks.runStep({
          pipelineId: p.id,
          pipelineName: p.name,
          step,
          prompt,
        });
        prevOutput = out;
        stepOutputs.push(out);
        stepRuns.push({
          stepId: step.id,
          title: step.title,
          botId: step.botId,
          status: "ok",
          outputPreview: out.slice(0, 400),
          durationMs: Date.now() - st0,
        });
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        overallError = `步骤「${step.title}」失败：${errMsg}`;
        stepRuns.push({
          stepId: step.id,
          title: step.title,
          botId: step.botId,
          status: "error",
          outputPreview: "",
          durationMs: Date.now() - st0,
          error: errMsg,
        });
        break;
      }
    }

    let notifiedChannel = false;
    if (!overallError && p.notifyChannelId && this.callbacks.notifyChannel && prevOutput.trim()) {
      try {
        notifiedChannel = await this.callbacks.notifyChannel(
          p.notifyChannelId,
          `⚡ 自动化流水线「${p.name}」执行完成\n\n${prevOutput.slice(0, 3200)}`,
        );
      } catch {
        notifiedChannel = false;
      }
    }

    if (!overallError && p.createIssueOnFinish && this.callbacks.createIssue && prevOutput.trim()) {
      try {
        const lastStep = p.steps[p.steps.length - 1];
        await this.callbacks.createIssue({
          title: `[流水线] ${p.name} · ${new Date(startedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
          description: prevOutput.slice(0, 4000),
          assigneeBotId: lastStep?.botId || undefined,
        });
      } catch { /* ignore */ }
    }

    const finishedAt = Date.now();
    p.lastStatus = overallError ? "error" : "ok";
    p.runCount = (p.runCount || 0) + 1;
    p.updatedAt = finishedAt;
    this.persist();

    const record: PipelineRunRecord = {
      id: `prun_${randomUUID().slice(0, 8)}`,
      pipelineId: p.id,
      pipelineName: p.name,
      triggerKind: p.trigger.kind,
      triggerSummary: (ctx.file || ctx.payload || "手动触发").slice(0, 140),
      startedAt,
      finishedAt,
      status: overallError ? "error" : "ok",
      steps: stepRuns,
      notifiedChannel,
      error: overallError,
    };
    this.runs.unshift(record);
    if (this.runs.length > 80) this.runs.length = 80;
    this.persistRuns();
    this.callbacks.onChange?.();
    return record;
  }
}
