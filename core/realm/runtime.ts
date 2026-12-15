import type { ChatMessage, ContentBlock, Provider } from "../types";
import type { ProviderCenter } from "../provider-center";
import type { Store } from "../store";
import { resolveCloneMode, synthesizeSpeech, uploadVoiceClone, type SpeakInput } from "../adapters/tts";
import { synthesizeSpeechDataUrl } from "../local-voice";
import { buildPresenceSystemPrompt } from "./prompt";
import { inferRealmEmotion, StreamingSentenceSplitter } from "./sentence-tts-queue";
import type { RealmStore } from "./store";
import type { RealmEmotionTag } from "../../shared/realm-hud";
import {
  PRESENCE_CONSENT_STATEMENT,
  presenceSessionOwner,
  type Presence,
  type PresenceConsentRole,
  type TtsConfig,
} from "./types";

export interface CreatePresenceInput {
  name: string;
  relation?: string;
  bio?: string;
  styleNotes?: string;
  corpus?: string;
  providerId: string;
  consentRole: PresenceConsentRole;
  /** 必须为 true，且声明与内置文案一致 */
  consentAffirmed: boolean;
}

export interface RealmTurnResult {
  sessionId: string;
  userMsg: ChatMessage;
  replyMsg: ChatMessage;
  text: string;
  audioPath?: string;
  audioError?: string;
}

function id(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export class RealmRuntime {
  constructor(
    private realm: RealmStore,
    private store: Store,
    private providers: ProviderCenter,
    private getTts: () => TtsConfig | null,
    private openKey: (v: unknown) => string,
  ) {}

  create(input: CreatePresenceInput): Presence {
    const name = input.name.trim();
    if (!name) throw new Error("请填写称呼");
    if (!input.consentAffirmed) throw new Error("须确认授权声明后才能创建");
    if (!input.providerId) throw new Error("请选择对话模型");
    const now = Date.now();
    const p: Presence = {
      id: id(),
      name,
      relation: input.relation?.trim() || undefined,
      bio: input.bio?.trim() || undefined,
      styleNotes: input.styleNotes?.trim() || undefined,
      corpus: input.corpus?.trim() || undefined,
      providerId: input.providerId,
      consent: {
        affirmedAt: now,
        role: input.consentRole,
        statement: PRESENCE_CONSENT_STATEMENT,
      },
      voice: { status: "none" },
      createdAt: now,
      updatedAt: now,
    };
    this.realm.save(p);
    this.realm.dirOf(p.id);
    return p;
  }

  private ttsCfg(): TtsConfig {
    const raw = this.getTts();
    if (!raw?.baseUrl || !raw?.model) throw new Error("未配置语音合成：灵境 → 音色设置，填任意兼容供应商的 Base URL / 模型 / Key");
    return { ...raw, apiKey: this.openKey(raw.apiKey) };
  }

  private speakOpts(p: Presence, text: string): SpeakInput {
    return {
      text,
      voice: p.voice.remoteVoiceId,
      refPath: p.voice.refPath,
      refText: p.voice.refText,
    };
  }

  private assertVoiceReady(p: Presence) {
    const mode = resolveCloneMode(this.ttsCfg());
    if (mode === "inline" && p.voice.refPath) return;
    if (p.voice.remoteVoiceId) return;
    throw new Error("请先绑定音色（上传参考音，或填写预设 voice 名）");
  }

  /**
   * 绑定音色：
   * - upload → 上传注册 remoteVoiceId
   * - inline → 只存本机参考音
   * - none → 把 refText 当作 voice 名（或 opts.voiceName）
   */
  async bindVoice(presenceId: string, opts: { refPath?: string; refText: string; voiceName?: string }): Promise<Presence> {
    const p = this.realm.get(presenceId);
    if (!p) throw new Error("找不到该 Presence");
    try {
      const cfg = this.ttsCfg();
      const mode = resolveCloneMode(cfg);
      const now = Date.now();
      if (mode === "none") {
        const voice = (opts.voiceName || opts.refText || cfg.defaultVoice || "").trim();
        if (!voice) throw new Error("当前为「预设音色」模式，请填写 voice 名（如 alloy）");
        return this.realm.update(presenceId, {
          voice: { status: "ready", remoteVoiceId: voice, refText: voice, clonedAt: now, error: undefined },
        });
      }
      if (!opts.refPath) throw new Error("请提供参考音频");
      if (mode === "inline") {
        return this.realm.update(presenceId, {
          voice: {
            status: "ready",
            refPath: opts.refPath,
            refText: opts.refText.trim(),
            remoteVoiceId: undefined,
            clonedAt: now,
            error: undefined,
          },
        });
      }
      // upload
      const remoteVoiceId = await uploadVoiceClone(cfg, {
        refPath: opts.refPath,
        refText: opts.refText,
        customName: `lingjing-${p.id.slice(0, 12)}`,
      });
      return this.realm.update(presenceId, {
        voice: {
          status: "ready",
          remoteVoiceId,
          refPath: opts.refPath,
          refText: opts.refText.trim(),
          clonedAt: now,
          error: undefined,
        },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.realm.update(presenceId, {
        voice: { status: "error", refPath: opts.refPath, refText: opts.refText, error: msg },
      });
      throw e;
    }
  }

  /** 试听：固定短句，用已绑定音色 */
  async previewVoice(presenceId: string, text?: string): Promise<string> {
    const p = this.realm.get(presenceId);
    if (!p || p.voice.status !== "ready") throw new Error("请先绑定音色");
    this.assertVoiceReady(p);
    const say = (text || `你好，我是${p.name}。这是灵境里的声音试听。`).slice(0, 120);
    const { buf, format } = await synthesizeSpeech(this.ttsCfg(), this.speakOpts(p, say));
    return this.realm.saveSpeechAudio(presenceId, buf, format);
  }

  private history(sessionId: string): ChatMessage[] {
    return this.store.listMessages(sessionId).filter((m) => m.kind === "chat");
  }

  async turn(presenceId: string, text: string, sessionId?: string): Promise<RealmTurnResult> {
    const p = this.realm.get(presenceId);
    if (!p || p.archived) throw new Error("找不到该 Presence，或已封存");
    const userText = text.trim();
    if (!userText) throw new Error("请输入内容");

    const owner = presenceSessionOwner(presenceId);
    const sid = sessionId || `rs-${presenceId}-${Date.now().toString(36)}`;
    this.store.ensureSession(sid, owner, p.name);

    const userDraft: ChatMessage = {
      sessionId: sid,
      from: "user",
      to: owner,
      role: "user",
      content: userText,
      kind: "chat",
      createdAt: Date.now(),
      meta: { realm: true },
    };
    this.store.addMessage(userDraft);
    const userMsg = this.history(sid).at(-1)!;

    const provider = this.providers.get(p.providerId) as Provider | undefined;
    if (!provider) throw new Error("对话模型不可用，请在 Presence 设置里换一个");

    const hist = this.history(sid).filter((m) => m.id !== userMsg.id).slice(-20);
    const result = await this.providers.complete(provider, {
      system: buildPresenceSystemPrompt(p),
      user: userText,
      history: hist,
      stream: false,
      temperature: 0.7,
    });
    const replyText = (result.text || "").trim() || "……";

    let audioPath: string | undefined;
    let audioError: string | undefined;
    const blocks: ContentBlock[] = [{ type: "text", text: replyText }];

    if (p.voice.status === "ready") {
      try {
        this.assertVoiceReady(p);
        const { buf, format } = await synthesizeSpeech(this.ttsCfg(), this.speakOpts(p, replyText));
        audioPath = this.realm.saveSpeechAudio(presenceId, buf, format);
        blocks.push({ type: "audio", path: audioPath, mime: format === "wav" ? "audio/wav" : "audio/mpeg" });
      } catch (e) {
        audioError = e instanceof Error ? e.message : String(e);
      }
    }

    this.store.addMessage({
      sessionId: sid,
      from: owner,
      to: "user",
      role: "assistant",
      content: blocks,
      kind: "chat",
      createdAt: Date.now(),
      meta: {
        realm: true,
        audioPath,
        providerId: p.providerId,
        model: provider.model,
        usage: result.usage
          ? { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0, calls: 1, cached: result.usage.cachedTokens }
          : undefined,
      },
    });
    const replyMsg = this.history(sid).at(-1)!;

    this.realm.update(presenceId, {});
    return { sessionId: sid, userMsg, replyMsg, text: replyText, audioPath, audioError };
  }

  /**
   * 灵境 2.0 · 流式全双工回合（支持实时字幕流、多模态摄像头/屏幕帧、句级并发 TTS 与 AbortSignal 瞬断）
   * 若 Presence 已绑定克隆音色则优先用克隆 TTS；否则无缝降级到零配置本机神经语音，保证开箱即用。
   */
  async streamTurn(
    presenceId: string,
    input: {
      text: string;
      sessionId?: string;
      images?: string[];
      speak?: boolean;
      signal?: AbortSignal;
    },
    hooks?: {
      onTextDelta?: (delta: string) => void;
      onSentence?: (sentence: string) => void;
      onAudioChunk?: (chunk: { dataUrl: string; audioPath?: string; engine?: string }) => void;
      onEmotion?: (emotion: RealmEmotionTag) => void;
    },
  ): Promise<RealmTurnResult> {
    const p = this.realm.get(presenceId);
    if (!p || p.archived) throw new Error("找不到该 Presence，或已封存");
    const userText = input.text.trim();
    if (!userText) throw new Error("请输入内容");

    const owner = presenceSessionOwner(presenceId);
    const sid = input.sessionId || `rs-${presenceId}-${Date.now().toString(36)}`;
    this.store.ensureSession(sid, owner, p.name);

    const userBlocks: ContentBlock[] = [{ type: "text", text: userText }];
    for (const img of input.images ?? []) {
      if (typeof img === "string" && img.startsWith("data:image/")) {
        userBlocks.push({ type: "image", dataUrl: img });
      }
    }

    this.store.addMessage({
      sessionId: sid,
      from: "user",
      to: owner,
      role: "user",
      content: userBlocks.length > 1 ? userBlocks : userText,
      kind: "chat",
      createdAt: Date.now(),
      meta: { realm: true, inline: userBlocks.length > 1 },
    });
    const userMsg = this.history(sid).at(-1)!;

    const provider = this.providers.get(p.providerId) as Provider | undefined;
    if (!provider) throw new Error("对话模型不可用，请在 Presence 设置里换一个");

    const hist = this.history(sid).filter((m) => m.id !== userMsg.id).slice(-20);
    const splitter = new StreamingSentenceSplitter();
    const shouldSpeak = input.speak !== false;
    const ttsTasks: Promise<void>[] = [];
    let ttsChain = Promise.resolve();
    let lastAudioPath: string | undefined;
    let audioError: string | undefined;

    const enqueueSentence = (sentence: string) => {
      if (!sentence || input.signal?.aborted) return;
      hooks?.onSentence?.(sentence);
      if (!shouldSpeak) return;
      // 并发发起合成，按句序有序回调 onAudioChunk，既低延迟又绝不乱序
      const synthPromise = (async (): Promise<{ dataUrl?: string; audioPath?: string; engine?: string; error?: string }> => {
        if (input.signal?.aborted) return {};
        if (p.voice.status === "ready") {
          try {
            this.assertVoiceReady(p);
            const { buf, format } = await synthesizeSpeech(this.ttsCfg(), this.speakOpts(p, sentence));
            if (input.signal?.aborted) return {};
            const saved = this.realm.saveSpeechAudio(presenceId, buf, format);
            const mime = format === "wav" ? "audio/wav" : "audio/mpeg";
            return {
              dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
              audioPath: saved,
              engine: "realm-clone-tts",
            };
          } catch (e) {
            // 克隆 TTS 临时失败时自动降级到本机零配置语音，确保不哑火
            audioError = e instanceof Error ? e.message : String(e);
          }
        }
        const localRes = await synthesizeSpeechDataUrl(sentence, null);
        if (localRes.ok && localRes.dataUrl) {
          return { dataUrl: localRes.dataUrl, engine: localRes.engine };
        }
        return { error: localRes.error };
      })();

      ttsChain = ttsChain.then(async () => {
        const res = await synthPromise;
        if (input.signal?.aborted) return;
        if (res.audioPath) lastAudioPath = res.audioPath;
        if (res.dataUrl) {
          hooks?.onAudioChunk?.({ dataUrl: res.dataUrl, audioPath: res.audioPath, engine: res.engine });
        } else if (res.error) {
          audioError = res.error;
        }
      });
      ttsTasks.push(ttsChain);
    };

    const result = await this.providers.complete(provider, {
      system: buildPresenceSystemPrompt(p),
      user: userBlocks.length > 1 ? userBlocks : userText,
      history: hist,
      stream: true,
      temperature: 0.7,
      signal: input.signal,
      _onChunk: (block) => {
        if (block.type !== "text" || !block.text || input.signal?.aborted) return;
        hooks?.onTextDelta?.(block.text);
        for (const s of splitter.push(block.text)) enqueueSentence(s);
      },
    });

    const replyText = (result.text || "").trim() || "……";
    if (!input.signal?.aborted) {
      for (const s of splitter.flush()) enqueueSentence(s);
      hooks?.onEmotion?.(inferRealmEmotion(replyText));
    }

    await Promise.allSettled(ttsTasks);

    const blocks: ContentBlock[] = [{ type: "text", text: replyText }];
    if (lastAudioPath) {
      blocks.push({ type: "audio", path: lastAudioPath, mime: lastAudioPath.endsWith(".wav") ? "audio/wav" : "audio/mpeg" });
    }

    this.store.addMessage({
      sessionId: sid,
      from: owner,
      to: "user",
      role: "assistant",
      content: blocks,
      kind: "chat",
      createdAt: Date.now(),
      meta: {
        realm: true,
        streamed: true,
        audioPath: lastAudioPath,
        providerId: p.providerId,
        model: provider.model,
        usage: result.usage
          ? { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0, calls: 1, cached: result.usage.cachedTokens }
          : undefined,
      },
    });
    const replyMsg = this.history(sid).at(-1)!;
    this.realm.update(presenceId, {});
    return { sessionId: sid, userMsg, replyMsg, text: replyText, audioPath: lastAudioPath, audioError };
  }
}
