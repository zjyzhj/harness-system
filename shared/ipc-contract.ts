/**
 * 前后端共享强类型 IPC 契约：
 * - 统一定义主进程 ↔ preload ↔ renderer-v2 的接口与事件类型
 * - 避免渲染层散落 95 处无类型 window.* 与字符串 channel 拼写漂移
 */
import type { IpcMainInvokeEvent } from "electron";
import type { StreamBlock } from "../app/preload";
import type { HudProjectCommand, RealmRealtimeEvent, RealmStreamDeltaEvent } from "./realm-hud";

export interface IpcEventMap {
  "pet:event": {
    type: string;
    text?: string;
    title?: string;
    xp?: number;
    xpGain?: number;
    edge?: "left" | "right" | "none";
    dir?: "left" | "right";
    role?: string;
    peerId?: string;
    peerName?: string;
    appName?: string;
    moving?: boolean;
    roaming?: boolean;
    anchor?: "bottom" | "top";
    cmd?: string;
    arg?: number;
  };
  "chat:stream": StreamBlock;
  "window:open-session": string | null;
  "bot:created": { botId: string; sessionId: string };
  "pet:cursor": { x: number; y: number };
  "chat:b2b": { parentSessionId: string; botId: string; block: StreamBlock };
  "status:changed": { botId: string; state: string; currentTask?: string };
  "messages:new": { sessionId: string; from: string; to: string };
  "app:changed": string;
  "consent:request": {
    id: string;
    botId: string;
    botName?: string;
    sessionId?: string;
    cap: string;
    capLabel?: string;
    description: string;
    requiresStrongConsent?: boolean;
    onceOnly?: boolean;
    rememberPath?: string;
    reasons?: string[];
    suggestAllowRule?: string;
  };
  "consent:resolved": { id: string; decision: string };
  "group:progress": Record<string, unknown>;
  "notify:state": { state: "unknown" | "ok" | "blocked"; reason?: string; muted?: boolean; appLabel?: string };
  "notify:chip": { title: string; body?: string; sessionId?: string | null };
  "reaction:deliver": { sessionId: string; botId: string; text: string; msgId: number; emoji: string };
  "inbox:changed": { count?: number };
  "inbox:openNeeds": { sessionId?: string };
  "threads:changed": { botId?: string; sessionId?: string };
  "chat:suggestions": { sessionId: string; items: string[] };
  "files:changed": { botId?: string; path?: string };
  "bots:importLink": { raw: string };
  "app:openAbout": Record<string, never>;
  "coding:screen": Record<string, unknown>;
  "coding:bytes": { botId: string; cwd: string; data: string; seq: number };
  "browser:state": Record<string, unknown>;
  "inspector:event": Record<string, unknown>;
  "host:changed": Record<string, unknown>;
  "places:changed": Record<string, unknown>;
  "plan:state": { sessionId: string; title?: string; steps: Array<{ title: string; status: string }> };
  "theme:changed": { dark: boolean; mode?: "auto" | "light" | "dark" };
  "plugins:ui-event": { pluginId: string; event: string; payload: unknown };
  "plugins:open-panel": { pluginId: string; panelId: string };
  "org:openArchitect": { scenario: string };
  "orgArchitect:progress": {
    mode: "generate" | "refine";
    phase: "connecting" | "thinking" | "generating";
    providerLabel: string;
    thinkingChars: number;
    outputChars: number;
    elapsedMs: number;
  };
  "realm:hud-command": HudProjectCommand;
  "realm:stream-delta": RealmStreamDeltaEvent;
  "realm:realtime-event": RealmRealtimeEvent;
  "realm:summon": { mini?: boolean };
  "realm:model-progress": {
    id: "selfie" | "face" | "hand";
    phase: "downloading" | "ready" | "error";
    receivedBytes: number;
    totalBytes: number;
    pct: number;
    error?: string;
  };
}

export type IpcEventChannel = keyof IpcEventMap;

export type Unsubscribe = () => void;

export type TypedIpcHandler<Args extends unknown[], Result> = (
  event: IpcMainInvokeEvent,
  ...args: Args
) => Result | Promise<Result>;

/** 从 preload 导出的完整 window.harness 类型 */
export type { HarnessApi, HarnessBridge, StreamBlock } from "../app/preload";
