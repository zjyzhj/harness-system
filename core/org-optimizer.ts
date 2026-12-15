/**
 * 活组织自进化诊断引擎（Living Organization Self-Optimizer）
 * 基于真实运行遥测（各岗位实质产出、空转拦截、超时/卡死、权限摩擦、角色重叠），
 * 自动识别组织结构病灶并输出可一键落盘（且支持快照回滚）的精准调优补丁。
 */
import type { Bot } from "./types";
import { effectiveActivationTags } from "./execution-guard";

export interface BotRuntimeTelemetry {
  botId: string;
  productiveCalls: number;
  coordCalls: number;
  productiveMs: number;
  coordMs: number;
  specialistSkips: number;
  stuckTriggers: number;
  timeoutCount: number;
  permissionBlocks: number;
}

export interface OrgOptimizationSuggestion {
  id: string;
  severity: "high" | "medium" | "low";
  kind: "convert_dormant" | "tighten_evaluator" | "merge_evaluators" | "reduce_permission_friction" | "fix_coordinator_roi";
  title: string;
  evidence: string;
  recommendation: string;
  targetBotId?: string;
  patch?: Partial<Pick<Bot, "roleKind" | "activationTags" | "readOnlyBoundary" | "computer">> & {
    permissionMode?: "ask" | "auto" | "always";
  };
}

export interface OrgHealthReport {
  score: number;
  analyzedBots: number;
  suggestions: OrgOptimizationSuggestion[];
  generatedAt: number;
}

export function analyzeOrgHealth(
  bots: Bot[],
  telemetry: BotRuntimeTelemetry[] = [],
): OrgHealthReport {
  const visible = bots.filter((b) => !b.hidden);
  const telMap = new Map(telemetry.map((t) => [t.botId, t]));
  const suggestions: OrgOptimizationSuggestion[] = [];
  let score = 100;

  // 1. 检查多只读终审官冗余叠床架屋
  const evaluators = visible.filter(
    (b) =>
      b.roleKind === "evaluator" ||
      b.readOnlyBoundary ||
      /审阅|合规|红队|审计|质检|风控|验收/i.test(`${b.name} ${b.role || ""}`),
  );
  if (evaluators.length >= 3) {
    score -= 12;
    suggestions.push({
      id: "merge-evaluators",
      severity: "medium",
      kind: "merge_evaluators",
      title: `存在 ${evaluators.length} 位审阅/合规/验收岗，易造成多头重复审核`,
      evidence: `涉及：${evaluators.map((e) => e.name).join("、")}`,
      recommendation: "建议精简为 1 位「独立终审官」统一承接质量与合规验收，降低跨岗传话延迟。",
    });
  }

  for (const b of visible) {
    const t = telMap.get(b.id);
    const isEval = b.roleKind === "evaluator" || /审阅|合规|红队|审计|风控/i.test(`${b.name} ${b.role || ""}`);

    // 2. 审阅官未启用物理只读隔离或误开宿主机 GUI
    if (isEval && (!b.readOnlyBoundary || b.computer === "host")) {
      score -= 15;
      suggestions.push({
        id: `tighten-${b.id}`,
        severity: "high",
        kind: "tighten_evaluator",
        title: `独立终审岗「${b.name}」未开启物理只读边界`,
        evidence: `readOnlyBoundary=${Boolean(b.readOnlyBoundary)}, computer=${b.computer ?? "off"}`,
        recommendation: "一键收紧为 roleKind=evaluator、readOnlyBoundary=true、computer=off，确保只审不写。",
        targetBotId: b.id,
        patch: { roleKind: "evaluator", readOnlyBoundary: true, computer: "off" },
      });
    }

    // 3. 窄专岗未设休眠标签或频繁零产出空转
    const inferredTags = effectiveActivationTags(b);
    if (
      b.roleKind !== "specialist" &&
      !b.isMaster &&
      (inferredTags.length > 0 || (t && t.specialistSkips >= 2) || (t && t.coordCalls >= 4 && t.productiveCalls === 0))
    ) {
      score -= 10;
      const tags = inferredTags.length > 0 ? inferredTags : [b.name.replace(/专员|专家|官/g, "").trim()].filter(Boolean);
      suggestions.push({
        id: `dormant-${b.id}`,
        severity: "medium",
        kind: "convert_dormant",
        title: `「${b.name}」适合转为按需唤醒休眠专岗`,
        evidence: t
          ? `近期实质产出 ${t.productiveCalls} 次 / 协调 ${t.coordCalls} 次 / 跳过 ${t.specialistSkips} 次`
          : `岗位定位属窄领域专岗，建议绑定触发关键词按需激活`,
        recommendation: `一键设为 roleKind="specialist" 并绑定 activationTags，无关任务 0ms 自动跳过。`,
        targetBotId: b.id,
        patch: { roleKind: "specialist", activationTags: tags.length ? tags : undefined },
      });
    }

    // 4. 生产执行岗频繁卡在权限弹窗 / 超时卡死
    if (t && t.permissionBlocks >= 3 && !isEval) {
      score -= 8;
      suggestions.push({
        id: `perm-${b.id}`,
        severity: "medium",
        kind: "reduce_permission_friction",
        title: `执行岗「${b.name}」多次被权限弹窗打断（${t.permissionBlocks} 次）`,
        evidence: `累计权限阻塞 ${t.permissionBlocks} 次，显著拉低无人值守连续性`,
        recommendation: "建议将其权限调整为安全自动（auto），并在长程任务开启工作区 Scoped Lease 租约。",
        targetBotId: b.id,
        patch: { permissionMode: "auto" },
      });
    }

    // 5. 总控连续卡死或超时
    if (t && (t.stuckTriggers >= 2 || t.timeoutCount >= 2)) {
      score -= 10;
      suggestions.push({
        id: `stuck-${b.id}`,
        severity: "high",
        kind: "fix_coordinator_roi",
        title: `「${b.name}」近期出现 ${t.stuckTriggers} 次卡死 / ${t.timeoutCount} 次超时`,
        evidence: `实质调用 ${t.productiveCalls} 次 · 协调 ${t.coordCalls} 次`,
        recommendation: "建议开启 Autopilot Clean-Room 跨里程碑接力，将长任务拆为独立波次并绑定明确 verifyRecipe。",
        targetBotId: b.id,
      });
    }
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    analyzedBots: visible.length,
    suggestions,
    generatedAt: Date.now(),
  };
}
