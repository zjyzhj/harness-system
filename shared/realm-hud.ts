/**
 * 灵境 2.0 · J.A.R.V.I.S. 全息空间指挥舱共享协议类型
 * 供 core/、app/host/、app/preload.ts 与 app/renderer-v2/ 统一引用。
 */

export type RealmMode = "spatial" | "presence";

export type RealmLayoutPreset = "focus" | "wings" | "review";

export type RealmOpticalTone = "obsidian" | "warm" | "tactical";

export type RealmAvatarMode = "real" | "vtuber" | "companion";

export type RealmVoiceState = "idle" | "listening" | "thinking" | "speaking";

export type RealmEmotionTag = "neutral" | "joy" | "proud" | "focus" | "warn" | "empathetic" | "shy";

export type HudSlot =
  | "left-top"
  | "left-bottom"
  | "right-top"
  | "right-bottom"
  | "center-stage"
  | "floating";

export type HudWidgetKind =
  | "fleet-live"
  | "diff-review"
  | "canvas-visual"
  | "generative-widget"
  | "approval-gate"
  | "vision-callout"
  | "telemetry-ring"
  | "screen-pip";

export interface HudWidgetItem {
  id: string;
  slot: HudSlot;
  kind: HudWidgetKind;
  title: string;
  subtitle?: string;
  payload: Record<string, unknown>;
  pinned?: boolean;
  source?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt?: number;
}

export interface HudProjectCommand {
  op: "project" | "update" | "focus" | "dismiss" | "layout" | "clear";
  widgetId?: string;
  slot?: HudSlot;
  kind?: HudWidgetKind;
  title?: string;
  subtitle?: string;
  payload?: Record<string, unknown>;
  layoutPreset?: RealmLayoutPreset;
  pinned?: boolean;
  ttlMs?: number;
  source?: string;
}

/** 标准化面部驱动骨骼状态（兼容 MediaPipe 52 维 Blendshapes → Live2D Cubism 4 & 3D VRM） */
export interface FaceRigState {
  /** 头部偏航角（-1 左 ~ +1 右） */
  yaw: number;
  /** 头部俯仰角（-1 上 ~ +1 下） */
  pitch: number;
  /** 头部侧倾角（弧度） */
  roll: number;
  /** 视线水平/垂直方向（-1 ~ +1） */
  lookX: number;
  lookY: number;
  /** 左右眼睁开度（0 闭眼 ~ 1 全睁） */
  eyeLeftOpen: number;
  eyeRightOpen: number;
  /** 微笑程度（0 ~ 1） */
  smile: number;
  /** 鼓腮/脸颊（0 ~ 1） */
  cheek: number;
  /** 眉毛上下偏移（-1 皱眉 ~ +1 扬眉） */
  browY: number;
  /** 张嘴幅度（0 ~ 1） */
  mouthOpen: number;
  /** 口型宽窄（-1 嘟嘴 ~ +1 咧嘴） */
  mouthForm: number;
  /** 人脸在归一化画面中的中心位置（0 ~ 1） */
  faceCenterX: number;
  faceCenterY: number;
  /** 检测置信度（0 ~ 1） */
  confidence: number;
  /** 驱动源：neural = 真实 MediaPipe 52 维 Blendshapes；optical = 离线轻量兜底 */
  source: "neural" | "optical";
}

export type RealmGestureKind =
  | "none"
  | "point"
  | "pinch"
  | "two_hand_zoom"
  | "open_palm"
  | "thumbs_up"
  | "swipe_left"
  | "swipe_right";

export interface RealmHandLandmarkPoint {
  x: number;
  y: number;
}

export interface RealmHandSignal {
  detected: boolean;
  gesture: RealmGestureKind;
  /** 归一化屏幕坐标（0 ~ 1，已镜像对齐前置镜头） */
  x: number;
  y: number;
  /** 蓄力进度（0 ~ 1，满 1 触发确认动作防误触） */
  holdProgress: number;
  /** 双手缩放增量（仅双手捏合时非 0） */
  zoomDelta?: number;
  /** 21 关节真实骨架坐标（支持最多 2 只手），供全息手部光束渲染 */
  hands?: RealmHandLandmarkPoint[][];
  /** 是否由真实 21 关节神经网络驱动 */
  neural?: boolean;
}

export type RealmRealtimeProtocol = "stream-pipeline" | "gemini-live" | "openai-realtime";

export interface RealmRealtimeConfig {
  protocol: RealmRealtimeProtocol;
  /** 云端或自建中转 Realtime 地址（留空用协议官方默认） */
  baseUrl?: string;
  /** 加密存储，返回前端时脱敏为 "***" */
  apiKey?: string;
  /** 如 gemini-2.5-flash-native-audio-preview / gpt-4o-realtime-preview */
  model?: string;
  /** 语音音色名，如 Aoede / Puck / alloy / shimmer */
  voice?: string;
  /** 视觉采帧策略：按需（省 92% Token）/ 自适应 / 持续 / 关闭 */
  visionPolicy?: "on-demand" | "adaptive" | "always" | "off";
  /** 主进程自动从已有模型供应商识别到的可复用原生全双工配置（只读提示，密钥绝不出主进程） */
  inheritedProvider?: {
    protocol: "gemini-live" | "openai-realtime";
    providerId: string;
    providerName: string;
    model: string;
    voice: string;
  } | null;
}

export interface RealmRealtimeEvent {
  sessionId: string;
  type:
    | "connected"
    | "disconnected"
    | "audio_chunk"
    | "transcript_delta"
    | "transcript_done"
    | "user_transcript"
    | "tool_call"
    | "interrupted"
    | "emotion"
    | "error";
  text?: string;
  audioBase64?: string;
  mime?: string;
  sampleRate?: number;
  emotion?: RealmEmotionTag;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  error?: string;
}

export interface RealmSpatialSettings {
  mode: RealmMode;
  layout: RealmLayoutPreset;
  opticalTone: RealmOpticalTone;
  avatarMode: RealmAvatarMode;
  avatarSkinId: string;
  depthLayering: boolean;
  headParallax: boolean;
  gestureControl: boolean;
  calmMotion: boolean;
  visionPolicy: "on-demand" | "adaptive" | "always" | "off";
  speakerEchoGuard: "auto" | "headset" | "speaker";
  /** 进入灵境时若系统权限已授权，是否自动开启摄像头与麦克风（默认关闭，尊重用户自主决定） */
  autoStartMedia?: boolean;
  selectedCameraId?: string;
  selectedMicId?: string;
  screenShareSourceId?: string;
  boundBotId?: string;
}

export interface RealmVisualMemoryInput {
  botId: string;
  title: string;
  summary: string;
  decisions?: string[];
  createIssue?: boolean;
  frameDataUrl?: string;
}

export interface RealmStreamDeltaEvent {
  turnId: string;
  sessionId: string;
  presenceId?: string;
  botId?: string;
  type: "text_delta" | "sentence" | "audio" | "emotion" | "done" | "error";
  text?: string;
  audioDataUrl?: string;
  audioPath?: string;
  engine?: string;
  emotion?: RealmEmotionTag;
  error?: string;
}
