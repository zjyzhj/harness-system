import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";
import type { KeyCipher } from "./store";

const isEncryptedField = (v: string | undefined): v is string => !!v && /^(enc|b64):/.test(v);

export type ChannelKind =
  | "telegram"
  | "feishu"
  | "dingtalk"
  | "wecom"
  | "slack"
  | "discord"
  | "email";

export type ChannelMode = "bidirectional" | "outbound";

export interface ChannelBridgeConfig {
  id: string;
  kind: ChannelKind;
  name: string;
  botId: string;
  enabled: boolean;
  /** Telegram / Discord / Slack Bot Token（落盘自动加密，UI 脱敏） */
  botToken?: string;
  /** Slack Socket Mode App-Level Token (xapp-...) */
  appToken?: string;
  /** 飞书 / 钉钉 OpenAPI App ID / Client ID */
  appId?: string;
  /** 飞书 / 钉钉 OpenAPI App Secret / Client Secret（落盘加密） */
  appSecret?: string;
  /** 允许遥控的 chat_id / channel_id 白名单（留空表示不限制） */
  allowedChatIds?: string[];
  /** 飞书 / 钉钉 / 企微 / Slack / Discord / 邮件中继 出站 Webhook URL */
  webhookUrl?: string;
  /** 飞书 / 钉钉自定义机器人加签密钥（落盘加密） */
  signSecret?: string;
  /** Email 收件地址（kind === "email" 时使用） */
  targetEmail?: string;
  createdAt: number;
  lastMessageAt?: number;
  lastError?: string;
}

export interface ChannelBridgePublic
  extends Omit<ChannelBridgeConfig, "botToken" | "signSecret" | "appToken" | "appSecret"> {
  hasToken: boolean;
  hasSignSecret: boolean;
  hasAppToken: boolean;
  hasAppSecret: boolean;
  running: boolean;
  /** true = 具备真正双向收发能力（长轮询 / Socket Mode / Gateway WS / OpenAPI 双向） */
  supportsInbound: boolean;
  transportLabel: string;
}

export interface ChannelInboundEvent {
  kind: ChannelKind;
  chatId: string;
  senderName?: string;
  text: string;
  challenge?: string;
  messageId?: string;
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

const SECRET_FIELDS = ["botToken", "signSecret", "appToken", "appSecret"] as const;
type SecretField = (typeof SECRET_FIELDS)[number];

/** 解析各渠道入站 JSON 负载（支持飞书、钉钉、Slack、Discord、企微、Telegram） */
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
        messageId: msg.message_id ? String(msg.message_id) : undefined,
        senderName: String(payload.event?.sender?.sender_id?.open_id || "飞书用户"),
        text,
      };
    }
    return null;
  }

  if (kind === "dingtalk") {
    const rawText = payload.text?.content ?? payload.content?.text ?? payload.text;
    if (typeof rawText === "string" && rawText.trim()) {
      return {
        kind,
        chatId: String(payload.conversationId || payload.senderStaffId || "dingtalk"),
        senderName: String(payload.senderNick || "钉钉用户"),
        text: rawText.trim(),
      };
    }
    return null;
  }

  if (kind === "wecom") {
    const rawText = payload.text?.content ?? payload.Content ?? payload.text;
    if (typeof rawText === "string" && rawText.trim()) {
      return {
        kind,
        chatId: String(payload.chatid || payload.FromUserName || "wecom"),
        senderName: String(payload.senderName || payload.FromUserName || "企微用户"),
        text: rawText.trim(),
      };
    }
    return null;
  }

  if (kind === "slack") {
    if (payload.type === "url_verification" && payload.challenge) {
      return { kind, chatId: "", text: "", challenge: String(payload.challenge) };
    }
    const ev = payload.event ?? payload.payload?.event;
    if (
      ev &&
      (ev.type === "message" || ev.type === "app_mention") &&
      !ev.bot_id &&
      !ev.subtype &&
      typeof ev.text === "string" &&
      ev.text.trim()
    ) {
      return {
        kind,
        chatId: String(ev.channel || "slack"),
        senderName: String(ev.user || "Slack 用户"),
        text: ev.text.replace(/<@[A-Z0-9]+>\s*/g, "").trim(),
      };
    }
    return null;
  }

  if (kind === "discord") {
    const d = payload.d ?? payload;
    if (d && !d.author?.bot && typeof d.content === "string" && d.content.trim()) {
      return {
        kind,
        chatId: String(d.channel_id || "discord"),
        senderName: String(d.author?.global_name || d.author?.username || "Discord 用户"),
        text: d.content.replace(/<@!?\d+>\s*/g, "").trim(),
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
      senderName:
        [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") ||
        msg.from?.username ||
        "Telegram 用户",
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

/** 计算钉钉自定义机器人加签（timestampMs + "\n" + secret 的 HMAC-SHA256 Base64 + encodeURIComponent） */
export function dingtalkSign(secret: string, timestampMs: number): string {
  const stringToSign = `${timestampMs}\n${secret}`;
  const raw = createHmac("sha256", secret).update(stringToSign).digest("base64");
  return encodeURIComponent(raw);
}

/** 获取飞书 OpenAPI tenant_access_token（用于双向消息回复） */
async function getFeishuTenantToken(
  appId: string,
  appSecret: string,
  f: typeof fetch,
): Promise<string> {
  const res = await f("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json()) as { code?: number; tenant_access_token?: string; msg?: string };
  if (!res.ok || !json.tenant_access_token) {
    throw new Error(`获取飞书 Token 失败：${json.msg || `HTTP ${res.status}`}`);
  }
  return json.tenant_access_token;
}

/** 判断某渠道配置当前是否具备双向能力 */
export function channelSupportsInbound(cfg: ChannelBridgeConfig): boolean {
  if (cfg.kind === "telegram") return !!cfg.botToken;
  if (cfg.kind === "slack") return !!(cfg.appToken && cfg.botToken);
  if (cfg.kind === "discord") return !!cfg.botToken;
  if (cfg.kind === "feishu") return !!(cfg.appId && cfg.appSecret);
  if (cfg.kind === "dingtalk") return !!(cfg.appId && cfg.appSecret);
  return false;
}

export function channelTransportLabel(cfg: ChannelBridgeConfig): string {
  if (cfg.kind === "telegram") return "长轮询双向 · 零公网域名";
  if (cfg.kind === "slack") {
    return cfg.appToken && cfg.botToken ? "Socket Mode 双向 · 零公网域名" : "出站 Webhook 推送";
  }
  if (cfg.kind === "discord") {
    return cfg.botToken ? "Gateway WS 双向 · 零公网域名" : "出站 Webhook 推送";
  }
  if (cfg.kind === "feishu") {
    return cfg.appId && cfg.appSecret ? "OpenAPI 双向 + 签名推送" : "自定义机器人 Webhook";
  }
  if (cfg.kind === "dingtalk") {
    return cfg.appId && cfg.appSecret ? "开放平台双向 + 加签推送" : "加签 Webhook 推送";
  }
  if (cfg.kind === "wecom") return "企微 Markdown 推送 / 回调";
  if (cfg.kind === "email") return "邮件简报 / Resend API";
  return "Webhook";
}

/** 向外部渠道发送文本消息（全 7 渠道统一出站） */
export async function sendChannelMessage(
  cfg: ChannelBridgeConfig,
  text: string,
  opts?: { chatId?: string; fetchImpl?: typeof fetch; subject?: string },
): Promise<{ ok: boolean; error?: string }> {
  const f = opts?.fetchImpl ?? fetch;
  const content = String(text || "").trim();
  if (!content) return { ok: false, error: "消息为空" };

  try {
    if (cfg.kind === "telegram") {
      if (!cfg.botToken) return { ok: false, error: "未配置 Telegram Bot Token" };
      const chatId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (!chatId) return { ok: false, error: "缺少目标 chat_id（请先给机器人发条消息或在白名单填入你的 chat_id）" };
      for (let i = 0; i < content.length; i += 3900) {
        const res = await f(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text: content.slice(i, i + 3900) }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) return { ok: false, error: `Telegram ${res.status}: ${(await res.text()).slice(0, 180)}` };
      }
      return { ok: true };
    }

    if (cfg.kind === "discord") {
      const channelId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (cfg.botToken && channelId) {
        for (let i = 0; i < content.length; i += 1900) {
          const res = await f(`https://discord.com/api/v10/channels/${channelId}/messages`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bot ${cfg.botToken}`,
            },
            body: JSON.stringify({ content: content.slice(i, i + 1900) }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!res.ok) return { ok: false, error: `Discord API ${res.status}: ${(await res.text()).slice(0, 180)}` };
        }
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "请配置 Discord Webhook URL 或 Bot Token + 频道 ID" };
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: content.slice(0, 1950) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `Discord Webhook ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    if (cfg.kind === "slack") {
      const channelId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (cfg.botToken && channelId) {
        const res = await f("https://slack.com/api/chat.postMessage", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.botToken}`,
          },
          body: JSON.stringify({ channel: channelId, text: content.slice(0, 3900) }),
          signal: AbortSignal.timeout(15_000),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !json.ok) return { ok: false, error: `Slack API: ${json.error || res.status}` };
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "请配置 Slack Webhook URL 或 Bot Token + 频道 ID" };
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: content }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `Slack ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    if (cfg.kind === "feishu") {
      // 若配置了 OpenAPI App 且给出了 chatId，走飞书 OpenAPI 双向消息接口
      const targetChatId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (cfg.appId && cfg.appSecret && targetChatId) {
        const token = await getFeishuTenantToken(cfg.appId, cfg.appSecret, f);
        const res = await f("https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            receive_id: targetChatId,
            msg_type: "text",
            content: JSON.stringify({ text: content.slice(0, 4000) }),
          }),
          signal: AbortSignal.timeout(15_000),
        });
        const json = (await res.json()) as { code?: number; msg?: string };
        if (!res.ok || (json.code !== undefined && json.code !== 0)) {
          return { ok: false, error: `飞书 OpenAPI: ${json.msg || res.status}` };
        }
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "请配置飞书 Webhook 地址，或 App ID/Secret + 目标 chat_id" };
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

    if (cfg.kind === "dingtalk") {
      if (!cfg.webhookUrl) return { ok: false, error: "未配置钉钉自定义机器人 Webhook 地址" };
      let targetUrl = cfg.webhookUrl;
      if (cfg.signSecret) {
        const ts = Date.now();
        const sign = dingtalkSign(cfg.signSecret, ts);
        const sep = targetUrl.includes("?") ? "&" : "?";
        targetUrl = `${targetUrl}${sep}timestamp=${ts}&sign=${sign}`;
      }
      const res = await f(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { title: "Harness OS 通知", text: content.slice(0, 4000) },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const textBody = await res.text();
      if (!res.ok) return { ok: false, error: `钉钉 ${res.status}: ${textBody.slice(0, 180)}` };
      try {
        const parsed = JSON.parse(textBody) as { errcode?: number; errmsg?: string };
        if (parsed.errcode && parsed.errcode !== 0) return { ok: false, error: `钉钉错误 ${parsed.errcode}: ${parsed.errmsg}` };
      } catch { /* ignore */ }
      return { ok: true };
    }

    if (cfg.kind === "wecom") {
      if (!cfg.webhookUrl) return { ok: false, error: "未配置企业微信 Webhook 地址" };
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ msgtype: "markdown", markdown: { content: content.slice(0, 4000) } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `企业微信 ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    if (cfg.kind === "email") {
      if (cfg.botToken && cfg.targetEmail && (!cfg.webhookUrl || cfg.webhookUrl.includes("resend.com"))) {
        const res = await f(cfg.webhookUrl || "https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.botToken}`,
          },
          body: JSON.stringify({
            from: "Harness OS <onboarding@resend.dev>",
            to: [cfg.targetEmail],
            subject: opts?.subject || `Harness OS 团队简报 · ${cfg.name}`,
            text: content,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) return { ok: false, error: `Resend API ${res.status}: ${(await res.text()).slice(0, 180)}` };
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "请配置邮件中继 Webhook URL，或填写 Resend API Key + 收件邮箱" };
      const res = await f(cfg.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: cfg.targetEmail || "",
          subject: opts?.subject || `Harness OS 通知 · ${cfg.name}`,
          text: content,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return { ok: false, error: `邮件中继 ${res.status}: ${(await res.text()).slice(0, 180)}` };
      return { ok: true };
    }

    return { ok: false, error: `不支持的渠道类型: ${cfg.kind}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 7 渠道外部消息双向桥接管理器：
 * - Telegram 长轮询直连（零公网域名双向）
 * - Slack Socket Mode WebSocket 直连（零公网域名双向）
 * - Discord Bot Gateway WebSocket 直连（零公网域名双向）
 * - 飞书 / 钉钉 / 企业微信 双向入站网关回调 + 签名出站推送
 * - Email 简报（Resend API / 邮件中继）
 */
export class ChannelBridgeManager {
  private file: string;
  private items: ChannelBridgeConfig[] = [];
  private loops = new Map<string, AbortController>();
  private sockets = new Map<string, WebSocket>();
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private offsets = new Map<string, number>();
  private cipher: KeyCipher | null = null;
  private lockedFields = new Map<string, string>();
  private scrubOutbound?: (text: string) => string;

  constructor(homeDir: string, private onMessage?: ChannelReplyHandler, cipher?: KeyCipher | null) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "channel-bridges.json");
    this.items = existsSync(this.file) ? readJsonSafe<ChannelBridgeConfig[]>(this.file, []) : [];
    if (!Array.isArray(this.items)) this.items = [];
    if (cipher) this.setCipher(cipher);
  }

  setOutboundScrubber(fn: (text: string) => string): void {
    this.scrubOutbound = fn;
  }

  private cleanOutbound(text: string): string {
    return this.scrubOutbound ? this.scrubOutbound(text) : text;
  }

  setCipher(cipher: KeyCipher): void {
    this.cipher = cipher;
    let migrated = false;
    const decodeField = (id: string, field: SecretField, raw?: string): string | undefined => {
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
      for (const field of SECRET_FIELDS) {
        c[field] = decodeField(c.id, field, c[field]);
      }
    }
    if (migrated) this.persist();
  }

  private persist(): void {
    const out = this.items.map((c) => {
      const copy: ChannelBridgeConfig = { ...c };
      for (const field of SECRET_FIELDS) {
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
    const { botToken, signSecret, appToken, appSecret, ...rest } = c;
    return {
      ...rest,
      hasToken: !!botToken,
      hasSignSecret: !!signSecret,
      hasAppToken: !!appToken,
      hasAppSecret: !!appSecret,
      running: this.loops.has(c.id) || this.sockets.has(c.id),
      supportsInbound: channelSupportsInbound(c),
      transportLabel: channelTransportLabel(c),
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
      if (input.appToken && input.appToken !== "__keep__") existing.appToken = input.appToken.trim();
      if (input.appId !== undefined) existing.appId = input.appId.trim() || undefined;
      if (input.appSecret && input.appSecret !== "__keep__") existing.appSecret = input.appSecret.trim();
      if (input.webhookUrl !== undefined) existing.webhookUrl = input.webhookUrl.trim() || undefined;
      if (input.signSecret && input.signSecret !== "__keep__") existing.signSecret = input.signSecret.trim();
      if (input.targetEmail !== undefined) existing.targetEmail = input.targetEmail.trim() || undefined;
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
      appToken: input.appToken?.trim() || undefined,
      appId: input.appId?.trim() || undefined,
      appSecret: input.appSecret?.trim() || undefined,
      allowedChatIds: allowed,
      webhookUrl: input.webhookUrl?.trim() || undefined,
      signSecret: input.signSecret?.trim() || undefined,
      targetEmail: input.targetEmail?.trim() || undefined,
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
    return sendChannelMessage(c, this.cleanOutbound(text || `✅ Harness OS 渠道「${c.name}」连通性测试成功！`));
  }

  /** 供本地 HTTP Gateway 投递飞书/钉钉/企微/Slack 入站回调 */
  async handleGatewayInbound(
    channelId: string,
    payload: unknown,
  ): Promise<{ ok: boolean; challenge?: string; accepted?: boolean; error?: string }> {
    const c = this.items.find((x) => x.id === channelId && x.enabled);
    if (!c) return { ok: false, error: "渠道不存在或未启用" };
    const ev = parseChannelInbound(c.kind, payload);
    if (!ev) return { ok: true, accepted: false };
    if (ev.challenge) return { ok: true, challenge: ev.challenge };
    if (c.allowedChatIds?.length && !c.allowedChatIds.includes(ev.chatId)) {
      return { ok: true, accepted: false };
    }
    void this.dispatchInboundEvent(c, ev);
    return { ok: true, accepted: true };
  }

  startAll(): void {
    for (const c of this.items) this.syncLoop(c);
  }

  stopAll(): void {
    for (const id of new Set([...this.loops.keys(), ...this.sockets.keys(), ...this.timers.keys()])) {
      this.stopLoop(id);
    }
  }

  private syncLoop(c: ChannelBridgeConfig): void {
    this.stopLoop(c.id);
    if (!c.enabled || !this.onMessage) return;
    if (c.kind === "telegram" && c.botToken) {
      this.startTelegramLoop(c);
    } else if (c.kind === "slack" && c.appToken && c.botToken) {
      this.startSlackSocketMode(c);
    } else if (c.kind === "discord" && c.botToken) {
      this.startDiscordGateway(c);
    }
  }

  private stopLoop(id: string): void {
    const ctrl = this.loops.get(id);
    if (ctrl) {
      ctrl.abort();
      this.loops.delete(id);
    }
    const ws = this.sockets.get(id);
    if (ws) {
      try { ws.close(); } catch { /* ignore */ }
      this.sockets.delete(id);
    }
    const timer = this.timers.get(id);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(id);
    }
  }

  private async dispatchInboundEvent(c: ChannelBridgeConfig, ev: ChannelInboundEvent): Promise<void> {
    if (!this.onMessage || !ev.text.trim()) return;
    c.lastMessageAt = Date.now();
    this.persist();
    const sid = `chan-${c.kind}-${c.id}-${ev.chatId}`;
    try {
      const reply = await this.onMessage({
        channelId: c.id,
        kind: c.kind,
        botId: c.botId,
        sessionId: sid,
        chatId: ev.chatId,
        senderName: ev.senderName,
        text: ev.text,
      });
      if (reply.trim()) {
        await sendChannelMessage(c, this.cleanOutbound(reply), { chatId: ev.chatId });
      }
    } catch (err) {
      await sendChannelMessage(
        c,
        this.cleanOutbound(`❌ 执行失败：${err instanceof Error ? err.message : String(err)}`),
        { chatId: ev.chatId },
      );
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
            await this.dispatchInboundEvent(c, ev);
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

  /** Slack Socket Mode 双向长连接（无需公网域名） */
  private startSlackSocketMode(c: ChannelBridgeConfig): void {
    const ctrl = new AbortController();
    this.loops.set(c.id, ctrl);
    const connect = async () => {
      if (ctrl.signal.aborted) return;
      try {
        const res = await fetch("https://slack.com/api/apps.connections.open", {
          method: "POST",
          headers: { Authorization: `Bearer ${c.appToken}` },
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
        });
        const json = (await res.json()) as { ok?: boolean; url?: string; error?: string };
        if (!res.ok || !json.ok || !json.url) {
          c.lastError = `Slack Socket: ${json.error || res.status}`;
          this.persist();
          setTimeout(() => void connect(), 10_000);
          return;
        }
        if (c.lastError) { c.lastError = undefined; this.persist(); }
        const ws = new WebSocket(json.url);
        this.sockets.set(c.id, ws);
        ws.onmessage = (msg) => {
          try {
            const data = JSON.parse(String(msg.data));
            if (data.envelope_id) {
              ws.send(JSON.stringify({ envelope_id: data.envelope_id }));
            }
            if (data.type === "events_api") {
              const ev = parseChannelInbound("slack", data);
              if (ev && (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId))) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore malformed frame */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          if (!ctrl.signal.aborted) setTimeout(() => void connect(), 6000);
        };
        ws.onerror = () => {
          c.lastError = "Slack WebSocket 连接波动，自动重连中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          setTimeout(() => void connect(), 10_000);
        }
      }
    };
    void connect();
  }

  /** Discord Gateway v10 双向 WebSocket（无需公网域名） */
  private startDiscordGateway(c: ChannelBridgeConfig): void {
    const ctrl = new AbortController();
    this.loops.set(c.id, ctrl);
    let lastSeq: number | null = null;
    const connect = () => {
      if (ctrl.signal.aborted) return;
      try {
        const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
        this.sockets.set(c.id, ws);
        ws.onmessage = (msg) => {
          try {
            const frame = JSON.parse(String(msg.data));
            if (typeof frame.s === "number") lastSeq = frame.s;
            if (frame.op === 10 && frame.d?.heartbeat_interval) {
              const prevTimer = this.timers.get(c.id);
              if (prevTimer) clearInterval(prevTimer);
              const timer = setInterval(() => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ op: 1, d: lastSeq }));
                }
              }, Math.max(15_000, Number(frame.d.heartbeat_interval)));
              this.timers.set(c.id, timer);
              // Identify with GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
              ws.send(
                JSON.stringify({
                  op: 2,
                  d: {
                    token: c.botToken,
                    intents: 1 | 512 | 4096 | 32768,
                    properties: { os: process.platform, browser: "harness-os", device: "harness-os" },
                  },
                }),
              );
              if (c.lastError) { c.lastError = undefined; this.persist(); }
            } else if (frame.t === "MESSAGE_CREATE") {
              const ev = parseChannelInbound("discord", frame);
              if (ev && (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId))) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          const t = this.timers.get(c.id);
          if (t) { clearInterval(t); this.timers.delete(c.id); }
          if (!ctrl.signal.aborted) setTimeout(() => connect(), 8000);
        };
        ws.onerror = () => {
          c.lastError = "Discord Gateway 连接异常，自动重试中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          setTimeout(() => connect(), 10_000);
        }
      }
    };
    connect();
  }
}
