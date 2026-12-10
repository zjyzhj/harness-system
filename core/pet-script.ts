/**
 * 桌宠节拍脚本：把一句话/特效展开成短序列（娱乐向，不占 bot 工作回合）。
 */
import { PET_ACTIONS, type PetActName } from "./pet-director";
import { inferEffectFromPhrase } from "./pet-effects";

export const PET_MOVE_TARGETS = [
  "left", "right", "up", "down", "center",
  "top-left", "top-right", "bottom-left", "bottom-right",
  "edge-left", "edge-right", "cursor", "home", "stroll",
] as const;
export type PetMoveTarget = (typeof PET_MOVE_TARGETS)[number];

export type PetBeat =
  | { type: "action"; action: PetActName; hold?: number }
  | { type: "move"; to: PetMoveTarget; distancePx?: number; durationMs?: number }
  | { type: "fx"; phrase: string }
  | { type: "say"; text: string; title?: string }
  | { type: "wait"; ms: number };

const MAX_BEATS = 6;
const EXPLICIT_FX_BEAT_RE =
  /大招|必杀|龟派|气功|冲击波|开大|光束|激光|射线|能量波|龙息|吐息|光环|气场|护盾|烟花|火球|爆炸|波纹|星星|闪|亮晶晶|震动|抖|特效|魔法|雷电|彩虹|星屑/;

/** 常见娱乐短语 → 节拍（规则快路径；非明确娱乐/特效短语返回 null，绝不劫持普通工作话术） */
export function expandPhraseToBeats(phrase: string): PetBeat[] | null {
  const t = phrase.trim();
  if (!t) return null;

  if (/大招|必杀|龟派|气功|冲击波|开大/.test(t)) {
    return [
      { type: "action", action: "celebrate", hold: 1 },
      { type: "fx", phrase: t },
      { type: "action", action: "jump", hold: 2 },
      { type: "say", text: "嘿！看招～", title: "特效" },
    ];
  }
  if (/比心|爱心|心动/.test(t)) {
    return [
      { type: "fx", phrase: t.includes("比心") ? t : "比心" },
      { type: "action", action: "celebrate", hold: 2 },
      { type: "say", text: "比心！", title: "特效" },
    ];
  }
  if (/睡觉|晚安|眯一/.test(t)) {
    return [
      { type: "say", text: "那我眯一会儿…", title: "休息" },
      { type: "action", action: "sleep", hold: 8 },
    ];
  }
  if (/加油|冲|打气/.test(t)) {
    return [
      { type: "action", action: "celebrate", hold: 2 },
      { type: "fx", phrase: "气场" },
      { type: "say", text: "加油！我在呢。", title: "打气" },
    ];
  }
  if (EXPLICIT_FX_BEAT_RE.test(t) && !/^(跳|走|睡|想|工作)/.test(t)) {
    const inferred = inferEffectFromPhrase(t);
    if (inferred) {
      return [
        { type: "fx", phrase: t },
        { type: "action", action: "celebrate", hold: 2 },
      ];
    }
  }
  return null;
}

/** 解析模型/导演返回的 beats JSON 数组 */
export function parseBeats(raw: unknown): PetBeat[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PetBeat[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const j = item as Record<string, unknown>;
    const type = String(j.type || "");
    if (type === "action") {
      const action = String(j.action || "").toLowerCase() as PetActName;
      if (!PET_ACTIONS.includes(action)) continue;
      const rawHold = j.hold != null ? Number(j.hold) : j.holdSec != null ? Number(j.holdSec) : undefined;
      const hold = Number.isFinite(rawHold) ? Math.min(30, Math.max(0.5, rawHold!)) : undefined;
      out.push({ type: "action", action, hold });
    } else if (type === "move") {
      const to = String(j.to || j.target || "").toLowerCase() as PetMoveTarget;
      if (!PET_MOVE_TARGETS.includes(to)) continue;
      const rawDist = j.distancePx != null ? Number(j.distancePx) : undefined;
      const distancePx = Number.isFinite(rawDist) ? Math.min(900, Math.max(40, Math.round(rawDist!))) : undefined;
      const rawDur = j.durationMs != null ? Number(j.durationMs) : undefined;
      const durationMs = Number.isFinite(rawDur) ? Math.min(3500, Math.max(250, Math.round(rawDur!))) : undefined;
      out.push({ type: "move", to, distancePx, durationMs });
    } else if (type === "fx") {
      const phrase = String(j.phrase || j.text || "").trim();
      if (phrase) out.push({ type: "fx", phrase: phrase.slice(0, 40) });
    } else if (type === "say") {
      const text = String(j.text || "").trim();
      if (text) out.push({ type: "say", text: text.slice(0, 80), title: j.title ? String(j.title).slice(0, 20) : undefined });
    } else if (type === "wait") {
      const ms = Number(j.ms ?? j.delayMs ?? 0);
      if (ms > 0) out.push({ type: "wait", ms: Math.min(3000, Math.max(100, ms)) });
    }
    if (out.length >= MAX_BEATS) break;
  }
  return out.length ? out : null;
}

/** 从模型整段文本里抠 beats */
export function parseBeatsFromText(raw: string): PetBeat[] | null {
  const cleaned = (raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    return parseBeats(JSON.parse(cleaned.slice(start, end + 1)));
  } catch {
    return null;
  }
}

/** 估算整段脚本时长（宿主调度用） */
export function estimateScriptMs(beats: PetBeat[]): number {
  let ms = 0;
  for (const b of beats) {
    if (b.type === "wait") ms += Math.max(0, b.ms);
    else if (b.type === "action") ms += Math.min(30, Math.max(0.5, b.hold ?? 2)) * 1000;
    else if (b.type === "move") ms += Math.min(3500, Math.max(400, b.durationMs ?? 1100));
    else if (b.type === "fx") ms += 1800;
    else if (b.type === "say") ms += 1200;
  }
  return Math.min(12_000, Math.max(800, ms));
}

export const PET_SCRIPT_MAX_BEATS = MAX_BEATS;
