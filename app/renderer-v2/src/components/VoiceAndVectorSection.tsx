import React, { useEffect, useState } from "react";
import {
  AudioLines,
  Brain,
  CheckCircle2,
  Cloud,
  Cpu,
  FileAudio,
  FolderKanban,
  Loader2,
  Mic,
  Plus,
  Save,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { startMicRecording, toggleSpeechPlayback, type ActiveMicRecording } from "../lib/voiceRecorder";
import { useAppStore } from "../store/appStore";

const STT_PRESETS = [
  { label: "OpenAI Whisper", baseUrl: "https://api.openai.com/v1", model: "whisper-1" },
  { label: "SiliconFlow SenseVoice", baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/SenseVoiceSmall" },
  { label: "Groq Whisper", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo" },
  { label: "本机服务 (127.0.0.1)", baseUrl: "http://127.0.0.1:8000/v1", model: "whisper-1" },
] as const;

const TTS_PRESETS = [
  { label: "OpenAI TTS", baseUrl: "https://api.openai.com/v1", model: "tts-1", voice: "alloy" },
  { label: "SiliconFlow CosyVoice", baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/CosyVoice2-0.5B", voice: "alex" },
  { label: "本机 Kokoro / Edge-TTS", baseUrl: "http://127.0.0.1:8880/v1", model: "kokoro", voice: "zf_xiaobei" },
] as const;

const MACOS_VOICES = [
  { id: "auto", label: "自动适配（中文婷婷 / 英文系统默认）" },
  { id: "Tingting", label: "婷婷 · 普通话女声（推荐）" },
  { id: "Meijia", label: "美佳 · 台湾柔和女声" },
  { id: "Sinji", label: "善怡 · 粤语女声" },
  { id: "Eddy", label: "Eddy · 清晰沉稳男声" },
  { id: "Shelley", label: "Shelley · 温和自然女声" },
] as const;

const SPEECH_RATES = [
  { value: 165, label: "舒缓" },
  { value: 195, label: "标准" },
  { value: 235, label: "高效" },
] as const;

const EMB_PRESETS = [
  { label: "本机 Ollama（免费）", baseUrl: "http://127.0.0.1:11434/v1", model: "nomic-embed-text" },
  { label: "OpenAI Embedding", baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small" },
  { label: "SiliconFlow BGE-M3", baseUrl: "https://api.siliconflow.cn/v1", model: "BAAI/bge-m3" },
] as const;

export function VoiceAndVectorSection() {
  const pushToast = useAppStore((s) => s.pushToast);

  // STT state
  const [sttMode, setSttMode] = useState<"local" | "api">("local");
  const [sttBaseUrl, setSttBaseUrl] = useState("https://api.openai.com/v1");
  const [sttApiKey, setSttApiKey] = useState("");
  const [sttHasKey, setSttHasKey] = useState(false);
  const [sttModel, setSttModel] = useState("whisper-1");

  // TTS state
  const [ttsMode, setTtsMode] = useState<"local" | "api">("local");
  const [ttsLocalVoice, setTtsLocalVoice] = useState("auto");
  const [ttsLocalRate, setTtsLocalRate] = useState(195);
  const [ttsBaseUrl, setTtsBaseUrl] = useState("https://api.openai.com/v1");
  const [ttsApiKey, setTtsApiKey] = useState("");
  const [ttsHasKey, setTtsHasKey] = useState(false);
  const [ttsModel, setTtsModel] = useState("tts-1");
  const [ttsVoice, setTtsVoice] = useState("alloy");

  const [testingTts, setTestingTts] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micTesting, setMicTesting] = useState(false);
  const [micRecorder, setMicRecorder] = useState<ActiveMicRecording | null>(null);
  const [localWhisperCached, setLocalWhisperCached] = useState(true);
  const [transcriptPreview, setTranscriptPreview] = useState("");

  // Embedding state（严格对齐后端 semantic.ts 的 mode: "local" | "api" | "off"）
  const [embMode, setEmbMode] = useState<"local" | "api" | "off">("local");
  const [embBaseUrl, setEmbBaseUrl] = useState("http://127.0.0.1:11434/v1");
  const [embApiKey, setEmbApiKey] = useState("");
  const [embHasKey, setEmbHasKey] = useState(false);
  const [embModel, setEmbModel] = useState("nomic-embed-text");
  const [embStatus, setEmbStatus] = useState<{
    ready?: boolean;
    embedder?: string;
    indexed?: number;
    total?: number;
    syncing?: boolean;
    error?: string;
  } | null>(null);
  const [savingEmb, setSavingEmb] = useState(false);
  const [syncingEmb, setSyncingEmb] = useState(false);

  // Projects workspace manager
  const [projects, setProjects] = useState<Array<{ id: string; name: string; instructions?: string; files?: string[] }>>([]);
  const [projName, setProjName] = useState("");
  const [projInst, setProjInst] = useState("");

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [stt, tts, vStat, emb, eStat, projs] = await Promise.all([
      api.voice?.config?.().catch(() => null) as Promise<any>,
      api.voice?.ttsConfig?.().catch(() => null) as Promise<any>,
      api.voice?.status?.().catch(() => null) as Promise<any>,
      api.embedding?.get?.().catch(() => null) as Promise<any>,
      api.embedding?.status?.().catch(() => null) as Promise<any>,
      api.projects?.list?.().catch(() => []) as Promise<any>,
    ]);
    if (vStat) {
      setLocalWhisperCached(!!vStat.localWhisperCached);
    }
    if (stt) {
      setSttMode(stt.mode === "api" ? "api" : "local");
      if (stt.baseUrl) setSttBaseUrl(stt.baseUrl);
      if (stt.model) setSttModel(stt.model);
      setSttHasKey(Boolean(stt.apiKey));
    }
    if (tts) {
      setTtsMode(tts.mode === "api" ? "api" : "local");
      if (tts.localVoice) setTtsLocalVoice(tts.localVoice);
      if (typeof tts.localRate === "number") setTtsLocalRate(tts.localRate);
      if (tts.baseUrl) setTtsBaseUrl(tts.baseUrl);
      if (tts.model) setTtsModel(tts.model);
      if (tts.voice) setTtsVoice(tts.voice);
      setTtsHasKey(Boolean(tts.apiKey));
    }
    if (emb) {
      const m = emb.mode === "api" || emb.mode === "off" || emb.mode === "local" ? emb.mode : "local";
      setEmbMode(m);
      if (emb.baseUrl) setEmbBaseUrl(emb.baseUrl);
      if (emb.model) setEmbModel(emb.model);
      setEmbHasKey(Boolean(emb.apiKey));
    }
    setEmbStatus(eStat || emb?.status || null);
    setProjects(Array.isArray(projs) ? projs : []);
  };

  useEffect(() => {
    void load();
  }, []);

  const switchSttMode = async (nextMode: "local" | "api") => {
    setSttMode(nextMode);
    if (nextMode === "local") {
      try {
        await getBridge()?.voice?.config({ mode: "local" });
        pushToast({ tone: "success", title: "已切换为本机离线 Whisper（免费零配置）" });
      } catch (e) {
        pushToast({ tone: "error", title: "切换失败", detail: formatError(e) });
      }
    }
  };

  const saveSttApi = async () => {
    if (!sttBaseUrl.trim()) {
      pushToast({ tone: "warn", title: "请填写语音识别接口地址" });
      return;
    }
    try {
      await getBridge()?.voice?.config({
        mode: "api",
        baseUrl: sttBaseUrl.trim(),
        apiKey: sttApiKey.trim() || (sttHasKey ? "__keep__" : ""),
        model: sttModel.trim() || "whisper-1",
      });
      setSttApiKey("");
      await load();
      pushToast({ tone: "success", title: "已保存并启用云端 / 自建 STT 接口" });
    } catch (e) {
      pushToast({ tone: "error", title: "保存 STT 失败", detail: formatError(e) });
    }
  };

  const switchTtsMode = async (nextMode: "local" | "api") => {
    setTtsMode(nextMode);
    if (nextMode === "local") {
      try {
        await getBridge()?.voice?.ttsConfig({ mode: "local", localVoice: ttsLocalVoice, localRate: ttsLocalRate });
        pushToast({ tone: "success", title: "已切换为本机 macOS 原生神经语音" });
      } catch (e) {
        pushToast({ tone: "error", title: "切换失败", detail: formatError(e) });
      }
    }
  };

  const updateLocalTtsPrefs = async (nextVoice: string, nextRate: number) => {
    setTtsLocalVoice(nextVoice);
    setTtsLocalRate(nextRate);
    try {
      await getBridge()?.voice?.ttsConfig({ mode: "local", localVoice: nextVoice, localRate: nextRate });
    } catch (e) {
      pushToast({ tone: "error", title: "保存原生音色失败", detail: formatError(e) });
    }
  };

  const saveTtsApi = async () => {
    if (!ttsBaseUrl.trim()) {
      pushToast({ tone: "warn", title: "请填写 TTS 接口地址" });
      return;
    }
    try {
      await getBridge()?.voice?.ttsConfig({
        mode: "api",
        baseUrl: ttsBaseUrl.trim(),
        apiKey: ttsApiKey.trim() || (ttsHasKey ? "__keep__" : ""),
        model: ttsModel.trim() || "tts-1",
        voice: ttsVoice.trim() || "alloy",
      });
      setTtsApiKey("");
      await load();
      pushToast({ tone: "success", title: "已保存并启用云端 / 自建 TTS 接口" });
    } catch (e) {
      pushToast({ tone: "error", title: "保存 TTS 失败", detail: formatError(e) });
    }
  };

  const testTts = async () => {
    try {
      await toggleSpeechPlayback(
        "settings-tts-test",
        "你好，Harness OS 语音播报与朗读引擎已就绪。",
        (st) => setTestingTts(st !== "idle"),
      );
    } catch (e) {
      setTestingTts(false);
      pushToast({ tone: "error", title: "试听失败", detail: formatError(e) });
    }
  };

  const toggleMicLiveTest = async () => {
    if (micTesting && micRecorder) {
      const rec = micRecorder;
      setMicRecorder(null);
      setMicTesting(false);
      setTranscribing(true);
      try {
        const { buffer, mime } = await rec.stop();
        const text = await getBridge()?.voice?.transcribe(buffer, mime);
        setTranscriptPreview(text || "（未检测到清晰语音内容）");
        pushToast({ tone: "success", title: "麦克风实录转写完成" });
      } catch (e) {
        pushToast({ tone: "error", title: "实录转写失败", detail: formatError(e) });
      } finally {
        setTranscribing(false);
      }
      return;
    }
    try {
      const rec = await startMicRecording();
      setMicRecorder(rec);
      setMicTesting(true);
    } catch (e) {
      pushToast({ tone: "error", title: "无法开启麦克风", detail: formatError(e) });
    }
  };

  const testTranscribeFile = async () => {
    const api = getBridge();
    if (!api?.voice) return;
    setTranscribing(true);
    try {
      const fp = await api.voice.pickAudio();
      if (!fp) return;
      const r = await api.voice.transcribeFile(fp);
      if (r?.ok) {
        setTranscriptPreview(r.text || "（未识别出有效人声）");
        pushToast({ tone: "success", title: `已转写音频「${r.fileName}」`, detail: `引擎：${r.engine}` });
      } else {
        pushToast({ tone: "error", title: "转写失败" });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "音频转写失败", detail: formatError(e) });
    } finally {
      setTranscribing(false);
    }
  };

  const switchEmbMode = async (nextMode: "local" | "api" | "off") => {
    setEmbMode(nextMode);
    if (nextMode === "local" || nextMode === "off") {
      setSavingEmb(true);
      try {
        await getBridge()?.embedding?.set({ mode: nextMode });
        await load();
        pushToast({
          tone: "success",
          title: nextMode === "local" ? "已启用本机内置免费向量引擎" : "已关闭语义向量，切换为纯关键词检索",
        });
      } catch (e) {
        pushToast({ tone: "error", title: "切换向量模式失败", detail: formatError(e) });
      } finally {
        setSavingEmb(false);
      }
    }
  };

  const saveEmbApi = async () => {
    if (!embBaseUrl.trim() || !embModel.trim()) {
      pushToast({ tone: "warn", title: "请填写向量接口地址与模型名" });
      return;
    }
    setSavingEmb(true);
    try {
      await getBridge()?.embedding?.set({
        mode: "api",
        baseUrl: embBaseUrl.trim(),
        apiKey: embApiKey.trim() || (embHasKey ? "__keep__" : undefined),
        model: embModel.trim(),
      });
      setEmbApiKey("");
      await load();
      pushToast({ tone: "success", title: "连通测试通过，已切换为在线 / Ollama 语义向量" });
    } catch (e) {
      pushToast({ tone: "error", title: "向量接口连接测试失败", detail: formatError(e) });
    } finally {
      setSavingEmb(false);
    }
  };

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    try {
      await getBridge()?.projects?.create(projName.trim(), projInst.trim() || undefined);
      setProjName("");
      setProjInst("");
      pushToast({ tone: "success", title: "项目专属工作空间已创建" });
      await load();
    } catch (err) {
      pushToast({ tone: "error", title: "创建项目失败", detail: formatError(err) });
    }
  };

  const embBadge = (() => {
    if (embMode === "off") {
      return { tone: "muted" as const, text: "已关闭 · 仅关键词检索" };
    }
    const activeEmbedder = String(embStatus?.embedder || "");
    const activeIsLocal = activeEmbedder.startsWith("local:");
    const indexed = embStatus?.indexed ?? 0;
    const total = Math.max(embStatus?.total ?? 0, indexed);

    if (syncingEmb || embStatus?.syncing) {
      return { tone: "info" as const, text: `正在同步索引 (${indexed}/${total || "…"})` };
    }
    if (embStatus?.error) {
      return { tone: "error" as const, text: `同步失败：${embStatus.error.slice(0, 32)}` };
    }
    if (embMode === "local") {
      if (embStatus?.ready && activeIsLocal) {
        return { tone: "ok" as const, text: `已就绪 · 已索引 ${indexed}/${total} 条（multilingual-e5）` };
      }
      return { tone: "warn" as const, text: "尚未建索引 · 点击右侧立即同步" };
    }
    if (embStatus?.ready && activeEmbedder && !activeIsLocal) {
      const shortModel = activeEmbedder.replace(/^api:/, "") || embModel;
      return { tone: "ok" as const, text: `API 已就绪 · 已索引 ${indexed}/${total} 条（${shortModel}）` };
    }
    return { tone: "warn" as const, text: "未启用 · 请填好参数后点下方测试连接" };
  })();

  const handleSyncEmbNow = async () => {
    setSyncingEmb(true);
    try {
      const next = (await (getBridge()?.embedding as any)?.syncNow?.()) as any;
      if (next) setEmbStatus(next);
      await load();
      pushToast({
        tone: "success",
        title: "语义向量索引同步完成",
        detail: next ? `已索引 ${next.indexed}/${next.total} 条记忆与对话` : undefined,
      });
    } catch (e) {
      pushToast({ tone: "error", title: "同步索引失败", detail: formatError(e) });
    } finally {
      setSyncingEmb(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 卡片 1：语音转文字（STT） */}
        <div className="craft-card flex flex-col justify-between space-y-3 rounded-2xl p-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mic className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语音转文字（STT）</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={transcribing}
                  onClick={() => void toggleMicLiveTest()}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    micTesting
                      ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                      : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--fg-primary)] hover:border-[var(--accent)]"
                  }`}
                >
                  {micTesting ? <Square className="h-3 w-3 fill-current" /> : <Mic className="h-3 w-3 text-[var(--accent)]" />}
                  {micTesting ? "点击完成试录" : "麦克风试录"}
                </button>
                <button
                  type="button"
                  disabled={transcribing || micTesting}
                  onClick={() => void testTranscribeFile()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                >
                  {transcribing ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileAudio className="h-3 w-3" />}
                  转写音频
                </button>
              </div>
            </div>

            {/* 模式分段切换 */}
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 text-[11.5px]">
              <button
                type="button"
                onClick={() => void switchSttMode("local")}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-all ${
                  sttMode === "local"
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">本机离线（免费）</span>
              </button>
              <button
                type="button"
                onClick={() => void switchSttMode("api")}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-all ${
                  sttMode === "api"
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                云端 / 自建 API
              </button>
            </div>

            {sttMode === "local" ? (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-3 py-2.5 text-[11.5px]">
                <div className="flex items-center gap-1.5 font-medium text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{localWhisperCached ? "本地 Whisper Base 已就绪（完全离线 · 无需 Key）" : "首次录音将自动缓存本地 Whisper Base（无需 Key）"}</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  在对话底部点「语音输入」或在手机伴侣点「语音」，录音全程在本机完成转写，不上传第三方服务器。
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {STT_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setSttBaseUrl(p.baseUrl);
                        setSttModel(p.model);
                      }}
                      className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[10.5px] text-[var(--fg-muted)]">接口地址（Base URL）</label>
                  <input
                    value={sttBaseUrl}
                    onChange={(e) => setSttBaseUrl(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10.5px] text-[var(--fg-muted)]">API Key{sttHasKey ? "（已保存）" : ""}</label>
                    <input
                      type="password"
                      value={sttApiKey}
                      onChange={(e) => setSttApiKey(e.target.value)}
                      placeholder={sttHasKey ? "留空沿用已存密钥" : "sk-...（本机服务可留空）"}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10.5px] text-[var(--fg-muted)]">识别模型</label>
                    <input
                      value={sttModel}
                      onChange={(e) => setSttModel(e.target.value)}
                      placeholder="whisper-1"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void saveSttApi()}
                  className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存并启用云端 STT
                </button>
              </div>
            )}

            {transcriptPreview && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[11px] text-[var(--fg-secondary)]">
                <span className="font-medium text-[var(--accent)]">转写结果：</span>
                {transcriptPreview}
              </div>
            )}
          </div>
        </div>

        {/* 卡片 2：语音播报与朗读（TTS） */}
        <div className="craft-card flex flex-col justify-between space-y-3 rounded-2xl p-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Volume2 className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语音播报与朗读（TTS）</h3>
              </div>
              <button
                type="button"
                onClick={() => void testTts()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
              >
                {testingTts ? <Square className="h-3 w-3 fill-current" /> : <AudioLines className="h-3 w-3" />}
                {testingTts ? "停止试听" : "试听音色"}
              </button>
            </div>

            {/* 模式分段切换 */}
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 text-[11.5px]">
              <button
                type="button"
                onClick={() => void switchTtsMode("local")}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-all ${
                  ttsMode === "local"
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">本机原生（免费）</span>
              </button>
              <button
                type="button"
                onClick={() => void switchTtsMode("api")}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-all ${
                  ttsMode === "api"
                    ? "bg-[var(--accent)] text-white shadow-xs"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Cloud className="h-3.5 w-3.5" />
                云端 / 自建 API
              </button>
            </div>

            {ttsMode === "local" ? (
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <label className="block text-[10.5px] text-[var(--fg-muted)]">选择播报音色（切换自动保存，点右上角立即试听）</label>
                  <select
                    value={ttsLocalVoice}
                    onChange={(e) => void updateLocalTtsPrefs(e.target.value, ttsLocalRate)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    {MACOS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--fg-muted)]">朗读语速</span>
                  <div className="inline-flex gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
                    {SPEECH_RATES.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        onClick={() => void updateLocalTtsPrefs(ttsLocalVoice, r.value)}
                        className={`cursor-pointer rounded-lg px-3 py-1 font-medium transition-colors ${
                          ttsLocalRate === r.value
                            ? "bg-[var(--bg-elevated)] text-[var(--accent)]"
                            : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {TTS_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setTtsBaseUrl(p.baseUrl);
                        setTtsModel(p.model);
                        setTtsVoice(p.voice);
                      }}
                      className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[10.5px] text-[var(--fg-muted)]">接口地址（Base URL）</label>
                  <input
                    value={ttsBaseUrl}
                    onChange={(e) => setTtsBaseUrl(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10.5px] text-[var(--fg-muted)]">API Key{ttsHasKey ? "（已存）" : ""}</label>
                    <input
                      type="password"
                      value={ttsApiKey}
                      onChange={(e) => setTtsApiKey(e.target.value)}
                      placeholder={ttsHasKey ? "留空沿用" : "云端接口必填，本机自建可留空"}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10.5px] text-[var(--fg-muted)]">模型</label>
                    <input
                      value={ttsModel}
                      onChange={(e) => setTtsModel(e.target.value)}
                      placeholder="tts-1"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10.5px] text-[var(--fg-muted)]">音色名</label>
                    <input
                      value={ttsVoice}
                      onChange={(e) => setTtsVoice(e.target.value)}
                      placeholder="alloy / nova"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void saveTtsApi()}
                  className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存并启用云端 TTS
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 卡片 3：语义向量召回引擎（3 态渐进式切换，与后端 semantic.ts 的 local / api / off 100% 一致） */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-[var(--accent)]" />
            <div>
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语义向量召回引擎（长期记忆 & 跨会话回想）</h3>
              <p className="text-[11px] text-[var(--fg-muted)]">开启后，记忆与历史对话升级为语义相似度检索，用不同说法也能精准召回</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] ${
                embBadge.tone === "ok"
                  ? "border border-emerald-500/35 bg-emerald-500/12 text-emerald-400"
                  : embBadge.tone === "info"
                    ? "border border-sky-500/35 bg-sky-500/12 text-sky-300"
                    : embBadge.tone === "warn"
                      ? "border border-amber-500/35 bg-amber-500/12 text-amber-300"
                      : embBadge.tone === "error"
                        ? "border border-rose-500/35 bg-rose-500/12 text-rose-300"
                        : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
              }`}
            >
              {(syncingEmb || embStatus?.syncing) && <Loader2 className="h-3 w-3 animate-spin" />}
              {embBadge.text}
            </span>
            {embMode !== "off" && (
              <button
                type="button"
                disabled={syncingEmb || !!embStatus?.syncing}
                onClick={() => void handleSyncEmbNow()}
                className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
              >
                {syncingEmb ? "同步中…" : "立即同步"}
              </button>
            )}
          </div>
        </div>

        {/* 3 态分段选择 */}
        <div className="grid grid-cols-1 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1 text-[11.5px] sm:grid-cols-3">
          {([
            { id: "local", label: "本机内置免费向量（推荐）" },
            { id: "api", label: "在线 / Ollama 向量 API" },
            { id: "off", label: "关闭（仅关键词）" },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={savingEmb}
              onClick={() => void switchEmbMode(item.id)}
              className={`cursor-pointer rounded-lg py-1.5 font-medium transition-all ${
                embMode === item.id
                  ? "bg-[var(--accent)] text-white shadow-xs"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {embMode === "local" && (
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/6 px-3 py-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]">
            使用内置多语种量化向量模型 <code className="font-mono text-[var(--fg-primary)]">multilingual-e5-small</code>（约 120MB，首次后台自动缓存，之后完全离线、零费用、无需 Ollama 或 API Key）。
          </div>
        )}

        {embMode === "off" && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3 py-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
            语义向量召回已关闭。当前仅使用 SQLite FTS5 全文关键词检索，不占用额外内存与后台索引算力。
          </div>
        )}

        {embMode === "api" && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1.5">
              {EMB_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setEmbBaseUrl(p.baseUrl);
                    setEmbModel(p.model);
                  }}
                  className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              <div className="space-y-1">
                <label className="block text-[10.5px] text-[var(--fg-muted)]">接口地址（兼容 /embeddings）</label>
                <input
                  value={embBaseUrl}
                  onChange={(e) => setEmbBaseUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434/v1"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10.5px] text-[var(--fg-muted)]">向量模型名</label>
                <input
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder="nomic-embed-text"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10.5px] text-[var(--fg-muted)]">API Key{embHasKey ? "（已保存）" : "（本机 Ollama 可留空）"}</label>
                <input
                  type="password"
                  value={embApiKey}
                  onChange={(e) => setEmbApiKey(e.target.value)}
                  placeholder={embHasKey ? "留空沿用已存密钥" : "可留空"}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={savingEmb}
              onClick={() => void saveEmbApi()}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {savingEmb ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              测试连接并启用
            </button>
          </div>
        )}
      </div>

      {/* 卡片 4：多项目上下文空间 */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div className="flex items-center gap-2">
          <FolderKanban className="h-4 w-4 text-[var(--accent)]" />
          <div>
            <h3 className="text-xs font-semibold text-[var(--fg-primary)]">多项目上下文空间（Projects · {projects.length}）</h3>
            <p className="text-[11px] text-[var(--fg-muted)]">为不同业务项目配置专属规范指令与参考文件，会话一键切换项目上下文</p>
          </div>
        </div>
        <form onSubmit={createProject} className="grid grid-cols-1 gap-2 md:grid-cols-3">
          <input
            value={projName}
            onChange={(e) => setProjName(e.target.value)}
            placeholder="项目名称（如：iOS 客户端 v2.0）"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
          <input
            value={projInst}
            onChange={(e) => setProjInst(e.target.value)}
            placeholder="项目专属规范/背景指令（可选）"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button type="submit" className="btn-apex-primary inline-flex cursor-pointer items-center justify-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold">
            <Plus className="h-3.5 w-3.5" />
            新建项目空间
          </button>
        </form>
        {projects.length > 0 && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {projects.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--fg-primary)]">{p.name}</div>
                  {p.instructions && <div className="truncate text-[10.5px] text-[var(--fg-muted)]">{p.instructions}</div>}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.projects?.remove(p.id);
                    await load();
                  }}
                  className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
