/**
 * 事件驱动多智能体自动化流水线引擎 2.0（Event-Driven Multi-Agent Pipelines）
 * 支持 5 类触发器：
 * - folder_watch：监听本地文件夹变动（支持可选递归 + 稳定写入防半拷贝）
 * - git_change：监听 Git 仓库新提交（兼容 worktree 与全分支）
 * - schedule：Cron 定时自动拉起多智能体串联流水线
 * - webhook_inbound：生成唯一入站能力链接（异步 202 响应防上游超时重推）
 * - manual：手动一键 / 模拟数据试跑 / ⌘K 触发
 * 增强能力：单步超时、失败继续（continueOnError）、运行中实时进度 + 一键中止（AbortController）、
 * 条件门控（notifyCondition：仅命中关键词/正则时告警推送/建单）、桌面系统通知、以及一句话自然语言生成蓝图。
 */
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";
import { isValidCron, nextCronTime } from "./scheduler";

export type PipelineTriggerKind = "folder_watch" | "git_change" | "schedule" | "webhook_inbound" | "plugin_event" | "manual";

export interface PipelineTriggerConfig {
  kind: PipelineTriggerKind;
  /** folder_watch / git_change 监听路径 */
  watchPath?: string;
  /** folder_watch 是否递归监听子目录 */
  recursive?: boolean;
  /** 文件扩展名过滤（如 ".pdf,.md,.ts"），留空不限制 */
  extensions?: string;
  /** schedule 定时触发 5 段 Cron 表达式（分 时 日 月 周） */
  cron?: string;
  /** webhook_inbound 专属触发令牌 */
  webhookToken?: string;
  /** plugin_event 插件发射的自定义事件键（如 "rss.new_item" 或 "*"） */
  pluginEventKey?: string;
  /** 防抖毫秒数（默认 2500ms） */
  debounceMs?: number;
}

export interface PipelineStepConfig {
  id: string;
  title: string;
  botId: string;
  promptTemplate: string;
  /** 单步失败后是否继续执行后续步骤（默认 false） */
  continueOnError?: boolean;
  /** 单步超时秒数（默认 180s） */
  timeoutSec?: number;
}

export interface PipelineLiveProgress {
  runId: string;
  currentStepIdx: number;
  totalSteps: number;
  stepStatuses: Array<"pending" | "running" | "ok" | "error">;
  startedAt: number;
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
  /** 条件门控（关键词或正则，如 "P0|失败|异常|ERROR"）：仅当最终产出命中时才推送渠道或建单，未命中则静默不打扰 */
  notifyCondition?: string;
  /** 执行完毕后发送本机系统桌面通知（可选） */
  notifyDesktopOnFinish?: boolean;
  /** 执行完毕后自动将产出沉淀为任务看板单（可选） */
  createIssueOnFinish?: boolean;
  createdAt: number;
  updatedAt: number;
  lastRunAt?: number;
  nextRunAt?: number;
  lastStatus?: "ok" | "error" | "running" | "aborted";
  runCount: number;
  /** 运行态实时节点进度（非持久化，随 list() 透传前端点亮流程图） */
  liveProgress?: PipelineLiveProgress;
}

export interface PipelineStepRun {
  stepId: string;
  title: string;
  botId: string;
  sessionId?: string;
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
  status: "ok" | "error" | "aborted";
  steps: PipelineStepRun[];
  notifiedChannel?: boolean;
  conditionMatched?: boolean;
  error?: string;
}

export interface PipelineBlueprint {
  id: string;
  name: string;
  description: string;
  badge: string;
  trigger: Omit<PipelineTriggerConfig, "webhookToken">;
  notifyCondition?: string;
  createIssueOnFinish?: boolean;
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
        promptTemplate: "基于以下提交变更摘要，从边界条件、安全漏洞与性能角度给出审查报告与行动建议（如有严重隐患请标出 P0/P1）：\n\n{{prev.output}}",
      },
    ],
  },
  {
    id: "bp-folder-ingest",
    name: "文件夹新文件自动解析入库",
    description: "丢入新文档/需求稿/发票到指定文件夹后，自动读取提炼要点并拆解成可执行任务",
    badge: "文档自动化",
    trigger: { kind: "folder_watch", watchPath: "~/Downloads", extensions: ".md,.txt,.pdf,.json,.csv", debounceMs: 3000 },
    createIssueOnFinish: true,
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
    notifyCondition: "P0|P1|严重|失败|error|critical",
    createIssueOnFinish: true,
    steps: [
      {
        title: "告警根因分诊",
        roleHint: "架构",
        promptTemplate: "收到外部系统 Webhook 事件：\n{{trigger.payload}}\n\n请判断影响范围、紧急等级（P0-P3）与最可能的根因。",
      },
      {
        title: "生成修复补丁建议",
        roleHint: "代码",
        promptTemplate: "针对以下诊断结论，给出具体的代码修复思路、验证命令与回滚预案：\n\n{{prev.output}}",
      },
    ],
  },
  {
    id: "bp-scheduled-brief",
    name: "工作日全队进展定时巡检简报",
    description: "每个工作日早 9 点自动拉齐全队任务看板与近期进度，汇总成高管级简报并推送飞书/钉钉群",
    badge: "定时协同",
    trigger: { kind: "schedule", cron: "0 9 * * 1-5" },
    steps: [
      {
        title: "汇总任务与阻塞项",
        roleHint: "架构",
        promptTemplate: "请盘点当前任务看板状态与最近推进成果，输出一份精炼的「进展 / 阻塞 / 今日优先级」结构化简报（触发上下文：{{trigger.payload}}）。",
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

/** 检测输出是否命中条件门控（支持普通关键词或正则如 "P0|失败|ERROR"，留空视为恒命中） */
export function matchesNotifyCondition(condition: string | undefined, output: string): boolean {
  const cond = String(condition || "").trim();
  if (!cond) return true;
  try {
    return new RegExp(cond, "i").test(output);
  } catch {
    return output.toLowerCase().includes(cond.toLowerCase());
  }
}

/** 一句话自然语言生成结构化流水线草稿（零延迟本地解析，支持中英文） */
export function generatePipelineDraft(
  prompt: string,
  bots: Array<{ id: string; name: string; role?: string }>,
): {
  name: string;
  description: string;
  trigger: PipelineTriggerConfig;
  steps: PipelineStepConfig[];
  createIssueOnFinish: boolean;
  notifyCondition?: string;
  notifyDesktopOnFinish: boolean;
} {
  const raw = String(prompt || "").trim();
  const pick = (hintRegex: RegExp) =>
    bots.find((b) => hintRegex.test(`${b.name} ${b.role || ""}`))?.id ?? bots[0]?.id ?? "";

  // 1. 推断触发器类型与参数
  let trigger: PipelineTriggerConfig = { kind: "manual" };
  if (/每天|每日|工作日|每周|每小时|定时|早\s*\d+|晚\s*\d+|cron/i.test(raw)) {
    let cron = "0 9 * * *";
    const hourMatch = raw.match(/(?:早|早上|上午|点|:\s*)?(\d{1,2})\s*(?:点|:00)/);
    let hour = hourMatch ? Math.min(23, Number(hourMatch[1])) : 9;
    if (/晚|晚上|下午/.test(raw) && hour < 12) hour += 12;
    if (/每小时/.test(raw)) cron = "0 * * * *";
    else if (/每\s*30\s*分/.test(raw)) cron = "*/30 * * * *";
    else if (/工作日/.test(raw)) cron = `0 ${hour} * * 1-5`;
    else if (/每周一/.test(raw)) cron = `0 ${hour} * * 1`;
    else if (/每周五/.test(raw)) cron = `0 ${hour} * * 5`;
    else cron = `0 ${hour} * * *`;
    trigger = { kind: "schedule", cron };
  } else if (/git|提交|commit|仓库|代码变更|push/i.test(raw)) {
    trigger = { kind: "git_change", watchPath: "", debounceMs: 4000 };
  } else if (/webhook|sentry|github actions|告警|监控|入站|回调/i.test(raw)) {
    trigger = { kind: "webhook_inbound" };
  } else if (/文件夹|目录|桌面|下载|downloads|desktop|放进|丢进|新增文件|发票|合同|pdf/i.test(raw)) {
    const watchPath = /桌面|desktop/i.test(raw) ? "~/Desktop" : "~/Downloads";
    const exts: string[] = [];
    if (/pdf/i.test(raw)) exts.push(".pdf");
    if (/md|markdown/i.test(raw)) exts.push(".md");
    if (/csv|表格|excel/i.test(raw)) exts.push(".csv,.xlsx");
    if (/图|png|jpg|截图/i.test(raw)) exts.push(".png,.jpg,.jpeg");
    if (/json/i.test(raw)) exts.push(".json");
    trigger = {
      kind: "folder_watch",
      watchPath,
      recursive: /子目录|递归/.test(raw),
      extensions: exts.length ? exts.join(",") : ".pdf,.md,.txt,.csv",
      debounceMs: 3000,
    };
  }

  // 2. 推断智能体串联步骤
  const steps: PipelineStepConfig[] = [];
  if (trigger.kind === "git_change") {
    steps.push(
      {
        id: "st_1",
        title: "提取变更摘要",
        botId: pick(/代码|工程|开发|全栈|dev/i),
        promptTemplate: "仓库 {{trigger.path}} 出现新提交（{{trigger.payload}}），请读取最近 diff 并提炼核心变更与影响范围。",
      },
      {
        id: "st_2",
        title: "深度审查与风险评级",
        botId: pick(/审阅|质量|qa|review|架构/i),
        promptTemplate: `按用户目标「${raw}」，审查以下改动摘要并标明 P0/P1 隐患与修复建议：\n\n{{prev.output}}`,
      },
    );
  } else if (trigger.kind === "folder_watch") {
    steps.push(
      {
        id: "st_1",
        title: "读取并解析新文件",
        botId: pick(/档案|整理|分析|架构|通用/i),
        promptTemplate: `检测到新文件 {{trigger.file}}（目录 {{trigger.path}}）。请按需求「${raw}」读取文件内容并提取结构化要点。`,
      },
      {
        id: "st_2",
        title: "生成汇总与行动项",
        botId: pick(/主控|架构|幕僚|通用/i),
        promptTemplate: `基于以下提取结果，按需求「${raw}」整理清晰结论与可执行清单：\n\n{{prev.output}}`,
      },
    );
  } else if (trigger.kind === "webhook_inbound") {
    steps.push(
      {
        id: "st_1",
        title: "解析载荷与根因分诊",
        botId: pick(/架构|主控|运维/i),
        promptTemplate: `收到入站 Webhook 事件：\n{{trigger.payload}}\n\n请按需求「${raw}」诊断根因并标注严重级别（P0-P3）。`,
      },
      {
        id: "st_2",
        title: "输出处置方案",
        botId: pick(/代码|工程|运维/i),
        promptTemplate: "基于以下分诊结论，输出具体修复建议、验证步骤与回滚预案：\n\n{{prev.output}}",
      },
    );
  } else {
    steps.push({
      id: "st_1",
      title: "执行核心任务",
      botId: pick(/主控|架构|幕僚|内容/i),
      promptTemplate: `${raw}\n\n（触发上下文：{{trigger.payload}}）`,
    });
    if (/审阅|复核|验证|整理|推送|简报/.test(raw)) {
      steps.push({
        id: "st_2",
        title: "复核与精炼结论",
        botId: pick(/审阅|质量|主编|通用/i),
        promptTemplate: "请复核并精炼以下产出，去除冗余，提炼最关键的结论与待办：\n\n{{prev.output}}",
      });
    }
  }

  const createIssueOnFinish = /看板|建单|任务单|issue|待办|记账/i.test(raw);
  const notifyCondition = /异常才|失败才|P0|告警才|风险才/i.test(raw) ? "P0|P1|异常|失败|风险|ERROR" : undefined;
  const shortName = raw.length > 22 ? `${raw.slice(0, 22)}…` : raw || "自定义自动化流水线";

  return {
    name: shortName,
    description: `由一句话自动装配：${raw}`,
    trigger,
    steps,
    createIssueOnFinish,
    notifyCondition,
    notifyDesktopOnFinish: true,
  };
}

export interface PipelineRunnerCallbacks {
  runStep: (input: {
    pipelineId: string;
    pipelineName: string;
    step: PipelineStepConfig;
    prompt: string;
    signal?: AbortSignal;
  }) => Promise<string | { text: string; sessionId?: string }>;
  notifyChannel?: (channelId: string, text: string) => Promise<boolean>;
  notifyDesktop?: (input: { title: string; body: string }) => Promise<void> | void;
  createIssue?: (input: { title: string; description: string; assigneeBotId?: string }) => Promise<void>;
  onChange?: () => void;
}

/** 等待新文件写入尺寸稳定，避免大 PDF / 视频刚拷一半就提前读取 */
async function waitFileStable(filePath: string): Promise<boolean> {
  try {
    if (!existsSync(filePath)) return false;
    let prevSize = statSync(filePath).size;
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 280));
      if (!existsSync(filePath)) return false;
      const curSize = statSync(filePath).size;
      if (curSize === prevSize && curSize >= 0) return true;
      prevSize = curSize;
    }
    return true;
  } catch {
    return false;
  }
}

export class EventPipelineManager {
  private file: string;
  private runsFile: string;
  private items: EventPipelineConfig[] = [];
  private runs: PipelineRunRecord[] = [];
  private watchers = new Map<string, FSWatcher>();
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private inFlight = new Set<string>();
  private activeControllers = new Map<string, AbortController>();
  private liveProgress = new Map<string, PipelineLiveProgress>();
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(homeDir: string, private callbacks: PipelineRunnerCallbacks) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "event-pipelines.json");
    this.runsFile = join(homeDir, "event-pipeline-runs.json");
    this.items = existsSync(this.file) ? readJsonSafe<EventPipelineConfig[]>(this.file, []) : [];
    this.runs = existsSync(this.runsFile) ? readJsonSafe<PipelineRunRecord[]>(this.runsFile, []) : [];
    if (!Array.isArray(this.items)) this.items = [];
    if (!Array.isArray(this.runs)) this.runs = [];
    let dirty = false;
    for (const p of this.items) {
      if (p.lastStatus === "running") {
        p.lastStatus = "error";
        dirty = true;
      }
      if (p.trigger.kind === "schedule" && p.trigger.cron && isValidCron(p.trigger.cron) && !p.nextRunAt) {
        p.nextRunAt = nextCronTime(p.trigger.cron, Date.now());
        dirty = true;
      }
    }
    if (dirty) this.persist();
  }

  private persist(): void {
    const clean = this.items.map(({ liveProgress: _lp, ...rest }) => rest);
    writeJsonAtomic(this.file, clean, { mode: 0o600 });
  }

  private persistRuns(): void {
    writeJsonAtomic(this.runsFile, this.runs.slice(0, 80), { mode: 0o600 });
  }

  list(): EventPipelineConfig[] {
    return [...this.items]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((p) => {
        const lp = this.liveProgress.get(p.id);
        return lp ? { ...p, liveProgress: { ...lp, stepStatuses: [...lp.stepStatuses] } } : { ...p };
      });
  }

  listRuns(pipelineId?: string, limit = 30): PipelineRunRecord[] {
    const filtered = pipelineId ? this.runs.filter((r) => r.pipelineId === pipelineId) : this.runs;
    return filtered.slice(0, Math.max(1, limit));
  }

  getByWebhookToken(token: string): EventPipelineConfig | undefined {
    const t = String(token || "").trim();
    if (!t) return undefined;
    const needle = Buffer.from(t);
    return this.items.find((p) => {
      if (!p.enabled || p.trigger.kind !== "webhook_inbound" || !p.trigger.webhookToken) return false;
      const have = Buffer.from(p.trigger.webhookToken);
      return have.length === needle.length && timingSafeEqual(have, needle);
    });
  }

  upsert(input: {
    id?: string;
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: PipelineTriggerConfig;
    steps: PipelineStepConfig[];
    notifyChannelId?: string;
    notifyCondition?: string;
    notifyDesktopOnFinish?: boolean;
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
        ...(s.continueOnError ? { continueOnError: true } : {}),
        ...(typeof s.timeoutSec === "number" && s.timeoutSec >= 10 ? { timeoutSec: Math.min(600, Math.round(s.timeoutSec)) } : {}),
      }));
    if (cleanSteps.length === 0) throw new Error("至少需要配置 1 个执行步骤");

    if (input.trigger.kind === "schedule") {
      const cron = String(input.trigger.cron || "").trim();
      if (!isValidCron(cron)) throw new Error(`定时 Cron 表达式无效：${cron || "空"}（应为 5 段：分 时 日 月 周）`);
    }

    const trigger: PipelineTriggerConfig = {
      ...input.trigger,
      watchPath: input.trigger.watchPath?.trim() || undefined,
      recursive: input.trigger.kind === "folder_watch" ? !!input.trigger.recursive : undefined,
      extensions: input.trigger.extensions?.trim() || undefined,
      cron: input.trigger.kind === "schedule" ? String(input.trigger.cron || "").trim() : undefined,
      debounceMs: Math.max(500, Number(input.trigger.debounceMs) || 2500),
      webhookToken:
        input.trigger.kind === "webhook_inbound"
          ? input.trigger.webhookToken || existing?.trigger.webhookToken || `pl_${randomBytes(12).toString("hex")}`
          : undefined,
    };

    const nextRunAt =
      trigger.kind === "schedule" && trigger.cron ? nextCronTime(trigger.cron, now) : undefined;

    if (existing) {
      existing.name = input.name.trim() || existing.name;
      existing.description = input.description?.trim() || undefined;
      existing.enabled = input.enabled ?? existing.enabled;
      existing.trigger = trigger;
      existing.steps = cleanSteps;
      existing.notifyChannelId = input.notifyChannelId?.trim() || undefined;
      existing.notifyCondition = input.notifyCondition?.trim() || undefined;
      existing.notifyDesktopOnFinish = !!input.notifyDesktopOnFinish;
      existing.createIssueOnFinish = !!input.createIssueOnFinish;
      existing.nextRunAt = nextRunAt;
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
      notifyCondition: input.notifyCondition?.trim() || undefined,
      notifyDesktopOnFinish: !!input.notifyDesktopOnFinish,
      createIssueOnFinish: !!input.createIssueOnFinish,
      createdAt: now,
      updatedAt: now,
      nextRunAt,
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
    if (enabled && p.trigger.kind === "schedule" && p.trigger.cron && isValidCron(p.trigger.cron)) {
      p.nextRunAt = nextCronTime(p.trigger.cron, Date.now());
    }
    p.updatedAt = Date.now();
    this.persist();
    this.syncWatcher(p);
    this.callbacks.onChange?.();
    return p;
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this.cancelRun(id);
    this.stopWatcher(id);
    this.items.splice(idx, 1);
    this.persist();
    this.callbacks.onChange?.();
    return true;
  }

  /** 手动中止正在执行中的流水线 */
  cancelRun(id: string): boolean {
    const ctrl = this.activeControllers.get(id);
    if (!ctrl) return false;
    ctrl.abort("user_cancel");
    return true;
  }

  startAll(): void {
    for (const p of this.items) this.syncWatcher(p);
    if (!this.scheduleTimer) {
      this.scheduleTimer = setInterval(() => void this.tickSchedules(), 30_000);
      this.scheduleTimer.unref?.();
    }
  }

  stopAll(): void {
    if (this.scheduleTimer) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    for (const id of [...this.activeControllers.keys()]) this.cancelRun(id);
    for (const id of [...this.watchers.keys()]) this.stopWatcher(id);
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
    this.debounceTimers.clear();
  }

  /** 检查并拉起到期的 schedule 定时流水线 */
  tickSchedules(now = Date.now()): void {
    for (const p of this.items) {
      if (!p.enabled || p.trigger.kind !== "schedule" || !p.trigger.cron) continue;
      if (!p.nextRunAt) {
        if (isValidCron(p.trigger.cron)) p.nextRunAt = nextCronTime(p.trigger.cron, now);
        continue;
      }
      if (now >= p.nextRunAt) {
        p.nextRunAt = nextCronTime(p.trigger.cron, now + 1000);
        this.persist();
        if (!this.inFlight.has(p.id)) {
          void this.triggerPipeline(p.id, { payload: `定时触发 (${p.trigger.cron})` }).catch(() => {});
        }
      }
    }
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
        ...((p.trigger.kind === "git_change" && targetPath === gitRefsDir) ||
        (p.trigger.kind === "folder_watch" && p.trigger.recursive)
          ? { recursive: true }
          : {}),
      };
      const watcher = watch(targetPath, watchOpts, (eventType, filename) => {
        const fname = filename ? String(filename) : "";
        if (p.trigger.kind === "folder_watch") {
          if (!fname || fname.split(/[\\/]/).some((seg) => seg.startsWith("."))) return;
          if (allowedExts.length > 0 && !allowedExts.some((ext) => fname.toLowerCase().endsWith(ext))) return;
          if (!existsSync(join(rawPath, fname))) return;
        }
        const prev = this.debounceTimers.get(p.id);
        if (prev) clearTimeout(prev);
        const waitMs = Math.max(500, p.trigger.debounceMs ?? 2500);
        const timer = setTimeout(() => {
          this.debounceTimers.delete(p.id);
          const triggerFile = p.trigger.kind === "git_change" ? rawPath : fname ? join(rawPath, fname) : rawPath;
          void (async () => {
            if (p.trigger.kind === "folder_watch" && fname) {
              const stable = await waitFileStable(triggerFile);
              if (!stable) return;
            }
            await this.triggerPipeline(p.id, {
              payload: p.trigger.kind === "git_change" ? `git ${eventType}: ${rawPath}` : `${eventType}: ${fname || targetPath}`,
              file: triggerFile,
              path: rawPath,
            });
          })().catch(() => {});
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

  async triggerByWebhook(
    token: string,
    body: unknown,
  ): Promise<{ ok: boolean; accepted?: boolean; runId?: string; pipelineName?: string; error?: string }> {
    const p = this.getByWebhookToken(token);
    if (!p) return { ok: false, error: "无效或未启用的流水线 Webhook 令牌" };
    if (this.inFlight.has(p.id)) {
      return { ok: false, pipelineName: p.name, error: "该流水线正在执行中，已跳过并发重入" };
    }
    const payload = typeof body === "string" ? body : JSON.stringify(body ?? {}, null, 2);
    const runId = `prun_${randomUUID().slice(0, 8)}`;
    void this.triggerPipeline(p.id, { payload: payload.slice(0, 6000), runId }).catch(() => {});
    return { ok: true, accepted: true, runId, pipelineName: p.name };
  }

  /** G21：由自定义插件发射事件唤醒所有订阅了该事件的自动化流水线 */
  async emitPluginEvent(
    eventKey: string,
    payload: Record<string, unknown>,
  ): Promise<{ triggered: number }> {
    const key = String(eventKey || "").trim();
    if (!key) return { triggered: 0 };
    const matched = this.items.filter(
      (p) =>
        p.enabled &&
        p.trigger.kind === "plugin_event" &&
        (!p.trigger.pluginEventKey ||
          p.trigger.pluginEventKey === "*" ||
          p.trigger.pluginEventKey === key),
    );
    let triggered = 0;
    const payloadStr = `[插件事件 ${key}] ${JSON.stringify(payload).slice(0, 4_000)}`;
    for (const p of matched) {
      if (this.inFlight.has(p.id)) continue;
      triggered += 1;
      void this.triggerPipeline(p.id, { payload: payloadStr }).catch(() => {});
    }
    return { triggered };
  }

  async triggerPipeline(
    id: string,
    ctx: { payload?: string; file?: string; path?: string; runId?: string } = {},
  ): Promise<PipelineRunRecord> {
    const p = this.items.find((x) => x.id === id);
    if (!p) throw new Error("找不到指定流水线");
    if (this.inFlight.has(p.id)) {
      throw new Error(`流水线「${p.name}」正在执行中，请稍候`);
    }

    const runId = ctx.runId || `prun_${randomUUID().slice(0, 8)}`;
    const ctrl = new AbortController();
    this.inFlight.add(p.id);
    this.activeControllers.set(p.id, ctrl);

    const startedAt = Date.now();
    p.lastStatus = "running";
    p.lastRunAt = startedAt;
    const progress: PipelineLiveProgress = {
      runId,
      currentStepIdx: 0,
      totalSteps: p.steps.length,
      stepStatuses: p.steps.map(() => "pending"),
      startedAt,
    };
    this.liveProgress.set(p.id, progress);
    this.persist();
    this.callbacks.onChange?.();

    const stepRuns: PipelineStepRun[] = [];
    const stepOutputs: string[] = [];
    let prevOutput = "";
    let overallError: string | undefined;
    let aborted = false;

    try {
      for (let idx = 0; idx < p.steps.length; idx++) {
        if (ctrl.signal.aborted) {
          aborted = true;
          break;
        }
        const step = p.steps[idx]!;
        progress.currentStepIdx = idx;
        progress.stepStatuses[idx] = "running";
        this.callbacks.onChange?.();

        const st0 = Date.now();
        const prompt = renderPipelineTemplate(step.promptTemplate, {
          payload: ctx.payload || "手动触发",
          file: ctx.file || "",
          path: ctx.path || p.trigger.watchPath || "",
          prevOutput,
          stepOutputs,
        });

        const timeoutMs = Math.max(10_000, (step.timeoutSec || 180) * 1000);
        const stepCtrl = new AbortController();
        const onParentAbort = () => stepCtrl.abort("user_cancel");
        ctrl.signal.addEventListener("abort", onParentAbort, { once: true });
        const timeoutTimer = setTimeout(() => stepCtrl.abort("timeout"), timeoutMs);

        try {
          const rawRes = await this.callbacks.runStep({
            pipelineId: p.id,
            pipelineName: p.name,
            step,
            prompt,
            signal: stepCtrl.signal,
          });
          if (ctrl.signal.aborted) {
            aborted = true;
            progress.stepStatuses[idx] = "error";
            break;
          }
          const out = typeof rawRes === "string" ? rawRes : String(rawRes?.text ?? "");
          const sessionId = typeof rawRes === "string" ? undefined : rawRes?.sessionId;
          prevOutput = out;
          stepOutputs.push(out);
          progress.stepStatuses[idx] = "ok";
          stepRuns.push({
            stepId: step.id,
            title: step.title,
            botId: step.botId,
            ...(sessionId ? { sessionId } : {}),
            status: "ok",
            outputPreview: out.slice(0, 1600),
            durationMs: Date.now() - st0,
          });
          this.callbacks.onChange?.();
        } catch (e) {
          if (ctrl.signal.aborted) {
            aborted = true;
            progress.stepStatuses[idx] = "error";
            break;
          }
          const errMsg = stepCtrl.signal.aborted && stepCtrl.signal.reason === "timeout"
            ? `单步执行超时（>${Math.round(timeoutMs / 1000)}s）`
            : e instanceof Error
              ? e.message
              : String(e);
          progress.stepStatuses[idx] = "error";
          stepRuns.push({
            stepId: step.id,
            title: step.title,
            botId: step.botId,
            status: "error",
            outputPreview: "",
            durationMs: Date.now() - st0,
            error: errMsg,
          });
          this.callbacks.onChange?.();
          if (step.continueOnError) {
            prevOutput = `[步骤「${step.title}」执行失败并继续：${errMsg}]`;
            stepOutputs.push(prevOutput);
            continue;
          }
          overallError = `步骤「${step.title}」失败：${errMsg}`;
          break;
        } finally {
          clearTimeout(timeoutTimer);
          ctrl.signal.removeEventListener("abort", onParentAbort);
        }
      }

      const conditionMatched = !aborted && !overallError && matchesNotifyCondition(p.notifyCondition, prevOutput);

      let notifiedChannel = false;
      if (!aborted && !overallError && conditionMatched && p.notifyChannelId && this.callbacks.notifyChannel && prevOutput.trim()) {
        try {
          notifiedChannel = await this.callbacks.notifyChannel(
            p.notifyChannelId,
            `⚡ 自动化流水线「${p.name}」执行完成\n\n${prevOutput.slice(0, 3200)}`,
          );
        } catch {
          notifiedChannel = false;
        }
      }

      if (!aborted && !overallError && conditionMatched && p.createIssueOnFinish && this.callbacks.createIssue && prevOutput.trim()) {
        try {
          const lastStep = p.steps[p.steps.length - 1];
          await this.callbacks.createIssue({
            title: `[流水线] ${p.name} · ${new Date(startedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
            description: prevOutput.slice(0, 4000),
            assigneeBotId: lastStep?.botId || undefined,
          });
        } catch { /* ignore */ }
      }

      if (!aborted && p.notifyDesktopOnFinish && this.callbacks.notifyDesktop) {
        try {
          await this.callbacks.notifyDesktop({
            title: overallError ? `流水线异常 · ${p.name}` : `流水线完成 · ${p.name}`,
            body: overallError
              ? overallError.slice(0, 120)
              : conditionMatched
                ? prevOutput.replace(/\s+/g, " ").trim().slice(0, 120) || "已完成全部节点"
                : "已完成（未命中告警门控条件，已静默）",
          });
        } catch { /* ignore */ }
      }

      const finishedAt = Date.now();
      const finalStatus: PipelineRunRecord["status"] = aborted ? "aborted" : overallError ? "error" : "ok";
      p.lastStatus = finalStatus;
      p.runCount = (p.runCount || 0) + 1;
      p.updatedAt = finishedAt;
      this.persist();

      const record: PipelineRunRecord = {
        id: runId,
        pipelineId: p.id,
        pipelineName: p.name,
        triggerKind: p.trigger.kind,
        triggerSummary: (ctx.file || ctx.payload || "手动触发").slice(0, 140),
        startedAt,
        finishedAt,
        status: finalStatus,
        steps: stepRuns,
        notifiedChannel,
        conditionMatched,
        error: aborted ? "已手动中止" : overallError,
      };
      this.runs.unshift(record);
      if (this.runs.length > 80) this.runs.length = 80;
      this.persistRuns();
      return record;
    } finally {
      this.inFlight.delete(p.id);
      this.activeControllers.delete(p.id);
      this.liveProgress.delete(p.id);
      this.callbacks.onChange?.();
    }
  }
}
