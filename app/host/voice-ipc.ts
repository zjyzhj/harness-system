/* 语音输入 / 拟真语音合成（OpenAI/Kokoro/Edge-TTS 兼容）/ 会议录音转写 */
import { dialog, ipcMain, systemPreferences } from "electron";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { apiFetch } from "../../core/image-tool";
import type { Store } from "../../core/store";

const AUDIO_MIMES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

function runLocalWhisper(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("whisper", [filePath, "--output_format", "txt", "--output_dir", "/tmp"], { timeout: 120_000 }, (err, stdout) => {
      if (err) return resolve(null);
      const out = String(stdout || "").trim();
      resolve(out || null);
    });
  });
}

export function registerVoiceIpc(deps: { store: Store; keyCipher: { encrypt(s: string): string }; openStoredKey: (v: unknown) => string }) {
  const { store, keyCipher, openStoredKey } = deps;
  /** 语音输入：录音交给 OpenAI 兼容的 /audio/transcriptions（如 SiliconFlow SenseVoice、OpenAI Whisper） */
  ipcMain.handle("voice:config", (_e, cfg?: { baseUrl: string; apiKey: string; model: string }) => {
    const all = store.readConfig();
    const asr = all.asr as { baseUrl: string; apiKey: string; model: string } | undefined;
    if (cfg) {
      const next = { ...cfg, apiKey: cfg.apiKey === "__keep__" ? asr?.apiKey ?? "" : cfg.apiKey ? keyCipher.encrypt(cfg.apiKey) : "" };
      store.writeConfig({ ...all, asr: next });
      return { ...next, apiKey: next.apiKey ? "***" : "" };
    }
    return asr ? { ...asr, apiKey: asr.apiKey ? "***" : "" } : null;
  });

  /** 拟真语音合成配置（支持 OpenAI /audio/speech、SiliconFlow CosyVoice、本地 Kokoro / Edge-TTS 兼容接口） */
  ipcMain.handle("voice:ttsConfig", (_e, cfg?: { baseUrl: string; apiKey: string; model: string; voice: string }) => {
    const all = store.readConfig();
    const tts = all.tts as { baseUrl: string; apiKey: string; model: string; voice: string } | undefined;
    if (cfg) {
      const next = {
        baseUrl: String(cfg.baseUrl || "").trim(),
        model: String(cfg.model || "tts-1").trim(),
        voice: String(cfg.voice || "alloy").trim(),
        apiKey: cfg.apiKey === "__keep__" ? tts?.apiKey ?? "" : cfg.apiKey ? keyCipher.encrypt(cfg.apiKey) : "",
      };
      store.writeConfig({ ...all, tts: next });
      return { ...next, apiKey: next.apiKey ? "***" : "" };
    }
    return tts ? { ...tts, apiKey: tts.apiKey ? "***" : "" } : null;
  });

  /** 单句流式合成语音（未配置云/本地 TTS 时返回 fallback:true 由前端用系统语音无缝兜底） */
  ipcMain.handle("voice:synthesize", async (_e, text: string) => {
    const clean = String(text || "").trim();
    if (!clean) return { ok: false, fallback: true };
    const tts = store.readConfig().tts as { baseUrl?: string; apiKey?: string; model?: string; voice?: string } | undefined;
    if (!tts?.baseUrl) return { ok: false, fallback: true };
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const key = openStoredKey(tts.apiKey);
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await apiFetch(`${tts.baseUrl.replace(/\/$/, "")}/audio/speech`, {
        method: "POST",
        headers,
        body: JSON.stringify({ model: tts.model || "tts-1", voice: tts.voice || "alloy", input: clean.slice(0, 800), response_format: "mp3" }),
      });
      if (!res.ok) return { ok: false, fallback: true, error: `TTS ${res.status}` };
      const buf = Buffer.from(await res.arrayBuffer());
      return { ok: true, dataUrl: `data:audio/mpeg;base64,${buf.toString("base64")}` };
    } catch (e) {
      return { ok: false, fallback: true, error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle("voice:micAccess", async () => (process.platform === "darwin" ? systemPreferences.askForMediaAccess("microphone") : true));
  ipcMain.handle("voice:transcribe", async (_e, audio: ArrayBuffer, mime: string) => {
    const asr = store.readConfig().asr as { baseUrl: string; apiKey: string; model: string } | undefined;
    if (!asr?.baseUrl) throw new Error("未配置语音识别");
    const form = new FormData();
    form.append("file", new Blob([audio], { type: mime }), `voice.${mime.includes("mp4") ? "m4a" : "webm"}`);
    form.append("model", asr.model || "whisper-1");
    const res = await apiFetch(`${asr.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${openStoredKey(asr.apiKey)}` }, body: form });
    if (!res.ok) throw new Error(`语音识别失败 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json() as { text?: string };
    return (j.text ?? "").trim();
  });

  /** 会议录音文件选择与自动转写（优先使用已配 STT API，否则尝试本机 whisper CLI） */
  ipcMain.handle("voice:pickAudio", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择会议录音文件",
      properties: ["openFile"],
      filters: [{ name: "音频文件", extensions: ["mp3", "m4a", "wav", "webm", "ogg", "flac", "mp4"] }],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle("voice:transcribeFile", async (_e, filePath: string) => {
    const p = String(filePath || "").trim();
    if (!p || !existsSync(p)) throw new Error("录音文件不存在");
    const st = statSync(p);
    if (st.size > 40 * 1024 * 1024) throw new Error("音频文件超过 40MB，请分段后再转写");
    const ext = extname(p).toLowerCase();
    const mime = AUDIO_MIMES[ext] || "audio/mpeg";
    const asr = store.readConfig().asr as { baseUrl?: string; apiKey?: string; model?: string } | undefined;
    if (asr?.baseUrl) {
      const buf = readFileSync(p);
      const form = new FormData();
      form.append("file", new Blob([buf], { type: mime }), basename(p));
      form.append("model", asr.model || "whisper-1");
      const headers: Record<string, string> = {};
      const key = openStoredKey(asr.apiKey);
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await apiFetch(`${asr.baseUrl.replace(/\/$/, "")}/audio/transcriptions`, { method: "POST", headers, body: form });
      if (!res.ok) throw new Error(`转写失败 ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const j = (await res.json()) as { text?: string };
      return { ok: true, text: (j.text ?? "").trim(), fileName: basename(p), engine: asr.model || "whisper-1" };
    }
    const local = await runLocalWhisper(p);
    if (local) return { ok: true, text: local, fileName: basename(p), engine: "local-whisper" };
    throw new Error("未配置语音识别接口（右键麦克风按钮可配置 OpenAI Whisper / SiliconFlow SenseVoice），且本机未检测到 whisper CLI。");
  });
}
