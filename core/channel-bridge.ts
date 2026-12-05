import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";
import type { KeyCipher } from "./store";

const isEncryptedField = (v: string | undefined): v is string => !!v && /^(enc|b64):/.test(v);

export type ChannelKind = "telegram" | "feishu" | "wecom" | "slack";

export interface ChannelBridgeConfig {
  id: string;
  kind: ChannelKind;
  name: string;
  botId: string;
  enabled: boolean;
  /** Telegram Bot Token（落盘在本地数据目录，UI 读取时自动脱敏） */
  botToken?: string;
  /** Telegram 允许遥控的 chat_id 白名单（留空表示不限制） */
  allowedChatIds?: string[];
  /** 飞书 / 企业微信 / Slack 出站 Webhook URL */
  webhookUrl?: string;
  /** 飞书自定义机器人签名校验密钥（可选） */
  signSecret?: string;
  createdAt: number;
  lastMessageAt?: number;
  lastError?: string;
}

export interface ChannelBridgePublic extends Omit<ChannelBridgeConfig, "botToken" | "signSecret"> {
  hasToken: boolean;
  hasSignSecret: boolean;
  running: boolean;
  /** true = 支持双向入站监听（当前仅 Telegram 长轮询）；false = 仅出站 Webhook 推送 */
  supportsInbound: boolean;
}

export interface ChannelInboundEvent {
  kind: ChannelKind;
  chatId: string;
  senderName?: string;
  text: string;
  challenge?: string;
}

export type ChannelReplyHandler = (ev: {
  channelId: string;
  kind: ChannelKind;
  botId: string;
  sessionId: string;
  chatId: string;
  senderName?: string;
  text: string;
}) => Promise<string>;

/** 解析各渠道入站 JSON 负载（支持飞书 url_verification、Slack challenge、Telegram update） */
export function parseChannelInbound(kind: ChannelKind, payload: any): ChannelInboundEvent | null {
  if (!payload || typeof payload !== "object") return null;
  if (kind === "feishu") {
    if (payload.type === "url_verification" && payload.challenge) {
      return { kind, chatId: "", text: "", challenge: String(payload.challenge) };
    }
    const msg = payload.event?.message;
    if (msg?.content) {
      let text = String(msg.content);
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed?.text === "string") text = parsed.text;
      } catch { /* raw text */ }
      text = text.replace(/@_user_\d+\s*/g, "").trim();
      if (!text) return null;
      return {
        kind,
        chatId: String(msg.chat_id || msg.message_id || "feishu"),
        senderName: String(payload.event?.sender?.sender_id?.open_id || "飞书用户"),
        text,
      };
    }
    return null;
  }
  if (kind === "slack") {
    if (payload.type === "url_verification" && payload.challenge) {
      return { kind, chatId: "", text: "", challenge: String(payload.challenge) };
    }
    const ev = payload.event;
    if (ev?.type === "message" && !ev.bot_id && typeof ev.text === "string" && ev.text.trim()) {
      return {
        kind,
        chatId: String(ev.channel || "slack"),
        senderName: String(ev.user || "Slack 用户"),
        text: ev.text.trim(),
      };
    }
    return null;
  }
  if (kind === "telegram") {
    const msg = payload.message ?? payload.edited_message;
    if (!msg || typeof msg.text !== "string" || !msg.text.trim()) return null;
    return {
      kind,
      chatId: String(msg.chat?.id ?? ""),
      senderName: [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || msg.from?.username || "Telegram 用户",
      text: msg.text.trim(),
    };
  }
  return null;
}

/** 计算飞书自定义机器人签名（timestamp + "\n" + secret 的 HMAC-SHA256 Base64） */
export function feishuSign(secret: string, timestampSec: number): string {
  const stringToSign = `${timestampSec}\n${secret}`;
  return createHmac("sha256", stringToSign).update("").digest("base64");
}

/** 向外部渠道发送文本消息 */
export async function sendChannelMessage(
  cfg: ChannelBridgeConfig,
  text: string,
  opts?: { chatId?: string; fetchImpl?: typeof fetch },
): Promise<{ ok: boolean; error?: string }> {
  const f = opts?.fetchImpl ?? fetch;
  const content = String(text || "").trim();
  if (!content) return { ok: false, error: "消息为空" };

  try {
    if (cfg.kind === "telegram") {
      if (!cfg.botToken) return { ok: false, error: "未配置 Telegram Bot Token" };
      const chatId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (!chatId) return { ok: false, error: "缺少目标 chat_id（请先给机器人发条消息或在白名单填入你的 chat_id）" };
      // Telegram 单条上限 4096 字符，自动分段
      const chunks: string[] = [];
      for (let i = 0; i < content.length; i += 3900) chunks.push(content.slice(i, i + 3900));
      for (const part of chunks) {
        const res = await f(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text: part }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) return { ok: false, error: `Telegram ${res.status}: ${(await res.text()).slice(0, 180)}` };
      }
      return { ok: true };
    }

    if (!cfg.webhookUrl) return { ok: false, error: "未配置 Webhook 地址" };

    if (cfg.kind === "feishu") {
      const body: Record<string, unknown> = { msg_type: "text", content: { text: content } };
      if (cfg.signSecret) {
        const ts = Math.floor(Date.now() / 1000);
        body.timestamp = String(ts);
        body.sign = feishuSign(cfg.signSecret, ts);
      }
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `飞书 ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    if (cfg.kind === "wecom") {
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ msgtype: "markdown", markdown: { content: content.slice(0, 4000) } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `企业微信 ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    if (cfg.kind === "slack") {
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: content }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `Slack ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    return { ok: false, error: `不支持的渠道类型: ${cfg.kind}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 外部消息渠道双向桥接管理器：
 * - 持久化配置（channel-bridges.json）
 * - Telegram 长轮询直连（无需公网域名），收到手机消息直接唤醒本机 Bot 执行并回推结果
 * - 飞书 / 企业微信 / Slack 出站推送与入站解析
 */
export class ChannelBridgeManager {
  private file: string;
  private items: ChannelBridgeConfig[] = [];
  private loops = new Map<string, AbortController>();
  private offsets = new Map<string, number>();
  private cipher: KeyCipher | null = null;
  /** 解不开的密文原样保留，避免一次写盘就把 token 弄丢 */
  private lockedFields = new Map<string, string>();

  constructor(homeDir: string, private onMessage?: ChannelReplyHandler, cipher?: KeyCipher | null) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "channel-bridges.json");
    this.items = existsSync(this.file) ? readJsonSafe<ChannelBridgeConfig[]>(this.file, []) : [];
    if (!Array.isArray(this.items)) this.items = [];
    if (cipher) this.setCipher(cipher);
  }

  /** 绑定加密器：解密已加密字段并把历史明文迁移为密文落盘（0600） */
  setCipher(cipher: KeyCipher): void {
    this.cipher = cipher;
    let migrated = false;
    const decodeField = (id: string, field: "botToken" | "signSecret", raw?: string): string | undefined => {
      if (!raw) return undefined;
      if (isEncryptedField(raw)) {
        try {
          return cipher.decrypt(raw);
        } catch {
          this.lockedFields.set(`${id}:${field}`, raw);
          return undefined;
        }
      }
      migrated = true;
      return raw;
    };
    for (const c of this.items) {
      c.botToken = decodeField(c.id, "botToken", c.botToken);
      c.signSecret = decodeField(c.id, "signSecret", c.signSecret);
    }
    if (migrated) this.persist();
  }

  private persist(): void {
    const out = this.items.map((c) => {
      const copy: ChannelBridgeConfig = { ...c };
      for (const field of ["botToken", "signSecret"] as const) {
        const val = copy[field];
        const lockedKey = `${c.id}:${field}`;
        if (val) {
          this.lockedFields.delete(lockedKey);
          copy[field] = this.cipher ? this.cipher.encrypt(val) : val;
        } else if (this.lockedFields.has(lockedKey)) {
          copy[field] = this.lockedFields.get(lockedKey);
        }
      }
      return copy;
    });
    writeJsonAtomic(this.file, out, { mode: 0o600 });
  }

  private toPublic(c: ChannelBridgeConfig): ChannelBridgePublic {
    const { botToken, signSecret, ...rest } = c;
    return {
      ...rest,
      hasToken: !!botToken,
      hasSignSecret: !!signSecret,
      running: this.loops.has(c.id),
      supportsInbound: c.kind === "telegram",
    };
  }

  list(): ChannelBridgePublic[] {
    return this.items.map((c) => this.toPublic(c));
  }

  getRaw(id: string): ChannelBridgeConfig | undefined {
    return this.items.find((c) => c.id === id);
  }

  upsert(input: Partial<ChannelBridgeConfig> & { kind: ChannelKind; name: string; botId: string }): ChannelBridgePublic {
    const existing = input.id ? this.items.find((c) => c.id === input.id) : undefined;
    const allowed = Array.isArray(input.allowedChatIds)
      ? input.allowedChatIds.map((x) => String(x).trim()).filter(Boolean)
      : existing?.allowedChatIds;
    if (existing) {
      existing.name = input.name.trim() || existing.name;
      existing.botId = input.botId || existing.botId;
      existing.enabled = input.enabled ?? existing.enabled;
      if (input.botToken && input.botToken !== "__keep__") existing.botToken = input.botToken.trim();
      if (input.webhookUrl !== undefined) existing.webhookUrl = input.webhookUrl.trim() || undefined;
      if (input.signSecret && input.signSecret !== "__keep__") existing.signSecret = input.signSecret.trim();
      existing.allowedChatIds = allowed;
      this.persist();
      this.syncLoop(existing);
      return this.toPublic(existing);
    }
    const created: ChannelBridgeConfig = {
      id: `ch_${randomUUID().slice(0, 8)}`,
      kind: input.kind,
      name: input.name.trim() || input.kind,
      botId: input.botId,
      enabled: input.enabled ?? true,
      botToken: input.botToken?.trim() || undefined,
      allowedChatIds: allowed,
      webhookUrl: input.webhookUrl?.trim() || undefined,
      signSecret: input.signSecret?.trim() || undefined,
      createdAt: Date.now(),
    };
    this.items.push(created);
    this.persist();
    this.syncLoop(created);
    return this.toPublic(created);
  }

  setEnabled(id: string, enabled: boolean): ChannelBridgePublic | null {
    const c = this.items.find((x) => x.id === id);
    if (!c) return null;
    c.enabled = enabled;
    c.lastError = undefined;
    this.persist();
    this.syncLoop(c);
    return this.toPublic(c);
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    this.stopLoop(id);
    this.items.splice(idx, 1);
    this.persist();
    return true;
  }

  async testSend(id: string, text?: string): Promise<{ ok: boolean; error?: string }> {
    const c = this.items.find((x) => x.id === id);
    if (!c) return { ok: false, error: "找不到该渠道配置" };
    return sendChannelMessage(c, text || `✅ Harness Bot 渠道「${c.name}」连通性测试成功！`);
  }

  startAll(): void {
    for (const c of this.items) this.syncLoop(c);
  }

  stopAll(): void {
    for (const id of [...this.loops.keys()]) this.stopLoop(id);
  }

  private syncLoop(c: ChannelBridgeConfig): void {
    this.stopLoop(c.id);
    if (c.enabled && c.kind === "telegram" && c.botToken && this.onMessage) {
      this.startTelegramLoop(c);
    }
  }

  private stopLoop(id: string): void {
    const ctrl = this.loops.get(id);
    if (ctrl) {
      ctrl.abort();
      this.loops.delete(id);
    }
  }

  private startTelegramLoop(c: ChannelBridgeConfig): void {
    const ctrl = new AbortController();
    this.loops.set(c.id, ctrl);
    const run = async () => {
      while (!ctrl.signal.aborted) {
        try {
          const offset = this.offsets.get(c.id) ?? 0;
          const url = `https://api.telegram.org/bot${c.botToken}/getUpdates?timeout=25&allowed_updates=%5B%22message%22%5D${offset ? `&offset=${offset}` : ""}`;
          const res = await fetch(url, { signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(35_000)]) });
          if (!res.ok) {
            c.lastError = `HTTP ${res.status}`;
            this.persist();
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          const json = (await res.json()) as { ok?: boolean; result?: Array<{ update_id: number }> };
          if (c.lastError) { c.lastError = undefined; this.persist(); }
          for (const upd of json.result ?? []) {
            this.offsets.set(c.id, upd.update_id + 1);
            const ev = parseChannelInbound("telegram", upd);
            if (!ev || !ev.chatId) continue;
            if (c.allowedChatIds?.length && !c.allowedChatIds.includes(ev.chatId)) continue;
            c.lastMessageAt = Date.now();
            this.persist();
            if (this.onMessage) {
              const sid = `chan-tg-${c.id}-${ev.chatId}`;
              try {
                const reply = await this.onMessage({
                  channelId: c.id,
                  kind: "telegram",
                  botId: c.botId,
                  sessionId: sid,
                  chatId: ev.chatId,
                  senderName: ev.senderName,
                  text: ev.text,
                });
                if (reply.trim()) await sendChannelMessage(c, reply, { chatId: ev.chatId });
              } catch (err) {
                await sendChannelMessage(c, `❌ 执行失败：${err instanceof Error ? err.message : String(err)}`, { chatId: ev.chatId });
              }
            }
          }
        } catch (e) {
          if (ctrl.signal.aborted) break;
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    };
    void run();
  }
}
