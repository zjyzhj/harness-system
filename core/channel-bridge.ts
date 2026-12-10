import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";
import type { KeyCipher } from "./store";

function safeTokenEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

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
  lastChatId?: string;
  lastError?: string;
  /** 是否将待拍板高危审批推送到此渠道以支持手机远程「允许/拒绝」（默认开启） */
  remoteApproval?: boolean;
  /** 群聊防误触：true 时仅消息中包含 @ 才触发 Bot 响应（避免群聊闲聊消耗 Token） */
  requireMention?: boolean;
  /** Telegram getUpdates 持久化游标，防止进程重启后重复消费旧消息 */
  telegramOffset?: number;
}

export interface ChannelActivityEvent {
  id: string;
  channelId: string;
  channelName: string;
  kind: "inbound" | "outbound" | "approval" | "command" | "blocked" | "error" | "system";
  summary: string;
  at: number;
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
  inboundCount?: number;
  outboundCount?: number;
  reconnectAttempts?: number;
  lastConnectedAt?: number;
}

export interface ChannelInboundEvent {
  kind: ChannelKind;
  chatId: string;
  senderName?: string;
  text: string;
  challenge?: string;
  messageId?: string;
  /** 钉钉 Stream / 机器人回调自带的临时回复 Webhook */
  sessionWebhook?: string;
}

export interface ChannelPairingState {
  active: boolean;
  expiresAt?: number;
  captured?: { chatId: string; senderName?: string; text?: string; at: number };
}

export type RemoteConsentHandler = (
  decision: "allow" | "deny",
  shortId?: string,
) => Promise<{ ok: boolean; message: string }> | { ok: boolean; message: string };

/** 解析手机端远程审批指令（如「允许」「拒绝」「允许 a1b2」「allow」「deny」） */
export function parseRemoteApprovalCommand(text: string): { decision: "allow" | "deny"; shortId?: string } | null {
  const s = String(text || "").trim();
  if (!s || s.length > 48) return null;
  const allowM = s.match(/^(?:允许|同意|通过|放行|批准|allow|approve|yes|ok)(?:\s+#?([a-z0-9_-]{3,24}))?$/i);
  if (allowM) return { decision: "allow", shortId: allowM[1] || undefined };
  const denyM = s.match(/^(?:拒绝|禁止|驳回|否决|取消授权|deny|reject|no)(?:\s+#?([a-z0-9_-]{3,24}))?$/i);
  if (denyM) return { decision: "deny", shortId: denyM[1] || undefined };
  return null;
}

/**
 * 飞书长连接 WS 极简 Protobuf 帧编解码（pbbp2.Frame，零外部依赖）：
 * field 1: SeqID (uint64) | 2: LogID (uint64) | 3: service (int32) | 4: method (int32, 0=control, 1=data)
 * field 5: headers (repeated message { 1: key, 2: value }) | 6: payload_encoding | 7: payload_type | 8: payload (bytes)
 */
export interface FeishuWsFrame {
  seqId: number;
  logId: number;
  /** 飞书 uint64 精确值（超过 2^53-1 时避免 JS number 丢精度） */
  seqId64?: bigint;
  logId64?: bigint;
  service: number;
  method: number;
  headers: Array<{ key: string; value: string }>;
  payloadEncoding?: string;
  payloadType?: string;
  payload?: Uint8Array;
}

function readVarint64(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  let i = pos;
  while (i < buf.length && shift < 70n) {
    const b = buf[i++]!;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7n;
  }
  return [result, i];
}

function writeVarint64(out: number[], value: number | bigint): void {
  let v = typeof value === "bigint" ? (value < 0n ? 0n : value) : BigInt(Math.max(0, Math.floor(value)));
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v & 0x7fn));
}

function writeBytesField(out: number[], fieldNum: number, bytes: Uint8Array): void {
  writeVarint64(out, (fieldNum << 3) | 2);
  writeVarint64(out, bytes.length);
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i]!);
}

export function decodePbbp2Frame(buf: Uint8Array): FeishuWsFrame {
  const frame: FeishuWsFrame = { seqId: 0, logId: 0, service: 0, method: 0, headers: [] };
  const dec = new TextDecoder();
  let i = 0;
  while (i < buf.length) {
    const [tag64, nextPos] = readVarint64(buf, i);
    i = nextPos;
    const tag = Number(tag64);
    const field = tag >> 3;
    const wire = tag & 0x7;
    if (wire === 0) {
      const [val64, p2] = readVarint64(buf, i);
      i = p2;
      if (field === 1) {
        frame.seqId64 = val64;
        frame.seqId = Number(val64);
      } else if (field === 2) {
        frame.logId64 = val64;
        frame.logId = Number(val64);
      } else if (field === 3) frame.service = Number(val64);
      else if (field === 4) frame.method = Number(val64);
    } else if (wire === 2) {
      const [len64, p2] = readVarint64(buf, i);
      const len = Number(len64);
      const slice = buf.subarray(p2, p2 + len);
      i = p2 + len;
      if (field === 5) {
        let hi = 0;
        let key = "";
        let value = "";
        while (hi < slice.length) {
          const [htag64, hp] = readVarint64(slice, hi);
          hi = hp;
          const htag = Number(htag64);
          const hf = htag >> 3;
          const hw = htag & 0x7;
          if (hw === 2) {
            const [hlen64, hp2] = readVarint64(slice, hi);
            const hlen = Number(hlen64);
            const s = dec.decode(slice.subarray(hp2, hp2 + hlen));
            hi = hp2 + hlen;
            if (hf === 1) key = s;
            else if (hf === 2) value = s;
          } else if (hw === 0) {
            const [, hp2] = readVarint64(slice, hi);
            hi = hp2;
          } else {
            break;
          }
        }
        frame.headers.push({ key, value });
      } else if (field === 6) frame.payloadEncoding = dec.decode(slice);
      else if (field === 7) frame.payloadType = dec.decode(slice);
      else if (field === 8) frame.payload = slice;
    } else if (wire === 1) {
      i += 8;
    } else if (wire === 5) {
      i += 4;
    } else {
      break;
    }
  }
  return frame;
}

export function encodePbbp2Frame(
  frame: Omit<FeishuWsFrame, "seqId" | "logId"> & {
    seqId?: number | bigint;
    logId?: number | bigint;
  },
): Uint8Array {
  const out: number[] = [];
  const enc = new TextEncoder();
  const seqVal = frame.seqId64 ?? frame.seqId ?? 0;
  const logVal = frame.logId64 ?? frame.logId ?? 0;
  if (seqVal) { writeVarint64(out, (1 << 3) | 0); writeVarint64(out, seqVal); }
  if (logVal) { writeVarint64(out, (2 << 3) | 0); writeVarint64(out, logVal); }
  if (frame.service) { writeVarint64(out, (3 << 3) | 0); writeVarint64(out, frame.service); }
  if (frame.method) { writeVarint64(out, (4 << 3) | 0); writeVarint64(out, frame.method); }
  for (const h of frame.headers) {
    const hbuf: number[] = [];
    if (h.key) writeBytesField(hbuf, 1, enc.encode(h.key));
    if (h.value) writeBytesField(hbuf, 2, enc.encode(h.value));
    writeBytesField(out, 5, new Uint8Array(hbuf));
  }
  if (frame.payloadEncoding) writeBytesField(out, 6, enc.encode(frame.payloadEncoding));
  if (frame.payloadType) writeBytesField(out, 7, enc.encode(frame.payloadType));
  if (frame.payload && frame.payload.length > 0) writeBytesField(out, 8, frame.payload);
  return new Uint8Array(out);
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
        messageId: payload.msgId ? String(payload.msgId) : undefined,
        senderName: String(payload.senderNick || "钉钉用户"),
        text: rawText.trim(),
        sessionWebhook: typeof payload.sessionWebhook === "string" ? payload.sessionWebhook : undefined,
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
        messageId: payload.MsgId || payload.msgid ? String(payload.MsgId || payload.msgid) : undefined,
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
        messageId: ev.client_msg_id || ev.ts ? String(ev.client_msg_id || ev.ts) : undefined,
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
        messageId: d.id ? String(d.id) : undefined,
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
      messageId: payload.update_id != null ? `tg-${payload.update_id}` : msg.message_id != null ? `tgm-${msg.message_id}` : undefined,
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
    return cfg.appId && cfg.appSecret ? "飞书长连接 WS 双向 · 零公网域名" : "自定义机器人 Webhook";
  }
  if (cfg.kind === "dingtalk") {
    return cfg.appId && cfg.appSecret ? "钉钉 Stream WS 双向 · 零公网域名" : "加签 Webhook 推送";
  }
  if (cfg.kind === "wecom") return "企微 Markdown 推送 / 回调";
  if (cfg.kind === "email") return "邮件简报 / Resend API";
  return "Webhook";
}

/** 按自然段落智能切分超长消息，避免硬切破坏 Markdown 代码块或半句话 */
export function splitChannelChunks(text: string, maxLen: number): string[] {
  const s = String(text || "").trim();
  if (!s) return [];
  if (s.length <= maxLen) return [s];
  const chunks: string[] = [];
  let rest = s;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf("\n\n", maxLen);
    if (cut < maxLen * 0.45) cut = rest.lastIndexOf("\n", maxLen);
    if (cut < maxLen * 0.45) cut = maxLen;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** 凭证保存前一键在线验真（不落盘、不启长连，直接调官方轻接口验证并回显机器人真名） */
export async function verifyChannelCredentials(
  input: Partial<ChannelBridgeConfig> & { kind: ChannelKind },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; botLabel?: string; detail: string }> {
  try {
    if (input.kind === "telegram") {
      if (!input.botToken?.trim()) return { ok: false, detail: "请先填写 Telegram Bot Token" };
      const r = await fetchImpl(`https://api.telegram.org/bot${input.botToken.trim()}/getMe`, {
        signal: AbortSignal.timeout(10_000),
      });
      const j = (await r.json()) as { ok?: boolean; result?: { username?: string; first_name?: string }; description?: string };
      if (!r.ok || !j.ok) return { ok: false, detail: `Telegram 校验失败：${j.description || `HTTP ${r.status}`}` };
      const label = j.result?.username ? `@${j.result.username}` : j.result?.first_name || "Telegram Bot";
      return { ok: true, botLabel: label, detail: `凭证有效！已识别机器人 ${label}` };
    }
    if (input.kind === "feishu") {
      if (input.appId?.trim() && input.appSecret?.trim()) {
        const r = await fetchImpl("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ app_id: input.appId.trim(), app_secret: input.appSecret.trim() }),
          signal: AbortSignal.timeout(10_000),
        });
        const j = (await r.json()) as { code?: number; msg?: string };
        if (!r.ok || j.code !== 0) return { ok: false, detail: `飞书凭证校验失败：${j.msg || `HTTP ${r.status}`}` };
        return { ok: true, botLabel: input.appId.trim(), detail: "飞书 App ID / Secret 校验通过（支持零域名长连接双向遥控）" };
      }
      if (input.webhookUrl?.trim()) {
        new URL(input.webhookUrl.trim());
        return { ok: true, detail: "飞书群机器人 Webhook 地址格式正确（保存后可点测试推送）" };
      }
      return { ok: false, detail: "请填写飞书 App ID + App Secret（双向）或 Webhook URL（单向推送）" };
    }
    if (input.kind === "dingtalk") {
      if (input.appId?.trim() && input.appSecret?.trim()) {
        const r = await fetchImpl("https://api.dingtalk.com/v1.0/gateway/connections/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: input.appId.trim(),
            clientSecret: input.appSecret.trim(),
            subscriptions: [{ type: "CALLBACK", topic: "/v1.0/im/bot/messages/get" }],
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const j = (await r.json()) as { endpoint?: string; message?: string };
        if (!r.ok || !j.endpoint) return { ok: false, detail: `钉钉 Stream 凭证校验失败：${j.message || `HTTP ${r.status}`}` };
        return { ok: true, botLabel: input.appId.trim(), detail: "钉钉 Stream Client ID / Secret 校验通过（支持零域名双向）" };
      }
      if (input.webhookUrl?.trim()) {
        new URL(input.webhookUrl.trim());
        return { ok: true, detail: "钉钉群机器人 Webhook 格式正确" };
      }
      return { ok: false, detail: "请填写钉钉 Client ID + Secret（双向）或 Webhook URL" };
    }
    if (input.kind === "slack") {
      if (input.botToken?.trim()) {
        const r = await fetchImpl("https://slack.com/api/auth.test", {
          method: "POST",
          headers: { Authorization: `Bearer ${input.botToken.trim()}` },
          signal: AbortSignal.timeout(10_000),
        });
        const j = (await r.json()) as { ok?: boolean; team?: string; user?: string; error?: string };
        if (!r.ok || !j.ok) return { ok: false, detail: `Slack Token 校验失败：${j.error || `HTTP ${r.status}`}` };
        return { ok: true, botLabel: j.user || j.team, detail: `Slack 校验通过：${j.team || ""} / @${j.user || "bot"}` };
      }
      if (input.webhookUrl?.trim()) {
        new URL(input.webhookUrl.trim());
        return { ok: true, detail: "Slack Webhook 格式正确" };
      }
      return { ok: false, detail: "请填写 Slack Bot Token（xoxb-...）或 Webhook URL" };
    }
    if (input.kind === "discord") {
      if (input.botToken?.trim()) {
        const r = await fetchImpl("https://discord.com/api/v10/users/@me", {
          headers: { Authorization: `Bot ${input.botToken.trim()}` },
          signal: AbortSignal.timeout(10_000),
        });
        const j = (await r.json()) as { username?: string; message?: string };
        if (!r.ok || !j.username) return { ok: false, detail: `Discord Token 校验失败：${j.message || `HTTP ${r.status}`}` };
        return { ok: true, botLabel: j.username, detail: `Discord 校验通过：已识别机器人 ${j.username}` };
      }
      if (input.webhookUrl?.trim()) {
        new URL(input.webhookUrl.trim());
        return { ok: true, detail: "Discord Webhook 格式正确" };
      }
      return { ok: false, detail: "请填写 Discord Bot Token 或 Webhook URL" };
    }
    if (input.kind === "wecom") {
      if (!input.webhookUrl?.trim()) return { ok: false, detail: "请填写企业微信群机器人 Webhook URL" };
      const u = new URL(input.webhookUrl.trim());
      if (!/^https?:$/.test(u.protocol)) return { ok: false, detail: "Webhook URL 必须以 http/https 开头" };
      return { ok: true, detail: "企业微信 Webhook URL 格式校验通过" };
    }
    if (input.kind === "email") {
      if (!input.targetEmail?.includes("@")) return { ok: false, detail: "请填写有效的收件人邮箱地址" };
      if (!input.botToken?.trim() && !input.webhookUrl?.trim()) {
        return { ok: false, detail: "请填写 Resend API Key 或自定义邮件中继 Webhook" };
      }
      return { ok: true, detail: `Email 配置完整（目标：${input.targetEmail.trim()}）` };
    }
    return { ok: false, detail: `不支持的渠道类型：${input.kind}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** 向外部渠道发送文本消息（全 7 渠道统一出站，自动按平台上限智能段落分片） */
export async function sendChannelMessage(
  cfg: ChannelBridgeConfig,
  text: string,
  opts?: { chatId?: string; fetchImpl?: typeof fetch; subject?: string; sessionWebhook?: string },
): Promise<{ ok: boolean; error?: string }> {
  const f = opts?.fetchImpl ?? fetch;
  const content = String(text || "").trim();
  if (!content) return { ok: false, error: "消息为空" };

  try {
    if (cfg.kind === "telegram") {
      if (!cfg.botToken) return { ok: false, error: "未配置 Telegram Bot Token" };
      const chatId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (!chatId) return { ok: false, error: "缺少目标 chat_id（请先给机器人发条消息或在白名单填入你的 chat_id）" };
      for (const part of splitChannelChunks(content, 3900)) {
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

    if (cfg.kind === "discord") {
      const channelId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (cfg.botToken && channelId) {
        for (const part of splitChannelChunks(content, 1900)) {
          const res = await f(`https://discord.com/api/v10/channels/${channelId}/messages`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bot ${cfg.botToken}`,
            },
            body: JSON.stringify({ content: part }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!res.ok) return { ok: false, error: `Discord API ${res.status}: ${(await res.text()).slice(0, 180)}` };
        }
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "请配置 Discord Webhook URL 或 Bot Token + 频道 ID" };
      for (const part of splitChannelChunks(content, 1950)) {
        const res = await f(cfg.webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: part }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) return { ok: false, error: `Discord Webhook ${res.status}: ${(await res.text()).slice(0, 180)}` };
      }
      return { ok: true };
    }

    if (cfg.kind === "slack") {
      const channelId = opts?.chatId || cfg.allowedChatIds?.[0];
      if (cfg.botToken && channelId) {
        for (const part of splitChannelChunks(content, 3800)) {
          const res = await f("https://slack.com/api/chat.postMessage", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${cfg.botToken}`,
            },
            body: JSON.stringify({ channel: channelId, text: part }),
            signal: AbortSignal.timeout(15_000),
          });
          const json = (await res.json()) as { ok?: boolean; error?: string };
          if (!res.ok || !json.ok) return { ok: false, error: `Slack API: ${json.error || res.status}` };
        }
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
      // 钉钉 Stream 入站消息自带 sessionWebhook，直接回发对应会话无需公网域名
      if (opts?.sessionWebhook) {
        const res = await f(opts.sessionWebhook, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ msgtype: "text", text: { content: content.slice(0, 4000) } }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) return { ok: false, error: `钉钉 Stream 回复 ${res.status}: ${(await res.text()).slice(0, 180)}` };
        return { ok: true };
      }
      if (!cfg.webhookUrl) return { ok: false, error: "未配置钉钉自定义机器人 Webhook 地址（Stream 双向回复会自动使用会话地址）" };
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
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private offsets = new Map<string, number>();
  private seenInboundIds = new Map<string, number>();
  private pairingMap = new Map<string, ChannelPairingState>();
  private sessionChains = new Map<string, Promise<void>>();
  private cipher: KeyCipher | null = null;
  private lockedFields = new Map<string, string>();
  private scrubOutbound?: (text: string) => string;
  private remoteConsentHandler?: RemoteConsentHandler;
  private onStateChange?: () => void;
  private reconnectAttempts = new Map<string, number>();
  private inboundCounts = new Map<string, number>();
  private outboundCounts = new Map<string, number>();
  private lastConnectedAt = new Map<string, number>();
  private activityLog: ChannelActivityEvent[] = [];

  private recordEvent(c: Pick<ChannelBridgeConfig, "id" | "name">, kind: ChannelActivityEvent["kind"], summary: string) {
    this.activityLog.unshift({
      id: `cev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      channelId: c.id,
      channelName: c.name,
      kind,
      summary: summary.slice(0, 220),
      at: Date.now(),
    });
    if (this.activityLog.length > 80) this.activityLog.length = 80;
    this.onStateChange?.();
  }

  recentEvents(channelId?: string, limit = 30): ChannelActivityEvent[] {
    const list = channelId ? this.activityLog.filter((e) => e.channelId === channelId) : this.activityLog;
    return list.slice(0, Math.max(1, Math.min(80, limit)));
  }

  reconnect(id: string): ChannelBridgePublic | null {
    const c = this.items.find((x) => x.id === id);
    if (!c) return null;
    this.reconnectAttempts.set(id, 0);
    c.lastError = undefined;
    this.persist();
    this.recordEvent(c, "system", "手动触发立即重连");
    this.syncLoop(c);
    return this.toPublic(c);
  }

  constructor(homeDir: string, private onMessage?: ChannelReplyHandler, cipher?: KeyCipher | null) {
    mkdirSync(homeDir, { recursive: true });
    this.file = join(homeDir, "channel-bridges.json");
    this.items = existsSync(this.file) ? readJsonSafe<ChannelBridgeConfig[]>(this.file, []) : [];
    if (!Array.isArray(this.items)) this.items = [];
    for (const c of this.items) {
      if (typeof c.telegramOffset === "number" && c.telegramOffset > 0) {
        this.offsets.set(c.id, c.telegramOffset);
      }
    }
    if (cipher) this.setCipher(cipher);
  }

  setRemoteConsentHandler(fn: RemoteConsentHandler): void {
    this.remoteConsentHandler = fn;
  }

  setOnStateChange(fn: () => void): void {
    this.onStateChange = fn;
  }

  /** 开启 90 秒自动配对：用户只需在手机给机器人发一句 hi，即可自动捕获 chat_id */
  startPairing(channelId: string, durationMs = 90_000): ChannelPairingState {
    const st: ChannelPairingState = { active: true, expiresAt: Date.now() + durationMs };
    this.pairingMap.set(channelId, st);
    this.onStateChange?.();
    return st;
  }

  stopPairing(channelId: string): void {
    this.pairingMap.delete(channelId);
    this.onStateChange?.();
  }

  getPairingState(channelId: string): ChannelPairingState {
    const st = this.pairingMap.get(channelId);
    if (!st) return { active: false };
    if (st.active && st.expiresAt && Date.now() > st.expiresAt) {
      st.active = false;
    }
    return { ...st };
  }

  private isPairingActive(channelId: string): boolean {
    const st = this.pairingMap.get(channelId);
    if (!st || !st.active) return false;
    if (st.expiresAt && Date.now() > st.expiresAt) {
      st.active = false;
      return false;
    }
    return true;
  }

  /** 将待拍板的高危权限请求广播到已启用的远程遥控渠道，供手机端回复「允许/拒绝」放行 */
  async broadcastApproval(req: {
    id: string;
    botName: string;
    capLabel: string;
    description: string;
  }): Promise<number> {
    const shortId = req.id.slice(0, 6);
    const body = this.cleanOutbound(
      `🛡️ 待拍板审批 [${shortId}]\n` +
        `智能体：${req.botName}\n` +
        `权限：${req.capLabel}\n` +
        `说明：${String(req.description || "").slice(0, 260)}\n\n` +
        `直接回复「允许 ${shortId}」或「拒绝 ${shortId}」（仅一条时直接回「允许」即可）`,
    );
    let sent = 0;
    for (const c of this.items) {
      if (!c.enabled || c.remoteApproval === false) continue;
      if (!channelSupportsInbound(c)) continue;
      const targetChatId = c.allowedChatIds?.[0] || c.lastChatId;
      if (!targetChatId && !c.webhookUrl) continue;
      const r = await sendChannelMessage(c, body, { chatId: targetChatId }).catch(() => ({ ok: false }));
      if (r.ok) sent++;
    }
    return sent;
  }

  private markAndCheckDuplicateInbound(channelId: string, messageId?: string): boolean {
    if (!messageId) return false;
    const now = Date.now();
    const key = `${channelId}:${messageId}`;
    const prev = this.seenInboundIds.get(key);
    if (prev && now - prev < 5 * 60_000) return true;
    this.seenInboundIds.set(key, now);
    if (this.seenInboundIds.size > 500) {
      const cutoff = now - 5 * 60_000;
      for (const [k, ts] of this.seenInboundIds.entries()) {
        if (ts < cutoff) this.seenInboundIds.delete(k);
      }
      if (this.seenInboundIds.size > 500) {
        const oldest = this.seenInboundIds.keys().next().value;
        if (oldest) this.seenInboundIds.delete(oldest);
      }
    }
    return false;
  }

  private scheduleReconnect(id: string, baseDelayMs: number, fn: () => void): void {
    const c = this.items.find((x) => x.id === id);
    // 认证明确失效（如 401/invalid_auth/invalid secret）自动熔断，避免无限死循环打爆接口与写盘
    if (c?.lastError && /(401|invalid_auth|unauthorized|app_secret|invalid.*token|not_authed)/i.test(c.lastError)) {
      this.recordEvent(c, "error", `凭证认证失败已熔断重连：${c.lastError}`);
      return;
    }
    const prev = this.reconnectTimers.get(id);
    if (prev) clearTimeout(prev);
    const attempt = (this.reconnectAttempts.get(id) ?? 0) + 1;
    this.reconnectAttempts.set(id, attempt);
    // 指数退避 + 15% 抖动，封顶 60 秒
    const expDelay = Math.min(60_000, Math.max(3000, Math.round(baseDelayMs * Math.pow(1.6, Math.min(attempt - 1, 5)))));
    const jitter = Math.round(expDelay * 0.15 * Math.random());
    const t = setTimeout(() => {
      this.reconnectTimers.delete(id);
      fn();
    }, expDelay + jitter);
    this.reconnectTimers.set(id, t);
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
      inboundCount: this.inboundCounts.get(c.id) ?? 0,
      outboundCount: this.outboundCounts.get(c.id) ?? 0,
      reconnectAttempts: this.reconnectAttempts.get(c.id) ?? 0,
      lastConnectedAt: this.lastConnectedAt.get(c.id),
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
      if (input.remoteApproval !== undefined) existing.remoteApproval = input.remoteApproval;
      if (input.requireMention !== undefined) existing.requireMention = input.requireMention;
      existing.allowedChatIds = allowed;
      this.reconnectAttempts.set(existing.id, 0);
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
      remoteApproval: input.remoteApproval !== false,
      requireMention: Boolean(input.requireMention),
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

  /** 供本地 HTTP Gateway 投递飞书/钉钉/企微/Slack 入站回调（含可选令牌校验与 messageId 去重） */
  async handleGatewayInbound(
    channelId: string,
    payload: unknown,
  ): Promise<{ ok: boolean; challenge?: string; accepted?: boolean; duplicate?: boolean; error?: string }> {
    const c = this.items.find((x) => x.id === channelId && x.enabled);
    if (!c) return { ok: false, error: "渠道不存在或未启用" };
    // 若配置了 signSecret，入站回调必须提供匹配的验证令牌（禁止空值绕过），采用常量时间比对
    if (c.signSecret) {
      const p = payload && typeof payload === "object" ? (payload as Record<string, any>) : {};
      const incomingToken = typeof p.header?.token === "string"
        ? p.header.token
        : typeof p.token === "string"
          ? p.token
          : "";
      if (!incomingToken || !safeTokenEqual(incomingToken, c.signSecret)) {
        return { ok: false, error: incomingToken ? "入站验证令牌不匹配" : "缺少入站验证令牌" };
      }
    }
    const ev = parseChannelInbound(c.kind, payload);
    if (!ev) return { ok: true, accepted: false };
    if (ev.challenge) return { ok: true, challenge: ev.challenge };
    if (c.allowedChatIds?.length && !c.allowedChatIds.includes(ev.chatId) && !this.isPairingActive(c.id)) {
      return { ok: true, accepted: false };
    }
    if (this.markAndCheckDuplicateInbound(c.id, ev.messageId)) {
      return { ok: true, accepted: false, duplicate: true };
    }
    void this.dispatchInboundEvent(c, ev);
    return { ok: true, accepted: true };
  }

  startAll(): void {
    for (const c of this.items) this.syncLoop(c);
  }

  stopAll(): void {
    for (const id of new Set([
      ...this.loops.keys(),
      ...this.sockets.keys(),
      ...this.timers.keys(),
      ...this.reconnectTimers.keys(),
    ])) {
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
    } else if (c.kind === "dingtalk" && c.appId && c.appSecret) {
      this.startDingtalkStream(c);
    } else if (c.kind === "feishu" && c.appId && c.appSecret) {
      this.startFeishuWs(c);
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
    const reconn = this.reconnectTimers.get(id);
    if (reconn) {
      clearTimeout(reconn);
      this.reconnectTimers.delete(id);
    }
  }

  private runInSessionQueue(sid: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.sessionChains.get(sid) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.finally(() => {
      if (this.sessionChains.get(sid) === tail) this.sessionChains.delete(sid);
    });
    this.sessionChains.set(sid, tail);
    return next;
  }

  private async dispatchInboundEvent(c: ChannelBridgeConfig, ev: ChannelInboundEvent): Promise<void> {
    if (!ev.text.trim()) return;
    c.lastMessageAt = Date.now();
    if (ev.chatId) c.lastChatId = ev.chatId;
    this.inboundCounts.set(c.id, (this.inboundCounts.get(c.id) ?? 0) + 1);
    this.lastConnectedAt.set(c.id, Date.now());
    this.reconnectAttempts.set(c.id, 0);
    this.persist();

    // 1. 若处于 90 秒自动配对窗口：捕获 chat_id 并立刻反馈，不触发 LLM 消耗，也不受会话队列阻塞
    if (this.isPairingActive(c.id) && ev.chatId) {
      this.pairingMap.set(c.id, {
        active: false,
        captured: { chatId: ev.chatId, senderName: ev.senderName, text: ev.text.slice(0, 60), at: Date.now() },
      });
      this.recordEvent(c, "system", `配对成功捕获会话 ID：${ev.chatId}`);
      await sendChannelMessage(
        c,
        `✅ 配对成功！已捕获当前会话 ID：${ev.chatId}\n请回到桌面端点击「一键加入白名单」即可安全遥控。`,
        { chatId: ev.chatId, sessionWebhook: ev.sessionWebhook },
      );
      return;
    }

    // 1.5 群聊防误触检查：开启 requireMention 且未包含 @ 时静默忽略（审批与内置 /status 命令放行）
    const cleanTxt = ev.text.trim();
    const isSysCmd = /^\/(status|help)\b/i.test(cleanTxt);
    const approvalCmd = parseRemoteApprovalCommand(cleanTxt);
    if (c.requireMention && !approvalCmd && !isSysCmd && !/@/.test(cleanTxt)) {
      this.recordEvent(c, "blocked", `已忽略未 @ 机器人的群聊消息（${ev.senderName || ev.chatId}）`);
      return;
    }

    // 2. 手机远程拍板审批拦截：绕过会话串行队列直通放行，杜绝「Bot 等审批、队列等 Bot」的死锁
    if (approvalCmd && this.remoteConsentHandler) {
      const res = await this.remoteConsentHandler(approvalCmd.decision, approvalCmd.shortId);
      if (res.ok) {
        this.recordEvent(c, "approval", `手机远程审批：${approvalCmd.decision === "allow" ? "允许" : "拒绝"}${approvalCmd.shortId ? ` (${approvalCmd.shortId})` : ""}`);
        this.outboundCounts.set(c.id, (this.outboundCounts.get(c.id) ?? 0) + 1);
        await sendChannelMessage(c, this.cleanOutbound(res.message), {
          chatId: ev.chatId,
          sessionWebhook: ev.sessionWebhook,
        });
        return;
      }
    }

    // 2.5 手机端内置快捷遥控指令（/status、/help）— 毫秒响应，零 LLM 消耗
    if (/^\/help\b/i.test(cleanTxt)) {
      this.recordEvent(c, "command", `执行手机指令 /help`);
      this.outboundCounts.set(c.id, (this.outboundCounts.get(c.id) ?? 0) + 1);
      await sendChannelMessage(
        c,
        `📱 Harness Bot 手机遥控指令：\n• 直接发任意文字：远程指挥已绑定的智能体干活\n• 允许 / 拒绝（可带短码）：远程拍板本机高危操作审批\n• /status：查看当前渠道在线状态与收发统计\n• /help：显示本帮助`,
        { chatId: ev.chatId, sessionWebhook: ev.sessionWebhook },
      );
      return;
    }
    if (/^\/status\b/i.test(cleanTxt)) {
      this.recordEvent(c, "command", `执行手机指令 /status`);
      this.outboundCounts.set(c.id, (this.outboundCounts.get(c.id) ?? 0) + 1);
      await sendChannelMessage(
        c,
        `🟢 Harness Bot 渠道「${c.name}」在线\n• 传输模式：${channelTransportLabel(c)}\n• 累计接收：${this.inboundCounts.get(c.id) ?? 0} 条 · 回复：${this.outboundCounts.get(c.id) ?? 0} 条\n• 群聊防误触：${c.requireMention ? "开启（仅 @ 触发）" : "关闭"}`,
        { chatId: ev.chatId, sessionWebhook: ev.sessionWebhook },
      );
      return;
    }

    if (!this.onMessage) return;
    this.recordEvent(c, "inbound", `${ev.senderName || ev.chatId}：${cleanTxt.slice(0, 80)}`);
    const sid = `chan-${c.kind}-${c.id}-${ev.chatId}`;
    await this.runInSessionQueue(sid, async () => {
      // 超 3.5 秒仍未返回时给手机端发一条轻回执，消除干等焦虑
      let replied = false;
      const ackTimer = setTimeout(() => {
        if (replied) return;
        void sendChannelMessage(c, "⏳ 已收到指令，本机智能体正在处理中，完成后立刻汇报…", {
          chatId: ev.chatId,
          sessionWebhook: ev.sessionWebhook,
        }).catch(() => {});
      }, 3500);
      try {
        const reply = await this.onMessage!({
          channelId: c.id,
          kind: c.kind,
          botId: c.botId,
          sessionId: sid,
          chatId: ev.chatId,
          senderName: ev.senderName,
          text: ev.text,
        });
        replied = true;
        clearTimeout(ackTimer);
        if (reply.trim()) {
          this.outboundCounts.set(c.id, (this.outboundCounts.get(c.id) ?? 0) + 1);
          this.recordEvent(c, "outbound", `已回复 ${ev.senderName || ev.chatId}（${reply.trim().length} 字）`);
          await sendChannelMessage(c, this.cleanOutbound(reply), {
            chatId: ev.chatId,
            sessionWebhook: ev.sessionWebhook,
          });
        }
      } catch (err) {
        replied = true;
        clearTimeout(ackTimer);
        const emsg = err instanceof Error ? err.message : String(err);
        this.recordEvent(c, "error", `执行失败：${emsg}`);
        await sendChannelMessage(
          c,
          this.cleanOutbound(`❌ 执行失败：${emsg}`),
          { chatId: ev.chatId, sessionWebhook: ev.sessionWebhook },
        );
      }
    });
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
          let offsetChanged = false;
          for (const upd of json.result ?? []) {
            const nextOff = upd.update_id + 1;
            this.offsets.set(c.id, nextOff);
            c.telegramOffset = nextOff;
            offsetChanged = true;
            const ev = parseChannelInbound("telegram", upd);
            if (!ev || !ev.chatId) continue;
            if (c.allowedChatIds?.length && !c.allowedChatIds.includes(ev.chatId) && !this.isPairingActive(c.id)) continue;
            if (this.markAndCheckDuplicateInbound(c.id, ev.messageId)) continue;
            // 非阻塞派发：保持 getUpdates 持续拉取，避免 Bot 等待手机审批时轮询循环自锁
            void this.dispatchInboundEvent(c, ev);
          }
          if (offsetChanged) this.persist();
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
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 10_000, () => void connect());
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
              if (
                ev &&
                (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId) || this.isPairingActive(c.id)) &&
                !this.markAndCheckDuplicateInbound(c.id, ev.messageId)
              ) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore malformed frame */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 6000, () => void connect());
        };
        ws.onerror = () => {
          c.lastError = "Slack WebSocket 连接波动，自动重连中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          this.scheduleReconnect(c.id, 10_000, () => void connect());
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
              if (
                ev &&
                (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId) || this.isPairingActive(c.id)) &&
                !this.markAndCheckDuplicateInbound(c.id, ev.messageId)
              ) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          const t = this.timers.get(c.id);
          if (t) { clearInterval(t); this.timers.delete(c.id); }
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 8000, () => connect());
        };
        ws.onerror = () => {
          c.lastError = "Discord Gateway 连接异常，自动重试中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          this.scheduleReconnect(c.id, 10_000, () => connect());
        }
      }
    };
    connect();
  }

  /** 钉钉开放平台 Stream 模式零公网域名双向 WebSocket */
  private startDingtalkStream(c: ChannelBridgeConfig): void {
    const ctrl = new AbortController();
    this.loops.set(c.id, ctrl);
    const connect = async () => {
      if (ctrl.signal.aborted) return;
      try {
        const res = await fetch("https://api.dingtalk.com/v1.0/gateway/connections/open", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: c.appId,
            clientSecret: c.appSecret,
            subscriptions: [{ type: "CALLBACK", topic: "/v1.0/im/bot/messages/get" }],
            ua: "harness-os/2.0",
          }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
        });
        const json = (await res.json()) as { endpoint?: string; ticket?: string; message?: string };
        if (!res.ok || !json.endpoint || !json.ticket) {
          c.lastError = `钉钉 Stream 握手失败：${json.message || `HTTP ${res.status}`}`;
          this.persist();
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 15_000, () => void connect());
          return;
        }
        if (c.lastError) { c.lastError = undefined; this.persist(); }
        const sep = json.endpoint.includes("?") ? "&" : "?";
        const ws = new WebSocket(`${json.endpoint}${sep}ticket=${encodeURIComponent(json.ticket)}`);
        this.sockets.set(c.id, ws);
        ws.onmessage = (msg) => {
          try {
            const frame = JSON.parse(String(msg.data)) as {
              type?: string;
              headers?: Record<string, string>;
              data?: string;
            };
            const topic = frame.headers?.topic || "";
            if (frame.type === "SYSTEM" && topic === "ping") {
              ws.send(JSON.stringify({ code: 200, headers: frame.headers, message: "OK", data: frame.data || "{}" }));
              return;
            }
            if (frame.type === "CALLBACK") {
              ws.send(
                JSON.stringify({
                  code: 200,
                  headers: { contentType: "application/json", messageId: frame.headers?.messageId || "" },
                  message: "OK",
                  data: "{}",
                }),
              );
              const payload = typeof frame.data === "string" ? JSON.parse(frame.data) : frame.data;
              const ev = parseChannelInbound("dingtalk", payload);
              if (
                ev &&
                (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId) || this.isPairingActive(c.id)) &&
                !this.markAndCheckDuplicateInbound(c.id, ev.messageId)
              ) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore malformed frame */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 8000, () => void connect());
        };
        ws.onerror = () => {
          c.lastError = "钉钉 Stream 连接波动，自动重连中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          this.scheduleReconnect(c.id, 15_000, () => void connect());
        }
      }
    };
    void connect();
  }

  /** 飞书开放平台长连接模式零公网域名双向 WebSocket（内置 pbbp2 Protobuf 编解码） */
  private startFeishuWs(c: ChannelBridgeConfig): void {
    const ctrl = new AbortController();
    this.loops.set(c.id, ctrl);
    let seq = 1;
    const connect = async () => {
      if (ctrl.signal.aborted) return;
      try {
        const res = await fetch("https://open.feishu.cn/callback/ws/endpoint", {
          method: "POST",
          headers: { "Content-Type": "application/json", locale: "zh" },
          body: JSON.stringify({ AppID: c.appId, AppSecret: c.appSecret }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
        });
        const json = (await res.json()) as {
          code?: number;
          msg?: string;
          data?: { URL?: string; ClientConfig?: { PingInterval?: number } };
        };
        const wsUrl = json?.data?.URL;
        if (!res.ok || json.code !== 0 || !wsUrl) {
          c.lastError = `飞书长连接握手失败：${json.msg || `HTTP ${res.status}`}（请在飞书后台开启「长连接接收事件」）`;
          this.persist();
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 20_000, () => void connect());
          return;
        }
        if (c.lastError) { c.lastError = undefined; this.persist(); }
        const pingSec = Math.max(30, Number(json.data?.ClientConfig?.PingInterval) || 120);
        let serviceId = 0;
        try {
          serviceId = Number(new URL(wsUrl).searchParams.get("service_id") || "0") || 0;
        } catch { /* ignore */ }

        const ws = new WebSocket(wsUrl);
        ws.binaryType = "arraybuffer";
        this.sockets.set(c.id, ws);
        ws.onopen = () => {
          const prev = this.timers.get(c.id);
          if (prev) clearInterval(prev);
          const pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              const ping = encodePbbp2Frame({
                seqId: seq++,
                logId: 0,
                service: serviceId,
                method: 0,
                headers: [{ key: "type", value: "ping" }],
              });
              ws.send(ping);
            }
          }, pingSec * 1000);
          this.timers.set(c.id, pingTimer);
        };
        ws.onmessage = (msg) => {
          try {
            const raw =
              msg.data instanceof ArrayBuffer
                ? new Uint8Array(msg.data)
                : ArrayBuffer.isView(msg.data)
                  ? new Uint8Array(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength)
                  : null;
            if (!raw) return;
            const frame = decodePbbp2Frame(raw);
            if (frame.method === 1 && frame.payload) {
              const ack = encodePbbp2Frame({
                seqId: frame.seqId,
                logId: frame.logId,
                seqId64: frame.seqId64,
                logId64: frame.logId64,
                service: frame.service,
                method: 1,
                headers: [...frame.headers, { key: "biz_rt", value: "1" }],
                payload: new TextEncoder().encode(JSON.stringify({ code: 200 })),
              });
              if (ws.readyState === WebSocket.OPEN) ws.send(ack);
              const payload = JSON.parse(new TextDecoder().decode(frame.payload));
              const ev = parseChannelInbound("feishu", payload);
              if (
                ev &&
                (!c.allowedChatIds?.length || c.allowedChatIds.includes(ev.chatId) || this.isPairingActive(c.id)) &&
                !this.markAndCheckDuplicateInbound(c.id, ev.messageId)
              ) {
                void this.dispatchInboundEvent(c, ev);
              }
            }
          } catch { /* ignore malformed frame */ }
        };
        ws.onclose = () => {
          this.sockets.delete(c.id);
          const t = this.timers.get(c.id);
          if (t) { clearInterval(t); this.timers.delete(c.id); }
          if (!ctrl.signal.aborted) this.scheduleReconnect(c.id, 10_000, () => void connect());
        };
        ws.onerror = () => {
          c.lastError = "飞书长连接波动，自动重连中";
          this.persist();
        };
      } catch (e) {
        if (!ctrl.signal.aborted) {
          c.lastError = e instanceof Error ? e.message.slice(0, 120) : String(e);
          this.persist();
          this.scheduleReconnect(c.id, 20_000, () => void connect());
        }
      }
    };
    void connect();
  }
}
