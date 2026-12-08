import React, { useEffect, useState } from "react";
import {
  AudioLines,
  Brain,
  FileAudio,
  FolderKanban,
  Loader2,
  Mic,
  Plus,
  Save,
  Trash2,
  Volume2,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

export function VoiceAndVectorSection() {
  const pushToast = useAppStore((s) => s.pushToast);

  // STT / TTS config
  const [sttBaseUrl, setSttBaseUrl] = useState("https://api.openai.com/v1");
  const [sttApiKey, setSttApiKey] = useState("");
  const [sttModel, setSttModel] = useState("whisper-1");

  const [ttsBaseUrl, setTtsBaseUrl] = useState("https://api.openai.com/v1");
  const [ttsApiKey, setTtsApiKey] = useState("");
  const [ttsModel, setTtsModel] = useState("tts-1");
  const [ttsVoice, setTtsVoice] = useState("alloy");
  const [testingTts, setTestingTts] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState("");

  // Embedding config
  const [embProvider, setEmbProvider] = useState<"openai" | "ollama" | "off">("off");
  const [embBaseUrl, setEmbBaseUrl] = useState("http://127.0.0.1:11434");
  const [embApiKey, setEmbApiKey] = useState("");
  const [embModel, setEmbModel] = useState("nomic-embed-text");
  const [embStatus, setEmbStatus] = useState<any>(null);

  // Projects workspace manager
  const [projects, setProjects] = useState<Array<{ id: string; name: string; instructions?: string; files?: string[] }>>([]);
  const [projName, setProjName] = useState("");
  const [projInst, setProjInst] = useState("");

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [stt, tts, emb, eStat, projs] = await Promise.all([
      api.voice?.config?.().catch(() => null) as Promise<any>,
      api.voice?.ttsConfig?.().catch(() => null) as Promise<any>,
      api.embedding?.get?.().catch(() => null) as Promise<any>,
      api.embedding?.status?.().catch(() => null) as Promise<any>,
      api.projects?.list?.().catch(() => []) as Promise<any>,
    ]);
    if (stt?.baseUrl) setSttBaseUrl(stt.baseUrl);
    if (stt?.model) setSttModel(stt.model);
    if (tts?.baseUrl) setTtsBaseUrl(tts.baseUrl);
    if (tts?.model) setTtsModel(tts.model);
    if (tts?.voice) setTtsVoice(tts.voice);
    if (emb) {
      if (emb.provider) setEmbProvider(emb.provider);
      if (emb.baseUrl) setEmbBaseUrl(emb.baseUrl);
      if (emb.model) setEmbModel(emb.model);
    }
    setEmbStatus(eStat);
    setProjects(Array.isArray(projs) ? projs : []);
  };

  useEffect(() => {
    void load();
  }, []);

  const saveStt = async () => {
    try {
      await getBridge()?.voice?.config({ baseUrl: sttBaseUrl.trim(), apiKey: sttApiKey.trim(), model: sttModel.trim() || "whisper-1" });
      pushToast({ tone: "success", title: "语音转文字（STT）配置已保存" });
    } catch (e) {
      pushToast({ tone: "error", title: "保存 STT 失败", detail: formatError(e) });
    }
  };

  const saveTts = async () => {
    try {
      await getBridge()?.voice?.ttsConfig({
        baseUrl: ttsBaseUrl.trim(),
        apiKey: ttsApiKey.trim(),
        model: ttsModel.trim() || "tts-1",
        voice: ttsVoice.trim() || "alloy",
      });
      pushToast({ tone: "success", title: "语音播报（TTS）配置已保存" });
    } catch (e) {
      pushToast({ tone: "error", title: "保存 TTS 失败", detail: formatError(e) });
    }
  };

  const testTts = async () => {
    setTestingTts(true);
    try {
      const r = await getBridge()?.voice?.synthesize("Harness OS 全域语音引擎已就绪。");
      if (r?.ok && r.dataUrl) {
        const audio = new Audio(r.dataUrl);
        await audio.play();
        pushToast({ tone: "success", title: "TTS 试听播放成功" });
      } else {
        pushToast({ tone: "warn", title: "TTS 试听未返回音频", detail: r?.error || "请先保存有效的 TTS API Key" });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "TTS 试听失败", detail: formatError(e) });
    } finally {
      setTestingTts(false);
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
        setTranscriptPreview(r.text || "");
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

  const saveEmbedding = async () => {
    try {
      await getBridge()?.embedding?.set({
        provider: embProvider,
        baseUrl: embBaseUrl.trim(),
        apiKey: embApiKey.trim() || undefined,
        model: embModel.trim(),
      });
      pushToast({ tone: "success", title: "语义向量引擎配置已保存" });
      await load();
    } catch (e) {
      pushToast({ tone: "error", title: "保存向量配置失败", detail: formatError(e) });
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

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* STT 语音转文字 & 会议录音转写 */}
        <div className="craft-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 text-[var(--accent)]" />
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语音转文字（STT · Whisper）</h3>
            </div>
            <button
              type="button"
              disabled={transcribing}
              onClick={() => void testTranscribeFile()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
            >
              {transcribing ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileAudio className="h-3 w-3" />}
              转写音频文件
            </button>
          </div>
          <div className="space-y-2">
            <input
              value={sttBaseUrl}
              onChange={(e) => setSttBaseUrl(e.target.value)}
              placeholder="Base URL（兼容 OpenAI / Groq / 本机 Whisper）"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                value={sttApiKey}
                onChange={(e) => setSttApiKey(e.target.value)}
                placeholder="API Key（留空沿用已存）"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
              <input
                value={sttModel}
                onChange={(e) => setSttModel(e.target.value)}
                placeholder="模型名如 whisper-1"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => void saveStt()}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              <Save className="h-3.5 w-3.5" />
              保存 STT 配置
            </button>
            {transcriptPreview && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[11px] text-[var(--fg-secondary)]">
                {transcriptPreview}
              </div>
            )}
          </div>
        </div>

        {/* TTS 语音播报 */}
        <div className="craft-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2 className="h-4 w-4 text-[var(--accent)]" />
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语音播报与朗读（TTS）</h3>
            </div>
            <button
              type="button"
              disabled={testingTts}
              onClick={() => void testTts()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)]"
            >
              {testingTts ? <Loader2 className="h-3 w-3 animate-spin" /> : <AudioLines className="h-3 w-3" />}
              试听音色
            </button>
          </div>
          <div className="space-y-2">
            <input
              value={ttsBaseUrl}
              onChange={(e) => setTtsBaseUrl(e.target.value)}
              placeholder="TTS Base URL（OpenAI / Edge-TTS 兼容网关）"
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="password"
                value={ttsApiKey}
                onChange={(e) => setTtsApiKey(e.target.value)}
                placeholder="API Key"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
              <input
                value={ttsModel}
                onChange={(e) => setTtsModel(e.target.value)}
                placeholder="tts-1"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
              <input
                value={ttsVoice}
                onChange={(e) => setTtsVoice(e.target.value)}
                placeholder="alloy / nova"
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => void saveTts()}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
            >
              <Save className="h-3.5 w-3.5" />
              保存 TTS 配置
            </button>
          </div>
        </div>
      </div>

      {/* 语义向量 RAG 引擎 */}
      <div className="craft-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-[var(--accent)]" />
            <div>
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">语义向量召回引擎（Semantic RAG / Memory Embedding）</h3>
              <p className="text-[11px] text-[var(--fg-muted)]">开启后，本地知识库与长期记忆从关键词升级为真正的语义相似度召回</p>
            </div>
          </div>
          {embStatus && (
            <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--fg-secondary)]">
              {embStatus.ready ? `已就绪 · ${embStatus.model || embModel}` : "当前仅 BM25 词法召回"}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
          <select
            value={embProvider}
            onChange={(e) => setEmbProvider(e.target.value as any)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
          >
            <option value="off">关闭（仅关键词）</option>
            <option value="ollama">本机 Ollama 免费向量</option>
            <option value="openai">OpenAI 兼容 Embedding</option>
          </select>
          <input
            value={embBaseUrl}
            onChange={(e) => setEmbBaseUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
          />
          <input
            value={embModel}
            onChange={(e) => setEmbModel(e.target.value)}
            placeholder="nomic-embed-text / text-embedding-3-small"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
          />
          <input
            type="password"
            value={embApiKey}
            onChange={(e) => setEmbApiKey(e.target.value)}
            placeholder="API Key（本机 Ollama 可留空）"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--fg-primary)] outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => void saveEmbedding()}
          className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
        >
          <Save className="h-3.5 w-3.5" />
          应用语义向量配置
        </button>
      </div>

      {/* 多项目上下文空间 */}
      <div className="craft-card rounded-2xl p-4 space-y-3">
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
