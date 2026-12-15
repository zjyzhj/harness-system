/**
 * 灵境 2.0 极限神经视觉引擎（真 MediaPipe GPU/WASM 神经网络 + 零延迟离线光学兜底）
 *
 * 三大神经网络实时运行于本机（通过 harness-model:// 协议零 CORS 流式加载 WASM 与本地缓存模型）：
 * 1. FaceLandmarker（52 维 ARKit Blendshapes + 4×4 面部旋转矩阵）：
 *    真实原地三轴转头（Yaw/Pitch/Roll）、左右眼独立眨眼、眼球微动、挑眉、鼓腮、微笑、真下颌张嘴 → 直驱 Live2D 全骨骼！
 * 2. ImageSegmenter（selfie_segmenter_landscape.tflite）：
 *    神经网络发丝+双臂级实时置信度遮罩，L1 人后全息星环真实穿过头肩与抬起的手臂背后！
 * 3. HandLandmarker（最多 2 只手 21×2 关节点）：
 *    真实 21 点骨架光束 + 6 大防误触隔空手势（单手捏合拖卡片 / 双手捏合缩放 / 竖拇指蓄力审批 / 立掌蓄力打断 / 挥手切排版 / 食指准星）！
 *
 * 模型尚未下载或 Air-Gap 未缓存时，自动无缝回退至零依赖离线光学引擎，绝不报错黑屏。
 */
import type { FaceRigState, RealmGestureKind, RealmHandLandmarkPoint, RealmHandSignal } from "@shared/realm-hud";

export const HAND_SKELETON_EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export interface NeuralCapabilitiesState {
  selfie: boolean;
  face: boolean;
  hand: boolean;
  loading: boolean;
  error?: string;
}

export function defaultFaceRig(): FaceRigState {
  return {
    yaw: 0,
    pitch: 0,
    roll: 0,
    lookX: 0,
    lookY: 0,
    eyeLeftOpen: 1,
    eyeRightOpen: 1,
    smile: 0.08,
    cheek: 0,
    browY: 0,
    mouthOpen: 0,
    mouthForm: 0.05,
    faceCenterX: 0.5,
    faceCenterY: 0.44,
    confidence: 0,
    source: "optical",
  };
}

export function defaultHandSignal(): RealmHandSignal {
  return {
    detected: false,
    gesture: "none",
    x: 0.5,
    y: 0.5,
    holdProgress: 0,
    neural: false,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function dist2d(a: RealmHandLandmarkPoint, b: RealmHandLandmarkPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 从 21 关节单手骨架判定高置信手势（防误触几何规则） */
function classifySingleHand(lms: RealmHandLandmarkPoint[]): {
  gesture: "pinch" | "open_palm" | "thumbs_up" | "point" | "none";
  cursorX: number;
  cursorY: number;
} {
  const wrist = lms[0]!;
  const thumbCmc = lms[2]!;
  const thumbIp = lms[3]!;
  const thumbTip = lms[4]!;
  const indexMcp = lms[5]!;
  const indexPip = lms[6]!;
  const indexTip = lms[8]!;
  const midPip = lms[10]!;
  const midTip = lms[12]!;
  const ringPip = lms[14]!;
  const ringTip = lms[16]!;
  const pinkyPip = lms[18]!;
  const pinkyTip = lms[20]!;

  // 以掌心尺度（手腕到中指掌关节）归一化所有距离，适应远近手距
  const palmSize = Math.max(0.06, dist2d(wrist, lms[9]!));
  const pinchDist = dist2d(thumbTip, indexTip) / palmSize;

  const isExtended = (tip: RealmHandLandmarkPoint, pip: RealmHandLandmarkPoint) =>
    dist2d(wrist, tip) > dist2d(wrist, pip) * 1.12;

  const indexUp = isExtended(indexTip, indexPip);
  const midUp = isExtended(midTip, midPip);
  const ringUp = isExtended(ringTip, ringPip);
  const pinkyUp = isExtended(pinkyTip, pinkyPip);
  const thumbOut = dist2d(thumbTip, indexMcp) > palmSize * 0.58;

  // 1) 拇指 + 食指捏合（Pinch）
  if (pinchDist < 0.34) {
    return {
      gesture: "pinch",
      cursorX: (thumbTip.x + indexTip.x) * 0.5,
      cursorY: (thumbTip.y + indexTip.y) * 0.5,
    };
  }

  // 2) 竖大拇指点赞批准（Thumbs Up）
  if (
    thumbTip.y < thumbIp.y - palmSize * 0.14 &&
    thumbTip.y < thumbCmc.y - palmSize * 0.2 &&
    !indexUp &&
    !midUp &&
    !ringUp &&
    !pinkyUp
  ) {
    return { gesture: "thumbs_up", cursorX: thumbTip.x, cursorY: thumbTip.y };
  }

  // 3) 五指张开立掌（Open Palm Barge-in）
  if (indexUp && midUp && ringUp && pinkyUp && thumbOut) {
    return { gesture: "open_palm", cursorX: lms[9]!.x, cursorY: lms[9]!.y };
  }

  // 4) 仅食指伸出（Point / 激光指点）
  if (indexUp && !midUp && !ringUp && !pinkyUp) {
    return { gesture: "point", cursorX: indexTip.x, cursorY: indexTip.y };
  }

  return { gesture: "none", cursorX: lms[9]!.x, cursorY: lms[9]!.y };
}

export class OpticalVisionEngine {
  private readonly w = 96;
  private readonly h = 54;
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D | null;
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D | null;
  private bgModel: Float32Array | null = null;
  private prevMask: Float32Array;
  private prevFrame: Uint8Array | null = null;
  private rig: FaceRigState = defaultFaceRig();
  private hand: RealmHandSignal = defaultHandSignal();
  private lastFrameTs = 0;

  // MediaPipe 神经视觉实例（按需加载，支持热启停）
  private mpFileset: any = null;
  private mpFace: any = null;
  private mpHand: any = null;
  private mpSelfie: any = null;
  private selfieMaskIdx = -1;
  private neuralMaskImg: ImageData | null = null;
  private neuralState: NeuralCapabilitiesState = { selfie: false, face: false, hand: false, loading: false };
  private lastVideoTs = -1;

  // 手势防误触蓄力与挥手历史状态机
  private holdGesture: RealmGestureKind = "none";
  private holdStartAt = 0;
  private lastActionAt = 0;
  private swipeHistory: Array<{ x: number; t: number }> = [];
  private prevTwoHandDist: number | null = null;

  // 帧率热降级看门狗
  private fpsSamples = 0;
  private fpsWindowStart = performance.now();
  private lowFpsStreak = 0;
  private currentFps = 60;
  private tier: "full" | "balanced" | "lite" = "full";

  constructor() {
    this.sampleCanvas = document.createElement("canvas");
    this.sampleCanvas.width = this.w;
    this.sampleCanvas.height = this.h;
    this.sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });

    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = this.w;
    this.maskCanvas.height = this.h;
    this.maskCtx = this.maskCanvas.getContext("2d");

    this.prevMask = new Float32Array(this.w * this.h);
  }

  getMaskCanvas(): HTMLCanvasElement {
    return this.maskCanvas;
  }

  getFaceRig(): FaceRigState {
    return this.rig;
  }

  getHandSignal(): RealmHandSignal {
    return this.hand;
  }

  getNeuralState(): NeuralCapabilitiesState {
    return this.neuralState;
  }

  getThermalStats(): { fps: number; tier: "full" | "balanced" | "lite" } {
    return { fps: this.currentFps, tier: this.tier };
  }

  /** 按已缓存的本地模型清单热初始化真实 MediaPipe GPU/WASM 神经网络 */
  async initNeuralModels(cfg: {
    wasmBaseUrl: string;
    models: Array<{ id: "selfie" | "face" | "hand"; cached: boolean; modelUrl: string }>;
  }): Promise<NeuralCapabilitiesState> {
    const wantSelfie = cfg.models.find((m) => m.id === "selfie" && m.cached);
    const wantFace = cfg.models.find((m) => m.id === "face" && m.cached);
    const wantHand = cfg.models.find((m) => m.id === "hand" && m.cached);
    if (!wantSelfie && !wantFace && !wantHand) {
      return this.neuralState;
    }
    this.neuralState = { ...this.neuralState, loading: true, error: undefined };
    try {
      const mp = await import("@mediapipe/tasks-vision");
      if (!this.mpFileset) {
        this.mpFileset = await mp.FilesetResolver.forVisionTasks(cfg.wasmBaseUrl);
      }

      const createWithFallback = async <T,>(factory: (delegate: "GPU" | "CPU") => Promise<T>): Promise<T> => {
        try {
          return await factory("GPU");
        } catch {
          return await factory("CPU");
        }
      };

      if (wantSelfie && !this.mpSelfie) {
        this.mpSelfie = await createWithFallback((delegate) =>
          mp.ImageSegmenter.createFromOptions(this.mpFileset, {
            baseOptions: { modelAssetPath: wantSelfie.modelUrl, delegate },
            runningMode: "VIDEO",
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          }),
        );
        const labels: string[] = typeof this.mpSelfie?.getLabels === "function" ? this.mpSelfie.getLabels() : [];
        const personIdx = labels.findIndex((l) => /selfie|person|foreground|human|portrait/i.test(l));
        this.selfieMaskIdx = personIdx >= 0 ? personIdx : -1;
      }

      if (wantFace && !this.mpFace) {
        this.mpFace = await createWithFallback((delegate) =>
          mp.FaceLandmarker.createFromOptions(this.mpFileset, {
            baseOptions: { modelAssetPath: wantFace.modelUrl, delegate },
            runningMode: "VIDEO",
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
          }),
        );
      }

      if (wantHand && !this.mpHand) {
        this.mpHand = await createWithFallback((delegate) =>
          mp.HandLandmarker.createFromOptions(this.mpFileset, {
            baseOptions: { modelAssetPath: wantHand.modelUrl, delegate },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.55,
          }),
        );
      }

      this.neuralState = {
        selfie: Boolean(this.mpSelfie),
        face: Boolean(this.mpFace),
        hand: Boolean(this.mpHand),
        loading: false,
      };
    } catch (err) {
      this.neuralState = {
        ...this.neuralState,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
    return this.neuralState;
  }

  tickFps(now: number): { fps: number; tier: "full" | "balanced" | "lite"; changed: boolean } {
    this.fpsSamples++;
    const elapsed = now - this.fpsWindowStart;
    if (elapsed < 1000) {
      return { fps: this.currentFps, tier: this.tier, changed: false };
    }
    const fps = Math.round((this.fpsSamples * 1000) / elapsed);
    this.currentFps = fps;
    this.fpsSamples = 0;
    this.fpsWindowStart = now;

    const prevTier = this.tier;
    if (fps < 32) {
      this.lowFpsStreak++;
      if (this.lowFpsStreak >= 3) {
        this.tier = this.tier === "full" ? "balanced" : "lite";
        this.lowFpsStreak = 0;
      }
    } else if (fps >= 50) {
      this.lowFpsStreak = 0;
      if (this.tier === "lite") this.tier = "balanced";
      else if (this.tier === "balanced") this.tier = "full";
    }
    return { fps, tier: this.tier, changed: prevTier !== this.tier };
  }

  analyze(
    video: HTMLVideoElement | null,
    opts: { now: number; needMask: boolean; needGesture: boolean; micLevel: number },
  ): { triggeredGesture: RealmGestureKind } {
    let triggeredGesture: RealmGestureKind = "none";
    const { now, needMask, needGesture, micLevel } = opts;

    const minInterval = this.tier === "lite" ? 80 : this.tier === "balanced" ? 45 : 33;
    if (now - this.lastFrameTs < minInterval) {
      return { triggeredGesture };
    }
    this.lastFrameTs = now;

    const blinkFallback = Math.sin(now * 0.00085) > 0.985 ? 0.06 : 1;

    if (!video || video.readyState < 2 || !video.videoWidth) {
      this.rig.eyeLeftOpen = blinkFallback;
      this.rig.eyeRightOpen = blinkFallback;
      this.rig.mouthOpen += (micLevel * 0.9 - this.rig.mouthOpen) * 0.35;
      return { triggeredGesture };
    }

    // MediaPipe VIDEO 模式要求单调递增整数时间戳
    const mpTs = Math.max(this.lastVideoTs + 1, Math.round(now));
    this.lastVideoTs = mpTs;

    // 1) 真 52 维 ARKit 面捕（FaceLandmarker）
    let faceHandledByNeural = false;
    if (this.mpFace) {
      try {
        const res = this.mpFace.detectForVideo(video, mpTs);
        const lms = res?.faceLandmarks?.[0];
        if (lms && lms.length > 10) {
          faceHandledByNeural = true;
          const nose = lms[1]!;
          const mx = 1 - nose.x; // 镜像前置镜头
          const my = nose.y;
          this.rig.faceCenterX += (mx - this.rig.faceCenterX) * 0.35;
          this.rig.faceCenterY += (my - this.rig.faceCenterY) * 0.35;

          // 4×4 面部 3D 变换矩阵精确提取欧拉角（原地转头 / 点头 / 歪头）
          const mat = res?.facialTransformationMatrixes?.[0]?.data as Float32Array | number[] | undefined;
          if (mat && mat.length >= 16) {
            const r00 = mat[0]!, r10 = mat[1]!, r20 = mat[2]!;
            const r01 = mat[4]!, r11 = mat[5]!;
            const r02 = mat[8]!, r12 = mat[9]!, r22 = mat[10]!;
            const rawPitch = Math.atan2(-r12, Math.hypot(r02, r22));
            const rawYaw = Math.atan2(r02, r22);
            const rawRoll = Math.atan2(r10, r00);
            const _unused = r01 + r11 + r20;
            void _unused;
            const normYaw = clamp(-rawYaw / 0.55, -1, 1);
            const normPitch = clamp(rawPitch / 0.45, -1, 1);
            const normRoll = clamp(-rawRoll, -0.55, 0.55);
            this.rig.yaw += (normYaw - this.rig.yaw) * 0.42;
            this.rig.pitch += (normPitch - this.rig.pitch) * 0.42;
            this.rig.roll += (normRoll - this.rig.roll) * 0.38;
          } else {
            const dyaw = clamp((mx - 0.5) * 3.0, -1, 1);
            const dpitch = clamp((my - 0.44) * 2.8, -1, 1);
            this.rig.yaw += (dyaw - this.rig.yaw) * 0.3;
            this.rig.pitch += (dpitch - this.rig.pitch) * 0.3;
          }

          // 52 维 ARKit Blendshapes（左右独立眨眼 / 眼球视线 / 挑眉 / 微笑 / 鼓腮 / 真下颌张嘴）
          const cats = res?.faceBlendshapes?.[0]?.categories as Array<{ categoryName: string; score: number }> | undefined;
          if (cats && cats.length > 0) {
            const bs: Record<string, number> = {};
            for (const c of cats) bs[c.categoryName] = c.score;
            const blinkL = bs.eyeBlinkRight ?? 0; // 镜像左右眼对齐
            const blinkR = bs.eyeBlinkLeft ?? 0;
            const eyeOpenL = clamp(1 - blinkL * 1.25, 0, 1);
            const eyeOpenR = clamp(1 - blinkR * 1.25, 0, 1);
            const lookX = clamp(
              ((bs.eyeLookOutLeft ?? 0) - (bs.eyeLookInLeft ?? 0) + (bs.eyeLookInRight ?? 0) - (bs.eyeLookOutRight ?? 0)) * 0.85,
              -1,
              1,
            );
            const lookY = clamp(
              ((bs.eyeLookUpLeft ?? 0) + (bs.eyeLookUpRight ?? 0) - (bs.eyeLookDownLeft ?? 0) - (bs.eyeLookDownRight ?? 0)) * 0.85,
              -1,
              1,
            );
            const smile = clamp(((bs.mouthSmileLeft ?? 0) + (bs.mouthSmileRight ?? 0)) * 0.65, 0, 1);
            const cheek = clamp(Math.max(bs.cheekPuff ?? 0, ((bs.cheekSquintLeft ?? 0) + (bs.cheekSquintRight ?? 0)) * 0.5), 0, 1);
            const browY = clamp((bs.browInnerUp ?? 0) * 1.2 - ((bs.browDownLeft ?? 0) + (bs.browDownRight ?? 0)) * 0.6, -1, 1);
            const jaw = clamp((bs.jawOpen ?? 0) * 1.35, 0, 1);
            const pucker = ((bs.mouthPucker ?? 0) + (bs.mouthFunnel ?? 0)) * 0.5;
            const mouthForm = clamp(smile - pucker, -1, 1);

            this.rig.eyeLeftOpen += (eyeOpenL - this.rig.eyeLeftOpen) * 0.55;
            this.rig.eyeRightOpen += (eyeOpenR - this.rig.eyeRightOpen) * 0.55;
            this.rig.lookX += (lookX - this.rig.lookX) * 0.4;
            this.rig.lookY += (lookY - this.rig.lookY) * 0.4;
            this.rig.smile += (smile - this.rig.smile) * 0.35;
            this.rig.cheek += (cheek - this.rig.cheek) * 0.35;
            this.rig.browY += (browY - this.rig.browY) * 0.35;
            this.rig.mouthOpen += (Math.max(jaw, micLevel * 1.25) - this.rig.mouthOpen) * 0.48;
            this.rig.mouthForm += (mouthForm - this.rig.mouthForm) * 0.35;
          }
          this.rig.confidence = 0.98;
          this.rig.source = "neural";
        } else {
          this.rig.confidence *= 0.85;
        }
      } catch {
        /* 退回轻量兜底 */
      }
    }

    // 2) 发丝级 AI 人像抠像（ImageSegmenter，零拷贝回调模式避免每帧内存拷贝泄漏）
    let maskHandledByNeural = false;
    if (needMask && this.mpSelfie && this.maskCtx) {
      try {
        this.mpSelfie.segmentForVideo(video, mpTs, (seg: any) => {
          const masks = seg?.confidenceMasks;
          if (!masks || masks.length === 0) return;
          const idx =
            this.selfieMaskIdx >= 0 && this.selfieMaskIdx < masks.length
              ? this.selfieMaskIdx
              : masks.length - 1;
          const mask = masks[idx];
          if (!mask || !this.maskCtx) return;
          const mw = mask.width;
          const mh = mask.height;
          if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
            this.maskCanvas.width = mw;
            this.maskCanvas.height = mh;
            this.neuralMaskImg = null;
          }
          if (!this.neuralMaskImg || this.neuralMaskImg.width !== mw || this.neuralMaskImg.height !== mh) {
            this.neuralMaskImg = this.maskCtx.createImageData(mw, mh);
          }
          const probs = mask.getAsFloat32Array();
          const d = this.neuralMaskImg.data;
          for (let y = 0; y < mh; y++) {
            const rowOff = y * mw;
            for (let x = 0; x < mw; x++) {
              // 镜像翻转 X 对齐前置摄像头
              const srcIdx = rowOff + (mw - 1 - x);
              const p = probs[srcIdx] ?? 0;
              const alpha = Math.round(clamp((p - 0.18) * 1.55, 0, 1) * 255);
              const o = (rowOff + x) * 4;
              d[o] = 255;
              d[o + 1] = 255;
              d[o + 2] = 255;
              d[o + 3] = alpha;
            }
          }
          this.maskCtx.putImageData(this.neuralMaskImg, 0, 0);
          maskHandledByNeural = true;
        });
      } catch {
        /* 退回离线抠像 */
      }
    }

    // 3) 真 21 关节隔空手势操控（HandLandmarker，支持双手捏合缩放 / 单手捏合拖卡片 / 竖拇指审批 / 立掌打断 / 挥手切排版）
    let handHandledByNeural = false;
    if (needGesture && this.mpHand) {
      try {
        const hres = this.mpHand.detectForVideo(video, mpTs);
        const rawHands = (hres?.landmarks ?? []) as Array<Array<{ x: number; y: number }>>;
        handHandledByNeural = true;

        if (rawHands.length === 0) {
          this.hand = { detected: false, gesture: "none", x: this.hand.x, y: this.hand.y, holdProgress: 0, hands: [], neural: true };
          this.holdGesture = "none";
          this.holdStartAt = 0;
          this.prevTwoHandDist = null;
          this.swipeHistory = [];
        } else {
          // 全部镜像坐标对齐屏幕
          const mirroredHands: RealmHandLandmarkPoint[][] = rawHands.map((pts) =>
            pts.map((pt) => ({ x: 1 - pt.x, y: pt.y })),
          );
          const classified = mirroredHands.map((pts) => classifySingleHand(pts));

          // 3A. 双手同时捏合 → 空间无级缩放
          if (classified.length >= 2 && classified[0]!.gesture === "pinch" && classified[1]!.gesture === "pinch") {
            const d = Math.hypot(
              classified[0]!.cursorX - classified[1]!.cursorX,
              classified[0]!.cursorY - classified[1]!.cursorY,
            );
            const zoomDelta = this.prevTwoHandDist !== null ? clamp((d - this.prevTwoHandDist) * 2.8, -0.15, 0.15) : 0;
            this.prevTwoHandDist = d;
            this.hand = {
              detected: true,
              gesture: "two_hand_zoom",
              x: (classified[0]!.cursorX + classified[1]!.cursorX) * 0.5,
              y: (classified[0]!.cursorY + classified[1]!.cursorY) * 0.5,
              holdProgress: 1,
              zoomDelta,
              hands: mirroredHands,
              neural: true,
            };
            this.holdGesture = "none";
            this.holdStartAt = 0;
          } else {
            this.prevTwoHandDist = null;
            const primary = classified[0]!;
            const sx = this.hand.detected ? this.hand.x + (primary.cursorX - this.hand.x) * 0.45 : primary.cursorX;
            const sy = this.hand.detected ? this.hand.y + (primary.cursorY - this.hand.y) * 0.45 : primary.cursorY;

            // 检测水平快挥切排版（仅张开手掌或非捏合态，防止拖卡片误触发挥手）
            if (primary.gesture === "open_palm" || primary.gesture === "none") {
              this.swipeHistory.push({ x: sx, t: now });
              this.swipeHistory = this.swipeHistory.filter((item) => now - item.t <= 280);
              if (this.swipeHistory.length >= 3 && now - this.lastActionAt > 950) {
                const dx = sx - this.swipeHistory[0]!.x;
                if (Math.abs(dx) > 0.23) {
                  triggeredGesture = dx > 0 ? "swipe_right" : "swipe_left";
                  this.lastActionAt = now;
                  this.swipeHistory = [];
                  this.holdGesture = "none";
                  this.holdStartAt = 0;
                }
              }
            } else {
              this.swipeHistory = [];
            }

            // 防误触蓄力状态机（立掌 380ms 打断；竖大拇指 520ms 隔空批准）
            let holdProgress = 0;
            if (primary.gesture === "open_palm" || primary.gesture === "thumbs_up") {
              const requiredMs = primary.gesture === "thumbs_up" ? 520 : 380;
              if (this.holdGesture !== primary.gesture) {
                this.holdGesture = primary.gesture;
                this.holdStartAt = now;
              }
              holdProgress = clamp((now - this.holdStartAt) / requiredMs, 0, 1);
              if (holdProgress >= 1 && now - this.lastActionAt > 1200) {
                triggeredGesture = primary.gesture;
                this.lastActionAt = now;
                this.holdStartAt = now + 9999; // 需放下手再重新蓄力，杜绝连发
              }
            } else {
              this.holdGesture = "none";
              this.holdStartAt = 0;
              if (primary.gesture === "pinch") holdProgress = 1;
            }

            this.hand = {
              detected: true,
              gesture: triggeredGesture !== "none" ? triggeredGesture : primary.gesture,
              x: sx,
              y: sy,
              holdProgress,
              hands: mirroredHands,
              neural: true,
            };
          }
        }
      } catch {
        /* 退回离线运动手势 */
      }
    }

    if (!needGesture) {
      this.hand = { ...defaultHandSignal(), neural: Boolean(this.mpHand) };
    }

    // 若全部三项均已由神经网络接管，直接跳过离线像素扫描，省 CPU！
    if (faceHandledByNeural && (!needMask || maskHandledByNeural) && (!needGesture || handHandledByNeural)) {
      return { triggeredGesture };
    }

    // ---- 离线轻量光学兜底（未下载模型或 Air-Gap 零缓存时仍平滑运行） ----
    if (!this.sampleCtx) return { triggeredGesture };
    this.sampleCtx.save();
    this.sampleCtx.scale(-1, 1);
    this.sampleCtx.drawImage(video, -this.w, 0, this.w, this.h);
    this.sampleCtx.restore();

    const img = this.sampleCtx.getImageData(0, 0, this.w, this.h);
    const data = img.data;
    const len = this.w * this.h;

    if (!this.bgModel) {
      this.bgModel = new Float32Array(3);
      let rSum = 0, gSum = 0, bSum = 0, cnt = 0;
      for (let y = 0; y < this.h; y++) {
        for (let x = 0; x < this.w; x++) {
          if (x < 10 || x >= this.w - 10 || y < 6) {
            const o = (y * this.w + x) * 4;
            rSum += data[o]!; gSum += data[o + 1]!; bSum += data[o + 2]!; cnt++;
          }
        }
      }
      this.bgModel[0] = rSum / Math.max(1, cnt);
      this.bgModel[1] = gSum / Math.max(1, cnt);
      this.bgModel[2] = bSum / Math.max(1, cnt);
    }

    const runOpticalMask = needMask && !maskHandledByNeural && Boolean(this.maskCtx);
    if (runOpticalMask && (this.maskCanvas.width !== this.w || this.maskCanvas.height !== this.h)) {
      this.maskCanvas.width = this.w;
      this.maskCanvas.height = this.h;
    }

    let skinX = 0, skinY = 0, skinW = 0;
    let handMotionX = 0, handMotionY = 0, handMotionCount = 0;
    const curLuma = new Uint8Array(len);
    const maskImg = runOpticalMask && this.maskCtx ? this.maskCtx.createImageData(this.w, this.h) : null;
    const bgR = this.bgModel[0]!, bgG = this.bgModel[1]!, bgB = this.bgModel[2]!;
    let edgeR = 0, edgeG = 0, edgeB = 0, edgeCnt = 0;

    for (let y = 0; y < this.h; y++) {
      const ny = y / this.h;
      for (let x = 0; x < this.w; x++) {
        const nx = x / this.w;
        const idx = y * this.w + x;
        const o = idx * 4;
        const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
        const luma = (r * 77 + g * 150 + b * 29) >> 8;
        curLuma[idx] = luma;

        if ((x < 8 || x >= this.w - 8) && y < Math.floor(this.h * 0.45)) {
          edgeR += r; edgeG += g; edgeB += b; edgeCnt++;
        }

        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        const isSkin = cb >= 76 && cb <= 130 && cr >= 132 && cr <= 178 && luma > 42;

        if (!faceHandledByNeural && isSkin && nx > 0.22 && nx < 0.78 && ny > 0.08 && ny < 0.72) {
          const weight = 1.2 - Math.hypot(nx - 0.5, ny - 0.42);
          if (weight > 0) {
            skinX += nx * weight; skinY += ny * weight; skinW += weight;
          }
        }

        if (needGesture && !handHandledByNeural && this.prevFrame) {
          const md = Math.abs(luma - this.prevFrame[idx]!);
          if (md > 26 && (Math.abs(nx - this.rig.faceCenterX) > 0.14 || ny > this.rig.faceCenterY + 0.16)) {
            handMotionX += nx; handMotionY += ny; handMotionCount++;
          }
        }

        if (maskImg) {
          const dx = (nx - this.rig.faceCenterX) / 0.28;
          const dyHead = (ny - this.rig.faceCenterY) / 0.26;
          const dyTorso = (ny - Math.min(0.95, this.rig.faceCenterY + 0.44)) / 0.42;
          const dxTorso = (nx - this.rig.faceCenterX) / 0.38;
          const geoPrior = Math.max(0, 1 - Math.min(Math.hypot(dx, dyHead), Math.hypot(dxTorso, dyTorso)));
          const bgDiff = Math.hypot(r - bgR, g - bgG, b - bgB) / 140;
          const rawAlpha = isSkin
            ? Math.min(1, geoPrior * 1.45 + 0.35)
            : Math.min(1, Math.max(0, geoPrior * 0.9 + bgDiff * 0.45 - 0.22));
          const smoothed = this.prevMask[idx]! * 0.65 + rawAlpha * 0.35;
          this.prevMask[idx] = smoothed;
          const aByte = Math.round(clamp((smoothed - 0.24) * 2.2, 0, 1) * 255);
          maskImg.data[o] = 255; maskImg.data[o + 1] = 255; maskImg.data[o + 2] = 255; maskImg.data[o + 3] = aByte;
        }
      }
    }

    this.prevFrame = curLuma;
    if (edgeCnt > 0 && this.bgModel) {
      this.bgModel[0] = this.bgModel[0]! * 0.97 + (edgeR / edgeCnt) * 0.03;
      this.bgModel[1] = this.bgModel[1]! * 0.97 + (edgeG / edgeCnt) * 0.03;
      this.bgModel[2] = this.bgModel[2]! * 0.97 + (edgeB / edgeCnt) * 0.03;
    }

    if (maskImg && this.maskCtx) {
      const rawA = new Uint8Array(len);
      for (let i = 0; i < len; i++) rawA[i] = maskImg.data[i * 4 + 3]!;
      for (let y = 1; y < this.h - 1; y++) {
        for (let x = 1; x < this.w - 1; x++) {
          const i = y * this.w + x;
          const avg =
            (rawA[i - this.w - 1]! + rawA[i - this.w]! + rawA[i - this.w + 1]! +
             rawA[i - 1]! + rawA[i]! * 2 + rawA[i + 1]! +
             rawA[i + this.w - 1]! + rawA[i + this.w]! + rawA[i + this.w + 1]!) / 10;
          maskImg.data[i * 4 + 3] = Math.round(avg);
        }
      }
      this.maskCtx.putImageData(maskImg, 0, 0);
    }

    if (!faceHandledByNeural) {
      if (skinW > 12) {
        const fx = skinX / skinW;
        const fy = skinY / skinW;
        this.rig.faceCenterX += (fx - this.rig.faceCenterX) * 0.16;
        this.rig.faceCenterY += (fy - this.rig.faceCenterY) * 0.16;
        const targetYaw = clamp((this.rig.faceCenterX - 0.5) * 3.2, -1, 1);
        const targetPitch = clamp((this.rig.faceCenterY - 0.42) * 3.0, -1, 1);
        this.rig.yaw += (targetYaw - this.rig.yaw) * 0.18;
        this.rig.pitch += (targetPitch - this.rig.pitch) * 0.18;
        this.rig.roll += (targetYaw * 0.14 - this.rig.roll) * 0.14;
        this.rig.lookX = this.rig.yaw;
        this.rig.lookY = this.rig.pitch;
        this.rig.confidence = Math.min(1, skinW / 45);
      } else {
        this.rig.confidence *= 0.92;
      }
      this.rig.eyeLeftOpen = blinkFallback;
      this.rig.eyeRightOpen = blinkFallback;
      this.rig.mouthOpen += (Math.min(1, micLevel * 1.65) - this.rig.mouthOpen) * 0.38;
      this.rig.source = "optical";
    }

    if (needGesture && !handHandledByNeural) {
      if (handMotionCount >= 22) {
        const hx = handMotionX / handMotionCount;
        const hy = handMotionY / handMotionCount;
        this.hand.detected = true;
        this.hand.x += (hx - this.hand.x) * 0.35;
        this.hand.y += (hy - this.hand.y) * 0.35;
        this.hand.neural = false;
        this.swipeHistory.push({ x: this.hand.x, t: now });
        this.swipeHistory = this.swipeHistory.filter((item) => now - item.t <= 300);
        if (this.swipeHistory.length >= 3 && now - this.lastActionAt > 950) {
          const dx = this.hand.x - this.swipeHistory[0]!.x;
          if (Math.abs(dx) > 0.25) {
            this.lastActionAt = now;
            triggeredGesture = dx > 0 ? "swipe_right" : "swipe_left";
            this.hand.gesture = triggeredGesture;
            this.hand.holdProgress = 1;
            this.swipeHistory = [];
          }
        }
      } else {
        this.hand = defaultHandSignal();
      }
    }

    return { triggeredGesture };
  }

  reset() {
    this.bgModel = null;
    this.prevFrame = null;
    this.prevMask.fill(0);
    this.rig = defaultFaceRig();
    this.hand = defaultHandSignal();
    this.prevTwoHandDist = null;
    this.swipeHistory = [];
  }

  dispose() {
    try { this.mpFace?.close?.(); } catch { /* ignore */ }
    try { this.mpHand?.close?.(); } catch { /* ignore */ }
    try { this.mpSelfie?.close?.(); } catch { /* ignore */ }
    this.mpFace = null;
    this.mpHand = null;
    this.mpSelfie = null;
    this.mpFileset = null;
  }
}
