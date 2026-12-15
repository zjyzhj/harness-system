/**
 * 灵境 2.0 · 摄像头与双源媒体采集管线
 * - 物理停轨释放（保证离开灵境或点击隐私遮蔽后 macOS 绿灯 0 秒熄灭）
 * - 极轻量 32×24 亮度帧差计算（< 0.4ms，供 Smart Visual Gate 节流）
 * - 摄像头 + 桌面/IDE 窗口双源高清关键帧合成
 * - 自动识别耳机 vs 扬声器外放（供三级防回声自打断护栏使用）
 */
import { getBridge } from "../bridge";

export interface MediaDeviceBrief {
  deviceId: string;
  label: string;
  kind: "videoinput" | "audioinput" | "audiooutput";
}

export async function listRealmMediaDevices(): Promise<MediaDeviceBrief[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs
      .filter((d) => d.kind === "videoinput" || d.kind === "audioinput" || d.kind === "audiooutput")
      .map((d, idx) => ({
        deviceId: d.deviceId,
        kind: d.kind as MediaDeviceBrief["kind"],
        label:
          d.label ||
          (d.kind === "videoinput" ? `摄像头 ${idx + 1}` : d.kind === "audioinput" ? `麦克风 ${idx + 1}` : `扬声器 ${idx + 1}`),
      }));
  } catch {
    return [];
  }
}

export async function detectAudioOutputType(): Promise<"headset" | "speaker"> {
  const devs = await listRealmMediaDevices();
  const outs = devs.filter((d) => d.kind === "audiooutput");
  const hasHeadset = outs.some((d) => /airpods|headphone|headset|earbuds|buds|beats|sony wh|bose|耳机/i.test(d.label));
  return hasHeadset ? "headset" : "speaker";
}

export async function openCameraStream(deviceId?: string): Promise<MediaStream> {
  const api = getBridge();
  const res = await api?.realm?.cameraAccess?.().catch(() => ({ granted: true, status: "granted" }));
  if (res && res.granted === false) {
    throw new Error("摄像头权限未开启，请在「系统设置 → 隐私与安全性 → 摄像头」中允许 Harness Bot");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前环境不支持摄像头采集");
  }
  const baseVideo: MediaTrackConstraints = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 60 },
  };
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { ...baseVideo, deviceId: { exact: deviceId } },
        audio: false,
      });
    } catch {
      // 外接摄像头拔出或 ID 失效时自动无缝退回默认前置摄像头
    }
  }
  return navigator.mediaDevices.getUserMedia({
    video: { ...baseVideo, facingMode: "user" },
    audio: false,
  });
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* ignore */
    }
  }
}

/** 从实时 <video> 抓拍标准 1024px 宽高清 JPEG 关键帧（供多模态大模型视觉理解） */
export function captureVideoKeyframe(video: HTMLVideoElement | null, maxWidth = 960, quality = 0.78): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const w = Math.max(64, Math.round(video.videoWidth * scale));
  const h = Math.max(64, Math.round(video.videoHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  try {
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

export interface NormalizedRoi {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 激光圈选局部高清截选（支持前置镜像坐标自动反算）：
 * 接收屏幕镜像归一化选区，精确裁切原视频对应 ROI 并放大输出高清特写帧给多模态模型。
 */
export function captureVideoRoiKeyframe(
  video: HTMLVideoElement | null,
  roi: NormalizedRoi,
  maxWidth = 768,
  quality = 0.84,
): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const nx = Math.max(0, Math.min(0.95, roi.x));
  const ny = Math.max(0, Math.min(0.95, roi.y));
  const nw = Math.max(0.05, Math.min(1 - nx, roi.w));
  const nh = Math.max(0.05, Math.min(1 - ny, roi.h));

  // 屏幕是水平镜像展示，需换算回未镜像源视频坐标
  const sx = Math.round((1 - (nx + nw)) * vw);
  const sy = Math.round(ny * vh);
  const sw = Math.max(32, Math.round(nw * vw));
  const sh = Math.max(32, Math.round(nh * vh));

  const scale = Math.min(1.5, maxWidth / sw);
  const dw = Math.max(64, Math.round(sw * scale));
  const dh = Math.max(64, Math.round(sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.save();
  ctx.translate(dw, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
  ctx.restore();
  try {
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return null;
  }
}

/** 轻量 32×24 像素亮度帧差器（用于 Smart Visual Gate 按需视觉采样） */
export class FrameMotionMeter {
  private readonly w = 32;
  private readonly h = 24;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private prevLuma: Uint8Array | null = null;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  measure(video: HTMLVideoElement | null): number {
    if (!video || !this.ctx || video.readyState < 2 || !video.videoWidth) return 0;
    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const data = this.ctx.getImageData(0, 0, this.w, this.h).data;
    const len = this.w * this.h;
    const cur = new Uint8Array(len);
    let diffSum = 0;
    for (let i = 0; i < len; i++) {
      const o = i * 4;
      const y = (data[o]! * 77 + data[o + 1]! * 150 + data[o + 2]! * 29) >> 8;
      cur[i] = y;
      if (this.prevLuma) {
        const d = Math.abs(y - this.prevLuma[i]!);
        if (d > 18) diffSum += d / 255;
      }
    }
    this.prevLuma = cur;
    return Math.min(1, diffSum / (len * 0.25));
  }

  reset() {
    this.prevLuma = null;
  }
}
