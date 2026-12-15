/**
 * 灵境 2.0 · AI 反向空间投影工具协议（hud.*）
 *
 * 注册进 BotRuntime 的 ToolRegistry（原生 JSON Schema），
 * 同时导出给 Gemini Live / OpenAI Realtime 的 Function Calling 使用，
 * 让 AI 回答的同时能把 Diff、架构图、交互微应用、审批光盾、智能体微屏直接投影到用户视频屏幕上。
 */
import type { ToolRegistry } from "../tool-registry";
import type { HudProjectCommand, HudSlot, HudWidgetKind, RealmLayoutPreset } from "../../shared/realm-hud";

const VALID_SLOTS = new Set<HudSlot>([
  "left-top",
  "left-bottom",
  "right-top",
  "right-bottom",
  "center-stage",
  "floating",
]);

const VALID_KINDS = new Set<HudWidgetKind>([
  "fleet-live",
  "diff-review",
  "canvas-visual",
  "generative-widget",
  "approval-gate",
  "vision-callout",
  "telemetry-ring",
  "screen-pip",
]);

const VALID_LAYOUTS = new Set<RealmLayoutPreset>(["focus", "wings", "review"]);

export interface HudToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** 供 Gemini Live / OpenAI Realtime 共用的标准 Function Declarations */
export const REALM_HUD_TOOL_SPECS: HudToolSpec[] = [
  {
    name: "hud.project",
    description:
      "向用户当前的灵境全息空间投射一张可交互全息卡片（代码 Diff、架构图/Markdown画布、现场生成的交互 HTML 微组件、视觉靶心解析、智能体实时微屏或遥测微盘）。避免遮挡人脸安全区，默认投影至 right-top。",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string", description: "卡片唯一 ID（同 ID 重复调用即原地更新，如 diff-main / arch-map）" },
        kind: {
          type: "string",
          enum: ["diff-review", "canvas-visual", "generative-widget", "fleet-live", "approval-gate", "vision-callout", "telemetry-ring", "screen-pip"],
          description: "投影卡片类型",
        },
        slot: {
          type: "string",
          enum: ["right-top", "right-bottom", "left-top", "left-bottom", "center-stage", "floating"],
          description: "空间停靠位（默认 right-top，严禁遮挡中央人脸）",
        },
        title: { type: "string", description: "卡片标题（简明清晰，≤ 18 字）" },
        subtitle: { type: "string", description: "副标题或文件路径（可选）" },
        payload: {
          type: "object",
          description:
            "卡片数据：canvas-visual 传 { markdown, mermaid?, code?, lang? }；generative-widget 传 { html }；diff-review 传 { path, diffLines, summary }；vision-callout 传 { summary, highlights, confidence? }；telemetry-ring 传 { metrics: [{ label, value, tone? }] }",
        },
        pinned: { type: "boolean", description: "是否钉住不被自动淡出" },
        ttlMs: { type: "number", description: "自动淡出毫秒数（可选，不传则常驻）" },
      },
      required: ["kind", "title"],
    },
  },
  {
    name: "hud.focus",
    description: "将灵境中已投影的某张全息卡片切至当前阅读焦点；若需长时间阅读代码/长文，可设 expandReview=true 切入宽屏 0° 无倾角审阅排版。",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string", description: "目标卡片 ID" },
        expandReview: { type: "boolean", description: "是否展开为「专注审阅」宽屏画中画排版" },
      },
      required: ["widgetId"],
    },
  },
  {
    name: "hud.dismiss",
    description: "收起灵境中的某张全息卡片，或清空全部悬浮投影还用户纯净视野。",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string", description: "要关闭的卡片 ID；省略或传 all 则清空全部投影" },
      },
    },
  },
  {
    name: "hud.layout",
    description: "切换灵境三大空间人因排版模式：focus（沉浸对谈净空）/ wings（协作双翼）/ review（专注审阅画中画宽屏）。",
    parameters: {
      type: "object",
      properties: {
        preset: { type: "string", enum: ["focus", "wings", "review"], description: "目标排版预设" },
      },
      required: ["preset"],
    },
  },
];

export function normalizeHudCommand(name: string, args: Record<string, unknown>, source?: string): HudProjectCommand {
  if (name === "hud.layout" || name === "hud_layout") {
    const rawPreset = String(args.preset || args.layoutPreset || "wings") as RealmLayoutPreset;
    const layoutPreset = VALID_LAYOUTS.has(rawPreset) ? rawPreset : "wings";
    return { op: "layout", layoutPreset, source };
  }
  if (name === "hud.dismiss" || name === "hud_dismiss") {
    const widgetId = String(args.widgetId || "").trim();
    if (!widgetId || widgetId === "all" || widgetId === "*") {
      return { op: "clear", source };
    }
    return { op: "dismiss", widgetId, source };
  }
  if (name === "hud.focus" || name === "hud_focus") {
    return {
      op: "focus",
      widgetId: String(args.widgetId || "").trim() || undefined,
      layoutPreset: args.expandReview ? "review" : undefined,
      source,
    };
  }
  // hud.project
  const rawKind = String(args.kind || "canvas-visual") as HudWidgetKind;
  const kind: HudWidgetKind = VALID_KINDS.has(rawKind) ? rawKind : "canvas-visual";
  const rawSlot = String(args.slot || "right-top") as HudSlot;
  const slot: HudSlot = VALID_SLOTS.has(rawSlot) ? rawSlot : "right-top";
  const widgetId = String(args.widgetId || `hud-${kind}-${Date.now().toString(36)}`).slice(0, 64);
  const title = String(args.title || "全息信息").slice(0, 80);
  const subtitle = args.subtitle ? String(args.subtitle).slice(0, 140) : undefined;
  const payload =
    args.payload && typeof args.payload === "object" && !Array.isArray(args.payload)
      ? (args.payload as Record<string, unknown>)
      : {};
  const ttlMs = typeof args.ttlMs === "number" && args.ttlMs >= 2_000 ? Math.min(args.ttlMs, 600_000) : undefined;
  return {
    op: "project",
    widgetId,
    slot,
    kind,
    title,
    subtitle,
    payload,
    pinned: Boolean(args.pinned),
    ttlMs,
    source,
  };
}

/** 将 hud.* 四项空间投影工具注册进 BotRuntime 的 ToolRegistry */
export function registerRealmHudTools(
  registry: ToolRegistry,
  emit: (cmd: HudProjectCommand) => void,
): void {
  for (const spec of REALM_HUD_TOOL_SPECS) {
    registry.register(
      spec.name,
      `${spec.name}: ${spec.description}`,
      async (ctx) => {
        const cmd = normalizeHudCommand(spec.name, ctx.args ?? {}, ctx.bot?.name || ctx.bot?.id);
        emit(cmd);
        if (cmd.op === "project") {
          return { output: `已将全息卡片「${cmd.title}」（${cmd.kind} / id=${cmd.widgetId}）投影至灵境 ${cmd.slot} 槽位。` };
        }
        if (cmd.op === "layout") {
          return { output: `已切换灵境排版至「${cmd.layoutPreset}」模式。` };
        }
        if (cmd.op === "focus") {
          return { output: `已聚焦全息卡片 ${cmd.widgetId || ""}${cmd.layoutPreset === "review" ? " 并展开宽屏审阅视图" : ""}。` };
        }
        if (cmd.op === "clear") {
          return { output: "已清空灵境中的全部全息投影卡片。" };
        }
        return { output: `已收起全息卡片 ${cmd.widgetId}。` };
      },
      {
        native: true,
        readOnly: true,
        sideEffect: "none",
        schema: spec.parameters,
      },
    );
  }
}
