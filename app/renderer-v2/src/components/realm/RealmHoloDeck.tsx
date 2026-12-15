/**
 * 灵境 2.0 · J.A.R.V.I.S. 全息空间指挥舱（Spatial Holo Deck）
 *
 * 融合能力：
 * - 四层人像景深光学舞台（视频 LUT + 人后星环 + 前景羽化 + 边缘光）
 * - 三种人因排版（1 沉浸对谈 / 2 协作双翼 / 3 专注审阅 PiP）+ 窄屏自动折叠 + 悬停 0° 展平
 * - 双轨全双工实时引擎（Track 1 Gemini Live / OpenAI Realtime + Track 2 流式 VAD/Whisper/句级 TTS）
 * - 三级防回声自打断 + 物理熄灯隐私控制 + Air-Gap 护栏联动
 * - Live2D 虚拟形象 3 态实时跟随（A 键秒切：真人 / 面捕分身 / AI 伴侣肩侧眼神注视）
 * - 摄像头 + 桌面/IDE 窗口双源融合视觉 + 视觉纪要一键写入记忆星云与任务看板
 * - 完整承接 G8 经典私密 Presence 管理与音色克隆
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Keyboard,
  Eye,
  Monitor,
  Settings,
  X,
  ExternalLink,
  Sparkles,
  UserRound,
  ShieldCheck,
  Users,
  Radio,
  Send,
  PictureInPicture2,
  Crosshair,
  Cpu,
  Download,
  FolderUp,
  CheckCircle2,
  Loader2,
  CircleHelp,
} from "lucide-react";
import { getBridge, formatError } from "../../lib/bridge";
import { useAppStore } from "../../store/appStore";
import { useRealmStore } from "../../store/realmStore";
import { playSound } from "../../lib/soundscape";
import {
  captureVideoKeyframe,
  captureVideoRoiKeyframe,
  detectAudioOutputType,
  FrameMotionMeter,
  listRealmMediaDevices,
  openCameraStream,
  stopMediaStream,
  type MediaDeviceBrief,
  type NormalizedRoi,
} from "../../lib/realm/mediaPipeline";
import { DuplexAudioEngine } from "../../lib/realm/duplexAudioEngine";
import { defaultFaceRig, OpticalVisionEngine, type NeuralCapabilitiesState } from "../../lib/realm/visionEngine";
import { OpticalStageCanvas } from "./OpticalStageCanvas";
import { BUILTIN_LIVE2D_AVATARS, LiveAvatarLayer, type Live2dAvatarOption } from "./LiveAvatarLayer";
import { FleetLiveWing, ProjectionBay } from "./SpatialHudWidgets";
import { PresenceDrawer } from "./PresenceDrawer";
import { RealmGuideModal } from "./RealmGuideModal";
import type {
  FaceRigState,
  HudProjectCommand,
  RealmAvatarMode,
  RealmGestureKind,
  RealmHandSignal,
  RealmLayoutPreset,
  RealmRealtimeEvent,
  RealmRealtimeProtocol,
  RealmStreamDeltaEvent,
} from "@shared/realm-hud";

interface RealmHoloDeckProps {
  standalone?: boolean;
  mini?: boolean;
}

export const RealmHoloDeck: React.FC<RealmHoloDeckProps> = ({ standalone = false, mini = false }) => {
  const pushToast = useAppStore((s) => s.pushToast);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const bots = useAppStore((s) => s.bots);

  const hydrated = useRealmStore((s) => s.hydrated);
  const settings = useRealmStore((s) => s.settings);
  const mediaStatus = useRealmStore((s) => s.mediaStatus);
  const realtimeConfig = useRealmStore((s) => s.realtimeConfig);
  const realtimeConnected = useRealmStore((s) => s.realtimeConnected);
  const presences = useRealmStore((s) => s.presences);
  const activePresenceId = useRealmStore((s) => s.activePresenceId);
  const activeSessionId = useRealmStore((s) => s.activeSessionId);
  const voiceState = useRealmStore((s) => s.voiceState);
  const emotion = useRealmStore((s) => s.emotion);
  const subtitleSpeaker = useRealmStore((s) => s.subtitleSpeaker);
  const subtitleText = useRealmStore((s) => s.subtitleText);
  const cameraOn = useRealmStore((s) => s.cameraOn);
  const micOn = useRealmStore((s) => s.micOn);
  const screenSource = useRealmStore((s) => s.screenSource);

  const hydrate = useRealmStore((s) => s.hydrate);
  const refreshMediaStatus = useRealmStore((s) => s.refreshMediaStatus);
  const updateSettings = useRealmStore((s) => s.updateSettings);
  const saveRealtimeConfig = useRealmStore((s) => s.saveRealtimeConfig);
  const setRealtimeConnected = useRealmStore((s) => s.setRealtimeConnected);
  const setActiveSessionId = useRealmStore((s) => s.setActiveSessionId);
  const setVoiceState = useRealmStore((s) => s.setVoiceState);
  const setEmotion = useRealmStore((s) => s.setEmotion);
  const setSubtitle = useRealmStore((s) => s.setSubtitle);
  const appendSubtitleDelta = useRealmStore((s) => s.appendSubtitleDelta);
  const pushTranscript = useRealmStore((s) => s.pushTranscript);
  const setCameraOn = useRealmStore((s) => s.setCameraOn);
  const setMicOn = useRealmStore((s) => s.setMicOn);
  const setScreenSource = useRealmStore((s) => s.setScreenSource);
  const setLastCapturedFrame = useRealmStore((s) => s.setLastCapturedFrame);
  const setThermalStats = useRealmStore((s) => s.setThermalStats);
  const applyHudCommand = useRealmStore((s) => s.applyHudCommand);
  const clearExpiredWidgets = useRealmStore((s) => s.clearExpiredWidgets);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const coreOrbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const latestRigRef = useRef<FaceRigState>(defaultFaceRig());
  const audioRef = useRef<DuplexAudioEngine | null>(null);
  const visionEngine = useMemo(() => new OpticalVisionEngine(), []);
  const motionMeter = useMemo(() => new FrameMotionMeter(), []);
  const activeTurnIdRef = useRef<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideSeen, setGuideSeen] = useState(() => {
    try {
      return localStorage.getItem("harness.realm.guideSeen") === "1";
    } catch {
      return false;
    }
  });
  const [presenceDrawerOpen, setPresenceDrawerOpen] = useState(false);
  const [screenPickerOpen, setScreenPickerOpen] = useState(false);
  const [screenSources, setScreenSources] = useState<Array<{ id: string; name: string; kind: "screen" | "window"; thumbnail: string }>>([]);
  const [silentBarOpen, setSilentBarOpen] = useState(false);
  const [silentText, setSilentText] = useState("");
  const [devices, setDevices] = useState<MediaDeviceBrief[]>([]);
  const [visionScanUntil, setVisionScanUntil] = useState(0);
  const [bargeFlashKey, setBargeFlashKey] = useState(0);
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 1080 : false));

  // 可拖拽翼板偏移量（含实际宽高边界保护 & 隔空捏合拖拽 / 双手捏合缩放）
  const [leftPos, setLeftPos] = useState<{ x: number; y: number } | null>(null);
  const [rightPos, setRightPos] = useState<{ x: number; y: number } | null>(null);
  const [hudZoom, setHudZoom] = useState(1);
  const [airDraggingTarget, setAirDraggingTarget] = useState<"left" | "right" | null>(null);
  const dragRef = useRef<{ target: "left" | "right"; ox: number; oy: number; w: number; h: number } | null>(null);
  const airDragRef = useRef<{ target: "left" | "right"; ox: number; oy: number; w: number; h: number } | null>(null);
  const rtFreshTurnRef = useRef(true);
  const emptySpectrum = useMemo(() => new Float32Array(48), []);

  // 本机 MediaPipe 神经视觉模型状态（52 维面捕 / 21 关节手势 / 发丝抠像）
  const [visionModels, setVisionModels] = useState<
    Array<{ id: "selfie" | "face" | "hand"; label: string; fileName: string; approxMb: number; cached: boolean; sizeBytes: number; modelUrl: string }>
  >([]);
  const [modelProgress, setModelProgress] = useState<Record<string, { phase: "downloading" | "ready" | "error"; pct: number; error?: string }>>({});
  const [neuralCaps, setNeuralCaps] = useState<NeuralCapabilitiesState>({ selfie: false, face: false, hand: false, loading: false });
  const [downloadingModels, setDownloadingModels] = useState(false);
  const [autoWarmError, setAutoWarmError] = useState<string | null>(null);
  const [importingLive2d, setImportingLive2d] = useState(false);
  const unmountedRef = useRef(false);
  const autoStartedRef = useRef(false);

  // Realtime 配置表单态
  const [rtProto, setRtProto] = useState<RealmRealtimeProtocol>("stream-pipeline");
  const [rtUrl, setRtUrl] = useState("");
  const [rtModel, setRtModel] = useState("");
  const [rtVoice, setRtVoice] = useState("");
  const [rtKey, setRtKey] = useState("");
  const [live2dSkins, setLive2dSkins] = useState<Live2dAvatarOption[]>(BUILTIN_LIVE2D_AVATARS);
  const [companionSide, setCompanionSide] = useState<"right" | "left">("right");
  const [laserSelectMode, setLaserSelectMode] = useState(false);
  const [laserRoi, setLaserRoi] = useState<NormalizedRoi | null>(null);
  const roiDragStartRef = useRef<{ x: number; y: number } | null>(null);

  const activePresence = useMemo(
    () => presences.find((p) => p.id === activePresenceId) ?? presences[0] ?? null,
    [presences, activePresenceId],
  );
  const activeBot = useMemo(() => {
    if (settings.boundBotId) {
      const hit = bots.find((b) => b.id === settings.boundBotId);
      if (hit) return hit;
    }
    return bots.find((b) => b.isMaster) ?? bots[0] ?? null;
  }, [bots, settings.boundBotId]);
  const selectedLive2dOption = useMemo(
    () => live2dSkins.find((s) => s.id === settings.avatarSkinId) ?? live2dSkins[0] ?? BUILTIN_LIVE2D_AVATARS[0]!,
    [live2dSkins, settings.avatarSkinId],
  );

  // 检查本地 MediaPipe 模型缓存；已缓存的毫秒级热启，未缓存的在非 Air-Gap 下静默渐进自动配置（0 点击！）
  const syncAndInitNeuralVision = useCallback(
    async (allowAutoWarm = true) => {
      const api = getBridge()?.realm;
      if (!api?.visionModelsStatus) return;
      const res = await api.visionModelsStatus().catch(() => null);
      if (!res || unmountedRef.current) return;
      setVisionModels(res.models);

      // 1) 已缓存的模型立即热启（<200ms）
      if (res.models.some((m) => m.cached)) {
        setNeuralCaps((prev) => ({ ...prev, loading: true }));
        const caps = await visionEngine.initNeuralModels({
          wasmBaseUrl: res.wasmBaseUrl,
          models: res.models,
        });
        if (!unmountedRef.current) setNeuralCaps(caps);
      }

      // 2) 未缓存的模型：非 Air-Gap 时自动按体积从小到大静默预热（发丝抠像 0.25MB → 52维面捕 3.75MB → 21点手势 7.8MB）
      const missing = res.models.filter((m) => !m.cached).map((m) => m.id);
      if (!allowAutoWarm || res.airGapMode || missing.length === 0 || !api.ensureVisionModels) return;

      setDownloadingModels(true);
      setAutoWarmError(null);
      try {
        for (const id of missing) {
          if (unmountedRef.current) break;
          const stepRes = await api.ensureVisionModels([id]);
          if (unmountedRef.current) break;
          setVisionModels(stepRes.models);
          setNeuralCaps((prev) => ({ ...prev, loading: true }));
          const caps = await visionEngine.initNeuralModels({
            wasmBaseUrl: stepRes.wasmBaseUrl,
            models: stepRes.models,
          });
          if (!unmountedRef.current) setNeuralCaps(caps);
        }
      } catch (err) {
        // 离线或网络不可用时静默回退轻量光学引擎，不弹打扰用户的报错窗
        if (!unmountedRef.current) setAutoWarmError(formatError(err));
      } finally {
        if (!unmountedRef.current) setDownloadingModels(false);
      }
    },
    [visionEngine],
  );

  // 手动重试下载神经视觉模型（仅在离线失败后需要）
  const handleDownloadNeuralModels = useCallback(
    async (ids?: Array<"selfie" | "face" | "hand">) => {
      if (downloadingModels) return;
      const api = getBridge()?.realm;
      if (!api?.ensureVisionModels) return;
      setDownloadingModels(true);
      setAutoWarmError(null);
      try {
        const res = await api.ensureVisionModels(ids ?? ["selfie", "face", "hand"]);
        if (unmountedRef.current) return;
        setVisionModels(res.models);
        setNeuralCaps((prev) => ({ ...prev, loading: true }));
        const caps = await visionEngine.initNeuralModels({
          wasmBaseUrl: res.wasmBaseUrl,
          models: res.models,
        });
        if (!unmountedRef.current) setNeuralCaps(caps);
        playSound("approve", soundEnabled);
        pushToast({
          tone: "success",
          title: "本机神经视觉引擎已就绪",
          detail: "52 维面捕、21 关节手势与发丝抠像已全部本地 GPU/WASM 接管",
        });
      } catch (err) {
        const msg = formatError(err);
        if (!unmountedRef.current) setAutoWarmError(msg);
        pushToast({ tone: "error", title: "缓存神经视觉模型失败", detail: msg });
      } finally {
        if (!unmountedRef.current) setDownloadingModels(false);
      }
    },
    [downloadingModels, pushToast, soundEnabled, visionEngine],
  );

  // 一键导入任意本地 Live2D Cubism 4 模型（*.model3.json）
  const handleImportLive2d = useCallback(async () => {
    if (importingLive2d) return;
    const api = getBridge()?.realm;
    if (!api?.importLive2dModel) return;
    setImportingLive2d(true);
    try {
      const res = await api.importLive2dModel();
      if (!res?.ok) return;
      const opt: Live2dAvatarOption = { id: res.id, name: res.name, model: res.model };
      setLive2dSkins((prev) => {
        const next = prev.filter((x) => x.id !== opt.id);
        return [...next, opt];
      });
      await updateSettings({
        avatarSkinId: opt.id,
        ...(settings.avatarMode === "real" ? { avatarMode: "companion" } : {}),
      });
      playSound("holoOpen", soundEnabled);
      pushToast({ tone: "success", title: `已导入本地 Live2D：${res.name}`, detail: "已自动切换生效并同步至桌宠衣橱" });
    } catch (err) {
      pushToast({ tone: "error", title: "导入 Live2D 失败", detail: formatError(err) });
    } finally {
      setImportingLive2d(false);
    }
  }, [importingLive2d, pushToast, settings.avatarMode, soundEnabled, updateSettings]);

  // 初始化数据水合 + 拉取衣橱中已安装的 Live2D 角色 + 自动热启并静默预热本机 MediaPipe 神经网络
  useEffect(() => {
    unmountedRef.current = false;
    void hydrate();
    void listRealmMediaDevices().then(setDevices);
    void syncAndInitNeuralVision();
    const offModelProgress = getBridge()?.onRealmModelProgress?.((ev: { id: string; phase: "downloading" | "ready" | "error"; pct: number; error?: string }) => {
      setModelProgress((prev) => ({ ...prev, [ev.id]: { phase: ev.phase, pct: ev.pct, error: ev.error } }));
    });
    void getBridge()
      ?.skins?.list?.()
      .then((list: any) => {
        if (!Array.isArray(list)) return;
        const merged = new Map<string, Live2dAvatarOption>();
        for (const b of BUILTIN_LIVE2D_AVATARS) merged.set(b.id, b);
        for (const item of list) {
          if (item?.id && item?.live2d?.model) {
            merged.set(String(item.id), {
              id: String(item.id),
              name: String(item.name || item.id),
              model: String(item.live2d.model),
            });
          }
        }
        setLive2dSkins(Array.from(merged.values()));
      })
      .catch(() => {});
    return () => {
      offModelProgress?.();
    };
  }, [hydrate, syncAndInitNeuralVision]);

  useEffect(() => {
    setRtProto(realtimeConfig.protocol || "stream-pipeline");
    setRtUrl(realtimeConfig.baseUrl || "");
    setRtModel(realtimeConfig.model || "");
    setRtVoice(realtimeConfig.voice || "");
  }, [realtimeConfig]);

  // 窄屏自适配监听
  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 1080);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 定期清理到期自动淡出的 HUD 卡片
  useEffect(() => {
    const id = setInterval(() => clearExpiredWidgets(), 5_000);
    return () => clearInterval(id);
  }, [clearExpiredWidgets]);

  // 触发 Barge-in 打断
  const triggerBargeIn = useCallback(() => {
    audioRef.current?.flushOutput();
    if (realtimeConnected) {
      void getBridge()?.realm?.realtimeInterrupt?.();
    } else if (activeTurnIdRef.current) {
      void getBridge()?.realm?.abortTurn?.(activeTurnIdRef.current);
      activeTurnIdRef.current = null;
    }
    setBargeFlashKey((k) => k + 1);
    setVoiceState(micOn ? "listening" : "idle");
    playSound("bargeIn", soundEnabled);
    setSubtitle("VAD 打断", "已瞬断当前播报，请说出你的新指令…");
  }, [realtimeConnected, micOn, soundEnabled, setVoiceState, setSubtitle]);

  // 采集镜头 + 可选桌面窗口视觉帧
  const collectVisualFrames = useCallback(async (): Promise<{ frames: string[]; motionDelta: number }> => {
    const frames: string[] = [];
    const motionDelta = motionMeter.measure(videoRef.current);
    const camFrame = captureVideoKeyframe(videoRef.current, 960, 0.78);
    if (camFrame) {
      frames.push(camFrame);
      setLastCapturedFrame(camFrame);
    }
    if (screenSource?.id) {
      const cap = await getBridge()?.realm?.captureScreenFrame?.(screenSource.id).catch(() => null);
      if (cap?.dataUrl) {
        frames.push(cap.dataUrl);
        setScreenSource({ id: cap.id, name: cap.name, dataUrl: cap.dataUrl });
      }
    }
    return { frames, motionDelta };
  }, [motionMeter, screenSource?.id, setLastCapturedFrame, setScreenSource]);

  // 统一发送对话（支持语音转写文本 / 无声文字输入 / 语音直批安全单 / 激光局部 ROI 高清特写）
  const dispatchUserPrompt = useCallback(
    async (rawText: string, explicitScan = false, extraRoi?: NormalizedRoi | null) => {
      const text = rawText.trim();
      if (!text) return;
      const api = getBridge();
      if (!api?.realm) return;

      // 语音/快捷直批待决安全单（复用 OS v5 原生 consent.parseSpoken，零模型等待瞬时拍板）
      const pendingConsents = useAppStore.getState().consents;
      if (pendingConsents.length > 0 && !explicitScan && !extraRoi && settings.mode === "spatial") {
        const spokenDecision = await api.consent?.parseSpoken?.(text).catch(() => null);
        if (spokenDecision === "allow-once" || spokenDecision === "deny") {
          const target = pendingConsents[0]!;
          await useAppStore.getState().respondConsent(target.id, spokenDecision);
          playSound(spokenDecision === "allow-once" ? "approve" : "alert", soundEnabled);
          setSubtitle(
            "语音安全拍板",
            spokenDecision === "allow-once"
              ? `已通过语音批准「${target.capLabel || target.cap}」`
              : `已通过语音拦截「${target.capLabel || target.cap}」`,
          );
          setVoiceState(micOn ? "listening" : "idle");
          return;
        }
      }

      if (settings.mode === "presence" && !activePresence) {
        setPresenceDrawerOpen(true);
        pushToast({ tone: "info", title: "请先创建或选择一位私密灵境人物" });
        return;
      }

      pushTranscript({ role: "user", speaker: "你", text });
      setSubtitle("你", text);
      setVoiceState("thinking");

      const { frames, motionDelta } = await collectVisualFrames();
      if (extraRoi) {
        const roiFrame = captureVideoRoiKeyframe(videoRef.current, extraRoi, 768, 0.85);
        if (roiFrame) {
          frames.unshift(roiFrame);
          setLastCapturedFrame(roiFrame);
        }
      }

      // Track 1 原生全双工 Realtime 通道
      if (realtimeConnected) {
        if (frames[0] && (explicitScan || settings.visionPolicy !== "off")) {
          void api.realm.realtimeSendFrame?.(frames[0]);
        }
        await api.realm.realtimeSendText?.(text);
        return;
      }

      // Track 2 流式全兼容通道（指挥官 BotRuntime + hud.* 或 私密 Presence + 克隆音色）
      const turnId = `rt-${Date.now().toString(36)}`;
      activeTurnIdRef.current = turnId;
      try {
        const res = await api.realm.streamChat?.({
          turnId,
          mode: settings.mode,
          botId: activeBot?.id,
          presenceId: activePresence?.id,
          sessionId: activeSessionId ?? undefined,
          text,
          images: frames,
          speak: true,
          visionPolicy: settings.visionPolicy,
          explicitScan,
          motionDelta,
        });
        if (res?.sessionId) setActiveSessionId(res.sessionId);
        if (res?.text) {
          pushTranscript({
            role: "assistant",
            speaker: settings.mode === "presence" ? (activePresence?.name || "灵境") : (activeBot?.name || "J.A.R.V.I.S."),
            text: res.text,
            frameDataUrl: explicitScan ? frames[0] : undefined,
          });
        }
      } catch (err) {
        const msg = formatError(err);
        if (!/中止|abort|已停止|superseded/i.test(msg)) {
          setSubtitle("系统提示", msg);
          pushToast({ tone: "error", title: "灵境回复异常", detail: msg });
        }
        setVoiceState(micOn ? "listening" : "idle");
      } finally {
        if (activeTurnIdRef.current === turnId) activeTurnIdRef.current = null;
      }
    },
    [
      activeBot?.id,
      activeBot?.name,
      activePresence?.id,
      activePresence?.name,
      activeSessionId,
      collectVisualFrames,
      micOn,
      pushToast,
      pushTranscript,
      realtimeConnected,
      setActiveSessionId,
      setLastCapturedFrame,
      setSubtitle,
      setVoiceState,
      settings.mode,
      settings.visionPolicy,
      soundEnabled,
    ],
  );

  // 稳定回调引用：杜绝 micOn/session/settings 变化时重建 DuplexAudioEngine 导致在途麦克风被误杀！
  const triggerBargeInRef = useRef(triggerBargeIn);
  triggerBargeInRef.current = triggerBargeIn;
  const dispatchUserPromptRef = useRef(dispatchUserPrompt);
  dispatchUserPromptRef.current = dispatchUserPrompt;

  // 初始化全双工音频引擎（仅挂载时初始化一次，卸载时彻底销毁）
  useEffect(() => {
    const engine = new DuplexAudioEngine({
      onSpeechStart: () => {
        useRealmStore.getState().setVoiceState("listening");
      },
      onBargeIn: () => {
        triggerBargeInRef.current();
      },
      onPcmChunk: (b64, rate) => {
        void getBridge()?.realm?.realtimeSendAudio?.(b64, rate);
      },
      onUtteranceWav: async (wav) => {
        try {
          useRealmStore.getState().setVoiceState("thinking");
          useRealmStore.getState().setSubtitle("语音识别", "正在转写你的指令…");
          const text = await getBridge()?.voice?.transcribe?.(wav, "audio/wav");
          const clean = String(text || "").trim();
          if (!clean) {
            useRealmStore.getState().setVoiceState(useRealmStore.getState().micOn ? "listening" : "idle");
            return;
          }
          await dispatchUserPromptRef.current(clean, false);
        } catch (err) {
          useRealmStore.getState().setVoiceState(useRealmStore.getState().micOn ? "listening" : "idle");
          useAppStore.getState().pushToast({ tone: "error", title: "语音转写失败", detail: formatError(err) });
        }
      },
      onOutputStart: () => useRealmStore.getState().setVoiceState("speaking"),
      onOutputEnd: () => useRealmStore.getState().setVoiceState(useRealmStore.getState().micOn ? "listening" : "idle"),
      onError: (e) => useAppStore.getState().pushToast({ tone: "error", title: "音频引擎异常", detail: e }),
    });
    audioRef.current = engine;

    void detectAudioOutputType().then((detected) => {
      const pref = useRealmStore.getState().settings.speakerEchoGuard;
      engine.setEchoGuardMode(pref === "auto" ? detected : pref);
    });

    return () => {
      engine.dispose();
      audioRef.current = null;
    };
  }, []);

  // 同步回声护栏与 Realtime 音频直传状态
  useEffect(() => {
    audioRef.current?.setRealtimeMode(realtimeConnected);
  }, [realtimeConnected]);

  // Track 1 原生全双工持续视觉帧节拍器（遵守 Air-Gap 护栏、页面失焦自动休眠、adaptive 按运动差分省流）
  useEffect(() => {
    if (!realtimeConnected || !cameraOn || mediaStatus.airGapMode) return;
    if (settings.visionPolicy !== "adaptive" && settings.visionPolicy !== "always") return;
    const intervalMs = settings.visionPolicy === "always" ? 1200 : 2600;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (settings.visionPolicy === "adaptive") {
        const delta = motionMeter.measure(videoRef.current);
        if (delta < 0.08) return;
      }
      const frame = captureVideoKeyframe(videoRef.current, 640, 0.7);
      if (frame) void getBridge()?.realm?.realtimeSendFrame?.(frame);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [realtimeConnected, cameraOn, mediaStatus.airGapMode, settings.visionPolicy, motionMeter]);

  // 订阅主进程推送事件：HUD 空间投影 / 流式文本与句级音频 / Realtime 音频与字幕
  useEffect(() => {
    const api = getBridge();
    if (!api) return;
    const offHud = api.onRealmHud?.((cmd: HudProjectCommand) => {
      applyHudCommand(cmd);
      if (cmd.op === "project") playSound("holoOpen", useAppStore.getState().soundEnabled);
    });
    const offStream = api.onRealmStreamDelta?.((ev: RealmStreamDeltaEvent) => {
      // 严格丢弃已打断旧回合的残留分片，避免并发竞态串台
      if (activeTurnIdRef.current && ev.turnId && ev.turnId !== activeTurnIdRef.current) return;
      const speaker =
        useRealmStore.getState().settings.mode === "presence"
          ? (useRealmStore.getState().presences.find((p) => p.id === ev.presenceId)?.name || "灵境")
          : (useAppStore.getState().bots.find((b) => b.id === ev.botId)?.name || "J.A.R.V.I.S.");
      if (ev.type === "text_delta" && ev.text) {
        appendSubtitleDelta(speaker, ev.text);
      } else if (ev.type === "audio" && ev.audioDataUrl) {
        audioRef.current?.enqueueAudioDataUrl(ev.audioDataUrl);
      } else if (ev.type === "emotion" && ev.emotion) {
        setEmotion(ev.emotion);
      } else if (ev.type === "done") {
        if (!audioRef.current?.isAiSpeaking) {
          setVoiceState(useRealmStore.getState().micOn ? "listening" : "idle");
        }
      } else if (ev.type === "error" && ev.error) {
        setSubtitle("系统提示", ev.error);
        setVoiceState(useRealmStore.getState().micOn ? "listening" : "idle");
      }
    });
    const offRt = api.onRealmRealtime?.((ev: RealmRealtimeEvent) => {
      if (ev.type === "connected") {
        rtFreshTurnRef.current = true;
        setRealtimeConnected(true);
        setSubtitle("Realtime 全双工", "原生低延迟实时音视频通道已连通，随时开口交谈。");
      } else if (ev.type === "disconnected") {
        rtFreshTurnRef.current = true;
        setRealtimeConnected(false);
      } else if (ev.type === "audio_chunk" && ev.audioBase64) {
        audioRef.current?.enqueuePcmBase64(ev.audioBase64, ev.sampleRate || 24000);
      } else if (ev.type === "transcript_delta" && ev.text) {
        if (rtFreshTurnRef.current) {
          rtFreshTurnRef.current = false;
          setSubtitle("J.A.R.V.I.S.", ev.text);
        } else {
          appendSubtitleDelta("J.A.R.V.I.S.", ev.text);
        }
      } else if (ev.type === "user_transcript" && ev.text) {
        rtFreshTurnRef.current = true;
        setSubtitle("你", ev.text);
        pushTranscript({ role: "user", speaker: "你", text: ev.text });
      } else if (ev.type === "transcript_done" && ev.text) {
        rtFreshTurnRef.current = true;
        pushTranscript({ role: "assistant", speaker: "J.A.R.V.I.S.", text: ev.text });
      } else if (ev.type === "emotion" && ev.emotion) {
        setEmotion(ev.emotion);
      } else if (ev.type === "interrupted") {
        rtFreshTurnRef.current = true;
        audioRef.current?.flushOutput();
        setVoiceState("listening");
      } else if (ev.type === "error" && ev.error) {
        pushToast({ tone: "error", title: "Realtime 通道异常", detail: ev.error });
      }
    });
    return () => {
      offHud?.();
      offStream?.();
      offRt?.();
    };
  }, [appendSubtitleDelta, applyHudCommand, pushToast, pushTranscript, setEmotion, setRealtimeConnected, setSubtitle, setVoiceState]);

  // 离开灵境时彻底释放摄像头/麦克风硬件轨、MediaPipe GPU/WASM 资源、Realtime 连接，并同步复位 Store 状态灯
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      stopMediaStream(camStreamRef.current);
      camStreamRef.current = null;
      activeTurnIdRef.current = null;
      audioRef.current?.dispose();
      visionEngine.dispose();
      const st = useRealmStore.getState();
      st.setCameraOn(false);
      st.setMicOn(false);
      st.setRealtimeConnected(false);
      st.setVoiceState("idle");
      void getBridge()?.realm?.realtimeDisconnect?.();
      void getBridge()?.realm?.abortTurn?.();
    };
  }, [visionEngine]);

  // 摄像头开关（若首次尚未申请 macOS 系统权限，自动先走系统授权再开镜，一步到位）
  const toggleCamera = useCallback(async () => {
    if (cameraOn) {
      stopMediaStream(camStreamRef.current);
      camStreamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setCameraOn(false);
      visionEngine.reset();
      playSound("tick", soundEnabled);
      setSubtitle("隐私熄灯", "摄像头已物理停轨，当前为纯净声纹全息空间。");
      return;
    }
    try {
      if (mediaStatus.camera === "not-determined") {
        await getBridge()?.realm?.cameraAccess?.().catch(() => null);
      }
      const stream = await openCameraStream(settings.selectedCameraId);
      if (unmountedRef.current) {
        stopMediaStream(stream);
        return;
      }
      camStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraOn(true);
      void refreshMediaStatus();
      void listRealmMediaDevices().then(setDevices);
      playSound("holoOpen", soundEnabled);
      setSubtitle("光学舞台已上线", "实时镜像视频与四层景深光场已就绪，人脸安全走廊保持净空。");
    } catch (err) {
      pushToast({ tone: "error", title: "无法开启摄像头", detail: formatError(err) });
      void refreshMediaStatus();
    }
  }, [cameraOn, mediaStatus.camera, pushToast, refreshMediaStatus, setCameraOn, setSubtitle, settings.selectedCameraId, soundEnabled, visionEngine]);

  // 麦克风开关
  const toggleMic = useCallback(async () => {
    const engine = audioRef.current;
    if (!engine) return;
    if (micOn) {
      engine.stopMic();
      setMicOn(false);
      setVoiceState("idle");
      playSound("tick", soundEnabled);
      setSubtitle("麦克风已关", "语音监听已停止，随时可按 / 进行无声文字交互。");
      return;
    }
    try {
      await engine.startMic(settings.selectedMicId);
      setMicOn(true);
      setVoiceState("listening");
      void refreshMediaStatus();
      void listRealmMediaDevices().then(setDevices);
      playSound("approve", soundEnabled);
      setSubtitle("实时倾听中", "全双工 VAD 已就绪，直接开口说话，AI 播报期间随时可插话打断。");
    } catch (err) {
      pushToast({ tone: "error", title: "无法开启麦克风", detail: formatError(err) });
    }
  }, [micOn, pushToast, refreshMediaStatus, setMicOn, setSubtitle, setVoiceState, settings.selectedMicId, soundEnabled]);

  // 一键开启全感官体验（摄像头 + 麦克风）
  const activateFullSensory = useCallback(async () => {
    if (!cameraOn) await toggleCamera();
    if (!micOn) await toggleMic();
  }, [cameraOn, micOn, toggleCamera, toggleMic]);

  // 若用户主动勾选了「进入时自动开启」，在系统权限已授权时自动平滑开启（默认关闭，尊重用户自主决定）
  useEffect(() => {
    if (!hydrated || mini || autoStartedRef.current) return;
    if (!settings.autoStartMedia) return;
    autoStartedRef.current = true;
    void (async () => {
      if (mediaStatus.camera === "granted" && !useRealmStore.getState().cameraOn) {
        await toggleCamera();
      }
      if (mediaStatus.microphone === "granted" && !useRealmStore.getState().micOn) {
        await toggleMic();
      }
    })();
  }, [hydrated, mediaStatus.camera, mediaStatus.microphone, mini, settings.autoStartMedia, toggleCamera, toggleMic]);

  // 一键免填 Key 直连系统已识别的官方 Gemini Live / OpenAI Realtime 供应商
  const connectInheritedRealtime = useCallback(async () => {
    const inh = realtimeConfig.inheritedProvider;
    const api = getBridge()?.realm;
    if (!inh || !api) return;
    try {
      await api.realtimeConnect?.({
        protocol: inh.protocol,
        presenceId: settings.mode === "presence" ? activePresence?.id : undefined,
      });
      if (!micOn) await toggleMic();
      playSound("approve", soundEnabled);
      pushToast({
        tone: "success",
        title: `已免密直连 ${inh.protocol === "gemini-live" ? "Gemini Live" : "OpenAI Realtime"}`,
        detail: `已自动复用「${inh.providerName}」密钥`,
      });
    } catch (err) {
      pushToast({ tone: "error", title: "直连原生全双工失败", detail: formatError(err) });
    }
  }, [activePresence?.id, micOn, pushToast, realtimeConfig.inheritedProvider, settings.mode, soundEnabled, toggleMic]);

  // 主动视觉扫描当前画面
  const handleVisionScan = useCallback(async () => {
    setVisionScanUntil(performance.now() + 3000);
    playSound("holoOpen", soundEnabled);
    if (!cameraOn && !screenSource?.id) {
      pushToast({ tone: "info", title: "请先开启摄像头或挂载共享桌面窗口" });
      return;
    }
    await dispatchUserPrompt("请仔细看看我当前镜头与屏幕里的画面，简要告诉我你看到了什么，并把重点结构化投影到右侧。", true);
  }, [cameraOn, dispatchUserPrompt, pushToast, screenSource?.id, soundEnabled]);

  // 切换三种人因排版（1/2/3）
  const setLayoutPreset = useCallback(
    (preset: RealmLayoutPreset) => {
      setLeftPos(null);
      setRightPos(null);
      setHudZoom(1);
      airDragRef.current = null;
      setAirDraggingTarget(null);
      void updateSettings({ layout: preset });
      playSound("tick", soundEnabled);
    },
    [soundEnabled, updateSettings],
  );

  // 切换虚拟形象跟随（A 键秒切）
  const cycleAvatarMode = useCallback(() => {
    const order: RealmAvatarMode[] = ["companion", "vtuber", "real"];
    const next = order[(order.indexOf(settings.avatarMode) + 1) % order.length]!;
    void updateSettings({ avatarMode: next });
    playSound("pinchLock", soundEnabled);
    const label = next === "vtuber" ? "皮套面捕分身（隐私挡脸）" : next === "companion" ? "AI 全息伴侣眼神跟随" : "纯粹真人光学舞台";
    setSubtitle("虚拟形象", `已切换为：${label}`);
  }, [setSubtitle, settings.avatarMode, soundEnabled, updateSettings]);

  // 离散隔空手势响应（立掌打断 / 挥手切排版 / 竖拇指蓄力直批安全单）
  const handleGesture = useCallback(
    (g: RealmGestureKind) => {
      if (g === "open_palm") {
        triggerBargeIn();
      } else if (g === "swipe_left" || g === "swipe_right") {
        const order: RealmLayoutPreset[] = ["focus", "wings", "review"];
        const idx = order.indexOf(settings.layout);
        const next = order[(idx + (g === "swipe_right" ? 1 : order.length - 1)) % order.length]!;
        setLayoutPreset(next);
        pushToast({ tone: "info", title: `隔空挥手切换排版 → ${next === "focus" ? "沉浸对谈" : next === "review" ? "专注审阅" : "协作双翼"}` });
      } else if (g === "thumbs_up") {
        const pending = useAppStore.getState().consents;
        if (pending.length > 0) {
          const target = pending[0]!;
          void useAppStore.getState().respondConsent(target.id, "allow-once");
          playSound("approve", soundEnabled);
          setSubtitle("隔空手势批准", `已通过竖大拇指批准「${target.capLabel || target.cap}」`);
          pushToast({ tone: "success", title: "隔空竖拇指已批准高危操作", detail: target.capLabel || target.cap });
        } else {
          playSound("chime", soundEnabled);
          pushToast({ tone: "info", title: "竖拇指手势已识别", detail: "当前无待审批安全单" });
        }
      }
    },
    [pushToast, setLayoutPreset, setSubtitle, settings.layout, soundEnabled, triggerBargeIn],
  );

  // 连续 21 关节隔空操控（单手捏合隔空抓拖 HUD 卡片 / 双手捏合无级缩放右翼阅读舱）
  const handleHandSignal = useCallback(
    (hand: RealmHandSignal) => {
      if (mini || settings.layout !== "wings" || isNarrow) {
        if (airDragRef.current) {
          airDragRef.current = null;
          setAirDraggingTarget(null);
        }
        return;
      }

      if (!hand.detected) {
        if (airDragRef.current) {
          airDragRef.current = null;
          setAirDraggingTarget(null);
        }
        return;
      }

      // 1) 双手同时捏合拉近/拉远 → 无级缩放右侧投影阅读舱宽度（0.85x–1.35x）
      if (hand.gesture === "two_hand_zoom" && typeof hand.zoomDelta === "number" && Math.abs(hand.zoomDelta) > 0.002) {
        if (airDragRef.current) {
          airDragRef.current = null;
          setAirDraggingTarget(null);
        }
        setHudZoom((prev) => Math.max(0.85, Math.min(1.35, Number((prev + hand.zoomDelta! * 0.9).toFixed(3)))));
        return;
      }

      // 2) 单手拇指+食指捏合 → 隔空锁定并拖动左右浮空玻璃卡
      if (hand.gesture === "pinch") {
        const sr = stageRef.current?.getBoundingClientRect();
        if (!sr) return;
        const px = hand.x * sr.width;
        const py = hand.y * sr.height;

        if (!airDragRef.current) {
          const halo = 40;
          const rightEl = stageRef.current?.querySelector<HTMLElement>('[aria-label="全息投影阅读舱"]');
          const leftEl = stageRef.current?.querySelector<HTMLElement>('[aria-label="智能体实时编队"]');
          const candidates: Array<{ target: "right" | "left"; el: HTMLElement | null }> = [
            { target: "right", el: rightEl ?? null },
            { target: "left", el: leftEl ?? null },
          ];
          for (const c of candidates) {
            if (!c.el) continue;
            const cr = c.el.getBoundingClientRect();
            const relL = cr.left - sr.left;
            const relT = cr.top - sr.top;
            if (px >= relL - halo && px <= relL + cr.width + halo && py >= relT - halo && py <= relT + cr.height + halo) {
              airDragRef.current = {
                target: c.target,
                ox: Math.max(24, Math.min(cr.width - 24, px - relL)),
                oy: Math.max(20, Math.min(cr.height - 20, py - relT)),
                w: cr.width,
                h: cr.height,
              };
              setAirDraggingTarget(c.target);
              playSound("pinchLock", soundEnabled);
              break;
            }
          }
        }

        if (airDragRef.current) {
          const { target, ox, oy, w, h } = airDragRef.current;
          const maxX = Math.max(12, sr.width - w - 12);
          const maxY = Math.max(64, sr.height - Math.min(h, 240) - 110);
          const nx = Math.max(12, Math.min(maxX, px - ox));
          const ny = Math.max(64, Math.min(maxY, py - oy));
          if (target === "left") setLeftPos({ x: nx, y: ny });
          else setRightPos({ x: nx, y: ny });
        }
      } else if (airDragRef.current) {
        airDragRef.current = null;
        setAirDraggingTarget(null);
      }
    },
    [isNarrow, mini, settings.layout, soundEnabled],
  );

  // 连接/断开 Track 1 Realtime 通道
  const toggleRealtimeConnection = useCallback(async () => {
    const api = getBridge()?.realm;
    if (!api) return;
    if (realtimeConnected) {
      await api.realtimeDisconnect?.();
      setRealtimeConnected(false);
      pushToast({ tone: "info", title: "已断开原生 Realtime，自动切回通用流式管线" });
      return;
    }
    try {
      await saveRealtimeConfig({
        protocol: rtProto,
        baseUrl: rtUrl,
        model: rtModel,
        voice: rtVoice,
        apiKey: rtKey || "__keep__",
        visionPolicy: settings.visionPolicy,
      });
      setRtKey("");
      if (rtProto === "stream-pipeline") {
        pushToast({ tone: "success", title: "已设为通用流式管线（兼容全部模型与本机离线语音）" });
        return;
      }
      await api.realtimeConnect?.({
        presenceId: settings.mode === "presence" ? activePresence?.id : undefined,
      });
      if (!micOn) await toggleMic();
      pushToast({ tone: "success", title: `已连通 ${rtProto === "gemini-live" ? "Gemini Live" : "OpenAI Realtime"} 全双工通道` });
    } catch (err) {
      pushToast({ tone: "error", title: "连接 Realtime 失败", detail: formatError(err) });
    }
  }, [activePresence?.id, micOn, pushToast, realtimeConnected, rtKey, rtModel, rtProto, rtUrl, rtVoice, saveRealtimeConfig, setRealtimeConnected, settings.mode, settings.visionPolicy, toggleMic]);

  // 试投影：在 harness-canvas:// 沙箱中实时投射一个可交互全息微应用（零 API 即可体验）
  const launchSandboxDemoWidget = useCallback(() => {
    const demoHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
      body{margin:0;padding:14px;background:#071120;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:13px;}
      .card{border:1px solid rgba(56,189,248,.32);border-radius:14px;padding:14px;background:rgba(15,29,52,.72);}
      .row{display:flex;justify-content:space-between;align-items:center;margin:10px 0;}
      input[type=range]{width:100%;accent-color:#38bdf8;}
      .num{font-family:ui-monospace,Menlo,monospace;font-size:20px;font-weight:700;color:#7dd3fc;}
      .bar{height:8px;border-radius:99px;background:rgba(255,255,255,.1);overflow:hidden;margin-top:8px;}
      .fill{height:100%;background:linear-gradient(90deg,#38bdf8,#34d399);transition:width .18s;}
      .sub{font-size:12px;color:#94a3b8;line-height:1.5;margin-top:8px;}
    </style></head><body><div class="card">
      <div class="row"><strong>全息算力预算实时模拟器</strong><span style="color:#34d399;font-size:12px;">harness-canvas 沙箱</span></div>
      <div class="row"><span>并发智能体数</span><span id="v-agents" class="num">4</span></div>
      <input id="r-agents" type="range" min="1" max="12" value="4" />
      <div class="row"><span>视觉采帧频率 (fps)</span><span id="v-fps" class="num">0.2</span></div>
      <input id="r-fps" type="range" min="0" max="20" value="2" />
      <div class="row" style="margin-top:14px;"><span>预估每小时 Token 消耗</span><span id="v-tok" class="num">24k</span></div>
      <div class="bar"><div id="fill" class="fill" style="width:28%"></div></div>
      <div class="sub">此微应用由 AI 经 <code>hud.project(generative-widget)</code> 现场投影，运行在物理断网沙箱协议下。</div>
    </div><script>
      const ra=document.getElementById('r-agents'), rf=document.getElementById('r-fps');
      function upd(){
        const a=+ra.value, f=(+rf.value)/10;
        document.getElementById('v-agents').textContent=a;
        document.getElementById('v-fps').textContent=f.toFixed(1);
        const k=Math.round(a*4.5 + f*32);
        document.getElementById('v-tok').textContent=k+'k';
        document.getElementById('fill').style.width=Math.min(100,Math.round(k*1.1))+'%';
      }
      ra.oninput=upd; rf.oninput=upd; upd();
    </script></body></html>`;
    void getBridge()?.realm?.hudDispatch?.({
      op: "project",
      widgetId: "demo-sandbox-telemetry",
      kind: "generative-widget",
      slot: "right-top",
      title: "交互微应用 · 算力模拟",
      subtitle: "harness-canvas:// 零外网安全沙箱",
      payload: { html: demoHtml },
    });
    playSound("holoOpen", soundEnabled);
    setSubtitle("J.A.R.V.I.S.", "已通过安全沙箱投影可交互全息微应用，可以直接拖动卡片内滑块体验。");
  }, [setSubtitle, soundEnabled]);

  // 保存视觉纪要至记忆星云与任务看板
  const handleSaveMemory = useCallback(
    async (title: string, summary: string) => {
      try {
        const res = await getBridge()?.realm?.saveVisualMemory?.({
          botId: activeBot?.id || "",
          title,
          summary,
          createIssue: true,
        });
        playSound("approve", soundEnabled);
        pushToast({
          tone: "success",
          title: "灵境视觉纪要已沉淀",
          detail: res?.issueId ? `已同步记忆星云并创建任务单 ${res.issueId}` : "已写入智能体长期记忆",
        });
      } catch (err) {
        pushToast({ tone: "error", title: "保存纪要失败", detail: formatError(err) });
      }
    },
    [activeBot?.id, pushToast, soundEnabled],
  );

  // 打开屏幕/窗口挂载选择器
  const openScreenPicker = useCallback(async () => {
    setScreenPickerOpen((v) => !v);
    const list = await getBridge()?.realm?.screenSources?.().catch(() => []);
    if (Array.isArray(list)) setScreenSources(list);
  }, []);

  // 底部一体化量子声纹核迷你动画（60fps）
  useEffect(() => {
    const canvas = coreOrbCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(32 * dpr);
    canvas.height = Math.floor(32 * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf = 0;
    const draw = (now: number) => {
      if (!document.hidden) {
        const t = now * 0.001;
        const st = useRealmStore.getState();
        const mic = audioRef.current?.getMicLevel() ?? 0;
        const ai = audioRef.current?.getAiLevel() ?? 0;
        const amp = Math.max(mic * 1.4, ai * 1.4, st.voiceState === "thinking" ? 0.45 : 0.08);
        const col =
          st.voiceState === "listening"
            ? "#34d399"
            : st.voiceState === "thinking"
              ? "#fbbf24"
              : st.settings.mode === "presence"
                ? "#c084fc"
                : "#38bdf8";

        ctx.clearRect(0, 0, 32, 32);
        ctx.save();
        ctx.translate(16, 16);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = "#f0f9ff";
        [-6, -2, 2, 6].forEach((bx, idx) => {
          const bh = 4 + Math.abs(Math.sin(t * (st.settings.calmMotion ? 2 : 7.5) + idx * 1.1)) * (4 + amp * 12);
          ctx.fillRect(bx - 1.2, -bh / 2, 2.4, bh);
        });
        ctx.restore();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // 拖拽翼板支持（协作双翼模式下可自由拖拽）
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const sr = stageRef.current?.getBoundingClientRect();
      if (sr) {
        pointerRef.current = {
          x: Math.max(-1, Math.min(1, ((e.clientX - sr.left) / sr.width - 0.5) * 2)),
          y: Math.max(-1, Math.min(1, ((e.clientY - sr.top) / sr.height - 0.5) * 2)),
        };
      }
      if (!dragRef.current || !sr) return;
      const { target, ox, oy, w, h } = dragRef.current;
      const maxX = Math.max(12, sr.width - w - 12);
      const maxY = Math.max(64, sr.height - Math.min(h, 240) - 110);
      const nx = Math.max(12, Math.min(maxX, e.clientX - sr.left - ox));
      const ny = Math.max(64, Math.min(maxY, e.clientY - sr.top - oy));
      if (target === "left") setLeftPos({ x: nx, y: ny });
      else setRightPos({ x: nx, y: ny });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const openGuide = useCallback(() => {
    setGuideOpen(true);
    setSettingsOpen(false);
    setGuideSeen(true);
    try {
      localStorage.setItem("harness.realm.guideSeen", "1");
    } catch {
      /* ignore */
    }
  }, []);

  // 全局空间快捷键（1/2/3 排版、A 虚拟形象、/ 无声输入、Space 说话/打断、M 静音、V 镜头、G 手势、? 新手指南、Esc 收拢）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editable =
        !!target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (editable) {
        if (e.key === "Escape") {
          setSilentBarOpen(false);
          target.blur();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "1") setLayoutPreset("focus");
      else if (e.key === "2") setLayoutPreset("wings");
      else if (e.key === "3") setLayoutPreset("review");
      else if (e.key === "/") {
        e.preventDefault();
        setSilentBarOpen(true);
      } else if (e.key === "?" || e.key.toLowerCase() === "h") {
        e.preventDefault();
        if (guideOpen) setGuideOpen(false);
        else openGuide();
      } else if (e.key === " ") {
        e.preventDefault();
        if (voiceState === "speaking" || voiceState === "thinking") triggerBargeIn();
        else void toggleMic();
      } else if (e.key.toLowerCase() === "m") {
        void toggleMic();
      } else if (e.key.toLowerCase() === "v") {
        void toggleCamera();
      } else if (e.key.toLowerCase() === "a") {
        cycleAvatarMode();
      } else if (e.key.toLowerCase() === "l") {
        setLaserSelectMode((v) => !v);
        setLaserRoi(null);
      } else if (e.key.toLowerCase() === "g") {
        void updateSettings({ gestureControl: !settings.gestureControl });
      } else if (e.key === "Escape") {
        setGuideOpen(false);
        setSettingsOpen(false);
        setScreenPickerOpen(false);
        setSilentBarOpen(false);
        setLaserSelectMode(false);
        setLaserRoi(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cycleAvatarMode, guideOpen, openGuide, setLayoutPreset, settings.gestureControl, toggleCamera, toggleMic, triggerBargeIn, updateSettings, voiceState]);

  const sampleAvatarState = useCallback(
    () => ({
      rig: latestRigRef.current,
      micLevel: audioRef.current?.getMicLevel() ?? 0,
      aiLevel: audioRef.current?.getAiLevel() ?? 0,
      pointerX: pointerRef.current.x,
      pointerY: pointerRef.current.y,
    }),
    [],
  );

  const getAudioLevels = useCallback(
    () => ({
      mic: audioRef.current?.getMicLevel() ?? 0,
      ai: audioRef.current?.getAiLevel() ?? 0,
    }),
    [],
  );

  const getSpectrumBins = useCallback(
    () => audioRef.current?.getSpectrumBins() ?? emptySpectrum,
    [emptySpectrum],
  );

  const neuralActiveCount = (neuralCaps.selfie ? 1 : 0) + (neuralCaps.face ? 1 : 0) + (neuralCaps.hand ? 1 : 0);
  const cachedModelCount = visionModels.filter((m) => m.cached).length;
  const activeDownloadPct = useMemo(() => {
    const entries = Object.values(modelProgress);
    const cur = entries.find((e) => e.phase === "downloading");
    if (cur) return cur.pct;
    return Math.round((neuralActiveCount / 3) * 100);
  }, [modelProgress, neuralActiveCount]);

  const effectiveLayout: RealmLayoutPreset = mini ? "focus" : settings.layout;
  const isReview = effectiveLayout === "review" && !isNarrow;
  const showLeftWing = !mini && !isNarrow && effectiveLayout !== "focus" && settings.mode === "spatial";
  const showRightWing = !mini && effectiveLayout !== "focus";

  const coreLabel =
    voiceState === "speaking"
      ? "正在播报"
      : voiceState === "thinking"
        ? "深度推演中"
        : voiceState === "listening"
          ? "全双工倾听"
          : micOn
            ? "VAD 待命"
            : "点击开启语音";

  return (
    <div
      ref={stageRef}
      className="relative flex min-h-0 flex-1 overflow-hidden bg-[#050912] text-slate-100 select-none"
      style={{ perspective: "1400px" }}
    >
      {/* 隐藏原生视频采集元素，由 OpticalStageCanvas 统一四层合成渲染 */}
      <video ref={videoRef} playsInline muted className="pointer-events-none fixed -left-[9999px] h-px w-px opacity-0" />

      {/* 光学视频舞台容器：专注审阅模式下平滑收缩为左上角精致画中画（PiP） */}
      <div
        className={
          isReview
            ? "absolute left-4 top-[68px] z-20 h-[206px] w-[308px] overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl transition-all duration-300"
            : "absolute inset-0 overflow-hidden transition-all duration-300"
        }
      >
        <OpticalStageCanvas
          videoRef={videoRef}
          visionEngine={visionEngine}
          cameraOn={cameraOn}
          mode={settings.mode}
          opticalTone={settings.opticalTone}
          avatarMode={settings.avatarMode}
          voiceState={voiceState}
          depthLayering={settings.depthLayering}
          headParallax={settings.headParallax}
          gestureControl={settings.gestureControl}
          calmMotion={settings.calmMotion}
          visionScanUntil={visionScanUntil}
          laserRoi={laserRoi}
          getAudioLevels={getAudioLevels}
          getSpectrumBins={getSpectrumBins}
          pointerRef={pointerRef}
          onGestureTriggered={handleGesture}
          onHandSignal={handleHandSignal}
          onThermalUpdate={setThermalStats}
          onFaceRigSample={(r) => {
            latestRigRef.current = r;
            // 肩侧动态避让：人偏右时伴侣自动优雅滑到左肩空位，人偏左时滑到右肩空位
            if (r.confidence > 0.25) {
              if (r.faceCenterX > 0.56) setCompanionSide("left");
              else if (r.faceCenterX < 0.44) setCompanionSide("right");
            }
          }}
        />

        {/* 激光局部 ROI 框选感应层（按 L 键或点击激光圈选后在视频任意位置拖拽画框） */}
        {laserSelectMode && (
          <div
            onMouseDown={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const x = (e.clientX - r.left) / r.width;
              const y = (e.clientY - r.top) / r.height;
              roiDragStartRef.current = { x, y };
              setLaserRoi({ x, y, w: 0.01, h: 0.01 });
            }}
            onMouseMove={(e) => {
              const st = roiDragStartRef.current;
              if (!st) return;
              const r = e.currentTarget.getBoundingClientRect();
              const cx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
              const cy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
              setLaserRoi({
                x: Math.min(st.x, cx),
                y: Math.min(st.y, cy),
                w: Math.abs(cx - st.x),
                h: Math.abs(cy - st.y),
              });
            }}
            onMouseUp={() => {
              const finalRoi = laserRoi;
              roiDragStartRef.current = null;
              setLaserSelectMode(false);
              if (finalRoi && finalRoi.w > 0.04 && finalRoi.h > 0.04) {
                playSound("pinchLock", soundEnabled);
                void dispatchUserPrompt("请重点放大分析我刚用激光框选出来的这个局部目标，并把关键结论投影到右侧。", true, finalRoi);
                setTimeout(() => setLaserRoi(null), 3500);
              } else {
                setLaserRoi(null);
              }
            }}
            className="absolute inset-0 z-25 cursor-crosshair bg-emerald-500/[0.04]"
          >
            <div className="pointer-events-none absolute left-1/2 top-20 -translate-x-1/2 rounded-full border border-emerald-400/50 bg-slate-950/85 px-4 py-1.5 text-xs font-medium text-emerald-200 shadow-lg">
              激光圈选已激活：按住鼠标在画面中框选任意物体或细节（Esc 取消）
            </div>
          </div>
        )}

        {/* 虚拟分身面捕模式：Live2D 坐镇中央 L2 前景层，享受身后 L1 全息星环包覆 */}
        {settings.avatarMode === "vtuber" && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <LiveAvatarLayer
              role="vtuber"
              skinId={selectedLive2dOption.id}
              customModelUrl={selectedLive2dOption.model}
              emotion={emotion}
              calmMotion={settings.calmMotion}
              sampleState={sampleAvatarState}
              width={isReview ? 180 : 340}
              height={isReview ? 200 : 410}
            />
          </div>
        )}

        {/* AI 全息伴侣眼神跟随模式：随人脸位置动态避让漂浮在肩侧安全区，点击可互动 */}
        {settings.avatarMode === "companion" && !isReview && !mini && (
          <div
            className="absolute bottom-[126px] z-10 transition-all duration-500 ease-out"
            style={{
              left:
                companionSide === "right"
                  ? effectiveLayout === "focus"
                    ? "calc(50% + 140px)"
                    : "calc(50% + 86px)"
                  : effectiveLayout === "focus"
                    ? "calc(50% - 324px)"
                    : "calc(50% - 270px)",
            }}
          >
            <LiveAvatarLayer
              role="companion"
              skinId={selectedLive2dOption.id}
              customModelUrl={selectedLive2dOption.model}
              emotion={emotion}
              calmMotion={settings.calmMotion}
              sampleState={sampleAvatarState}
              onTap={() => {
                setEmotion("joy");
                playSound("chime", soundEnabled);
                setSubtitle(activeBot?.name || "J.A.R.V.I.S.", "我在呢，随时开口或按 / 告诉我你需要处理什么。");
                setTimeout(() => setEmotion("neutral"), 2600);
              }}
              width={184}
              height={224}
            />
          </div>
        )}

        {/* 顶部与底部柔和光学暗角护盾，保证实时字幕与呼吸顶栏在任意逆光下清晰可读 */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-24"
          style={{ background: "linear-gradient(to bottom, rgba(4,7,15,0.68), transparent)" }}
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-44"
          style={{ background: "linear-gradient(to top, rgba(4,7,15,0.85) 0%, rgba(4,7,15,0.38) 55%, transparent 100%)" }}
        />

        {/* 画中画角标 */}
        {isReview && (
          <div className="absolute inset-x-2.5 top-2.5 flex items-center justify-between">
            <span className="rounded-full border border-sky-400/35 bg-slate-950/80 px-2.5 py-0.5 text-xs text-slate-100">
              实时画中画
            </span>
            <button
              type="button"
              onClick={() => setLayoutPreset("wings")}
              className="cursor-pointer rounded-full border border-white/20 bg-slate-950/80 px-2.5 py-0.5 text-xs text-slate-200 hover:bg-slate-900"
            >
              恢复全幅
            </button>
          </div>
        )}
      </div>

      {/* Barge-in 打断瞬态视觉波纹 */}
      {bargeFlashKey > 0 && (
        <div
          key={bargeFlashKey}
          className="pointer-events-none absolute inset-0 z-40 rounded-none border-2 border-rose-400/60 bg-rose-500/10 realm-barge-flash"
        />
      )}

      {/* 顶部极简呼吸态状态栏（左：模式与物理隐私灯 | 中：三大排版预设 | 右：拆窗与光学设置抽屉） */}
      <header className={`pointer-events-none absolute inset-x-4 top-3 z-30 flex flex-wrap items-center justify-between gap-2 ${standalone ? "pl-16" : ""}`}>
        <div className="realm-capsule pointer-events-auto flex items-center gap-2 rounded-full px-3 py-1.5 text-xs">
          <button
            type="button"
            onClick={() => {
              const next = settings.mode === "spatial" ? "presence" : "spatial";
              void updateSettings({ mode: next });
              playSound("tick", soundEnabled);
              if (next === "presence" && presences.length === 0) setPresenceDrawerOpen(true);
            }}
            className="flex cursor-pointer items-center gap-1.5 font-semibold tracking-tight text-slate-100 hover:text-sky-300"
            title="一键切换「空间指挥舱」与「私密 Presence 模式」"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                settings.mode === "presence"
                  ? "bg-purple-400 shadow-[0_0_8px_#c084fc]"
                  : "bg-sky-400 shadow-[0_0_8px_#38bdf8]"
              }`}
            />
            <span>{settings.mode === "presence" ? `私密灵境 · ${activePresence?.name || "未选人物"}` : `灵境 · ${activeBot?.name || "空间指挥舱"}`}</span>
          </button>

          {settings.mode === "presence" && (
            <button
              type="button"
              onClick={() => setPresenceDrawerOpen(true)}
              className="flex cursor-pointer items-center gap-1 rounded-full bg-purple-500/20 px-2 py-0.5 text-purple-200 hover:bg-purple-500/35"
            >
              <Users className="h-3 w-3" />
              管理
            </button>
          )}

          <span className="h-3.5 w-px bg-white/15" />

          {/* 硬件物理隐私指示灯 */}
          <span className="inline-flex items-center gap-1 text-slate-300" title="摄像头物理轨状态">
            <span className={`h-2 w-2 rounded-full ${cameraOn ? "bg-emerald-400 shadow-[0_0_6px_#34d399]" : "bg-slate-500"}`} />
            <span className="hidden sm:inline">{cameraOn ? "镜头开" : "熄灯"}</span>
          </span>
          <span className="inline-flex items-center gap-1 text-slate-300" title="麦克风采集状态">
            <span className={`h-2 w-2 rounded-full ${micOn ? "bg-amber-400 shadow-[0_0_6px_#fbbf24]" : "bg-slate-500"}`} />
            <span className="hidden sm:inline">{micOn ? "监听" : "静音"}</span>
          </span>
          {mediaStatus.airGapMode && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-200">
              <ShieldCheck className="h-3 w-3" />
              Air-Gap
            </span>
          )}
          {realtimeConnected && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-emerald-200">
              <Radio className="h-3 w-3 animate-pulse" />
              LIVE
            </span>
          )}
          {downloadingModels || neuralCaps.loading ? (
            <span
              className="hidden items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 font-mono text-sky-200 md:inline-flex"
              title="正在后台自动配齐本机 MediaPipe 神经视觉模型（发丝抠像 / 52 维面捕 / 21 关节手势）"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              自动预热 {activeDownloadPct}%
            </span>
          ) : (
            neuralActiveCount > 0 && (
              <span
                className="hidden items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 font-mono text-sky-200 md:inline-flex"
                title={`本机 MediaPipe 神经网络已就绪：${[
                  neuralCaps.selfie ? "发丝抠像" : "",
                  neuralCaps.face ? "52维面捕" : "",
                  neuralCaps.hand ? "21点手势" : "",
                ]
                  .filter(Boolean)
                  .join(" / ")}`}
              >
                <Cpu className="h-3 w-3" />
                {neuralActiveCount === 3 ? "NEURAL 52D" : `NEURAL ${neuralActiveCount}/3`}
              </span>
            )
          )}
        </div>

        {/* 中央三大场景排版预设（1/2/3） */}
        {!mini && (
          <div role="tablist" aria-label="灵境空间排版" className="realm-capsule pointer-events-auto flex items-center gap-1 rounded-full p-1 text-xs">
            {(
              [
                { id: "focus", label: "沉浸对谈", key: "1" },
                { id: "wings", label: "协作双翼", key: "2" },
                { id: "review", label: "专注审阅", key: "3" },
              ] as const
            ).map((item) => {
              const active = settings.layout === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setLayoutPreset(item.id)}
                  className={`cursor-pointer rounded-full px-3 py-1.5 transition-colors ${
                    active
                      ? "border border-sky-400/45 bg-sky-500/25 font-medium text-white"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  {item.label} <span className="ml-0.5 hidden font-mono text-slate-400 sm:inline">{item.key}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 右侧副屏拆窗 + 收拢式光学设置抽屉 */}
        <div className="pointer-events-auto relative flex items-center gap-1.5">
          {!standalone && (
            <>
              <button
                type="button"
                onClick={() => void getBridge()?.extreme?.tearOffStage?.("realm-mini")}
                title="拉起置顶迷你灵境悬浮舱"
                className="realm-capsule flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-slate-200 hover:border-sky-400/50"
              >
                <PictureInPicture2 className="h-4 w-4 text-sky-300" />
              </button>
              <button
                type="button"
                onClick={() => void getBridge()?.extreme?.tearOffStage?.("realm")}
                title="拆出副屏独立全息工作站"
                className="realm-capsule flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-slate-200 hover:border-sky-400/50"
              >
                <ExternalLink className="h-4 w-4 text-sky-300" />
              </button>
            </>
          )}

          {!mini && (
            <button
              type="button"
              onClick={openGuide}
              title="查看 30 秒新手指南：手势 / 虚拟形象 / 快捷键 (?)"
              aria-label="灵境新手指南"
              className="realm-capsule relative flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-slate-100 hover:border-sky-400/50"
            >
              <CircleHelp className="h-4 w-4 text-sky-300" />
              <span className="hidden md:inline">新手指南</span>
              {!guideSeen && (
                <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-sky-400 ring-2 ring-slate-950" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
            className="realm-capsule flex h-9 cursor-pointer items-center gap-2 rounded-full px-3 text-xs font-medium text-slate-100 hover:border-sky-400/50"
          >
            <Settings className="h-4 w-4 text-sky-300" />
            {!mini && <span className="hidden sm:inline">光学与引擎</span>}
          </button>

          {settingsOpen && (
            <div className="realm-glass absolute right-0 top-11 z-50 max-h-[75vh] w-80 space-y-3.5 overflow-y-auto rounded-2xl p-4 text-xs text-slate-100">
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <span className="text-sm font-semibold">灵境光学、形象与实时引擎</span>
                <button type="button" onClick={() => setSettingsOpen(false)} className="cursor-pointer rounded-lg p-1 text-slate-300 hover:bg-white/10">
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* 本机神经视觉引擎（真 MediaPipe GPU/WASM：发丝抠像 + 52 维面捕 + 21 关节手势） */}
              <div className="space-y-2 rounded-xl border border-sky-400/25 bg-sky-500/[0.07] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-sky-200">
                    <Cpu className="h-3.5 w-3.5" />
                    本机神经视觉引擎
                  </span>
                  <span className="font-mono text-[11px] text-slate-300">
                    {downloadingModels
                      ? `自动配齐中 ${activeDownloadPct}%`
                      : neuralCaps.loading
                        ? "GPU 初始化…"
                        : neuralActiveCount === 3
                          ? "3/3 已自动就绪"
                          : `${neuralActiveCount}/3 GPU`}
                  </span>
                </div>
                <div className="space-y-1">
                  {(
                    visionModels.length > 0
                      ? visionModels
                      : [
                          { id: "selfie" as const, label: "发丝级 AI 人像抠像", approxMb: 0.25, cached: false },
                          { id: "face" as const, label: "52 维 ARKit 逐帧面捕", approxMb: 3.75, cached: false },
                          { id: "hand" as const, label: "21 关节隔空手势操控", approxMb: 7.8, cached: false },
                        ]
                  ).map((m) => {
                    const active = m.id === "selfie" ? neuralCaps.selfie : m.id === "face" ? neuralCaps.face : neuralCaps.hand;
                    const prog = modelProgress[m.id];
                    return (
                      <div key={m.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-slate-200">{m.label.split("（")[0]}</span>
                        <span className="shrink-0 font-mono">
                          {active ? (
                            <span className="inline-flex items-center gap-0.5 text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              已就绪
                            </span>
                          ) : prog?.phase === "downloading" ? (
                            <span className="text-sky-300">{prog.pct}%</span>
                          ) : m.cached ? (
                            <span className="text-sky-300">已缓存</span>
                          ) : (
                            <span className="text-slate-400">待预热 ({m.approxMb} MB)</span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {neuralActiveCount < 3 && !downloadingModels && !neuralCaps.loading && (
                  <button
                    type="button"
                    onClick={() =>
                      cachedModelCount === 3
                        ? void syncAndInitNeuralVision(false)
                        : void handleDownloadNeuralModels(["selfie", "face", "hand"])
                    }
                    className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/20 font-medium text-sky-100 hover:bg-sky-500/30"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {cachedModelCount === 3 ? "重新激活本地引擎" : autoWarmError ? "重试自动下载神经模型" : "立即补齐本地神经模型"}
                  </button>
                )}
                {(autoWarmError || neuralCaps.error) && (
                  <div className="text-[11px] text-amber-300/90">
                    {mediaStatus.airGapMode
                      ? "当前为 Air-Gap 飞行模式，已自动切换零依赖离线光学引擎。"
                      : `已暂用离线光学引擎：${autoWarmError || neuralCaps.error}`}
                  </div>
                )}
              </div>

              {/* 视觉人因开关 */}
              <div className="space-y-2.5">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">L1/L2 人像景深分层</div>
                    <div className="text-slate-400">全息星环柔和穿过人物肩膀背后</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.depthLayering}
                    onChange={(e) => void updateSettings({ depthLayering: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">头部微视差与悬停 0° 展平</div>
                    <div className="text-slate-400">侧头有立体景深，看字自动展平</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.headParallax}
                    onChange={(e) => void updateSettings({ headParallax: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">隔空手势控制（G）</div>
                    <div className="text-slate-400">捏合拖卡片 · 双手缩放 · 竖拇指审批 · 立掌打断</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.gestureControl}
                    onChange={(e) => void updateSettings({ gestureControl: e.target.checked })}
                    className="h-4 w-4 accent-emerald-400"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">护眼减弱动效模式</div>
                    <div className="text-slate-400">降低光环转速，长时间使用零疲劳</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.calmMotion}
                    onChange={(e) => void updateSettings({ calmMotion: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">进入灵境自动开启镜头与麦克风</div>
                    <div className="text-slate-400">默认关闭，由你按需决定是否开启</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoStartMedia)}
                    onChange={(e) => void updateSettings({ autoStartMedia: e.target.checked })}
                    className="h-4 w-4 accent-sky-400"
                  />
                </label>
              </div>

              {/* 虚拟形象跟随 */}
              <div className="space-y-2 border-t border-white/10 pt-2.5">
                <div className="text-slate-400">虚拟形象跟随（快捷键 A）</div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "real", label: "真人镜头" },
                      { id: "vtuber", label: "面捕分身" },
                      { id: "companion", label: "AI 伴侣" },
                    ] as const
                  ).map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => void updateSettings({ avatarMode: a.id })}
                      className={`cursor-pointer rounded-lg border py-1.5 ${
                        settings.avatarMode === a.id
                          ? "border-sky-400/50 bg-sky-500/20 font-medium text-sky-100"
                          : "border-white/10 bg-white/5 text-slate-300"
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
                {settings.avatarMode !== "real" && (
                  <select
                    value={settings.avatarSkinId}
                    onChange={(e) => void updateSettings({ avatarSkinId: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                  >
                    {live2dSkins.map((av) => (
                      <option key={av.id} value={av.id}>
                        Live2D 形象：{av.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={importingLive2d}
                  onClick={() => void handleImportLive2d()}
                  className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:border-sky-400/45 hover:bg-sky-500/15 disabled:opacity-60"
                >
                  <FolderUp className="h-3.5 w-3.5 text-sky-300" />
                  {importingLive2d ? "正在导入模型目录…" : "导入本地 Live2D 皮套（.model3.json）"}
                </button>
              </div>

              {/* 光学色调 & 视觉帧策略 */}
              <div className="space-y-2 border-t border-white/10 pt-2.5">
                <div className="text-slate-400">光学色调 LUT</div>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "obsidian", label: "暗钛深空" },
                      { id: "warm", label: "柔光书房" },
                      { id: "tactical", label: "战术冷青" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => void updateSettings({ opticalTone: t.id })}
                      className={`cursor-pointer rounded-lg border py-1.5 ${
                        settings.opticalTone === t.id
                          ? "border-sky-400/50 bg-sky-500/20 font-medium text-sky-100"
                          : "border-white/10 bg-white/5 text-slate-300"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="pt-1 text-slate-400">视觉帧预算（Smart Visual Gate）</div>
                <select
                  value={settings.visionPolicy}
                  onChange={(e) => void updateSettings({ visionPolicy: e.target.value as any })}
                  className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="on-demand">按需采帧（推荐，省 ~92% 视觉 Token）</option>
                  <option value="adaptive">自适应帧差巡航</option>
                  <option value="always">每轮同步当前镜头帧</option>
                  <option value="off">关闭视觉上传（仅本地渲染）</option>
                </select>
              </div>

              {/* 设备选择 */}
              <div className="space-y-2 border-t border-white/10 pt-2.5">
                <div className="text-slate-400">摄像头 / 麦克风与回声护栏</div>
                <select
                  value={settings.selectedCameraId || ""}
                  onChange={async (e) => {
                    const nextId = e.target.value || undefined;
                    await updateSettings({ selectedCameraId: nextId });
                    if (cameraOn) {
                      try {
                        stopMediaStream(camStreamRef.current);
                        const stream = await openCameraStream(nextId);
                        camStreamRef.current = stream;
                        if (videoRef.current) {
                          videoRef.current.srcObject = stream;
                          await videoRef.current.play().catch(() => {});
                        }
                        visionEngine.reset();
                      } catch (err) {
                        setCameraOn(false);
                        pushToast({ tone: "error", title: "切换摄像头失败", detail: formatError(err) });
                      }
                    }
                  }}
                  className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="">默认前置摄像头</option>
                  {devices
                    .filter((d) => d.kind === "videoinput")
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                </select>
                <select
                  value={settings.selectedMicId || ""}
                  onChange={async (e) => {
                    const nextId = e.target.value || undefined;
                    await updateSettings({ selectedMicId: nextId });
                    if (micOn && audioRef.current) {
                      try {
                        audioRef.current.stopMic();
                        await audioRef.current.startMic(nextId);
                      } catch (err) {
                        setMicOn(false);
                        pushToast({ tone: "error", title: "切换麦克风失败", detail: formatError(err) });
                      }
                    }
                  }}
                  className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="">默认系统麦克风</option>
                  {devices
                    .filter((d) => d.kind === "audioinput")
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                </select>
                <select
                  value={settings.speakerEchoGuard}
                  onChange={(e) => {
                    const val = e.target.value as "auto" | "headset" | "speaker";
                    void updateSettings({ speakerEchoGuard: val });
                    if (val === "auto") {
                      void detectAudioOutputType().then((d) => audioRef.current?.setEchoGuardMode(d));
                    } else {
                      audioRef.current?.setEchoGuardMode(val);
                    }
                  }}
                  className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="auto">防自打断护栏：自动检测耳机/外放</option>
                  <option value="headset">耳机模式（120ms 极速瞬断）</option>
                  <option value="speaker">扬声器外放模式（防回声双阈值）</option>
                </select>
              </div>

              {/* 双轨实时大模型引擎配置 */}
              <div className="space-y-2 border-t border-white/10 pt-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sky-200">实时音视频引擎（双轨）</span>
                  <span className="font-mono text-slate-400">{realtimeConnected ? "已连 LIVE" : "流式管线"}</span>
                </div>
                {realtimeConfig.inheritedProvider && !realtimeConnected && !mediaStatus.airGapMode && (
                  <button
                    type="button"
                    onClick={() => void connectInheritedRealtime()}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-left text-emerald-100 hover:bg-emerald-500/25"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold">
                        一键直连 {realtimeConfig.inheritedProvider.protocol === "gemini-live" ? "Gemini Live" : "OpenAI Realtime"}
                      </div>
                      <div className="truncate text-[11px] text-emerald-200/80">
                        已自动复用「{realtimeConfig.inheritedProvider.providerName}」密钥，免填表
                      </div>
                    </div>
                    <Radio className="h-4 w-4 shrink-0 text-emerald-300" />
                  </button>
                )}
                <select
                  value={rtProto}
                  onChange={(e) => setRtProto(e.target.value as RealmRealtimeProtocol)}
                  className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="stream-pipeline">Track 2：通用流式（已自动配齐，兼容全部模型与本机语音）</option>
                  <option value="gemini-live">Track 1：Gemini Multimodal Live API（原生全双工）</option>
                  <option value="openai-realtime">Track 1：OpenAI Realtime API（原生全双工）</option>
                </select>
                {rtProto !== "stream-pipeline" && (
                  <div className="space-y-1.5">
                    <input
                      value={rtUrl}
                      onChange={(e) => setRtUrl(e.target.value)}
                      placeholder="可选中转 WS/HTTPS 地址（留空走官方）"
                      className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                    />
                    <input
                      value={rtModel}
                      onChange={(e) => setRtModel(e.target.value)}
                      placeholder={rtProto === "gemini-live" ? "gemini-2.5-flash-native-audio-preview" : "gpt-4o-realtime-preview"}
                      className="w-full rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        value={rtVoice}
                        onChange={(e) => setRtVoice(e.target.value)}
                        placeholder="音色（Aoede/alloy）"
                        className="rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                      />
                      <input
                        type="password"
                        value={rtKey}
                        onChange={(e) => setRtKey(e.target.value)}
                        placeholder={
                          realtimeConfig.apiKey
                            ? "已加密保存"
                            : realtimeConfig.inheritedProvider?.protocol === rtProto
                              ? `自动复用「${realtimeConfig.inheritedProvider.providerName}」`
                              : "API Key"
                        }
                        className="rounded-lg border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void toggleRealtimeConnection()}
                  className={`h-9 w-full cursor-pointer rounded-xl font-medium ${
                    realtimeConnected
                      ? "border border-rose-400/40 bg-rose-500/20 text-rose-200"
                      : "border border-sky-400/45 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30"
                  }`}
                >
                  {realtimeConnected ? "断开实时连接" : rtProto === "stream-pipeline" ? "保存为通用流式默认" : "保存并连通原生全双工"}
                </button>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-2">
                <button
                  type="button"
                  onClick={() => void getBridge()?.system?.openPrefs?.("camera")}
                  className="cursor-pointer text-sky-300 hover:underline"
                >
                  打开 macOS 摄像头设置
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLeftPos(null);
                    setRightPos(null);
                    setHudZoom(1);
                    setSettingsOpen(false);
                  }}
                  className="cursor-pointer text-slate-400 hover:text-white"
                >
                  重置卡片位置与缩放
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* 温柔首次引导卡片（摄像头和麦克风均未开启时：所有能力已自动预配齐，由用户自主决定开启方式） */}
      {hydrated && !cameraOn && !micOn && !mini && settings.avatarMode !== "vtuber" && (
        <div className="pointer-events-none absolute inset-x-4 top-1/2 z-20 flex -translate-y-1/2 justify-center">
          <div className="realm-glass pointer-events-auto max-w-md space-y-3 rounded-2xl p-5 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-400/40 bg-sky-500/15 text-sky-300">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="text-base font-semibold text-white">灵境已自动配齐，随时按需开启</h2>
            <p className="text-[13.5px] leading-relaxed text-slate-300">
              所有视觉分层、手势追踪与语音回声护栏均已就绪；摄像头与麦克风默认保持物理熄灯，由你决定何时开启。
            </p>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-[11.5px] text-emerald-200">
              {downloadingModels || neuralCaps.loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
                  正在静默预热本机 52 维面捕与手势引擎（{activeDownloadPct}%）…
                </>
              ) : neuralActiveCount === 3 ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                  52 维面捕 · 21 点手势 · 发丝抠像 · 本地语音已全部就绪
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-sky-300" />
                  离线光学分层 · Live2D 伴侣 · 本机语音已就绪
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {mediaStatus.camera === "denied" ? (
                <button
                  type="button"
                  onClick={() => void getBridge()?.system?.openPrefs?.("camera")}
                  className="flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-amber-400 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-300"
                >
                  <Video className="h-4 w-4" />
                  前往 macOS 隐私设置放行摄像头
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void activateFullSensory()}
                  className="flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-sky-500 px-4 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  <Video className="h-4 w-4" />
                  开启摄像头与语音
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleMic()}
                className="flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <Mic className="h-4 w-4 text-emerald-300" />
                仅开语音
              </button>
              <button
                type="button"
                onClick={() => setSilentBarOpen(true)}
                className="flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <Keyboard className="h-4 w-4" />
                无声文字
              </button>
            </div>
            <button
              type="button"
              onClick={openGuide}
              className="inline-flex cursor-pointer items-center gap-1.5 pt-0.5 text-xs text-sky-300 hover:text-sky-200 hover:underline"
            >
              <CircleHelp className="h-3.5 w-3.5" />
              查看 30 秒新手指南（6 大隔空手势 · Live2D 分身 · 快捷键）
            </button>
          </div>
        </div>
      )}

      {/* 左翼：实时智能体编队微态翼板（中区 44%+ 永远保持净空） */}
      {showLeftWing && (
        <FleetLiveWing
          compact={isReview}
          flat={!settings.headParallax || isReview}
          onSelectBot={(botId) => void updateSettings({ boundBotId: botId })}
          onDragStart={(e) => {
            if (isReview) return;
            e.preventDefault();
            const sr = stageRef.current?.getBoundingClientRect();
            const card = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
            if (!sr || !card) return;
            dragRef.current = { target: "left", ox: e.clientX - card.left, oy: e.clientY - card.top, w: card.width, h: card.height };
          }}
          style={
            isReview
              ? { position: "absolute", left: 16, top: 288, width: 308, bottom: 124, zIndex: 20 }
              : leftPos
                ? {
                    position: "absolute",
                    left: leftPos.x,
                    top: leftPos.y,
                    width: 256,
                    zIndex: 20,
                    ...(airDraggingTarget === "left" ? { borderColor: "rgba(52,211,153,0.75)", boxShadow: "0 0 28px rgba(52,211,153,0.35)" } : {}),
                  }
                : {
                    position: "absolute",
                    left: 16,
                    top: 72,
                    width: 256,
                    zIndex: 20,
                    ...(airDraggingTarget === "left" ? { borderColor: "rgba(52,211,153,0.75)", boxShadow: "0 0 28px rgba(52,211,153,0.35)" } : {}),
                  }
          }
        />
      )}

      {/* 右翼：单焦点标签投影阅读舱（悬停自动 0° 展平，专注审阅模式无倾角宽屏展开） */}
      {showRightWing && (
        <ProjectionBay
          reviewMode={isReview}
          flat={!settings.headParallax || isReview}
          onToggleReview={() => setLayoutPreset(isReview ? "wings" : "review")}
          onCaptureVisionScan={() => void handleVisionScan()}
          onStartLaserRoi={() => {
            if (!cameraOn) {
              pushToast({ tone: "info", title: "请先开启摄像头，再使用激光局部圈选" });
              return;
            }
            setLaserSelectMode(true);
            setLaserRoi(null);
          }}
          onLaunchDemoWidget={launchSandboxDemoWidget}
          onSaveMemory={(title, summary) => void handleSaveMemory(title, summary)}
          onDragStart={(e) => {
            if (isReview) return;
            e.preventDefault();
            const sr = stageRef.current?.getBoundingClientRect();
            const card = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
            if (!sr || !card) return;
            dragRef.current = { target: "right", ox: e.clientX - card.left, oy: e.clientY - card.top, w: card.width, h: card.height };
          }}
          style={
            isReview
              ? { position: "absolute", right: 16, top: 68, width: "calc(100% - 356px)", bottom: 124, zIndex: 20 }
              : rightPos
                ? {
                    position: "absolute",
                    left: rightPos.x,
                    top: rightPos.y,
                    width: Math.round(356 * hudZoom),
                    maxHeight: "calc(100% - 210px)",
                    zIndex: 20,
                    ...(airDraggingTarget === "right" ? { borderColor: "rgba(52,211,153,0.75)", boxShadow: "0 0 28px rgba(52,211,153,0.35)" } : {}),
                  }
                : {
                    position: "absolute",
                    right: 16,
                    top: 72,
                    width: Math.round(356 * hudZoom),
                    maxHeight: "calc(100% - 210px)",
                    zIndex: 20,
                    ...(airDraggingTarget === "right" ? { borderColor: "rgba(52,211,153,0.75)", boxShadow: "0 0 28px rgba(52,211,153,0.35)" } : {}),
                  }
          }
        />
      )}

      {/* 屏幕/IDE 窗口双源挂载浮层 */}
      {screenPickerOpen && (
        <div className="realm-glass absolute bottom-24 left-1/2 z-40 w-[440px] max-w-[92vw] -translate-x-1/2 space-y-3 rounded-2xl p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">三源融合：挂载桌面或应用窗口给 AI 同步看</span>
            <button type="button" onClick={() => setScreenPickerOpen(false)} className="cursor-pointer rounded p-1 hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>
          {screenSource && (
            <button
              type="button"
              onClick={() => {
                setScreenSource(null);
                setScreenPickerOpen(false);
                pushToast({ tone: "info", title: "已取消挂载桌面窗口" });
              }}
              className="w-full cursor-pointer rounded-xl border border-rose-400/35 bg-rose-500/15 py-2 text-rose-200"
            >
              取消当前挂载：{screenSource.name}
            </button>
          )}
          <div className="grid max-h-60 grid-cols-2 gap-2 overflow-y-auto">
            {screenSources.map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => {
                  setScreenSource({ id: src.id, name: src.name, dataUrl: src.thumbnail });
                  setScreenPickerOpen(false);
                  playSound("holoOpen", soundEnabled);
                  pushToast({ tone: "success", title: `已挂载「${src.name}」至全息视觉上下文` });
                }}
                className="cursor-pointer overflow-hidden rounded-xl border border-white/15 bg-slate-950/70 p-1.5 text-left hover:border-sky-400/50"
              >
                <img src={src.thumbnail} alt={src.name} className="h-20 w-full rounded-lg object-cover" />
                <div className="mt-1.5 truncate px-1 text-slate-200">{src.name}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 底部一体化指挥舱：高对比实时字幕 + 可选无声文字条 + 量子声纹指挥胶囊 */}
      <div className="pointer-events-none absolute inset-x-4 bottom-3.5 z-30 flex flex-col items-center gap-2.5">
        {/* 高对比实时字幕胶囊（15px / 行高 1.6 / 最大 560px） */}
        <div className="realm-capsule pointer-events-auto max-w-[580px] rounded-2xl px-4 py-2 text-center">
          <p className="line-clamp-2 text-[14.5px] leading-[1.6] text-slate-50">
            <span className="mr-2 inline-block rounded-md border border-sky-400/30 bg-sky-500/15 px-1.5 py-0.5 align-middle text-xs font-medium text-sky-300">
              {subtitleSpeaker}
            </span>
            <span className="align-middle">{subtitleText}</span>
          </p>
        </div>

        {/* 无声文字指令条（办公室/深夜友好，按 / 呼出） */}
        {silentBarOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = silentText.trim();
              if (!q) return;
              setSilentText("");
              setSilentBarOpen(false);
              void dispatchUserPrompt(q, false);
            }}
            className="realm-capsule pointer-events-auto flex w-full max-w-[540px] items-center gap-2 rounded-2xl p-1.5"
          >
            <input
              autoFocus
              value={silentText}
              onChange={(e) => setSilentText(e.target.value)}
              placeholder="输入无声指令（同样支持调用智能体工具与全息投影）…"
              className="flex-1 bg-transparent px-3 py-2 text-sm text-white placeholder:text-slate-400 focus:outline-none"
            />
            <button
              type="submit"
              className="flex h-9 cursor-pointer items-center gap-1 rounded-xl bg-sky-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              <Send className="h-3.5 w-3.5" />
              发送
            </button>
          </form>
        )}

        {/* 底部唯一指挥胶囊（40px+ 舒适热区） */}
        <div className="realm-capsule pointer-events-auto flex items-center gap-1.5 rounded-full px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => void toggleMic()}
            title={micOn ? "关闭麦克风 (M)" : "开启全双工麦克风 (M)"}
            aria-label="麦克风开关"
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
              micOn ? "bg-emerald-500/20 text-emerald-200" : "text-slate-200 hover:bg-white/10"
            }`}
          >
            {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={() => void toggleCamera()}
            title={cameraOn ? "物理关闭摄像头并熄灯 (V)" : "开启实时摄像头舞台 (V)"}
            aria-label="摄像头开关"
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
              cameraOn ? "bg-sky-500/20 text-sky-200" : "text-slate-200 hover:bg-white/10"
            }`}
          >
            {cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          </button>

          {/* 嵌入式中央量子声纹核（Space 说话 / 打断） */}
          <button
            type="button"
            onClick={() => {
              if (voiceState === "speaking" || voiceState === "thinking") triggerBargeIn();
              else void toggleMic();
            }}
            title="点击开启语音或随时打断当前播报 (Space)"
            className="mx-1 flex h-12 cursor-pointer items-center gap-2.5 rounded-full border border-sky-400/45 bg-sky-500/15 px-4 transition-colors hover:bg-sky-500/25"
          >
            <canvas ref={coreOrbCanvasRef} width={32} height={32} className="h-8 w-8 shrink-0" />
            {!mini && (
              <div className="pr-1 text-left">
                <div className="text-xs font-semibold leading-tight text-sky-50">{coreLabel}</div>
                <div className="text-xs leading-tight text-sky-300/80">
                  {voiceState === "speaking" || voiceState === "thinking" ? "按空格打断" : "Space 语音"}
                </div>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={cycleAvatarMode}
            title={`虚拟形象跟随（A）：当前 ${settings.avatarMode === "vtuber" ? "面捕分身" : settings.avatarMode === "companion" ? "AI 伴侣" : "真人"}`}
            aria-label="切换虚拟形象跟随"
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
              settings.avatarMode !== "real" ? "bg-sky-500/15 text-sky-200" : "text-slate-200 hover:bg-white/10"
            }`}
          >
            <UserRound className="h-4 w-4" />
          </button>

          {!mini && (
            <button
              type="button"
              onClick={() => void openScreenPicker()}
              title="挂载桌面或 IDE 窗口与摄像头同屏感知"
              aria-label="共享窗口给 AI"
              className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
                screenSource ? "bg-emerald-500/20 text-emerald-200" : "text-slate-200 hover:bg-white/10"
              }`}
            >
              <Monitor className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSilentBarOpen((v) => !v)}
            title="无声文字指令输入 (/)"
            aria-label="无声文字输入"
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
              silentBarOpen ? "bg-sky-500/20 text-sky-200" : "text-slate-200 hover:bg-white/10"
            }`}
          >
            <Keyboard className="h-4 w-4" />
          </button>

          {!mini && (
            <button
              type="button"
              onClick={() => {
                if (!cameraOn) {
                  pushToast({ tone: "info", title: "请先开启摄像头再使用激光局部圈选 (L)" });
                  return;
                }
                setLaserSelectMode((v) => !v);
                setLaserRoi(null);
              }}
              title="激光局部框选放大分析 (L)"
              aria-label="激光圈选"
              className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
                laserSelectMode ? "bg-emerald-500/25 text-emerald-200" : "text-slate-200 hover:bg-white/10"
              }`}
            >
              <Crosshair className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleVisionScan()}
            title="立即采样镜头/屏幕关键帧让 AI 分析"
            aria-label="视觉扫描"
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-slate-200 transition-colors hover:bg-white/10"
          >
            <Eye className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* G8 经典私密 Presence 管理与音色克隆抽屉 */}
      <PresenceDrawer open={presenceDrawerOpen} onClose={() => setPresenceDrawerOpen(false)} />

      {/* 30 秒交互式新手指南（永不强弹，按 ? / H 或点击顶栏/欢迎卡随时呼出） */}
      <RealmGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        neuralActiveCount={neuralActiveCount}
        cameraOn={cameraOn}
        micOn={micOn}
        onTryDemoWidget={() => {
          if (settings.layout === "focus") setLayoutPreset("wings");
          launchSandboxDemoWidget();
        }}
        onTryVtuber={() => {
          void updateSettings({ avatarMode: "vtuber" });
          playSound("pinchLock", soundEnabled);
          setSubtitle("虚拟形象", "已切换为 Live2D 面捕皮套分身，随时按 A 键切回伴侣或真人镜头。");
        }}
        onStartMedia={() => void activateFullSensory()}
      />
    </div>
  );
};
