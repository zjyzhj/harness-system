/**
 * G23 远程 MCP OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 9728 / RFC 8414 / RFC 7591)
 *
 * 完整对齐 MCP 2025 Authorization 规范，让用户一键浏览器登录直连 Linear / Notion / GitHub / Figma / Cloudflare / Stripe 等头部远程官方 MCP：
 * - 自动探测 /.well-known/oauth-protected-resource 与 /.well-known/oauth-authorization-server
 * - 自动执行 Dynamic Client Registration（也兼容手填 clientId）
 * - 生成 S256 PKCE + CSRF state，起本地 127.0.0.1 临时回调端口接收授权码
 * - access_token / refresh_token 全部加密写入宿主 Secrets/Keychain，绝不明文落盘
 * - Token 过期前 60 秒自动使用 refresh_token 静默续期
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";

export interface OAuthDiscoveryResult {
  resource?: string;
  authorizationServer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopesSupported?: string[];
  codeChallengeMethods?: string[];
}

export interface StoredOAuthMeta {
  serverId: string;
  serverUrl: string;
  authorizationServer: string;
  tokenEndpoint: string;
  clientId: string;
  scope?: string;
  expiresAt?: number;
  updatedAt: number;
  accessSecretKey: string;
  refreshSecretKey: string;
}

export interface OAuthStatusView {
  serverId: string;
  authorized: boolean;
  expired: boolean;
  expiresAt?: number;
  scope?: string;
  authorizationServer?: string;
  hasRefreshToken: boolean;
}

export interface OAuthSecretBackend {
  get(key: string): string | undefined;
  set(key: string, value: string, label?: string): void;
  remove(key: string): void;
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generatePkcePair(): { verifier: string; challenge: string; state: string } {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  const state = base64Url(randomBytes(16));
  return { verifier, challenge, state };
}

function parseWwwAuthenticateResourceMetadata(headerVal: string | null): string | undefined {
  if (!headerVal) return undefined;
  const m = headerVal.match(/resource_metadata="([^"]+)"/i);
  return m?.[1];
}

/** 遵循 RFC 9728 + RFC 8414 自动发现远程 MCP 的 OAuth 2.1 授权端点 */
export async function discoverMcpOAuthMetadata(
  serverUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<OAuthDiscoveryResult> {
  const u = new URL(serverUrl);
  const origin = u.origin;

  let resourceMetadataUrl: string | undefined;
  let authorizationServer = origin;
  let resource: string | undefined = serverUrl;
  let scopesSupported: string[] | undefined;

  // 1) 轻探测一次端点，若返回 401 WWW-Authenticate 则提取 resource_metadata URL
  try {
    const probe = await fetcher(serverUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} }),
      signal: AbortSignal.timeout(6_000),
    });
    if (probe.status === 401) {
      resourceMetadataUrl = parseWwwAuthenticateResourceMetadata(probe.headers.get("www-authenticate"));
    }
  } catch {
    /* ignore probe errors, continue well-known discovery */
  }

  // 2) RFC 9728 Protected Resource Metadata
  const prmCandidates = [
    ...(resourceMetadataUrl ? [resourceMetadataUrl] : []),
    `${origin}/.well-known/oauth-protected-resource${u.pathname === "/" ? "" : u.pathname}`,
    `${origin}/.well-known/oauth-protected-resource`,
  ];
  for (const prmUrl of prmCandidates) {
    try {
      const r = await fetcher(prmUrl, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6_000) });
      if (!r.ok) continue;
      const prm = (await r.json()) as {
        resource?: string;
        authorization_servers?: string[];
        scopes_supported?: string[];
      };
      if (prm.resource) resource = prm.resource;
      if (Array.isArray(prm.authorization_servers) && prm.authorization_servers[0]) {
        authorizationServer = prm.authorization_servers[0].replace(/\/+$/, "");
      }
      if (Array.isArray(prm.scopes_supported)) scopesSupported = prm.scopes_supported;
      break;
    } catch {
      /* try next */
    }
  }

  // 3) RFC 8414 Authorization Server Metadata (含 OIDC fallback)
  const asUrl = new URL(authorizationServer);
  const asBase = `${asUrl.origin}${asUrl.pathname === "/" ? "" : asUrl.pathname.replace(/\/+$/, "")}`;
  const asCandidates = [
    `${asUrl.origin}/.well-known/oauth-authorization-server${asUrl.pathname === "/" ? "" : asUrl.pathname}`,
    `${asBase}/.well-known/oauth-authorization-server`,
    `${asBase}/.well-known/openid-configuration`,
  ];

  for (const metaUrl of asCandidates) {
    try {
      const r = await fetcher(metaUrl, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(6_000) });
      if (!r.ok) continue;
      const meta = (await r.json()) as {
        authorization_endpoint?: string;
        token_endpoint?: string;
        registration_endpoint?: string;
        scopes_supported?: string[];
        code_challenge_methods_supported?: string[];
      };
      if (meta.authorization_endpoint && meta.token_endpoint) {
        return {
          resource,
          authorizationServer: asBase,
          authorizationEndpoint: meta.authorization_endpoint,
          tokenEndpoint: meta.token_endpoint,
          registrationEndpoint: meta.registration_endpoint,
          scopesSupported: meta.scopes_supported ?? scopesSupported,
          codeChallengeMethods: meta.code_challenge_methods_supported,
        };
      }
    } catch {
      /* try next */
    }
  }

  throw new Error(`未在 ${origin} 发现 OAuth 2.1 元数据（/.well-known/oauth-authorization-server），该服务可能仅使用 API Key 认证`);
}

/** RFC 7591 Dynamic Client Registration */
export async function registerDynamicOAuthClient(
  registrationEndpoint: string,
  redirectUri: string,
  fetcher: typeof fetch = fetch,
): Promise<{ clientId: string; clientSecret?: string }> {
  const res = await fetcher(registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "Harness Bot",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    throw new Error(`OAuth 动态客户端注册失败 (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { client_id?: string; client_secret?: string };
  if (!data.client_id) throw new Error("OAuth 动态客户端注册未返回 client_id");
  return { clientId: data.client_id, clientSecret: data.client_secret };
}

/** 换取或刷新 OAuth Token */
export async function exchangeOAuthToken(
  tokenEndpoint: string,
  params: Record<string, string>,
  fetcher: typeof fetch = fetch,
): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number; scope?: string }> {
  const body = new URLSearchParams(params);
  const res = await fetcher(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`OAuth Token 请求失败 (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  const json = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (json.error || !json.access_token) {
    throw new Error(`OAuth 授权失败: ${json.error_description || json.error || "缺少 access_token"}`);
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: typeof json.expires_in === "number" ? json.expires_in : undefined,
    scope: json.scope,
  };
}

export class McpOAuthManager {
  private readonly metaFile: string;
  private metas = new Map<string, StoredOAuthMeta>();
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly opts: {
      homeDir: string;
      secrets: OAuthSecretBackend;
      fetcher?: typeof fetch;
    },
  ) {
    this.metaFile = join(opts.homeDir, "mcp-oauth-meta.json");
    this.fetcher = opts.fetcher ?? fetch;
    this.loadMeta();
  }

  private loadMeta() {
    try {
      if (!existsSync(this.metaFile)) return;
      const raw = JSON.parse(readFileSync(this.metaFile, "utf8")) as Record<string, StoredOAuthMeta>;
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === "object" && v.serverId) this.metas.set(k, v);
      }
    } catch {
      /* ignore corrupt meta */
    }
  }

  private saveMeta() {
    mkdirSync(dirname(this.metaFile), { recursive: true });
    const obj: Record<string, StoredOAuthMeta> = {};
    for (const [k, v] of this.metas) obj[k] = v;
    writeFileSync(this.metaFile, JSON.stringify(obj, null, 2), "utf8");
  }

  private secretKeyBase(serverId: string): string {
    return `MCP_OAUTH_${serverId.replace(/[^a-zA-Z0-9_]+/g, "_").toUpperCase()}`;
  }

  getStatus(serverId: string): OAuthStatusView {
    const meta = this.metas.get(serverId);
    if (!meta) {
      return { serverId, authorized: false, expired: false, hasRefreshToken: false };
    }
    const access = this.opts.secrets.get(meta.accessSecretKey);
    const refresh = this.opts.secrets.get(meta.refreshSecretKey);
    const expired = Boolean(meta.expiresAt && Date.now() >= meta.expiresAt);
    return {
      serverId,
      authorized: Boolean(access),
      expired: Boolean(access && expired),
      expiresAt: meta.expiresAt,
      scope: meta.scope,
      authorizationServer: meta.authorizationServer,
      hasRefreshToken: Boolean(refresh),
    };
  }

  listStatuses(): Record<string, OAuthStatusView> {
    const out: Record<string, OAuthStatusView> = {};
    for (const id of this.metas.keys()) out[id] = this.getStatus(id);
    return out;
  }

  revoke(serverId: string): boolean {
    const meta = this.metas.get(serverId);
    if (!meta) return false;
    this.opts.secrets.remove(meta.accessSecretKey);
    this.opts.secrets.remove(meta.refreshSecretKey);
    this.metas.delete(serverId);
    this.saveMeta();
    return true;
  }

  /** 获取当前有效 Access Token；临近过期 (<60s) 时自动静默使用 refresh_token 刷新 */
  async getValidAccessToken(serverId: string): Promise<string | undefined> {
    const meta = this.metas.get(serverId);
    if (!meta) return undefined;
    const access = this.opts.secrets.get(meta.accessSecretKey);
    const needsRefresh = Boolean(meta.expiresAt && Date.now() + 60_000 >= meta.expiresAt);
    if (access && !needsRefresh) return access;

    const refresh = this.opts.secrets.get(meta.refreshSecretKey);
    if (!refresh) return access && !needsRefresh ? access : undefined;

    try {
      const refreshed = await exchangeOAuthToken(
        meta.tokenEndpoint,
        {
          grant_type: "refresh_token",
          refresh_token: refresh,
          client_id: meta.clientId,
        },
        this.fetcher,
      );
      this.opts.secrets.set(meta.accessSecretKey, refreshed.accessToken, `MCP OAuth Access (${serverId})`);
      if (refreshed.refreshToken) {
        this.opts.secrets.set(meta.refreshSecretKey, refreshed.refreshToken, `MCP OAuth Refresh (${serverId})`);
      }
      meta.expiresAt = refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : undefined;
      if (refreshed.scope) meta.scope = refreshed.scope;
      meta.updatedAt = Date.now();
      this.saveMeta();
      return refreshed.accessToken;
    } catch {
      return access;
    }
  }

  /** 启动完整 MCP OAuth 2.1 浏览器 PKCE 授权流（自动起本地回调端口、自动 DCR、自动换取并加密存 Token） */
  async authorizeInteractive(opts: {
    serverId: string;
    serverUrl: string;
    openBrowser: (authUrl: string) => void | Promise<void>;
    clientId?: string;
    scopes?: string[];
    timeoutMs?: number;
  }): Promise<{ ok: boolean; status?: OAuthStatusView; error?: string }> {
    const discovery = await discoverMcpOAuthMetadata(opts.serverUrl, this.fetcher);
    const pkce = generatePkcePair();

    // 起一个临时 127.0.0.1 loopback 回调服务
    let server: Server | null = null;
    let resolveCode!: (val: { code: string; state: string }) => void;
    let rejectCode!: (err: Error) => void;
    const callbackPromise = new Promise<{ code: string; state: string }>((res, rej) => {
      resolveCode = res;
      rejectCode = rej;
    });

    const port = await new Promise<number>((resolve, reject) => {
      server = createServer((req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
          if (reqUrl.pathname !== "/oauth/callback") {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }
          const err = reqUrl.searchParams.get("error");
          const code = reqUrl.searchParams.get("code");
          const state = reqUrl.searchParams.get("state") || "";
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          if (err || !code) {
            res.end(`<html><body style="font-family:system-ui;padding:32px;background:#0b1220;color:#f8fafc"><h2>❌ OAuth 授权未完成</h2><p>${err || "未收到授权码"}</p><p>可以关闭此页面返回 Harness Bot。</p></body></html>`);
            rejectCode(new Error(`OAuth 回调错误: ${err || "missing code"}`));
          } else {
            res.end(`<html><body style="font-family:system-ui;padding:32px;background:#0b1220;color:#f8fafc"><h2>✅ Harness Bot 已完成 MCP 授权</h2><p>访问令牌已安全存入本地钥匙串，可以关闭此标签页返回桌面端。</p></body></html>`);
            resolveCode({ code, state });
          }
        } catch (e) {
          rejectCode(e instanceof Error ? e : new Error(String(e)));
        }
      });
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server!.address();
        resolve(typeof addr === "object" && addr ? addr.port : 0);
      });
    });

    const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
    const timer = setTimeout(() => {
      rejectCode(new Error("等待浏览器 OAuth 授权超时（180 秒）"));
    }, opts.timeoutMs ?? 180_000);

    try {
      let clientId = opts.clientId?.trim();
      if (!clientId) {
        if (!discovery.registrationEndpoint) {
          throw new Error("该 OAuth 服务未开启 Dynamic Client Registration，请在配置中手动填写 Client ID");
        }
        const reg = await registerDynamicOAuthClient(discovery.registrationEndpoint, redirectUri, this.fetcher);
        clientId = reg.clientId;
      }

      const authUrl = new URL(discovery.authorizationEndpoint);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", pkce.state);
      if (discovery.resource) authUrl.searchParams.set("resource", discovery.resource);
      const scopeList = opts.scopes?.length ? opts.scopes : discovery.scopesSupported?.slice(0, 6);
      if (scopeList?.length) authUrl.searchParams.set("scope", scopeList.join(" "));

      await opts.openBrowser(authUrl.toString());
      const { code, state } = await callbackPromise;
      if (state !== pkce.state) {
        throw new Error("OAuth state 校验失败（疑似 CSRF 拦截）");
      }

      const tokenRes = await exchangeOAuthToken(
        discovery.tokenEndpoint,
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: pkce.verifier,
          ...(discovery.resource ? { resource: discovery.resource } : {}),
        },
        this.fetcher,
      );

      const baseKey = this.secretKeyBase(opts.serverId);
      const accessSecretKey = `${baseKey}_ACCESS`;
      const refreshSecretKey = `${baseKey}_REFRESH`;
      this.opts.secrets.set(accessSecretKey, tokenRes.accessToken, `MCP OAuth Access (${opts.serverId})`);
      if (tokenRes.refreshToken) {
        this.opts.secrets.set(refreshSecretKey, tokenRes.refreshToken, `MCP OAuth Refresh (${opts.serverId})`);
      }

      this.metas.set(opts.serverId, {
        serverId: opts.serverId,
        serverUrl: opts.serverUrl,
        authorizationServer: discovery.authorizationServer,
        tokenEndpoint: discovery.tokenEndpoint,
        clientId,
        scope: tokenRes.scope,
        expiresAt: tokenRes.expiresIn ? Date.now() + tokenRes.expiresIn * 1000 : undefined,
        updatedAt: Date.now(),
        accessSecretKey,
        refreshSecretKey,
      });
      this.saveMeta();
      return { ok: true, status: this.getStatus(opts.serverId) };
    } finally {
      clearTimeout(timer);
      try {
        if (server) (server as Server).close();
      } catch {
        /* ignore */
      }
    }
  }
}
