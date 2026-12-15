/**
 * 灵境 2.0 · 私密 Presence 管理抽屉（完整承接 G8 经典灵境：合规授权闸门 + 人物管理 + 真人音色克隆 + 试听）
 */
import React, { useEffect, useRef, useState } from "react";
import { Plus, Volume2, Upload, Archive, Trash2, X, CheckCircle2, Settings2, Mic, Square } from "lucide-react";
import { getBridge, formatError } from "../../lib/bridge";
import { startMicRecording, type ActiveMicRecording } from "../../lib/voiceRecorder";
import { useAppStore } from "../../store/appStore";
import { useRealmStore } from "../../store/realmStore";

function safeFileAudioUrl(path: string): string {
  return `file://${encodeURI(path).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
}

const TTS_PRESETS = [
  { id: "sf_cosy", name: "SiliconFlow CosyVoice（上传克隆）", baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/CosyVoice2-0.5B", cloneMode: "upload" as const, uploadPath: "/uploads/audio/voice", defaultVoice: "" },
  { id: "sf_inline", name: "CosyVoice 随请求克隆", baseUrl: "https://api.siliconflow.cn/v1", model: "FunAudioLLM/CosyVoice2-0.5B", cloneMode: "inline" as const, uploadPath: "", defaultVoice: "" },
  { id: "openai", name: "OpenAI TTS（预设音色）", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", cloneMode: "none" as const, uploadPath: "", defaultVoice: "coral" },
];

interface PresenceDrawerProps {
  open: boolean;
  onClose: () => void;
}

export const PresenceDrawer: React.FC<PresenceDrawerProps> = ({ open, onClose }) => {
  const presences = useRealmStore((s) => s.presences);
  const activePresenceId = useRealmStore((s) => s.activePresenceId);
  const setActivePresence = useRealmStore((s) => s.setActivePresence);
  const refreshPresences = useRealmStore((s) => s.refreshPresences);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<"list" | "create" | "tts">("list");
  const [consentText, setConsentText] = useState("");
  const [providers, setProviders] = useState<Array<{ id: string; name: string; isDefault?: boolean }>>([]);

  // Create form
  const [name, setName] = useState("");
  const [relation, setRelation] = useState("");
  const [bio, setBio] = useState("");
  const [styleNotes, setStyleNotes] = useState("");
  const [corpus, setCorpus] = useState("");
  const [providerId, setProviderId] = useState("");
  const [consentRole, setConsentRole] = useState<"self" | "with-consent" | "kin">("self");
  const [consentAffirmed, setConsentAffirmed] = useState(false);

  // Voice clone ref text & live mic recording
  const [refText, setRefText] = useState("");
  const [presetVoice, setPresetVoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [recordingForId, setRecordingForId] = useState<string | null>(null);
  const activeRecRef = useRef<ActiveMicRecording | null>(null);

  useEffect(() => {
    return () => {
      activeRecRef.current?.cancel();
      activeRecRef.current = null;
    };
  }, []);

  // TTS config
  const [ttsUrl, setTtsUrl] = useState("");
  const [ttsModel, setTtsModel] = useState("");
  const [ttsKey, setTtsKey] = useState("");
  const [ttsMode, setTtsMode] = useState<"none" | "upload" | "inline">("inline");
  const [ttsUploadPath, setTtsUploadPath] = useState("/uploads/audio/voice");
  const [ttsDefaultVoice, setTtsDefaultVoice] = useState("");

  useEffect(() => {
    if (!open) return;
    const api = getBridge();
    void Promise.all([
      api?.realm?.consentText?.().catch(() => ""),
      api?.providers?.list?.().catch(() => []),
      api?.realm?.ttsConfig?.().catch(() => null),
      refreshPresences(),
    ]).then(([ct, plist, tcfg]) => {
      if (ct) setConsentText(ct);
      if (Array.isArray(plist)) {
        setProviders(plist);
        const def = plist.find((p: any) => p.isDefault) || plist[0];
        if (def && !providerId) setProviderId(def.id);
      }
      if (tcfg && typeof tcfg === "object") {
        setTtsUrl(tcfg.baseUrl || "");
        setTtsModel(tcfg.model || "");
        setTtsMode(tcfg.cloneMode || "inline");
        setTtsUploadPath(tcfg.uploadPath || "/uploads/audio/voice");
        setTtsDefaultVoice(tcfg.defaultVoice || "");
      }
    });
  }, [open, refreshPresences, providerId]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !consentAffirmed || !providerId) {
      pushToast({ tone: "error", title: "请填写称呼、选择模型并勾选授权声明" });
      return;
    }
    setBusy(true);
    try {
      const created = await getBridge()?.realm?.create?.({
        name: name.trim(),
        relation: relation.trim() || undefined,
        bio: bio.trim() || undefined,
        styleNotes: styleNotes.trim() || undefined,
        corpus: corpus.trim() || undefined,
        providerId,
        consentRole,
        consentAffirmed: true,
      });
      await refreshPresences();
      if (created?.id) setActivePresence(created.id);
      setName("");
      setRelation("");
      setBio("");
      setStyleNotes("");
      setCorpus("");
      setConsentAffirmed(false);
      setTab("list");
      pushToast({ tone: "success", title: `已创建私密灵境「${created?.name || name}」` });
    } catch (err) {
      pushToast({ tone: "error", title: "创建失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleCloneFile = async (presenceId: string) => {
    setBusy(true);
    try {
      const res = await getBridge()?.realm?.cloneVoice?.(presenceId, refText);
      if (res) {
        await refreshPresences();
        pushToast({ tone: "success", title: "音色绑定成功" });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "音色绑定失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handlePresetVoice = async (presenceId: string) => {
    if (!presetVoice.trim()) return;
    setBusy(true);
    try {
      await getBridge()?.realm?.setPresetVoice?.(presenceId, presetVoice.trim());
      await refreshPresences();
      pushToast({ tone: "success", title: `已绑定预设音色 ${presetVoice.trim()}` });
    } catch (err) {
      pushToast({ tone: "error", title: "绑定失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRecordClone = async (presenceId: string) => {
    if (recordingForId === presenceId && activeRecRef.current) {
      setBusy(true);
      try {
        const { buffer, mime } = await activeRecRef.current.stop();
        activeRecRef.current = null;
        setRecordingForId(null);
        await getBridge()?.realm?.cloneVoiceBuf?.(presenceId, buffer, mime, refText);
        await refreshPresences();
        pushToast({ tone: "success", title: "麦克风直录音色克隆成功" });
      } catch (err) {
        activeRecRef.current = null;
        setRecordingForId(null);
        pushToast({ tone: "error", title: "直录音色克隆失败", detail: formatError(err) });
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      activeRecRef.current?.cancel();
      activeRecRef.current = await startMicRecording();
      setRecordingForId(presenceId);
      pushToast({ tone: "info", title: "请朗读参考台词 8–10 秒，完成后再次点击停止" });
    } catch (err) {
      pushToast({ tone: "error", title: "无法启动麦克风录音", detail: formatError(err) });
    }
  };

  const handlePreview = async (presenceId: string) => {
    setBusy(true);
    try {
      const audioPath = await getBridge()?.realm?.previewVoice?.(presenceId);
      if (audioPath) {
        const a = new Audio(safeFileAudioUrl(audioPath));
        await a.play();
      }
    } catch (err) {
      pushToast({ tone: "error", title: "试听失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTts = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await getBridge()?.realm?.ttsConfig?.({
        baseUrl: ttsUrl,
        model: ttsModel,
        apiKey: ttsKey || "__keep__",
        cloneMode: ttsMode,
        uploadPath: ttsUploadPath || undefined,
        defaultVoice: ttsDefaultVoice || undefined,
      });
      setTtsKey("");
      pushToast({ tone: "success", title: "音色克隆 TTS 配置已安全加密保存" });
      setTab("list");
    } catch (err) {
      pushToast({ tone: "error", title: "保存 TTS 配置失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/55 backdrop-blur-sm">
      <div className="realm-glass flex h-full w-full max-w-md flex-col border-l border-purple-400/30 text-slate-100">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold">私密灵境 · Presence 管理</h2>
            <p className="mt-0.5 text-xs text-slate-400">独立于 Bot 列表 · 锚定痕迹 · 真人音色克隆 · 绝不伪装真人在线</p>
          </div>
          <button type="button" onClick={onClose} className="cursor-pointer rounded-lg p-1.5 text-slate-300 hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-white/10 px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setTab("list")}
            className={`cursor-pointer rounded-lg px-3 py-1.5 ${tab === "list" ? "bg-purple-500/25 font-medium text-purple-100" : "text-slate-300 hover:bg-white/10"}`}
          >
            已建人物 ({presences.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("create")}
            className={`flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 ${tab === "create" ? "bg-purple-500/25 font-medium text-purple-100" : "text-slate-300 hover:bg-white/10"}`}
          >
            <Plus className="h-3.5 w-3.5" />
            新建人物
          </button>
          <button
            type="button"
            onClick={() => setTab("tts")}
            className={`flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 ${tab === "tts" ? "bg-purple-500/25 font-medium text-purple-100" : "text-slate-300 hover:bg-white/10"}`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            音色接口
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {tab === "list" && (
            <div className="space-y-3">
              {presences.length === 0 ? (
                <div className="rounded-xl border border-white/10 bg-white/[0.03] p-5 text-center text-slate-300">
                  <p>还没有创建灵境人物。</p>
                  <button
                    type="button"
                    onClick={() => setTab("create")}
                    className="mt-3 cursor-pointer rounded-xl bg-purple-500/25 px-4 py-2 font-medium text-purple-100 hover:bg-purple-500/35"
                  >
                    创建第一位想见的人
                  </button>
                </div>
              ) : (
                presences.map((p) => {
                  const active = p.id === activePresenceId;
                  return (
                    <div
                      key={p.id}
                      className={`space-y-2.5 rounded-xl border p-3.5 ${
                        active ? "border-purple-400/50 bg-purple-500/12" : "border-white/10 bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setActivePresence(p.id)}
                          className="flex cursor-pointer items-center gap-2 text-left"
                        >
                          <span className="text-sm font-semibold text-white">{p.name}</span>
                          {p.relation && <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-slate-300">{p.relation}</span>}
                          {active && <CheckCircle2 className="h-3.5 w-3.5 text-purple-300" />}
                        </button>
                        <span className={`font-mono ${p.voice.status === "ready" ? "text-emerald-300" : "text-slate-400"}`}>
                          {p.voice.status === "ready" ? "音色就绪" : "默认语音"}
                        </span>
                      </div>
                      {p.bio && <p className="line-clamp-2 text-slate-300">{p.bio}</p>}

                      <div className="space-y-2 border-t border-white/10 pt-2">
                        <input
                          value={refText}
                          onChange={(e) => setRefText(e.target.value)}
                          placeholder="参考音频对应台词（克隆音色更逼真，可选）"
                          className="w-full rounded-lg border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCloneFile(p.id)}
                            className="flex cursor-pointer items-center gap-1 rounded-lg border border-purple-400/40 bg-purple-500/20 px-2.5 py-1.5 text-purple-100 hover:bg-purple-500/30"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            选录音克隆
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleRecordClone(p.id)}
                            className={`flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 ${
                              recordingForId === p.id
                                ? "border-rose-400/50 bg-rose-500/25 text-rose-100"
                                : "border-sky-400/40 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30"
                            }`}
                          >
                            {recordingForId === p.id ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                            {recordingForId === p.id ? "停止并克隆" : "直录克隆"}
                          </button>
                          <button
                            type="button"
                            disabled={busy || p.voice.status !== "ready"}
                            onClick={() => void handlePreview(p.id)}
                            className="flex cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-200 hover:bg-white/10 disabled:opacity-40"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                            试听
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await getBridge()?.realm?.archive?.(p.id);
                              await refreshPresences();
                              pushToast({ tone: "info", title: `已封存「${p.name}」` });
                            }}
                            className="flex cursor-pointer items-center gap-1 rounded-lg border border-white/10 px-2 py-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            封存
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await getBridge()?.realm?.remove?.(p.id);
                              await refreshPresences();
                              pushToast({ tone: "info", title: `已彻底删除「${p.name}」与本地素材` });
                            }}
                            className="flex cursor-pointer items-center gap-1 rounded-lg border border-rose-400/30 px-2 py-1.5 text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            删除
                          </button>
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            value={presetVoice}
                            onChange={(e) => setPresetVoice(e.target.value)}
                            placeholder="或填预设音色名（如 coral / alloy）"
                            className="flex-1 rounded-lg border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500"
                          />
                          <button
                            type="button"
                            disabled={busy || !presetVoice.trim()}
                            onClick={() => void handlePresetVoice(p.id)}
                            className="cursor-pointer rounded-lg bg-white/10 px-2.5 py-1.5 text-slate-200 hover:bg-white/15 disabled:opacity-40"
                          >
                            绑定
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === "create" && (
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="mb-1 block text-slate-300">称呼 *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="怎么称呼 TA"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-slate-300">关系</label>
                  <input
                    value={relation}
                    onChange={(e) => setRelation(e.target.value)}
                    placeholder="如：外婆 / 挚友"
                    className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">对话模型 *</label>
                  <select
                    value={providerId}
                    onChange={(e) => setProviderId(e.target.value)}
                    className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-2.5 py-2 text-white"
                  >
                    {providers.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-slate-300">其人痕迹（性格、相处方式）</label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-300">说话方式与口头禅</label>
                <input
                  value={styleNotes}
                  onChange={(e) => setStyleNotes(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-300">语料摘录（聊天/信件片段，锚定口吻）</label>
                <textarea
                  rows={3}
                  value={corpus}
                  onChange={(e) => setCorpus(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-300">授权身份</label>
                <select
                  value={consentRole}
                  onChange={(e) => setConsentRole(e.target.value as "self" | "with-consent" | "kin")}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-2.5 py-2 text-white"
                >
                  <option value="self">本人授权（为自己创建）</option>
                  <option value="with-consent">已获本人明确同意</option>
                  <option value="kin">近亲属（逝者纪念情形）</option>
                </select>
              </div>
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-purple-400/30 bg-purple-500/10 p-3 leading-relaxed text-purple-100">
                <input
                  type="checkbox"
                  checked={consentAffirmed}
                  onChange={(e) => setConsentAffirmed(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-purple-400"
                />
                <span>{consentText || "我确认有权使用此人痕迹创建灵境 Presence，仅供私密联结且知悉由 AI 再现。"}</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="h-10 w-full cursor-pointer rounded-xl bg-purple-500 font-semibold text-white hover:bg-purple-400 disabled:opacity-50"
              >
                确认声明并创建
              </button>
            </form>
          )}

          {tab === "tts" && (
            <form onSubmit={handleSaveTts} className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {TTS_PRESETS.map((pr) => (
                  <button
                    key={pr.id}
                    type="button"
                    onClick={() => {
                      setTtsUrl(pr.baseUrl);
                      setTtsModel(pr.model);
                      setTtsMode(pr.cloneMode);
                      setTtsUploadPath(pr.uploadPath);
                      setTtsDefaultVoice(pr.defaultVoice);
                    }}
                    className="cursor-pointer rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-slate-200 hover:bg-white/10"
                  >
                    {pr.name}
                  </button>
                ))}
              </div>
              <div>
                <label className="mb-1 block text-slate-300">TTS 接口 Base URL</label>
                <input
                  required
                  value={ttsUrl}
                  onChange={(e) => setTtsUrl(e.target.value)}
                  placeholder="https://api.siliconflow.cn/v1"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-300">模型 ID</label>
                <input
                  required
                  value={ttsModel}
                  onChange={(e) => setTtsModel(e.target.value)}
                  placeholder="FunAudioLLM/CosyVoice2-0.5B"
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-300">API Key（留空保持已保存密钥）</label>
                <input
                  type="password"
                  value={ttsKey}
                  onChange={(e) => setTtsKey(e.target.value)}
                  placeholder="sk-..."
                  className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-slate-300">克隆方式</label>
                  <select
                    value={ttsMode}
                    onChange={(e) => setTtsMode(e.target.value as "none" | "upload" | "inline")}
                    className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-2.5 py-2 text-white"
                  >
                    <option value="inline">随请求附带参考音</option>
                    <option value="upload">先上传注册音色</option>
                    <option value="none">只用预设音色</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">默认音色 / 上传路径</label>
                  <input
                    value={ttsMode === "none" ? ttsDefaultVoice : ttsUploadPath}
                    onChange={(e) => (ttsMode === "none" ? setTtsDefaultVoice(e.target.value) : setTtsUploadPath(e.target.value))}
                    className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-2.5 py-2 text-white"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="h-10 w-full cursor-pointer rounded-xl bg-sky-500 font-semibold text-slate-950 hover:bg-sky-400"
              >
                保存音色合成配置
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
