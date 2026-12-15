/**
 * 灵境 2.0 · Track 1 原生全双工音视频实时会话引擎
 *
 * 运行于 Electron 主进程（密钥严格不出主进程 Keychain）：
 * - 支持 Gemini Multimodal Live API（双向 WebSocket PCM16 音频 + JPEG 视频帧 + hud.* Function Calling + Barge-in 打断）
 * - 支持 OpenAI Realtime API（双向 WebSocket PCM16 音频 + 文字/工具调用 + response.cancel 打断）
 * - 强制尊重 Air-Gap 隐私飞行模式：开启时拒绝一切非本机 WebSocket 连接。
 */
import type {
  HudProjectCommand,
  RealmRealtimeConfig,
  RealmRealtimeEvent,
} from "../../shared/realm-hud";
import { normalizeHudCommand, REALM_HUD_TOOL_SPECS } from "./hud-tools";
import { inferRealmEmotion } from "./sentence-tts-queue";
import { isLocalUrl } from "./visual-gate";

export interface DetectedRealtimeProvider {
  protocol: "gemini-live" | "openai-realtime";
  providerId: string;
  providerName: string;
  model: string;
  voice: string;
  apiKey: string;
}

/**
 * 自动从用户已在「模型供应商」中配置好的官方 Gemini / OpenAI 供应商继承 API Key，
 * 避免用户在灵境里重复粘贴密钥或手写模型名；绝不误匹配仅支持 HTTP 的第三方中转站。
 */
export function detectCompatibleRealtimeProvider(
  providers: Array<{ id: string; name: string; kind?: string; baseUrl?: string; apiKey?: string; model?: string; isDefault?: boolean }>,
  preferredProtocol?: "gemini-live" | "openai-realtime",
  decryptKey?: (raw: unknown) => string,
): DetectedRealtimeProvider | null {
  const ordered = [...providers].sort((a, b) => (a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1));
  for (const p of ordered) {
    if (p.kind === "cli") continue;
    const key = (decryptKey ? decryptKey(p.apiKey) : String(p.apiKey || "")).trim();
    if (!key) continue;
    const url = (p.baseUrl || "").trim().toLowerCase();
    let host = "";
    try {
      host = url ? new URL(url).hostname.toLowerCase() : "";
    } catch {
      host = "";
    }
    const isOfficialGemini = host === "generativelanguage.googleapis.com" || host.endsWith(".generativelanguage.googleapis.com");
    const isOfficialOpenAi = host === "api.openai.com";

    if (isOfficialGemini && (!preferredProtocol || preferredProtocol === "gemini-live")) {
      return {
        protocol: "gemini-live",
        providerId: p.id,
        providerName: p.name || "Gemini",
        model: "gemini-2.5-flash-native-audio-preview",
        voice: "Aoede",
        apiKey: key,
      };
    }
    if (isOfficialOpenAi && (!preferredProtocol || preferredProtocol === "openai-realtime")) {
      return {
        protocol: "openai-realtime",
        providerId: p.id,
        providerName: p.name || "OpenAI",
        model: "gpt-4o-realtime-preview",
        voice: "alloy",
        apiKey: key,
      };
    }
  }
  return null;
}

export interface RealtimeConnectOptions {
  sessionId: string;
  config: RealmRealtimeConfig;
  systemPrompt: string;
  airGapMode?: boolean;
  onEvent: (ev: RealmRealtimeEvent) => void;
  onHudCommand?: (cmd: HudProjectCommand) => void;
}

function toSafeFnName(name: string): string {
  return name.replace(/\./g, "_");
}

function defaultGeminiWsUrl(baseUrl: string | undefined, apiKey: string): string {
  const custom = (baseUrl || "").trim().replace(/\/+$/, "");
  if (custom) {
    const wsBase = custom.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
    const sep = wsBase.includes("?") ? "&" : "?";
    return apiKey ? `${wsBase}${sep}key=${encodeURIComponent(apiKey)}` : wsBase;
  }
  return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
}

function defaultOpenAiWsUrl(baseUrl: string | undefined, model: string): string {
  const custom = (baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  const wsBase = custom.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://");
  const path = /\/realtime(?:$|\?)/i.test(wsBase) ? wsBase : `${wsBase}/realtime`;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}model=${encodeURIComponent(model)}`;
}

export class RealmRealtimeSession {
  private ws: WebSocket | null = null;
  private closed = false;
  private protocol: "gemini-live" | "openai-realtime";
  private transcriptBuf = "";

  constructor(private opts: RealtimeConnectOptions) {
    this.protocol = opts.config.protocol === "openai-realtime" ? "openai-realtime" : "gemini-live";
  }

  get active(): boolean {
    return !this.closed && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  async connect(): Promise<void> {
    const { config, airGapMode, sessionId, onEvent } = this.opts;
    const apiKey = (config.apiKey || "").trim();
    const model =
      (config.model || "").trim() ||
      (this.protocol === "gemini-live" ? "models/gemini-2.5-flash-native-audio-preview-09-2025" : "gpt-4o-realtime-preview");

    const url =
      this.protocol === "gemini-live"
        ? defaultGeminiWsUrl(config.baseUrl, apiKey)
        : defaultOpenAiWsUrl(config.baseUrl, model);

    if (airGapMode && !isLocalUrl(url)) {
      throw new Error("当前已开启 Air-Gap 隐私飞行模式，禁止连接云端全双工实时服务（请使用本机流式管线或本机 WS 端点）");
    }
    if (!apiKey && !isLocalUrl(url)) {
      throw new Error(`未配置 ${this.protocol === "gemini-live" ? "Gemini Live" : "OpenAI Realtime"} API Key`);
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };

      const WsCtor = globalThis.WebSocket as unknown as new (
        url: string,
        protocolsOrOpts?: string | string[] | Record<string, unknown>,
      ) => WebSocket;

      try {
        if (this.protocol === "openai-realtime") {
          const headers: Record<string, string> = { "OpenAI-Beta": "realtime=v1" };
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
          try {
            this.ws = new WsCtor(url, { headers });
          } catch {
            // 兼容严格 WHATWG WebSocket 运行时：回退 OpenAI Realtime 官方子协议鉴权
            const protocols = ["realtime", "openai-beta.realtime-v1"];
            if (apiKey) protocols.push(`openai-insecure-api-key.${apiKey}`);
            this.ws = new WsCtor(url, protocols);
          }
        } else {
          this.ws = new WsCtor(url);
        }
      } catch (e) {
        done(e instanceof Error ? e : new Error(String(e)));
        return;
      }

      const timeout = setTimeout(() => {
        if (!settled) {
          this.close();
          done(new Error("实时音视频 WebSocket 握手超时（15s）"));
        }
      }, 15_000);

      this.ws.onopen = () => {
        clearTimeout(timeout);
        this.sendHandshake(model);
        onEvent({ sessionId, type: "connected" });
        done();
      };

      this.ws.onmessage = (ev) => {
        void this.handleRawMessage(ev.data);
      };

      this.ws.onerror = () => {
        clearTimeout(timeout);
        const err = new Error("实时音视频 WebSocket 连接异常");
        onEvent({ sessionId, type: "error", error: err.message });
        done(err);
      };

      this.ws.onclose = () => {
        clearTimeout(timeout);
        this.closed = true;
        this.ws = null;
        onEvent({ sessionId, type: "disconnected" });
        done(new Error("实时连接已关闭"));
      };
    });
  }

  private sendJson(payload: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(payload));
  }

  private sendHandshake(model: string) {
    const voice = (this.opts.config.voice || "").trim();
    if (this.protocol === "gemini-live") {
      const normalizedModel = model.startsWith("models/") ? model : `models/${model}`;
      this.sendJson({
        setup: {
          model: normalizedModel,
          generationConfig: {
            responseModalities: ["AUDIO"],
            ...(voice
              ? {
                  speechConfig: {
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
                  },
                }
              : {}),
          },
          systemInstruction: {
            parts: [{ text: this.opts.systemPrompt }],
          },
          tools: [
            {
              functionDeclarations: REALM_HUD_TOOL_SPECS.map((s) => ({
                name: toSafeFnName(s.name),
                description: s.description,
                parameters: s.parameters,
              })),
            },
          ],
        },
      });
      return;
    }

    // OpenAI Realtime session.update
    this.sendJson({
      type: "session.update",
      session: {
        modalities: ["audio", "text"],
        instructions: this.opts.systemPrompt,
        voice: voice || "alloy",
        input_audio_format: "pcm16",
        output_audio_format: "pcm16",
        turn_detection: {
          type: "server_vad",
          threshold: 0.55,
          prefix_padding_ms: 250,
          silence_duration_ms: 550,
        },
        tools: REALM_HUD_TOOL_SPECS.map((s) => ({
          type: "function",
          name: toSafeFnName(s.name),
          description: s.description,
          parameters: s.parameters,
        })),
      },
    });
  }

  /** 发送 16kHz/24kHz PCM16 Base64 实时音频分片 */
  sendAudioChunk(pcmBase64: string, sampleRate = 16000) {
    if (!this.active || !pcmBase64) return;
    if (this.protocol === "gemini-live") {
      this.sendJson({
        realtimeInput: {
          mediaChunks: [{ mimeType: `audio/pcm;rate=${sampleRate}`, data: pcmBase64 }],
        },
      });
    } else {
      this.sendJson({
        type: "input_audio_buffer.append",
        audio: pcmBase64,
      });
    }
  }

  /** 发送实时摄像头/桌面窗口关键帧（JPEG Base64） */
  sendVideoFrame(jpegBase64: string) {
    if (!this.active || !jpegBase64) return;
    const clean = jpegBase64.replace(/^data:image\/\w+;base64,/, "");
    if (this.protocol === "gemini-live") {
      this.sendJson({
        realtimeInput: {
          mediaChunks: [{ mimeType: "image/jpeg", data: clean }],
        },
      });
    } else {
      // OpenAI Realtime 支持作为会话内容项注入图片上下文
      this.sendJson({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_image", image_url: `data:image/jpeg;base64,${clean}` }],
        },
      });
    }
  }

  /** 发送无声文字指令 */
  sendText(text: string) {
    const clean = text.trim();
    if (!this.active || !clean) return;
    if (this.protocol === "gemini-live") {
      this.sendJson({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: clean }] }],
          turnComplete: true,
        },
      });
    } else {
      this.sendJson({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: clean }],
        },
      });
      this.sendJson({ type: "response.create" });
    }
  }

  /** 主动 Barge-in 打断当前 AI 播报 */
  interrupt() {
    if (!this.active) return;
    if (this.protocol === "openai-realtime") {
      this.sendJson({ type: "response.cancel" });
    }
    this.opts.onEvent({ sessionId: this.opts.sessionId, type: "interrupted" });
  }

  close() {
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
  }

  private async handleRawMessage(raw: unknown) {
    let text = "";
    if (typeof raw === "string") text = raw;
    else if (raw instanceof ArrayBuffer) text = Buffer.from(raw).toString("utf8");
    else if (raw instanceof Blob) text = await raw.text();
    else if (Buffer.isBuffer(raw)) text = raw.toString("utf8");
    if (!text) return;

    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (this.protocol === "gemini-live") {
      this.handleGeminiMessage(msg);
    } else {
      this.handleOpenAiMessage(msg);
    }
  }

  private handleGeminiMessage(msg: any) {
    const { sessionId, onEvent, onHudCommand } = this.opts;
    const sc = msg?.serverContent;
    if (sc?.interrupted) {
      this.transcriptBuf = "";
      onEvent({ sessionId, type: "interrupted" });
      return;
    }

    const parts = sc?.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const p of parts) {
        if (typeof p?.text === "string" && p.text) {
          this.transcriptBuf += p.text;
          onEvent({ sessionId, type: "transcript_delta", text: p.text });
        }
        if (p?.inlineData?.data && String(p.inlineData.mimeType || "").startsWith("audio/")) {
          onEvent({
            sessionId,
            type: "audio_chunk",
            audioBase64: String(p.inlineData.data),
            mime: String(p.inlineData.mimeType),
            sampleRate: 24000,
          });
        }
      }
    }

    const outTrans = sc?.outputTranscription?.text;
    if (typeof outTrans === "string" && outTrans) {
      this.transcriptBuf += outTrans;
      onEvent({ sessionId, type: "transcript_delta", text: outTrans });
    }
    const inTrans = sc?.inputTranscription?.text;
    if (typeof inTrans === "string" && inTrans) {
      onEvent({ sessionId, type: "user_transcript", text: inTrans });
    }

    if (sc?.turnComplete) {
      if (this.transcriptBuf.trim()) {
        onEvent({ sessionId, type: "emotion", emotion: inferRealmEmotion(this.transcriptBuf) });
        onEvent({ sessionId, type: "transcript_done", text: this.transcriptBuf.trim() });
      }
      this.transcriptBuf = "";
    }

    const calls = msg?.toolCall?.functionCalls;
    if (Array.isArray(calls) && calls.length > 0) {
      const responses: Array<Record<string, unknown>> = [];
      for (const fc of calls) {
        const name = String(fc?.name || "");
        const args = (fc?.args && typeof fc.args === "object" ? fc.args : {}) as Record<string, unknown>;
        const cmd = normalizeHudCommand(name, args, "Gemini Live");
        onHudCommand?.(cmd);
        onEvent({ sessionId, type: "tool_call", toolName: name, toolArgs: args });
        responses.push({
          id: fc?.id,
          name,
          response: { ok: true, applied: cmd.op, widgetId: cmd.widgetId },
        });
      }
      this.sendJson({ toolResponse: { functionResponses: responses } });
    }
  }

  private handleOpenAiMessage(msg: any) {
    const { sessionId, onEvent, onHudCommand } = this.opts;
    const t = String(msg?.type || "");
    if (t === "response.audio.delta" && typeof msg.delta === "string") {
      onEvent({
        sessionId,
        type: "audio_chunk",
        audioBase64: msg.delta,
        mime: "audio/pcm;rate=24000",
        sampleRate: 24000,
      });
    } else if ((t === "response.audio_transcript.delta" || t === "response.text.delta") && typeof msg.delta === "string") {
      this.transcriptBuf += msg.delta;
      onEvent({ sessionId, type: "transcript_delta", text: msg.delta });
    } else if (t === "response.audio_transcript.done" || t === "response.done") {
      const finalText = String(msg.transcript || this.transcriptBuf || "").trim();
      if (finalText) {
        onEvent({ sessionId, type: "emotion", emotion: inferRealmEmotion(finalText) });
        onEvent({ sessionId, type: "transcript_done", text: finalText });
      }
      this.transcriptBuf = "";
    } else if (t === "conversation.item.input_audio_transcription.completed" && typeof msg.transcript === "string") {
      onEvent({ sessionId, type: "user_transcript", text: msg.transcript.trim() });
    } else if (t === "input_audio_buffer.speech_started") {
      onEvent({ sessionId, type: "interrupted" });
    } else if (t === "response.function_call_arguments.done") {
      const name = String(msg.name || "");
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(String(msg.arguments || "{}"));
      } catch {
        args = {};
      }
      const cmd = normalizeHudCommand(name, args, "OpenAI Realtime");
      onHudCommand?.(cmd);
      onEvent({ sessionId, type: "tool_call", toolName: name, toolArgs: args });
      this.sendJson({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: msg.call_id,
          output: JSON.stringify({ ok: true, applied: cmd.op, widgetId: cmd.widgetId }),
        },
      });
      this.sendJson({ type: "response.create" });
    } else if (t === "error") {
      onEvent({
        sessionId,
        type: "error",
        error: String(msg?.error?.message || "OpenAI Realtime 返回错误"),
      });
    }
  }
}
