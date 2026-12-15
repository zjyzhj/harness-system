/**
 * 灵境 2.0 独立高频状态仓（与主 appStore 隔离，避免 60fps 声纹/姿态/字幕刷新拖慢主工作区）
 */
import { create } from "zustand";
import { getBridge } from "../lib/bridge";
import type {
  HudProjectCommand,
  HudWidgetItem,
  RealmEmotionTag,
  RealmLayoutPreset,
  RealmRealtimeConfig,
  RealmSpatialSettings,
  RealmVoiceState,
} from "@shared/realm-hud";

export interface RealmPresenceItem {
  id: string;
  name: string;
  relation?: string;
  bio?: string;
  styleNotes?: string;
  corpus?: string;
  providerId: string;
  voice: {
    status: "none" | "ready" | "error";
    remoteVoiceId?: string;
    refPath?: string;
    refText?: string;
    error?: string;
    clonedAt?: number;
  };
  createdAt: number;
  updatedAt: number;
  archived?: boolean;
}

export interface RealmTranscriptEntry {
  id: string;
  role: "user" | "assistant" | "system";
  speaker: string;
  text: string;
  at: number;
  frameDataUrl?: string;
}

export interface RealmMediaStatus {
  camera: string;
  microphone: string;
  screen: string;
  airGapMode: boolean;
  live2dAvailable: boolean;
}

const DEFAULT_SETTINGS: RealmSpatialSettings = {
  mode: "spatial",
  layout: "wings",
  opticalTone: "obsidian",
  avatarMode: "companion",
  avatarSkinId: "live2d-hiyori",
  depthLayering: true,
  headParallax: true,
  gestureControl: true,
  calmMotion: false,
  visionPolicy: "on-demand",
  speakerEchoGuard: "auto",
  autoStartMedia: false,
};

interface RealmState {
  hydrated: boolean;
  settings: RealmSpatialSettings;
  mediaStatus: RealmMediaStatus;
  realtimeConfig: RealmRealtimeConfig;
  realtimeConnected: boolean;
  presences: RealmPresenceItem[];
  activePresenceId: string | null;
  activeSessionId: string | null;
  voiceState: RealmVoiceState;
  emotion: RealmEmotionTag;
  subtitleSpeaker: string;
  subtitleText: string;
  visionHint: string;
  transcript: RealmTranscriptEntry[];
  widgets: HudWidgetItem[];
  activeWidgetId: string | null;
  cameraOn: boolean;
  micOn: boolean;
  screenSource: { id: string; name: string; dataUrl?: string } | null;
  lastCapturedFrame: string | null;
  thermalTier: "full" | "balanced" | "lite";
  fps: number;

  hydrate: () => Promise<void>;
  refreshPresences: () => Promise<void>;
  refreshMediaStatus: () => Promise<void>;
  updateSettings: (patch: Partial<RealmSpatialSettings>) => Promise<void>;
  saveRealtimeConfig: (cfg: RealmRealtimeConfig) => Promise<void>;
  setRealtimeConnected: (connected: boolean) => void;
  setActivePresence: (id: string | null) => void;
  setActiveSessionId: (id: string | null) => void;
  setVoiceState: (state: RealmVoiceState) => void;
  setEmotion: (emotion: RealmEmotionTag) => void;
  setSubtitle: (speaker: string, text: string) => void;
  appendSubtitleDelta: (speaker: string, delta: string) => void;
  setVisionHint: (hint: string) => void;
  pushTranscript: (entry: Omit<RealmTranscriptEntry, "id" | "at">) => void;
  setCameraOn: (on: boolean) => void;
  setMicOn: (on: boolean) => void;
  setScreenSource: (src: { id: string; name: string; dataUrl?: string } | null) => void;
  setLastCapturedFrame: (dataUrl: string | null) => void;
  setThermalStats: (fps: number, tier: "full" | "balanced" | "lite") => void;
  applyHudCommand: (cmd: HudProjectCommand) => void;
  setActiveWidgetId: (id: string | null) => void;
  dismissWidget: (id: string) => void;
  clearExpiredWidgets: () => void;
}

export const useRealmStore = create<RealmState>((set, get) => ({
  hydrated: false,
  settings: DEFAULT_SETTINGS,
  mediaStatus: {
    camera: "not-determined",
    microphone: "not-determined",
    screen: "not-determined",
    airGapMode: false,
    live2dAvailable: true,
  },
  realtimeConfig: {
    protocol: "stream-pipeline",
    visionPolicy: "on-demand",
  },
  realtimeConnected: false,
  presences: [],
  activePresenceId: null,
  activeSessionId: null,
  voiceState: "idle",
  emotion: "neutral",
  subtitleSpeaker: "灵境空间",
  subtitleText: "三分区人因全息舱已就绪。开启镜头与麦克风，或按 / 输入无声指令开始实时协同。",
  visionHint: "",
  transcript: [],
  widgets: [],
  activeWidgetId: null,
  cameraOn: false,
  micOn: false,
  screenSource: null,
  lastCapturedFrame: null,
  thermalTier: "full",
  fps: 60,

  hydrate: async () => {
    const api = getBridge();
    if (!api?.realm) {
      set({ hydrated: true });
      return;
    }
    const [savedSettings, mediaStatus, rtCfg, presences] = await Promise.all([
      api.realm.spatialSettings?.().catch(() => null),
      api.realm.mediaStatus?.().catch(() => null),
      api.realm.realtimeConfig?.().catch(() => null),
      api.realm.list?.(false).catch(() => []),
    ]);
    const list = Array.isArray(presences) ? (presences as RealmPresenceItem[]) : [];
    const merged: RealmSpatialSettings = {
      ...DEFAULT_SETTINGS,
      ...(savedSettings && typeof savedSettings === "object" ? (savedSettings as Partial<RealmSpatialSettings>) : {}),
    };
    set((s) => ({
      hydrated: true,
      settings: merged,
      mediaStatus: mediaStatus ? (mediaStatus as RealmMediaStatus) : s.mediaStatus,
      realtimeConfig: rtCfg ? (rtCfg as RealmRealtimeConfig) : s.realtimeConfig,
      presences: list,
      activePresenceId: s.activePresenceId ?? list[0]?.id ?? null,
    }));
  },

  refreshPresences: async () => {
    const api = getBridge();
    if (!api?.realm?.list) return;
    const list = (await api.realm.list(false).catch(() => [])) as RealmPresenceItem[];
    set((s) => ({
      presences: Array.isArray(list) ? list : [],
      activePresenceId:
        s.activePresenceId && list.some((p) => p.id === s.activePresenceId)
          ? s.activePresenceId
          : list[0]?.id ?? null,
    }));
  },

  refreshMediaStatus: async () => {
    const api = getBridge();
    if (!api?.realm?.mediaStatus) return;
    const status = (await api.realm.mediaStatus().catch(() => null)) as RealmMediaStatus | null;
    if (status) set({ mediaStatus: status });
  },

  updateSettings: async (patch) => {
    const next: RealmSpatialSettings = { ...get().settings, ...patch };
    set({ settings: next });
    try {
      await getBridge()?.realm?.spatialSettings?.(patch as Record<string, unknown>);
    } catch {
      /* 本地状态已先更新 */
    }
  },

  saveRealtimeConfig: async (cfg) => {
    const saved = (await getBridge()?.realm?.realtimeConfig?.(cfg as unknown as Record<string, unknown>)) as
      | RealmRealtimeConfig
      | undefined;
    if (saved) set({ realtimeConfig: saved });
  },

  setRealtimeConnected: (connected) => set({ realtimeConnected: connected }),
  setActivePresence: (id) => set({ activePresenceId: id, activeSessionId: null }),
  setActiveSessionId: (id) => set({ activeSessionId: id }),
  setVoiceState: (voiceState) => set({ voiceState }),
  setEmotion: (emotion) => set({ emotion }),
  setSubtitle: (subtitleSpeaker, subtitleText) => set({ subtitleSpeaker, subtitleText }),
  appendSubtitleDelta: (speaker, delta) =>
    set((s) => ({
      subtitleSpeaker: speaker,
      subtitleText: s.subtitleSpeaker === speaker ? `${s.subtitleText}${delta}` : delta,
    })),
  setVisionHint: (visionHint) => set({ visionHint }),

  pushTranscript: (entry) =>
    set((s) => ({
      transcript: [
        ...s.transcript.slice(-29),
        { ...entry, id: `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: Date.now() },
      ],
    })),

  setCameraOn: (cameraOn) => set({ cameraOn }),
  setMicOn: (micOn) => set({ micOn }),
  setScreenSource: (screenSource) => set({ screenSource }),
  setLastCapturedFrame: (lastCapturedFrame) => set({ lastCapturedFrame }),
  setThermalStats: (fps, thermalTier) => set({ fps, thermalTier }),

  applyHudCommand: (cmd) => {
    if (cmd.op === "layout" && cmd.layoutPreset) {
      void get().updateSettings({ layout: cmd.layoutPreset as RealmLayoutPreset });
      return;
    }
    if (cmd.op === "clear") {
      set({ widgets: [], activeWidgetId: null });
      return;
    }
    if (cmd.op === "dismiss" && cmd.widgetId) {
      get().dismissWidget(cmd.widgetId);
      return;
    }
    if (cmd.op === "focus") {
      if (cmd.widgetId) set({ activeWidgetId: cmd.widgetId });
      if (cmd.layoutPreset) void get().updateSettings({ layout: cmd.layoutPreset });
      return;
    }
    if (cmd.op === "project" || cmd.op === "update") {
      const now = Date.now();
      const id = cmd.widgetId || `hud-${cmd.kind || "canvas"}-${now.toString(36)}`;
      set((s) => {
        const exists = s.widgets.find((w) => w.id === id);
        const item: HudWidgetItem = exists
          ? {
              ...exists,
              slot: cmd.slot ?? exists.slot,
              kind: cmd.kind ?? exists.kind,
              title: cmd.title ?? exists.title,
              subtitle: cmd.subtitle ?? exists.subtitle,
              payload: cmd.payload ? { ...exists.payload, ...cmd.payload } : exists.payload,
              pinned: cmd.pinned ?? exists.pinned,
              updatedAt: now,
              expiresAt: cmd.ttlMs ? now + cmd.ttlMs : exists.expiresAt,
            }
          : {
              id,
              slot: cmd.slot ?? "right-top",
              kind: cmd.kind ?? "canvas-visual",
              title: cmd.title || "AI 空间投影",
              subtitle: cmd.subtitle,
              payload: cmd.payload ?? {},
              pinned: cmd.pinned,
              source: cmd.source,
              createdAt: now,
              updatedAt: now,
              expiresAt: cmd.ttlMs ? now + cmd.ttlMs : undefined,
            };
        const rest = s.widgets.filter((w) => w.id !== id);
        // 最多保留 8 张队列卡片，防止内存膨胀
        const nextWidgets = [item, ...rest].slice(0, 8);
        return {
          widgets: nextWidgets,
          activeWidgetId: id,
          // 若当前为沉浸净空模式且收到 AI 主动投影，温柔升为双翼模式以便用户看到
          settings: s.settings.layout === "focus" ? { ...s.settings, layout: "wings" } : s.settings,
        };
      });
    }
  },

  setActiveWidgetId: (activeWidgetId) => set({ activeWidgetId }),

  dismissWidget: (id) =>
    set((s) => {
      const next = s.widgets.filter((w) => w.id !== id);
      const nextActive = s.activeWidgetId === id ? (next[0]?.id ?? null) : s.activeWidgetId;
      return { widgets: next, activeWidgetId: nextActive };
    }),

  clearExpiredWidgets: () => {
    const now = Date.now();
    set((s) => {
      const next = s.widgets.filter((w) => w.pinned || !w.expiresAt || w.expiresAt > now);
      if (next.length === s.widgets.length) return s;
      const nextActive = next.some((w) => w.id === s.activeWidgetId) ? s.activeWidgetId : (next[0]?.id ?? null);
      return { widgets: next, activeWidgetId: nextActive };
    });
  },
}));
