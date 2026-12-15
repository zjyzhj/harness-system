/**
 * 灵境 2.0 · 本地 MediaPipe 神经视觉模型资产管理（真 52 维面捕 / 真 21 关节手势 / 发丝级人像抠像）
 *
 * - 本地缓存目录：<home>/models/mediapipe/
 * - 原子写入（.tmp → rename）+ 最小字节校验，绝不残留损坏模型；
 * - 严格遵守 Air-Gap 隐私飞行模式：开启时仅允许读取已缓存本地模型，绝不发起外网请求；
 * - 严格文件名白名单，供 Electron `harness-model://` 自定义协议安全零延迟提供 WASM 与模型文件。
 */
import { existsSync, mkdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type MediaPipeModelId = "selfie" | "face" | "hand";

export interface MediaPipeModelSpec {
  id: MediaPipeModelId;
  label: string;
  fileName: string;
  minBytes: number;
  approxMb: number;
  urls: string[];
}

export const MEDIAPIPE_MODELS: Record<MediaPipeModelId, MediaPipeModelSpec> = {
  selfie: {
    id: "selfie",
    label: "发丝级 AI 人像抠像（Selfie Segmenter）",
    fileName: "selfie_segmenter_landscape.tflite",
    minBytes: 150_000,
    approxMb: 0.25,
    urls: [
      "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite",
    ],
  },
  face: {
    id: "face",
    label: "52 维 ARKit 逐帧面捕（Face Landmarker）",
    fileName: "face_landmarker.task",
    minBytes: 2_500_000,
    approxMb: 3.75,
    urls: [
      "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    ],
  },
  hand: {
    id: "hand",
    label: "21 关节隔空手势操控（Hand Landmarker）",
    fileName: "hand_landmarker.task",
    minBytes: 5_000_000,
    approxMb: 7.8,
    urls: [
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    ],
  },
};

export const ALLOWED_WASM_FILES = new Set([
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_module_internal.js",
  "vision_wasm_module_internal.wasm",
]);

export interface MediaPipeModelStatus {
  id: MediaPipeModelId;
  label: string;
  fileName: string;
  approxMb: number;
  cached: boolean;
  sizeBytes: number;
  modelUrl: string;
}

export interface MediaPipeDownloadProgress {
  id: MediaPipeModelId;
  phase: "downloading" | "ready" | "error";
  receivedBytes: number;
  totalBytes: number;
  pct: number;
  error?: string;
}

export class MediaPipeAssetManager {
  private readonly dir: string;
  private inflight = new Map<MediaPipeModelId, Promise<MediaPipeModelStatus>>();

  constructor(homeDir: string) {
    this.dir = join(homeDir, "models", "mediapipe");
  }

  get cacheDir(): string {
    return this.dir;
  }

  pathOf(id: MediaPipeModelId): string {
    return join(this.dir, MEDIAPIPE_MODELS[id].fileName);
  }

  isCached(id: MediaPipeModelId): boolean {
    const p = this.pathOf(id);
    if (!existsSync(p)) return false;
    try {
      return statSync(p).size >= MEDIAPIPE_MODELS[id].minBytes;
    } catch {
      return false;
    }
  }

  /** 安全校验模型文件名（仅允许白名单内 3 个模型） */
  resolveCachedTaskFile(fileName: string): string | null {
    const spec = Object.values(MEDIAPIPE_MODELS).find((m) => m.fileName === fileName);
    if (!spec) return null;
    const p = join(this.dir, spec.fileName);
    if (!existsSync(p)) return null;
    return p;
  }

  statusAll(): MediaPipeModelStatus[] {
    return (Object.keys(MEDIAPIPE_MODELS) as MediaPipeModelId[]).map((id) => {
      const spec = MEDIAPIPE_MODELS[id];
      const p = this.pathOf(id);
      let sizeBytes = 0;
      let cached = false;
      if (existsSync(p)) {
        try {
          sizeBytes = statSync(p).size;
          cached = sizeBytes >= spec.minBytes;
        } catch {
          /* ignore */
        }
      }
      return {
        id,
        label: spec.label,
        fileName: spec.fileName,
        approxMb: spec.approxMb,
        cached,
        sizeBytes,
        modelUrl: `harness-model://task/${spec.fileName}`,
      };
    });
  }

  async ensureModel(
    id: MediaPipeModelId,
    opts?: {
      airGapMode?: boolean;
      onProgress?: (ev: MediaPipeDownloadProgress) => void;
    },
  ): Promise<MediaPipeModelStatus> {
    if (this.isCached(id)) {
      const cur = this.statusAll().find((x) => x.id === id)!;
      opts?.onProgress?.({ id, phase: "ready", receivedBytes: cur.sizeBytes, totalBytes: cur.sizeBytes, pct: 100 });
      return cur;
    }
    if (opts?.airGapMode) {
      throw new Error(`Air-Gap 隐私飞行模式已阻止下载 ${MEDIAPIPE_MODELS[id].label}（请先在非飞行模式下缓存至本机）`);
    }
    const existing = this.inflight.get(id);
    if (existing) return existing;

    const job = this.downloadInternal(id, opts?.onProgress).finally(() => {
      this.inflight.delete(id);
    });
    this.inflight.set(id, job);
    return job;
  }

  private async downloadInternal(
    id: MediaPipeModelId,
    onProgress?: (ev: MediaPipeDownloadProgress) => void,
  ): Promise<MediaPipeModelStatus> {
    const spec = MEDIAPIPE_MODELS[id];
    mkdirSync(this.dir, { recursive: true });
    const dest = this.pathOf(id);
    const tmp = `${dest}.tmp-${Date.now().toString(36)}`;
    let lastErr: unknown;

    for (const url of spec.urls) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length") || 0);
        const reader = res.body?.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        if (reader) {
          let lastEmit = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const now = Date.now();
              if (now - lastEmit >= 120) {
                lastEmit = now;
                const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
                onProgress?.({ id, phase: "downloading", receivedBytes: received, totalBytes: total, pct });
              }
            }
          }
        } else {
          const ab = await res.arrayBuffer();
          const u8 = new Uint8Array(ab);
          chunks.push(u8);
          received = u8.byteLength;
        }

        const merged = Buffer.concat(chunks);
        if (merged.byteLength < spec.minBytes) {
          throw new Error(`模型体积校验失败（${merged.byteLength} < ${spec.minBytes}）`);
        }
        writeFileSync(tmp, merged);
        renameSync(tmp, dest);

        onProgress?.({ id, phase: "ready", receivedBytes: merged.byteLength, totalBytes: merged.byteLength, pct: 100 });
        return this.statusAll().find((x) => x.id === id)!;
      } catch (err) {
        lastErr = err;
        try {
          if (existsSync(tmp)) unlinkSync(tmp);
        } catch {
          /* ignore */
        }
      }
    }

    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    onProgress?.({ id, phase: "error", receivedBytes: 0, totalBytes: 0, pct: 0, error: msg });
    throw new Error(`下载 ${spec.label} 失败：${msg}`);
  }
}
