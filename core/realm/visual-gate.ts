/**
 * 灵境 2.0 · 智能视觉帧预算网关（Smart Visual Gate）
 *
 * 解决持续 1fps 发图导致的 Token 爆炸与隐私风险：
 * - on-demand（默认，省 ~92% Token）：仅当用户说出视觉相关语义词、手动触发扫描或画面剧烈变化时采样关键帧；
 * - adaptive：在活跃对话窗内按低频冷却 + 像素差分采样；
 * - always：每轮附带最新镜头/屏幕帧；
 * - off：纯语音/文本交互，绝不附带图像帧。
 * - Air-Gap 护栏：隐私飞行模式下仅允许发送给本机地址（127.0.0.1 / localhost），云端端点自动阻断图像外发。
 */

export type VisionPolicy = "on-demand" | "adaptive" | "always" | "off";

const VISUAL_INTENT_RE =
  /你看|看看|瞧瞧|画面|镜头|摄像头|手里|手上|这个东西|这是什么|屏幕|界面|页面|报错|截图|白板|草图|图纸|代码里|上面写|look at|see this|my screen|camera|holding|what is this|show you|on screen/i;

export interface VisualGateInput {
  policy: VisionPolicy;
  userText?: string;
  explicitScan?: boolean;
  /** 画面帧差归一化值（0 ~ 1，由前端轻量缩略图计算） */
  motionDelta?: number;
  /** 目标供应商是否为本机端点 */
  isLocalEndpoint?: boolean;
  /** 当前系统是否开启 Air-Gap 隐私飞行模式 */
  airGapMode?: boolean;
  /** 距上次发图经过毫秒数 */
  elapsedSinceLastFrameMs?: number;
}

export interface VisualGateDecision {
  allowFrame: boolean;
  reason: string;
  blockedByAirGap?: boolean;
}

export function isLocalUrl(baseUrl?: string): boolean {
  const u = String(baseUrl || "").trim().toLowerCase();
  if (!u) return false;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/.test(u) ||
    /^wss?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/.test(u);
}

export function hasVisualIntent(text?: string): boolean {
  return Boolean(text && VISUAL_INTENT_RE.test(text));
}

export function evaluateVisualGate(input: VisualGateInput): VisualGateDecision {
  if (input.policy === "off") {
    return { allowFrame: false, reason: "视觉采样已关闭（纯音频隐私模式）" };
  }
  if (input.airGapMode && !input.isLocalEndpoint) {
    return {
      allowFrame: false,
      blockedByAirGap: true,
      reason: "Air-Gap 隐私飞行模式已阻止向云端发送视频画面（仅允许本机视觉模型）",
    };
  }
  if (input.explicitScan) {
    return { allowFrame: true, reason: "用户主动触发视觉关键帧扫描" };
  }
  if (input.policy === "always") {
    return { allowFrame: true, reason: "视觉策略为每轮同步画面" };
  }
  if (hasVisualIntent(input.userText)) {
    return { allowFrame: true, reason: "检测到视觉指代意图，已按需采样高清关键帧" };
  }
  if (input.policy === "adaptive") {
    const elapsed = input.elapsedSinceLastFrameMs ?? Infinity;
    const motion = input.motionDelta ?? 0;
    if (motion >= 0.14 && elapsed >= 4_000) {
      return { allowFrame: true, reason: "画面出现显著变化且已过冷却窗口，自动补采一帧" };
    }
    if (elapsed >= 15_000) {
      return { allowFrame: true, reason: "自适应巡航保活采样" };
    }
    return { allowFrame: false, reason: "画面无显著变化，跳过重复发图以节省视觉 Token" };
  }
  // on-demand 默认模式
  const motion = input.motionDelta ?? 0;
  if (motion >= 0.32 && (input.elapsedSinceLastFrameMs ?? Infinity) >= 8_000) {
    return { allowFrame: true, reason: "镜头画面出现大幅物体变化，自动附带参考帧" };
  }
  return { allowFrame: false, reason: "按需视觉模式：本轮无视觉指代，零图像 Token 消耗" };
}
