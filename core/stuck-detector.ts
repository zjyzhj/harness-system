/**
 * OpenHands 风格 5 模式滑动窗卡死检测器（StuckDetector）
 * - 扫描最近 20 步事件流，通用适用于所有业务场景（研发 / 调研 / 浏览器 / 运营 / 审校）
 * - 精准识别 5 种真实死循环与空转模式：
 *   1. repeating_action_observation：相同工具 + 参数 + 结果连续重复 ≥ 4 次
 *   2. repeating_error：同一工具连续报错 ≥ 3 次
 *   3. monologue：连续 ≥ 3 轮仅输出文字独白、无工具推进（在多轮任务中途）
 *   4. alternating_loop：两个动作来回乒乓震荡（A→B→A→B→A→B，≥ 6 步）
 *   5. context_overflow：连续 ≥ 2 次触发上下文长度/Token 上限报错
 */

export type StuckPattern =
  | "repeating_action_observation"
  | "repeating_error"
  | "monologue"
  | "alternating_loop"
  | "context_overflow";

export interface StuckEvent {
  kind: "tool" | "monologue" | "context_error";
  tool?: string;
  argsFp?: string;
  outputFp?: string;
  isError?: boolean;
}

export interface StuckVerdict {
  stuck: boolean;
  pattern?: StuckPattern;
  reason?: string;
  recoveryHint?: string;
}

const WINDOW_SIZE = 20;

function normalizeFp(raw: unknown, maxLen = 180): string {
  const str = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
  return str.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export class StuckDetector {
  private events: StuckEvent[] = [];

  recordTool(tool: string, args: unknown, output: string, isError: boolean): void {
    const outNorm = normalizeFp(output, 220);
    if (isError && /context.?length|token.?limit|maximum context|too many tokens|上下文超限|超出上下文/i.test(outNorm)) {
      this.push({ kind: "context_error", tool, outputFp: outNorm, isError: true });
      return;
    }
    this.push({
      kind: "tool",
      tool,
      argsFp: normalizeFp(args, 160),
      outputFp: outNorm,
      isError,
    });
  }

  recordMonologue(text: string): void {
    this.push({ kind: "monologue", outputFp: normalizeFp(text, 120) });
  }

  recordContextError(message: string): void {
    this.push({ kind: "context_error", outputFp: normalizeFp(message, 160), isError: true });
  }

  reset(): void {
    this.events = [];
  }

  private push(ev: StuckEvent): void {
    this.events.push(ev);
    if (this.events.length > WINDOW_SIZE) {
      this.events.splice(0, this.events.length - WINDOW_SIZE);
    }
  }

  check(): StuckVerdict {
    const evs = this.events;
    if (evs.length < 2) return { stuck: false };

    // 5. 连续上下文爆窗 ≥ 2 次
    const last2 = evs.slice(-2);
    if (last2.every((e) => e.kind === "context_error")) {
      return {
        stuck: true,
        pattern: "context_overflow",
        reason: "连续 2 次触发上下文长度/Token 上限报错",
        recoveryHint: "当前上下文已过载：请勿再读取大段全文，改用外部文件指针（Context Offload）或精简参数继续执行。",
      };
    }

    // 3. 连续纯文字独白无动作 ≥ 3 次
    if (evs.length >= 3) {
      const last3 = evs.slice(-3);
      if (last3.every((e) => e.kind === "monologue")) {
        return {
          stuck: true,
          pattern: "monologue",
          reason: "连续 3 轮仅输出文字说明、未执行实质操作",
          recoveryHint: "请停止重复旁白：若任务已完成请直接给出最终交付结论，否则立刻调用实质执行工具推进。",
        };
      }
    }

    const toolEvs = evs.filter((e) => e.kind === "tool");
    if (toolEvs.length < 3) return { stuck: false };

    // 2. 同一工具连续报错 ≥ 3 次
    const last3Tools = toolEvs.slice(-3);
    if (last3Tools.every((e) => e.isError && e.tool === last3Tools[0]!.tool)) {
      return {
        stuck: true,
        pattern: "repeating_error",
        reason: `工具 ${last3Tools[0]!.tool} 连续报错 3 次（${last3Tools[2]!.outputFp?.slice(0, 80) ?? ""}）`,
        recoveryHint: `工具 ${last3Tools[0]!.tool} 已连续失败 3 次，禁止原样重试！请切换实现方案、修复前置依赖，或如实说明卡点请用户拍板。`,
      };
    }

    // 1. 相同动作+参数+结果重复 ≥ 4 次
    if (toolEvs.length >= 4) {
      const last4 = toolEvs.slice(-4);
      const sig = (e: StuckEvent) => `${e.tool}|${e.argsFp}|${e.outputFp}`;
      const firstSig = sig(last4[0]!);
      if (last4.every((e) => sig(e) === firstSig)) {
        return {
          stuck: true,
          pattern: "repeating_action_observation",
          reason: `连续 4 次执行完全相同的 ${last4[0]!.tool} 且返回无任何进展`,
          recoveryHint: `你已重复执行 ${last4[0]!.tool} 4 次且结果完全一致，请立即跳出循环，改换路径或直接汇总交付。`,
        };
      }
    }

    // 4. 两个动作来回乒乓震荡（A→B→A→B→A→B，≥ 6 步）
    if (toolEvs.length >= 6) {
      const last6 = toolEvs.slice(-6);
      const key = (e: StuckEvent) => `${e.tool}|${e.argsFp}`;
      const a = key(last6[0]!);
      const b = key(last6[1]!);
      if (
        a !== b &&
        key(last6[2]!) === a &&
        key(last6[3]!) === b &&
        key(last6[4]!) === a &&
        key(last6[5]!) === b
      ) {
        return {
          stuck: true,
          pattern: "alternating_loop",
          reason: `在 ${last6[0]!.tool} 与 ${last6[1]!.tool} 之间来回震荡 3 个周期无收敛`,
          recoveryHint: "检测到动作乒乓死循环（A↔B 反复震荡），请立即停止来回切换，重新审视根因或升级交由专业引擎一次收口。",
        };
      }
    }

    return { stuck: false };
  }
}
