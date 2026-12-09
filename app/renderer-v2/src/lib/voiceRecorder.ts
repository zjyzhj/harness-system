import { getBridge } from "./bridge";

export interface ActiveMicRecording {
  /** 停止录音并导出为 16kHz 单声道 WAV（失败时自动退回原始录音格式） */
  stop: () => Promise<{ buffer: ArrayBuffer; mime: string }>;
  /** 立即放弃本次录音并释放麦克风指示灯 */
  cancel: () => void;
}

function encodeMono16kWav(samples: Float32Array): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // Mono = 1
  view.setUint32(24, 16000, true); // Sample rate = 16000
  view.setUint32(28, 16000 * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample = 16
  writeAscii(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

async function blobTo16kMonoWav(blob: Blob): Promise<{ buffer: ArrayBuffer; mime: string }> {
  const rawBuf = await blob.arrayBuffer();
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return { buffer: rawBuf, mime: blob.type || "audio/webm" };
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
      const targetLen = Math.max(1, Math.ceil(decoded.duration * 16000));
      const offline = new OfflineAudioContext(1, targetLen, 16000);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      const pcm = rendered.getChannelData(0);
      return { buffer: encodeMono16kWav(pcm), mime: "audio/wav" };
    } finally {
      void ctx.close().catch(() => {});
    }
  } catch {
    return { buffer: rawBuf, mime: blob.type || "audio/webm" };
  }
}

/**
 * 启动桌面端实时麦克风采集（自动申请 macOS 麦克风权限，停止后重采样为 16kHz 单声道 WAV）
 */
export async function startMicRecording(): Promise<ActiveMicRecording> {
  const api = getBridge();
  const granted = await api?.voice?.micAccess?.().catch(() => true);
  if (granted === false) {
    throw new Error("麦克风权限未开启，请在「系统设置 → 隐私与安全性 → 麦克风」中允许访问");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前环境不支持麦克风音频采集");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : MediaRecorder.isTypeSupported("audio/mp4")
      ? "audio/mp4"
      : "";

  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  let cancelled = false;

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  recorder.start(150);

  const releaseTracks = () => {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {}
    });
  };

  return {
    cancel: () => {
      cancelled = true;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {}
      releaseTracks();
    },
    stop: () =>
      new Promise<{ buffer: ArrayBuffer; mime: string }>((resolve, reject) => {
        if (cancelled) {
          releaseTracks();
          reject(new Error("录音已取消"));
          return;
        }
        const finalize = async () => {
          releaseTracks();
          if (chunks.length === 0) {
            reject(new Error("未采集到音频数据，请说话后再点击完成"));
            return;
          }
          const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
          resolve(await blobTo16kMonoWav(blob));
        };
        if (recorder.state === "inactive") {
          void finalize();
        } else {
          recorder.onstop = () => void finalize();
          recorder.onerror = () => {
            releaseTracks();
            reject(new Error("麦克风录音中断"));
          };
          recorder.stop();
        }
      }),
  };
}

// ---- 全局单例 TTS 语音播报控制器 ----

let currentPlayingId: string | null = null;
let currentAudio: HTMLAudioElement | null = null;
let currentListener: ((state: "idle" | "loading" | "playing") => void) | null = null;

export function stopActiveSpeech() {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {}
    currentAudio = null;
  }
  if (typeof window !== "undefined" && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
  const prevCb = currentListener;
  currentPlayingId = null;
  currentListener = null;
  prevCb?.("idle");
}

export async function toggleSpeechPlayback(
  id: string,
  text: string,
  onStateChange: (state: "idle" | "loading" | "playing") => void,
): Promise<void> {
  if (currentPlayingId === id) {
    stopActiveSpeech();
    return;
  }
  stopActiveSpeech();
  currentPlayingId = id;
  currentListener = onStateChange;
  onStateChange("loading");

  try {
    const res = await getBridge()?.voice?.synthesize?.(text);
    if (currentPlayingId !== id) return;

    if (res?.ok && res.dataUrl) {
      const audio = new Audio(res.dataUrl);
      currentAudio = audio;
      audio.onended = () => {
        if (currentPlayingId === id) stopActiveSpeech();
      };
      audio.onerror = () => {
        if (currentPlayingId === id) stopActiveSpeech();
      };
      onStateChange("playing");
      await audio.play();
      return;
    }

    if (typeof window !== "undefined" && window.speechSynthesis) {
      const utter = new SpeechSynthesisUtterance(text.slice(0, 800));
      utter.lang = /[\u4e00-\u9fff]/.test(text) ? "zh-CN" : "en-US";
      utter.onend = () => {
        if (currentPlayingId === id) stopActiveSpeech();
      };
      utter.onerror = () => {
        if (currentPlayingId === id) stopActiveSpeech();
      };
      onStateChange("playing");
      window.speechSynthesis.speak(utter);
      return;
    }

    stopActiveSpeech();
    throw new Error(res?.error || "当前环境无可用语音播报引擎");
  } catch (err) {
    if (currentPlayingId === id) stopActiveSpeech();
    throw err;
  }
}
