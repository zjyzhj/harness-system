/**
 * 零配置本地 + 云端双模语音引擎（STT 语音转文字 + TTS 语音播报）
 *
 * 1. STT（语音转文字）：
 *    - 若用户显式配置了有效的云端 / 自建 Whisper 接口（含 API Key 或本地 127.0.0.1 地址），优先调用；
 *    - 否则（或云端失败时）自动无缝回退到本机离线 ONNX Whisper（@huggingface/transformers Xenova/whisper-base，首次自动走国内/官方镜像缓存到本地 models 目录，无需任何 API Key）。
 *    - 支持直接解析 16kHz 单声道 WAV（PCM16 / Float32），或通过 macOS 内置 /usr/bin/afconvert 与 ffmpeg 自动归一化任意 .m4a/.mp3/.webm/.ogg/.mp4/.mov 音频。
 *
 * 2. TTS（语音合成朗读）：
 *    - 自动清洗 Markdown 代码块、链接与符号，朗读自然不念标点符号名；
 *    - 若用户配置了云端 / 本地 OpenAI 兼容 /audio/speech 接口则优先调用；
 *    - 否则零配置使用 macOS 原生神经语音 /usr/bin/say（中文自动选 Tingting，英文选系统默认语音）直出 AAC (.m4a) DataURL，桌面端与手机伴侣均可直接播放。
 */

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join } from "node:path";
import { apiFetch } from "./image-tool";

const HF_HOSTS = ["https://hf-mirror.com/", "https://huggingface.co/"];
const FFMPEG_CANDIDATES = ["ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];

export interface AsrConfigInput {
  mode?: "local" | "api";
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface TtsConfigInput {
  mode?: "local" | "api";
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  /** macOS 原生语音音色（auto / Tingting / Meijia / Sinji / Eddy / Shelley） */
  localVoice?: string;
  /** macOS 原生语音语速（每分钟词数，如 165 / 195 / 235） */
  localRate?: number;
}

function resolveWhisperCacheDir(): string {
  const dotHomeModels = join(homedir(), ".harness-bot", "models");
  if (existsSync(join(dotHomeModels, "Xenova", "whisper-base"))) {
    return dotHomeModels;
  }
  const cacheModels = join(homedir(), "Library", "Caches", "harness-bot", "models");
  if (existsSync(join(cacheModels, "Xenova", "whisper-base"))) {
    return cacheModels;
  }
  mkdirSync(dotHomeModels, { recursive: true });
  return dotHomeModels;
}

export function isLocalWhisperCached(): boolean {
  return (
    existsSync(join(homedir(), ".harness-bot", "models", "Xenova", "whisper-base")) ||
    existsSync(join(homedir(), "Library", "Caches", "harness-bot", "models", "Xenova", "whisper-base"))
  );
}

let whisperPipePromise: Promise<any> | null = null;

async function getLocalWhisperPipeline(): Promise<any> {
  whisperPipePromise ??= (async () => {
    const t = await import("@huggingface/transformers");
    t.env.cacheDir = resolveWhisperCacheDir();
    let lastErr: unknown;
    for (const host of HF_HOSTS) {
      try {
        t.env.remoteHost = host;
        return await t.pipeline("automatic-speech-recognition", "Xenova/whisper-base", {
          dtype: "q8",
        });
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  })().catch((err) => {
    whisperPipePromise = null;
    throw err;
  });
  return whisperPipePromise;
}

/**
 * 纯内存解析 16kHz 单声道 WAV（支持 IEEE Float32 format=3 与 PCM Int16 format=1）。
 * 若采样率不是 16000 或多声道则返回 null，交由 afconvert / ffmpeg 转换。
 */
export function tryParse16kMonoWav(buf: Buffer): Float32Array | null {
  if (buf.length < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataStart = -1;
  let dataLen = 0;

  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const chunkStart = pos + 8;
    if (id === "fmt " && size >= 16 && chunkStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(chunkStart);
      channels = buf.readUInt16LE(chunkStart + 2);
      sampleRate = buf.readUInt32LE(chunkStart + 4);
      bitsPerSample = buf.readUInt16LE(chunkStart + 14);
      // 兼容 Apple CoreAudio / afconvert 输出的 WAVE_FORMAT_EXTENSIBLE (0xFFFE)，真实编码在 SubFormat 首 2 字节
      if (audioFormat === 0xfffe && size >= 26 && chunkStart + 26 <= buf.length) {
        audioFormat = buf.readUInt16LE(chunkStart + 24);
      }
    } else if (id === "data") {
      dataStart = chunkStart;
      dataLen = Math.min(size, buf.length - chunkStart);
      break;
    }
    pos = chunkStart + size + (size % 2);
  }

  if (dataStart < 0 || channels !== 1 || sampleRate !== 16000) return null;

  if (audioFormat === 3 && bitsPerSample === 32) {
    const count = Math.floor(dataLen / 4);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = buf.readFloatLE(dataStart + i * 4);
    }
    return out;
  }

  if (audioFormat === 1 && bitsPerSample === 16) {
    const count = Math.floor(dataLen / 2);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = buf.readInt16LE(dataStart + i * 2) / 32768;
    }
    return out;
  }

  return null;
}

function execFileAsync(bin: string, args: string[], timeoutMs = 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function convertFileTo16kFloatWav(inputPath: string, outputWavPath: string): Promise<void> {
  // 1) 优先使用 macOS 原生内置 /usr/bin/afconvert（零第三方依赖，原生支持 m4a/mp3/wav/aac/mp4/mov/caf）
  if (process.platform === "darwin" && existsSync("/usr/bin/afconvert")) {
    try {
      await execFileAsync("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEF32@16000", "-c", "1", inputPath, outputWavPath]);
      if (existsSync(outputWavPath)) return;
    } catch {
      // webm / ogg opus 等容器回退到 ffmpeg
    }
  }

  // 2) 回退 ffmpeg（支持浏览器 MediaRecorder 录制的 audio/webm;codecs=opus 与 ogg）
  let lastErr: unknown;
  for (const bin of FFMPEG_CANDIDATES) {
    if (bin.startsWith("/") && !existsSync(bin)) continue;
    try {
      await execFileAsync(bin, ["-y", "-i", inputPath, "-ar", "16000", "-ac", "1", "-c:a", "pcm_f32le", outputWavPath]);
      if (existsSync(outputWavPath)) return;
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    `无法解码该音频格式（${extname(inputPath) || "unknown"}）：${lastErr instanceof Error ? lastErr.message : "缺少音频解码器"}`,
  );
}

function guessExtFromMime(mimeOrExt: string, buf?: Buffer): string {
  // 优先按音频文件魔数嗅探容器格式，避免手机浏览器省略或错报 MIME 导致解码失败
  if (buf && buf.length >= 12) {
    if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") return ".wav";
    if (buf.toString("ascii", 4, 8) === "ftyp") return ".m4a";
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return ".webm";
    if (buf.toString("ascii", 0, 4) === "OggS") return ".ogg";
    if (buf.toString("ascii", 0, 4) === "fLaC") return ".flac";
    if (buf.toString("ascii", 0, 3) === "ID3" || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0)) return ".mp3";
  }
  const m = (mimeOrExt || "").toLowerCase();
  if (m.startsWith(".")) return m;
  if (m.includes("wav")) return ".wav";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return ".m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  if (m.includes("ogg")) return ".ogg";
  if (m.includes("quicktime") || m.includes("mov")) return ".mov";
  return ".webm";
}

function isUsableRemoteEndpoint(baseUrl?: string, apiKey?: string): boolean {
  const u = String(baseUrl || "").trim();
  if (!u) return false;
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|192\.168\.|10\.|100\.)/i.test(u);
  return isLocal || Boolean(apiKey && apiKey.trim());
}

/**
 * 语音转文字统一入口（支持 Buffer 输入：来自实时麦克风或手机伴侣录音）
 */
export async function transcribeAudioBuffer(
  audioBuf: Buffer,
  mime = "audio/wav",
  asr?: AsrConfigInput | null,
): Promise<{ text: string; engine: string }> {
  if (!audioBuf || audioBuf.length < 64) {
    throw new Error("录音时长太短或未采集到有效音频");
  }
  const ext = guessExtFromMime(mime, audioBuf);

  // 1) 仅当模式为 api（或兼容旧配置未设 mode 但有有效远程配置）时优先调用云端 / 自建 Whisper 兼容 API
  if (asr && asr.mode !== "local" && isUsableRemoteEndpoint(asr.baseUrl, asr.apiKey)) {
    try {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audioBuf)], { type: mime || "audio/wav" }), `voice${ext}`);
      form.append("model", asr.model || "whisper-1");
      const headers: Record<string, string> = {};
      if (asr.apiKey) headers.Authorization = `Bearer ${asr.apiKey}`;
      const res = await apiFetch(`${asr.baseUrl!.replace(/\/$/, "")}/audio/transcriptions`, {
        method: "POST",
        headers,
        body: form,
      });
      if (res.ok) {
        const j = (await res.json()) as { text?: string };
        return { text: String(j.text ?? "").trim(), engine: asr.model || "cloud-whisper" };
      }
    } catch {
      // 云端不可用时自动降级到本机离线 ONNX Whisper
    }
  }

  // 2) 本机零配置离线 ONNX Whisper
  let pcm = tryParse16kMonoWav(audioBuf);
  const id = randomBytes(6).toString("hex");
  const tmpIn = join(tmpdir(), `harness-stt-${id}${ext}`);
  const tmpWav = join(tmpdir(), `harness-stt-${id}-16k.wav`);

  try {
    if (!pcm) {
      writeFileSync(tmpIn, audioBuf);
      await convertFileTo16kFloatWav(tmpIn, tmpWav);
      pcm = tryParse16kMonoWav(readFileSync(tmpWav));
    }
    if (!pcm || pcm.length < 800) {
      throw new Error("未检测到有效人声波形，请靠近麦克风重试");
    }
    // 检查静音（RMS 极低时避免 Whisper 产生幻觉字幕）
    let sumSq = 0;
    for (let i = 0; i < pcm.length; i++) sumSq += pcm[i]! * pcm[i]!;
    const rms = Math.sqrt(sumSq / pcm.length);
    if (rms < 0.0004) {
      return { text: "", engine: "local-whisper-base" };
    }

    const pipe = await getLocalWhisperPipeline();
    const out = await pipe(pcm, {
      language: "chinese",
      task: "transcribe",
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    const text = String(out?.text ?? "").trim();
    return { text, engine: "local-whisper-base" };
  } finally {
    try {
      if (existsSync(tmpIn)) unlinkSync(tmpIn);
    } catch {}
    try {
      if (existsSync(tmpWav)) unlinkSync(tmpWav);
    } catch {}
  }
}

export function stripMarkdownForSpeech(raw: string): string {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, "。代码片段已略过。")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^[#>*\-\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\n{2,}/g, "。")
    .replace(/\n/g, "，")
    .trim();
}

/**
 * 语音合成统一入口（优先用户配置的 TTS 接口，否则零配置走 macOS 原生神经语音 /usr/bin/say）
 */
export async function synthesizeSpeechDataUrl(
  rawText: string,
  tts?: TtsConfigInput | null,
): Promise<{ ok: boolean; dataUrl?: string; engine?: string; fallback?: boolean; error?: string }> {
  const clean = stripMarkdownForSpeech(rawText).slice(0, 900);
  if (!clean) return { ok: false, error: "没有可朗读的文本内容" };

  // 1) 仅当模式为 api（或兼容旧配置未设 mode 但有有效远程配置）时优先调用云端 / 自建 TTS API
  if (tts && tts.mode !== "local" && isUsableRemoteEndpoint(tts.baseUrl, tts.apiKey)) {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (tts.apiKey) headers.Authorization = `Bearer ${tts.apiKey}`;
      const res = await apiFetch(`${tts.baseUrl!.replace(/\/$/, "")}/audio/speech`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: tts.model || "tts-1",
          voice: tts.voice || "alloy",
          input: clean,
          response_format: "mp3",
        }),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        return {
          ok: true,
          dataUrl: `data:audio/mpeg;base64,${buf.toString("base64")}`,
          engine: tts.model || "cloud-tts",
        };
      }
    } catch {
      // 云端 TTS 失败时自动回退到本机原生语音
    }
  }

  // 2) macOS 零配置原生语音合成（/usr/bin/say 直出 AAC .m4a，支持音色与语速自定义）
  if (process.platform === "darwin" && existsSync("/usr/bin/say")) {
    const id = randomBytes(6).toString("hex");
    const outM4a = join(tmpdir(), `harness-tts-${id}.m4a`);
    try {
      const hasCjk = /[\u4e00-\u9fff]/.test(clean);
      const chosen = String(tts?.localVoice || "auto").trim();
      const args: string[] = [];
      if (chosen && chosen !== "auto") {
        args.push("-v", chosen);
      } else if (hasCjk) {
        args.push("-v", "Tingting");
      }
      const rate = typeof tts?.localRate === "number" && tts.localRate >= 110 && tts.localRate <= 320 ? Math.round(tts.localRate) : 0;
      if (rate > 0) {
        args.push("-r", String(rate));
      }
      args.push("-o", outM4a, "--data-format=aac", clean);
      await execFileAsync("/usr/bin/say", args, 25_000);
      const buf = readFileSync(outM4a);
      const engineName = chosen && chosen !== "auto" ? `macos-${chosen.toLowerCase()}` : hasCjk ? "macos-tingting" : "macos-native";
      return {
        ok: true,
        dataUrl: `data:audio/mp4;base64,${buf.toString("base64")}`,
        engine: engineName,
      };
    } catch (err) {
      return {
        ok: false,
        fallback: true,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      try {
        if (existsSync(outM4a)) unlinkSync(outM4a);
      } catch {}
    }
  }

  return { ok: false, fallback: true };
}
