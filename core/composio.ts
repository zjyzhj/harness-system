/**
 * G12-Q：自备 Composio — 项目密钥本机存；Tool Router MCP；官方源或用户白名单。
 * 不调用 OpenMausBot 经纪。授权链接只返回给 UI，不写入聊天。
 */

import { createHash, randomBytes } from "node:crypto";

export const COMPOSIO_OFFICIAL_HOSTS = [
  "mcp.composio.dev",
  "backend.composio.dev",
  "api.composio.dev",
  "app.composio.dev",
];

export const COMPOSIO_MAX_ACCOUNTS = 5;

export type ComposioAccount = {
  id: string;
  toolkit: string;
  label: string;
  connectedAt: number;
  /** Composio 侧 connected_account id（钉到 Tool Router 用） */
  composioConnectionId?: string;
  status?: string;
};

export type ComposioPendingAuth = {
  toolkit: string;
  state: string;
  connectedAccountId?: string;
  expiresAt: number;
};

export type ComposioToolkit = {
  id: string;
  name: string;
  description: string;
};

export type ComposioConfig = {
  /** 用户声明的额外 MCP/API 源主机名（不含协议） */
  allowedHosts?: string[];
  /** Tool Router MCP 会话 id（本机） */
  sessionId?: string | null;
  /** 最近一次 session 返回的 MCP URL（优先于本地拼装） */
  mcpUrl?: string | null;
  /** 稳定 user_id，对应 Composio sessions / connected_accounts */
  userId?: string;
  /** 已连接账号（≤5 / toolkit） */
  accounts?: ComposioAccount[];
  /** 进行中的授权（校验 sync 用） */
  pendingAuth?: ComposioPendingAuth[];
  /** 入站事件：过期/超量计数（本机侧累计） */
  inboundStats?: { expired: number; overflow: number; pulled: number };
};

/** 内置工具包市场（无需联网即可展示；真正连接时再打 API） */
export const COMPOSIO_TOOLKIT_CATALOG: ComposioToolkit[] = [
  { id: "gmail", name: "Gmail", description: "读发邮件（需授权）" },
  { id: "github", name: "GitHub", description: "仓库 / Issue / PR" },
  { id: "notion", name: "Notion", description: "页面与数据库" },
  { id: "slack", name: "Slack", description: "频道消息" },
  { id: "calendar", name: "Google Calendar", description: "日程" },
  { id: "drive", name: "Google Drive", description: "文件" },
  { id: "linear", name: "Linear", description: "工单" },
  { id: "jira", name: "Jira", description: "项目与工单" },
];

export function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Q3：只接受官方源或用户写明的后端源 */
export function isAllowedComposioUrl(url: string, allowedHosts: string[] = []): { ok: true } | { ok: false; error: string } {
  const host = hostOfUrl(url);
  if (!host) return { ok: false, error: "MCP 地址无效" };
  const allow = new Set([
    ...COMPOSIO_OFFICIAL_HOSTS,
    ...allowedHosts.map((h) => h.toLowerCase().replace(/^https?:\/\//, "").split("/")[0]!),
  ]);
  if (!allow.has(host)) {
    return {
      ok: false,
      error: `拒绝非 Composio 源「${host}」。请用官方源，或在 Connect → Composio 里添加允许的后端主机名。`,
    };
  }
  return { ok: true };
}

export function accountsForToolkit(accounts: ComposioAccount[] | undefined, toolkit: string): ComposioAccount[] {
  return (accounts ?? []).filter((a) => a.toolkit === toolkit);
}

export function canAddAccount(accounts: ComposioAccount[] | undefined, toolkit: string): { ok: true } | { ok: false; error: string } {
  const n = accountsForToolkit(accounts, toolkit).length;
  if (n >= COMPOSIO_MAX_ACCOUNTS) {
    return { ok: false, error: `工具包「${toolkit}」已有 ${COMPOSIO_MAX_ACCOUNTS} 个账号，请先移除一个` };
  }
  return { ok: true };
}

/** 短时授权链接（不落盘、不进聊天）；真实环境可换成 Composio OAuth URL */
export function mintAuthLink(input: {
  toolkit: string;
  apiKeyHint: string;
  redirectHint?: string;
}): { url: string; expiresAt: number; state: string } {
  const state = randomBytes(12).toString("hex");
  const expiresAt = Date.now() + 10 * 60_000;
  // 官方 authorize 形态；密钥不进 URL，只带 hint hash
  const hint = createHash("sha256").update(input.apiKeyHint).digest("hex").slice(0, 8);
  const q = new URLSearchParams({
    toolkit: input.toolkit,
    state,
    hint,
    ...(input.redirectHint ? { redirect: input.redirectHint } : {}),
  });
  return {
    url: `https://app.composio.dev/auth?${q.toString()}`,
    expiresAt,
    state,
  };
}

/** 由本机会话拼出 Tool Router MCP URL（密钥走 header，不写进聊天） */
export function toolRouterMcpUrl(sessionId: string): string {
  return `https://mcp.composio.dev/tool-router/${encodeURIComponent(sessionId)}`;
}

export function newSessionId(): string {
  return `tr_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`;
}

export function bumpInboundStat(
  stats: ComposioConfig["inboundStats"] | undefined,
  kind: "expired" | "overflow" | "pulled",
  n = 1,
): NonNullable<ComposioConfig["inboundStats"]> {
  const cur = stats ?? { expired: 0, overflow: 0, pulled: 0 };
  return { ...cur, [kind]: (cur[kind] ?? 0) + n };
}
