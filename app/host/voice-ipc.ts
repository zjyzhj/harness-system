/* 零配置本地 + 云端双模语音中心（离线 ONNX Whisper STT + macOS 原生神经语音 / OpenAI 兼容 TTS） */
import { dialog, ipcMain, systemPreferences } from "electron";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import type { Store } from "../../core/store";
import {
  isLocalWhisperCached,
  synthesizeSpeechDataUrl,
  transcribeAudioBuffer,
} from "../../core/local-voice";

const AUDIO_MIMES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".mov": "video/quicktime",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

export function registerVoiceIpc(deps: {
  store: Store;
  keyCipher: { encrypt(s: string): string };
  openStoredKey: (v: unknown) => string;
}) {
  const { store, keyCipher, openStoredKey } = deps;

  const resolveAsr = () => {
    const asr = store.readConfig().asr as { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string } | undefined;
    if (!asr) return { mode: "local" as const };
    const apiKey = asr.apiKey ? openStoredKey(asr.apiKey) : "";
    const inferredMode = asr.mode ?? (asr.baseUrl && (apiKey || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(asr.baseUrl)) ? "api" : "local");
    return {
      mode: inferredMode,
      baseUrl: asr.baseUrl,
      apiKey,
      model: asr.model,
    };
  };

  const resolveTts = () => {
    const tts = store.readConfig().tts as
      | { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }
      | undefined;
    if (!tts) return { mode: "local" as const, localVoice: "auto", localRate: 195 };
    const apiKey = tts.apiKey ? openStoredKey(tts.apiKey) : "";
    const inferredMode = tts.mode ?? (tts.baseUrl && (apiKey || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(tts.baseUrl)) ? "api" : "local");
    return {
      mode: inferredMode,
      baseUrl: tts.baseUrl,
      apiKey,
      model: tts.model,
      voice: tts.voice,
      localVoice: tts.localVoice || "auto",
      localRate: typeof tts.localRate === "number" ? tts.localRate : 195,
    };
  };

  ipcMain.handle("voice:status", () => {
    const asr = resolveAsr();
    const tts = resolveTts();
    const useCloudStt = asr.mode === "api" && !!asr.baseUrl && (!!asr.apiKey || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(asr.baseUrl));
    const useCloudTts = tts.mode === "api" && !!tts.baseUrl && (!!tts.apiKey || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(tts.baseUrl));
    return {
      localWhisperCached: isLocalWhisperCached(),
      macosSayAvailable: process.platform === "darwin" && existsSync("/usr/bin/say"),
      sttMode: useCloudStt ? "api" : "local",
      ttsMode: useCloudTts ? "api" : "local",
      activeSttEngine: useCloudStt ? `${asr.model || "whisper-1"}（云端/自建）` : "本机离线 Whisper Base",
      activeTtsEngine: useCloudTts ? `${tts.model || "tts-1"}（云端/自建）` : `macOS 原生语音（${tts.localVoice === "auto" ? "自动婷婷" : tts.localVoice}）`,
    };
  });

  ipcMain.handle("voice:config", (_e, cfg?: { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string }) => {
    const all = store.readConfig();
    const asr = all.asr as { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string } | undefined;
    if (cfg) {
      const next = {
        mode: cfg.mode ?? asr?.mode ?? "local",
        baseUrl: cfg.baseUrl !== undefined ? cfg.baseUrl.trim() : (asr?.baseUrl ?? ""),
        model: cfg.model !== undefined ? (cfg.model.trim() || "whisper-1") : (asr?.model ?? "whisper-1"),
        apiKey:
          cfg.apiKey === undefined || cfg.apiKey === "__keep__"
            ? (asr?.apiKey ?? "")
            : cfg.apiKey
              ? keyCipher.encrypt(cfg.apiKey)
              : "",
      };
      store.writeConfig({ ...all, asr: next });
      return { ...next, apiKey: next.apiKey ? "***" : "" };
    }
    const resolved = resolveAsr();
    return { mode: resolved.mode, baseUrl: resolved.baseUrl ?? "", model: resolved.model ?? "whisper-1", apiKey: resolved.apiKey ? "***" : "" };
  });

  ipcMain.handle(
    "voice:ttsConfig",
    (_e, cfg?: { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }) => {
      const all = store.readConfig();
      const tts = all.tts as
        | { mode?: "local" | "api"; baseUrl?: string; apiKey?: string; model?: string; voice?: string; localVoice?: string; localRate?: number }
        | undefined;
      if (cfg) {
        const next = {
          mode: cfg.mode ?? tts?.mode ?? "local",
          baseUrl: cfg.baseUrl !== undefined ? String(cfg.baseUrl).trim() : (tts?.baseUrl ?? ""),
          model: cfg.model !== undefined ? (String(cfg.model).trim() || "tts-1") : (tts?.model ?? "tts-1"),
          voice: cfg.voice !== undefined ? (String(cfg.voice).trim() || "alloy") : (tts?.voice ?? "alloy"),
          localVoice: cfg.localVoice !== undefined ? String(cfg.localVoice).trim() || "auto" : (tts?.localVoice ?? "auto"),
          localRate: typeof cfg.localRate === "number" ? cfg.localRate : (tts?.localRate ?? 195),
          apiKey:
            cfg.apiKey === undefined || cfg.apiKey === "__keep__"
              ? (tts?.apiKey ?? "")
              : cfg.apiKey
                ? keyCipher.encrypt(cfg.apiKey)
                : "",
        };
        store.writeConfig({ ...all, tts: next });
        return { ...next, apiKey: next.apiKey ? "***" : "" };
      }
      const resolved = resolveTts();
      return {
        mode: resolved.mode,
        baseUrl: resolved.baseUrl ?? "",
        model: resolved.model ?? "tts-1",
        voice: resolved.voice ?? "alloy",
        localVoice: resolved.localVoice,
        localRate: resolved.localRate,
        apiKey: resolved.apiKey ? "***" : "",
      };
    },
  );

  /** 单句合成语音（优先配置的云端/本地 TTS，否则零配置走 macOS 原生神经语音直出 .m4a） */
  ipcMain.handle("voice:synthesize", async (_e, text: string) => {
    return synthesizeSpeechDataUrl(text, resolveTts());
  });

  ipcMain.handle("voice:micAccess", async () =>
    process.platform === "darwin" ? systemPreferences.askForMediaAccess("microphone") : true,
  );

  /** 实时麦克风录音转文字（优先云端 Whisper，否则零配置走本地离线 ONNX Whisper Base） */
  ipcMain.handle("voice:transcribe", async (_e, audio: ArrayBuffer | Uint8Array, mime: string) => {
    const buf = audio instanceof Uint8Array ? Buffer.from(audio) : Buffer.from(audio);
    const out = await transcribeAudioBuffer(buf, mime || "audio/wav", resolveAsr());
    return out.text;
  });

  /** 会议录音文件选择与自动转写 */
  ipcMain.handle("voice:pickAudio", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择语音或会议录音文件",
      properties: ["openFile"],
      filters: [{ name: "音频文件", extensions: ["mp3", "m4a", "wav", "webm", "ogg", "flac", "mp4", "mov"] }],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle("voice:transcribeFile", async (_e, filePath: string) => {
    const p = String(filePath || "").trim();
    if (!p || !existsSync(p)) throw new Error("录音文件不存在");
    const st = statSync(p);
    if (st.size > 45 * 1024 * 1024) throw new Error("音频文件超过 45MB，请分段后再转写");
    const ext = extname(p).toLowerCase();
    const mime = AUDIO_MIMES[ext] || "audio/mp4";
    const buf = readFileSync(p);
    const out = await transcribeAudioBuffer(buf, mime, resolveAsr());
    return { ok: true, text: out.text, fileName: basename(p), engine: out.engine };
  });
}
