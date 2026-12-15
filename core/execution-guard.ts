/**
 * 通用运行时确定性治理内核（ExecutionGuard）
 * 融合 Paperclip / OpenHands / Claude Code Hooks（PreToolUse / Stop）：
 * 1. 专岗 activationTags 物理门禁：未命中当前任务能力标签的窄专岗在 executeTool 层 0ms 拦截跳过
 * 2. 通用 ROI 反空转熔断器：实时追踪「协调通信 vs 实质产出」占比，连续协调零实质产出硬阻断冗余传话
 * 3. 多文件工程直通引擎引导：防止在代码仓内碎步 fs.write / fs.mkdir 冷启磨洋工
 * 4. Stop 完工门禁：存在未翻绿的核心 MissionContract 交付项时，物理禁止模型提前宣称「全部完成」
 */
import type { Bot } from "./types";
import type { MissionContract } from "./mission-contract";

export type BotRoleKind = "coordinator" | "producer" | "evaluator" | "specialist";

const COORD_TOOLS = new Set([
  "bot.ask",
  "bot.broadcast",
  "group.send",
  "issue.create",
  "issue.update",
  "issue.list",
  "todo.write",
  "todo.read",
  "app.state",
  "bot.list",
]);

const PRODUCTIVE_TOOLS = new Set([
  "cli.agent",
  "mission.init",
  "mission.execute",
  "mission.verify",
  "mission.evaluate",
  "subagent.spawn",
  "subagent.parallel",
  "fs.write",
  "fs.edit",
  "bash.run",
  "web.search",
  "web.fetch",
  "file.send",
  "image.generate",
  "image.edit",
]);

const CODE_FILE_EXT_RE = /\.(?:swift|ts|tsx|js|jsx|py|rs|go|java|kt|c|cpp|h|m|mm|rb|php|cs|vue|svelte)$/i;

/** 对未显式填 activationTags 的窄专岗（如老配置的音视频权限专员）做安全保守推断 */
export function effectiveActivationTags(bot: Pick<Bot, "name" | "role" | "activationTags">): string[] {
  if (Array.isArray(bot.activationTags) && bot.activationTags.length > 0) {
    return bot.activationTags.map((t) => String(t).trim()).filter(Boolean);
  }
  const label = `${bot.name} ${bot.role || ""}`.toLowerCase();
  if (/音视频|媒体与隐私|相机.*麦克风|avfoundation/.test(label)) {
    return ["相机", "相册", "麦克风", "录音", "拍照", "录像", "视频", "音频", "camera", "microphone", "photo", "audio", "video", "avfoundation", "avcapture", "phphotolibrary", "nscamera", "nsmicrophone"];
  }
  return [];
}

/** 物理校验：该专岗是否命中当前任务触发条件（未命中时 0ms 跳过，禁止空转 8 分钟） */
export function checkSpecialistActivation(
  targetBot: Pick<Bot, "name" | "role" | "activationTags">,
  message: string,
  opts?: { contractGoal?: string; force?: boolean },
): { allowed: boolean; reason?: string; requiredTags?: string[] } {
  if (opts?.force) return { allowed: true };
  const tags = effectiveActivationTags(targetBot);
  if (tags.length === 0) return { allowed: true };
  const hay = `${message}\n${opts?.contractGoal ?? ""}`.toLowerCase();
  const matched = tags.some((t) => hay.includes(t.toLowerCase()));
  if (matched) return { allowed: true };
  return {
    allowed: false,
    requiredTags: tags,
    reason:
      `⏭️ 专岗按需门禁拦截：@${targetBot.name} 仅在任务涉及【${tags.slice(0, 6).join(" / ")}】时激活；当前任务未命中任何触发条件，已自动跳过以避免无效空转（若确需强制唤醒请传 force: true）。`,
  };
}

export interface SessionRoiSnapshot {
  coordCalls: number;
  productiveCalls: number;
  coordMs: number;
  productiveMs: number;
  /** 向上汇总自子执行岗的实质产出时长（ms） */
  rollupProductiveMs?: number;
  /** 实质产出耗时/次数综合占比（0~100） */
  productivePct: number;
  microCodeWrites: number;
  updatedAt: number;
}

export class TurnRoiTracker {
  private coordCalls = 0;
  private productiveCalls = 0;
  private coordMs = 0;
  private productiveMs = 0;
  private rollupProductiveMs = 0;
  private microCodeWrites = 0;
  private updatedAt = Date.now();

  /** 全树穿透汇总：把子执行岗（bot.ask / subagent）的真实产出时长归属到父任务，消除“委派即浪费”失真 */
  recordChildRollup(child: { productiveMs: number; productiveCalls: number; totalMs?: number }): void {
    const pMs = Math.max(0, child.productiveMs);
    const pCalls = Math.max(0, child.productiveCalls);
    if (pMs <= 0 && pCalls <= 0) return;
    this.rollupProductiveMs += pMs;
    this.productiveMs += pMs;
    this.productiveCalls += pCalls;
    // 从父会话的 coordMs 中扣除已证明属于子执行岗实质产出的耗时，保留真正纯传话开销
    this.coordMs = Math.max(0, this.coordMs - pMs);
    if (this.coordCalls > 0 && pCalls > 0) {
      this.coordCalls = Math.max(0, this.coordCalls - 1);
    }
    this.updatedAt = Date.now();
  }

  record(tool: string, args: Record<string, unknown> | undefined, durationMs: number): void {
    const ms = Math.max(1, durationMs);
    const isNotifyGroup = tool === "group.send" && String(args?.mode ?? "notify").toLowerCase() !== "discuss";
    if (isNotifyGroup) {
      // 0ms notify 广播不计入协调空转税
      this.updatedAt = Date.now();
      return;
    }
    if (COORD_TOOLS.has(tool)) {
      this.coordCalls++;
      this.coordMs += ms;
    } else if (PRODUCTIVE_TOOLS.has(tool) || tool.startsWith("browser.") || tool.startsWith("mcp:")) {
      this.productiveCalls++;
      this.productiveMs += ms;
      if (tool === "cli.agent" || tool === "mission.execute") {
        this.microCodeWrites = 0;
      } else if ((tool === "fs.write" || tool === "fs.mkdir") && CODE_FILE_EXT_RE.test(String(args?.path ?? ""))) {
        this.microCodeWrites++;
      }
    }
    this.updatedAt = Date.now();
  }

  /** 执行工具前检查：是否触发反空转熔断或碎步写码提醒 */
  checkBeforeTool(
    tool: string,
    args: Record<string, unknown> | undefined,
    opts?: { isMaster?: boolean },
  ): { block?: string; nudge?: string } {
    const isDiscussGroup = tool === "group.send" && String(args?.mode ?? "").toLowerCase() === "discuss";
    if (this.coordCalls >= 5 && this.productiveCalls === 0 && isDiscussGroup) {
      return {
        block:
          "⚡ ROI 反空转拦截：本轮已执行 5 次以上协调/建单但尚无实质交付产出，禁止再发起群聊接龙讨论；请立刻执行实质生产工具（如 mission.execute / cli.agent / web.search / fs.write）或改用 mode:\"notify\"。",
      };
    }
    if (this.coordCalls >= 4 && this.productiveCalls === 0 && (tool === "bot.ask" || tool === "issue.create")) {
      return {
        nudge:
          "[⚡ 产出效率提醒：你已连续执行多次协调操作但尚未产生实质交付物，请尽快收口为 1 份完整契约直接落地实质产出，避免碎片化派单。]",
      };
    }
    if (!opts?.isMaster && this.microCodeWrites >= 3 && (tool === "fs.write" || tool === "fs.mkdir") && CODE_FILE_EXT_RE.test(String(args?.path ?? ""))) {
      return {
        nudge:
          "[⚡ 工程效率提醒：你已逐文件写入多个源码文件，后续跨文件实现请直接打包调用 1 次 cli.agent 一次完成并跑通编译，避免多轮冷启动耗时。]",
      };
    }
    return {};
  }

  snapshot(): SessionRoiSnapshot {
    const totalCalls = this.coordCalls + this.productiveCalls;
    const totalMs = this.coordMs + this.productiveMs;
    const pctByMs = totalMs > 0 ? Math.round((this.productiveMs / totalMs) * 100) : 100;
    const pctByCalls = totalCalls > 0 ? Math.round((this.productiveCalls / totalCalls) * 100) : 100;
    const productivePct = totalCalls === 0 ? 100 : Math.round(pctByMs * 0.65 + pctByCalls * 0.35);
    return {
      coordCalls: this.coordCalls,
      productiveCalls: this.productiveCalls,
      coordMs: this.coordMs,
      productiveMs: this.productiveMs,
      ...(this.rollupProductiveMs > 0 ? { rollupProductiveMs: this.rollupProductiveMs } : {}),
      productivePct,
      microCodeWrites: this.microCodeWrites,
      updatedAt: this.updatedAt,
    };
  }
}

const CLAIM_DONE_RE = /(?:全部完成|均已完成|已全部交付|开发完成|验收通过|已全部通过|全部搞定|交付完成|已上线|all done|completed all)/i;

/** Stop 门禁（Anthropic Default-FAIL）：当交付契约仍有未通过项却口头宣称全部完成时拦截 */
export function checkPrematureCompletion(
  contract: MissionContract | null,
  replyText: string,
): { blocked: boolean; unmet: string[]; hint?: string } {
  if (!contract || contract.deliverables.length === 0) return { blocked: false, unmet: [] };
  const unmet = contract.deliverables.filter((d) => !d.passes).map((d) => `[${d.id}] ${d.title}`);
  if (unmet.length === 0) return { blocked: false, unmet: [] };
  if (!CLAIM_DONE_RE.test(replyText)) return { blocked: false, unmet };
  return {
    blocked: true,
    unmet,
    hint:
      `[⚠️ Default-FAIL 完工门禁拦截] 当前交付契约仍有 ${unmet.length}/${contract.deliverables.length} 项未通过验收（${unmet.slice(0, 4).join("、")}），严禁提前宣称「全部完成」！请立刻完成剩余交付物并调用 mission.verify / mission.evaluate 验绿，或如实向用户汇报真实未完成项与当前进展。`,
  };
}
