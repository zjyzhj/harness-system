/**
 * Composio REST（v3.1）薄客户端：Tool Router session + 连接账号 link/list。
 * 密钥只由调用方传入，不落盘、不进日志正文。
 */

export const COMPOSIO_API_BASE = "https://backend.composio.dev/api/v3.1";

export type ComposioFetch = typeof fetch;

export type ToolRouterSessionResult = {
  sessionId: string;
  mcpUrl: string | null;
  mcpHeaders: Record<string, string>;
  raw?: unknown;
};

export type ConnectedAccountRow = {
  id: string;
  toolkit: string;
  status: string;
  label: string;
};

export type AuthLinkResult = {
  redirectUrl: string;
  connectedAccountId?: string;
  expiresAt?: number;
};

function headerKey(apiKey: string): HeadersInit {
  return { "x-api-key": apiKey, "content-type": "application/json", accept: "application/json" };
}

async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || body?.error || text || res.statusText;
    throw new Error(typeof msg === "string" ? msg.slice(0, 240) : `Composio HTTP ${res.status}`);
  }
  return body;
}

function pickSessionId(body: any): string | null {
  return body?.session_id || body?.sessionId || body?.id || body?.data?.session_id || null;
}

function pickMcp(body: any): { url: string | null; headers: Record<string, string> } {
  const mcp = body?.mcp || body?.data?.mcp || {};
  const url = mcp?.url || body?.mcp_url || body?.mcpUrl || null;
  const headers = (mcp?.headers && typeof mcp.headers === "object") ? { ...mcp.headers } : {};
  return { url: url ? String(url) : null, headers };
}

/** 创建（或重建）带 MCP 的 Tool Router 会话 */
export async function createToolRouterSession(
  apiKey: string,
  opts: {
    userId: string;
    connectedAccounts?: Record<string, string[]>;
    toolkits?: string[];
    manageConnections?: boolean;
  },
  fetchImpl: ComposioFetch = fetch,
): Promise<ToolRouterSessionResult> {
  const body: Record<string, unknown> = {
    user_id: opts.userId,
    manage_connections: { enable: opts.manageConnections !== false },
    multi_account: { enable: true, max_accounts_per_toolkit: 5, require_explicit_selection: true },
  };
  if (opts.toolkits?.length) body.toolkits = { enable: opts.toolkits };
  if (opts.connectedAccounts && Object.keys(opts.connectedAccounts).length) {
    body.connected_accounts = opts.connectedAccounts;
  }
  const res = await fetchImpl(`${COMPOSIO_API_BASE}/tool_router/session`, {
    method: "POST",
    headers: headerKey(apiKey),
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  const sessionId = pickSessionId(json);
  if (!sessionId) throw new Error("Composio 未返回 session_id");
  const mcp = pickMcp(json);
  return {
    sessionId,
    mcpUrl: mcp.url,
    mcpHeaders: mcp.headers,
    raw: json,
  };
}

/** 列出某 user 的已连接账号 */
export async function listConnectedAccounts(
  apiKey: string,
  userId: string,
  fetchImpl: ComposioFetch = fetch,
): Promise<ConnectedAccountRow[]> {
  const url = new URL(`${COMPOSIO_API_BASE}/connected_accounts`);
  url.searchParams.set("user_ids", userId);
  url.searchParams.set("limit", "100");
  const res = await fetchImpl(url.toString(), { headers: headerKey(apiKey) });
  const json = await readJson(res);
  const items = json?.items || json?.data?.items || json?.connected_accounts || json?.data || [];
  if (!Array.isArray(items)) return [];
  return items.map((it: any) => {
    const toolkit = String(
      it.toolkit?.slug || it.toolkit_slug || it.appName || it.appUniqueId || it.toolkit || it.app || "",
    ).toLowerCase();
    const status = String(it.status || it.state || "ACTIVE").toUpperCase();
    const id = String(it.id || it.nano_id || it.connected_account_id || "");
    const label = String(it.alias || it.label || it.email || it.name || toolkit || id).slice(0, 60);
    return { id, toolkit, status, label };
  }).filter((a: ConnectedAccountRow) => a.id && a.toolkit);
}

/** 按 toolkit 找可用 auth_config_id（优先 Composio 托管） */
export async function resolveAuthConfigId(
  apiKey: string,
  toolkit: string,
  fetchImpl: ComposioFetch = fetch,
): Promise<string | null> {
  const url = new URL(`${COMPOSIO_API_BASE}/auth_configs`);
  url.searchParams.set("toolkit_slug", toolkit);
  url.searchParams.set("limit", "20");
  const res = await fetchImpl(url.toString(), { headers: headerKey(apiKey) });
  const json = await readJson(res);
  const items = json?.items || json?.data?.items || json?.auth_configs || [];
  if (!Array.isArray(items) || !items.length) return null;
  const managed = items.find((x: any) =>
    /composio|managed|default/i.test(String(x.name || x.type || x.is_composio_managed || "")));
  const pick = managed || items[0];
  return pick?.id || pick?.nano_id || null;
}

/** 发起 OAuth link，返回浏览器打开的 redirect_url */
export async function createConnectedAccountLink(
  apiKey: string,
  opts: { userId: string; authConfigId: string; alias?: string; callbackUrl?: string },
  fetchImpl: ComposioFetch = fetch,
): Promise<AuthLinkResult> {
  const res = await fetchImpl(`${COMPOSIO_API_BASE}/connected_accounts/link`, {
    method: "POST",
    headers: headerKey(apiKey),
    body: JSON.stringify({
      user_id: opts.userId,
      auth_config_id: opts.authConfigId,
      ...(opts.alias ? { alias: opts.alias } : {}),
      ...(opts.callbackUrl ? { callback_url: opts.callbackUrl } : {}),
    }),
  });
  const json = await readJson(res);
  const redirectUrl = json?.redirect_url || json?.redirectUrl || json?.url || json?.data?.redirect_url;
  if (!redirectUrl) throw new Error("Composio 未返回授权链接");
  return {
    redirectUrl: String(redirectUrl),
    connectedAccountId: json?.connected_account_id || json?.connectedAccountId || json?.id || undefined,
    expiresAt: Date.now() + 15 * 60_000,
  };
}

export function accountsToConnectedMap(
  accounts: Array<{ toolkit: string; composioConnectionId?: string; id: string }>,
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const a of accounts) {
    // 只用真正的 Composio connection id
    const real = a.composioConnectionId;
    if (!real) continue;
    const tk = a.toolkit.toLowerCase();
    (map[tk] ||= []).push(real);
  }
  return map;
}
