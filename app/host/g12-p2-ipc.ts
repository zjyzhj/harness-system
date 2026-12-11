/**
 * G12 P2 IPC：Composio / 配对 / 部门 Chief / 地点。
 * 由 main 在 Store/HostLock 就绪后调用 registerG12P2Ipc(...)。
 */
import { ipcMain, app, shell, dialog } from "electron";
import { dirname, join } from "node:path";
import { networkInterfaces, tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import {
  COMPOSIO_TOOLKIT_CATALOG,
  canAddAccount,
  isAllowedComposioUrl,
  mintAuthLink,
  toolRouterMcpUrl,
  bumpInboundStat,
  type ComposioConfig,
  type ComposioAccount,
} from "../../core/composio";
import {
  accountsToConnectedMap,
  createConnectedAccountLink,
  createToolRouterSession,
  listConnectedAccounts,
  resolveAuthConfigId,
} from "../../core/composio-client";
import { PairStore } from "../../core/pair-session";
import { PairServer } from "../../core/pair-server";
import QRCode from "qrcode";
import { createHash, randomBytes } from "node:crypto";
import {
  canManageBot,
  deleteSection,
  faultsForChief,
  managedSectionsOf,
  proposeConfigMessage,
  renameSection,
} from "../../core/section-chief";
import { PlaceStore, shouldShowPlacesBar, type PlaceRecord } from "../../core/places";
import { needsCount } from "../../core/inbox";
import { contentText } from "../../core/types";
import { isStrictReadOnlyBot } from "../../core/bot-permission-profile";
import type { MemorySystem } from "../../core/memory-system";
import type { ConsentCenter } from "../../core/consent-center";
import { mergeDisplayStates } from "../../core/status-dict";
import type { Store } from "../../core/store";
import type { ThreadGate } from "../../core/thread-gate";
import type { SecretStore } from "../../core/secret-store";
import { RESOURCE_KEY_HOST, type ResourceLock } from "../../core/resource-lock";

const COMPOSIO_SECRET = "COMPOSIO_API_KEY";

function readJson<T>(path: string, fallback: T): T {
  try {
    if (!existsSync(path)) return fallback;
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function collectExternalIps(): { primary: string; tailscaleIp: string | null; allIps: string[] } {
  const nets = networkInterfaces();
  let lanIp = "";
  let fallbackLanIp = "";
  let tailscaleIp = "";
  const all = new Set<string>(["127.0.0.1"]);
  const isVirtualIface = (name: string) => /^(?:utun|tun|tap|bridge|vmenet|vmnet|docker|awdl|llw|lo)/i.test(name);
  for (const [iface, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family !== "IPv4" || n.internal) continue;
      if (n.address.startsWith("169.254.") || n.address.startsWith("198.18.") || n.address.startsWith("198.19.")) continue;
      all.add(n.address);
      const parts = n.address.split(".").map(Number);
      if (parts[0] === 100 && parts[1] !== undefined && parts[1] >= 64 && parts[1] <= 127) {
        if (!tailscaleIp) tailscaleIp = n.address;
      } else if (!isVirtualIface(iface)) {
        if (!lanIp) lanIp = n.address;
      } else if (!fallbackLanIp) {
        fallbackLanIp = n.address;
      }
    }
  }
  return {
    primary: lanIp || tailscaleIp || fallbackLanIp || "127.0.0.1",
    tailscaleIp: tailscaleIp || null,
    allIps: Array.from(all).sort(),
  };
}

function detectNetBases(port: number, httpsPort = 0): {
  lanBase: string;
  httpsLanBase: string | null;
  tailscaleBase: string | null;
  tailscaleHttpsBase: string | null;
} {
  const { primary, tailscaleIp } = collectExternalIps();
  return {
    lanBase: `http://${primary}:${port}`,
    httpsLanBase: httpsPort > 0 ? `https://${primary}:${httpsPort}` : null,
    tailscaleBase: tailscaleIp ? `http://${tailscaleIp}:${port}` : null,
    tailscaleHttpsBase: tailscaleIp && httpsPort > 0 ? `https://${tailscaleIp}:${httpsPort}` : null,
  };
}

function execFilePromise(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 15_000 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function ensureLocalPairTls(home: string): Promise<{ key: string; cert: string } | null> {
  const tlsPath = join(home, "pair-tls.json");
  const { allIps } = collectExternalIps();
  const cached = readJson<{ key?: string; cert?: string; ips?: string[]; createdAt?: number }>(tlsPath, {});
  const ageDays = cached.createdAt ? (Date.now() - cached.createdAt) / 86_400_000 : 9999;
  const ipsMatch = Array.isArray(cached.ips) && allIps.every((ip) => cached.ips!.includes(ip));
  if (cached.key && cached.cert && ipsMatch && ageDays < 300) {
    return { key: cached.key, cert: cached.cert };
  }

  const id = randomBytes(6).toString("hex");
  const cfgFile = join(tmpdir(), `harness-pair-openssl-${id}.cnf`);
  const keyFile = join(tmpdir(), `harness-pair-key-${id}.pem`);
  const certFile = join(tmpdir(), `harness-pair-cert-${id}.pem`);
  const sanEntries = ["DNS:localhost", ...allIps.map((ip) => `IP:${ip}`)].join(",");
  const opensslCfg = [
    "[req]",
    "default_bits = 2048",
    "prompt = no",
    "default_md = sha256",
    "x509_extensions = v3_req",
    "distinguished_name = dn",
    "[dn]",
    "CN = Harness OS Local Companion",
    "[v3_req]",
    "basicConstraints = CA:FALSE",
    "keyUsage = digitalSignature, keyEncipherment",
    "extendedKeyUsage = serverAuth",
    `subjectAltName = ${sanEntries}`,
  ].join("\n");

  try {
    writeFileSync(cfgFile, opensslCfg, "utf8");
    const bins = ["openssl", "/opt/homebrew/bin/openssl", "/usr/bin/openssl"];
    let ok = false;
    for (const bin of bins) {
      if (bin.startsWith("/") && !existsSync(bin)) continue;
      try {
        await execFilePromise(bin, [
          "req", "-x509", "-newkey", "rsa:2048", "-nodes",
          "-keyout", keyFile, "-out", certFile,
          "-days", "825", "-config", cfgFile,
        ]);
        if (existsSync(keyFile) && existsSync(certFile)) {
          ok = true;
          break;
        }
      } catch {
        // try next openssl binary
      }
    }
    if (!ok) return null;
    const key = readFileSync(keyFile, "utf8");
    const cert = readFileSync(certFile, "utf8");
    writeJson(tlsPath, { key, cert, ips: allIps, createdAt: Date.now() });
    return { key, cert };
  } catch {
    return null;
  } finally {
    for (const f of [cfgFile, keyFile, certFile]) {
      try { if (existsSync(f)) unlinkSync(f); } catch {}
    }
  }
}

export type G12P2Deps = {
  home: string;
  store: Store;
  secrets: SecretStore;
  threadGate: ThreadGate;
  resources: ResourceLock;
  memory?: MemorySystem;
  consent?: ConsentCenter;
  inboxList: () => unknown;
  consentRespond: (id: string, decision: string) => unknown;
  /** 配对网页发消息：走主进程 chat:send 同源路径 */
  sendChat?: (botId: string, sessionId: string, text: string) => Promise<unknown>;
  createThread?: (botId: string, title?: string) => { id: string; title?: string };
  listBoard?: () => unknown;
  reviewIssue?: (id: string, decision: "approve" | "request_changes", note?: string) => unknown;
  transcribeAudio?: (audioBase64: string, mime: string) => Promise<{ text: string; engine?: string }>;
  synthesizeSpeech?: (text: string) => Promise<{ ok: boolean; dataUrl?: string; engine?: string; error?: string }>;
  answerChoice?: (sessionId: string, msgId: number, choiceId: string, answer: string) => unknown;
  markDone?: (id: string) => unknown;
  mcpAdd?: (input: { id?: string; name: string; url: string; headers?: Record<string, string> }) => Promise<{ id: string; name: string; tools?: number; error?: string }>;
  sendUi?: (channel: string, payload?: unknown) => void;
};

export function registerG12P2Ipc(deps: G12P2Deps) {
  const cfgPath = join(deps.home, "composio.json");
  const pairsPath = join(deps.home, "pair-sessions.json");
  const placesPath = join(app.getPath("userData"), "places.json");

  let composioCfg: ComposioConfig = readJson(cfgPath, {});
  const saveComposio = () => writeJson(cfgPath, composioCfg);

  const initialPairsFile = readJson<{ pairs?: unknown; port?: number; httpsPort?: number }>(pairsPath, {});
  let savedPairPort = typeof initialPairsFile.port === "number" && initialPairsFile.port > 0 ? initialPairsFile.port : 58082;
  let savedHttpsPort = typeof initialPairsFile.httpsPort === "number" && initialPairsFile.httpsPort > 0 ? initialPairsFile.httpsPort : 58443;
  let latestPairRows: unknown = initialPairsFile.pairs ?? [];
  const persistPairsFile = (rows?: unknown) => {
    if (rows !== undefined) latestPairRows = rows;
    writeJson(pairsPath, { port: savedPairPort, httpsPort: savedHttpsPort, pairs: latestPairRows });
  };

  const pairStore = new PairStore(
    (rows) => persistPairsFile(rows),
    initialPairsFile.pairs as never,
  );

  let pairServer: PairServer | null = null;

  const placeData = readJson<{ places?: PlaceRecord[]; activeId?: string }>(placesPath, {});
  const places = new PlaceStore(
    (data) => writeJson(placesPath, data),
    placeData,
  );

  // ---- Composio Q ----
  const ensureUserId = () => {
    if (!composioCfg.userId) {
      composioCfg.userId = `harness_${createHash("sha256").update(deps.home).digest("hex").slice(0, 16)}`;
      saveComposio();
    }
    return composioCfg.userId;
  };

  const attachMcp = async (sessionId: string, mcpUrl: string | null) => {
    const url = mcpUrl || toolRouterMcpUrl(sessionId);
    const allow = isAllowedComposioUrl(url, composioCfg.allowedHosts);
    if (!allow.ok) throw new Error(allow.error);
    let tools = 0;
    let error: string | undefined;
    if (deps.mcpAdd) {
      const r = await deps.mcpAdd({
        id: "composio-router",
        name: "Composio Tool Router",
        url,
        headers: { "x-api-key": `{{secret:${COMPOSIO_SECRET}}}` },
      });
      tools = r.tools ?? 0;
      error = r.error;
    }
    return { url, tools, error };
  };

  ipcMain.handle("composio:status", () => {
    const hasKey = !!deps.secrets.get(COMPOSIO_SECRET);
    return {
      configured: hasKey,
      sessionId: composioCfg.sessionId || null,
      mcpUrl: composioCfg.mcpUrl || null,
      userId: composioCfg.userId || null,
      allowedHosts: composioCfg.allowedHosts || [],
      accounts: composioCfg.accounts || [],
      inboundStats: composioCfg.inboundStats || { expired: 0, overflow: 0, pulled: 0 },
      toolkits: COMPOSIO_TOOLKIT_CATALOG,
      hint: hasKey ? null : "在保险库存 COMPOSIO_API_KEY（你的 Composio 项目密钥），再回来连接工具包。",
    };
  });

  ipcMain.handle("composio:setAllowedHosts", (_e, hosts: string[]) => {
    composioCfg.allowedHosts = (hosts || []).map((h) => String(h).trim()).filter(Boolean);
    saveComposio();
    return composioCfg.allowedHosts;
  });

  ipcMain.handle("composio:ensureSession", async () => {
    const key = deps.secrets.get(COMPOSIO_SECRET);
    if (!key) throw new Error("未配置 COMPOSIO_API_KEY。请先在密钥保险库存入你的 Composio 项目密钥。");
    const userId = ensureUserId();
    const connected = accountsToConnectedMap(composioCfg.accounts || []);
    const session = await createToolRouterSession(key, {
      userId,
      connectedAccounts: connected,
      manageConnections: true,
    });
    composioCfg.sessionId = session.sessionId;
    composioCfg.mcpUrl = session.mcpUrl;
    saveComposio();
    const attached = await attachMcp(session.sessionId, session.mcpUrl);
    return {
      sessionId: session.sessionId,
      mcpUrl: attached.url,
      tools: attached.tools,
      error: attached.error || null,
    };
  });

  ipcMain.handle("composio:connectToolkit", async (_e, toolkit: string) => {
    const key = deps.secrets.get(COMPOSIO_SECRET);
    if (!key) throw new Error("未配置 COMPOSIO_API_KEY");
    const tk = String(toolkit || "").trim().toLowerCase();
    const cap = canAddAccount(composioCfg.accounts, tk);
    if (!cap.ok) throw new Error(cap.error);
    const userId = ensureUserId();
    try {
      const authConfigId = await resolveAuthConfigId(key, tk);
      if (!authConfigId) throw new Error(`找不到「${tk}」的 auth config`);
      const link = await createConnectedAccountLink(key, {
        userId,
        authConfigId,
        alias: tk,
      });
      const state = randomBytes(8).toString("hex");
      composioCfg.pendingAuth = [
        ...(composioCfg.pendingAuth || []).filter((p) => p.toolkit !== tk && p.expiresAt > Date.now()),
        {
          toolkit: tk,
          state,
          connectedAccountId: link.connectedAccountId,
          expiresAt: link.expiresAt || Date.now() + 15 * 60_000,
        },
      ];
      saveComposio();
      // 授权链接只返回 UI / 外开，不写聊天
      void shell.openExternal(link.redirectUrl).catch(() => {});
      return { url: link.redirectUrl, expiresAt: link.expiresAt, state, connectedAccountId: link.connectedAccountId };
    } catch (e) {
      // 网络/API 失败时回退本地提示链接（仍不含密钥）
      const fallback = mintAuthLink({ toolkit: tk, apiKeyHint: key });
      composioCfg.pendingAuth = [
        ...(composioCfg.pendingAuth || []).filter((p) => p.expiresAt > Date.now()),
        { toolkit: tk, state: fallback.state, expiresAt: fallback.expiresAt },
      ];
      saveComposio();
      return { ...fallback, warning: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle("composio:syncAccounts", async () => {
    const key = deps.secrets.get(COMPOSIO_SECRET);
    if (!key) throw new Error("未配置 COMPOSIO_API_KEY");
    const userId = ensureUserId();
    const remote = await listConnectedAccounts(key, userId);
    const active = remote.filter((a) => !/DISABLED|DELETED|EXPIRED|FAILED/i.test(a.status));
    const next: ComposioAccount[] = [];
    for (const a of active) {
      const cap = canAddAccount(next, a.toolkit);
      if (!cap.ok) continue;
      next.push({
        id: a.id,
        toolkit: a.toolkit,
        label: a.label || a.toolkit,
        connectedAt: Date.now(),
        composioConnectionId: a.id,
        status: a.status,
      });
    }
    composioCfg.accounts = next;
    composioCfg.pendingAuth = (composioCfg.pendingAuth || []).filter((p) => p.expiresAt > Date.now());
    saveComposio();
    return { accounts: next, remote: active.length };
  });

  ipcMain.handle("composio:confirmAccount", async (_e, input: { toolkit: string; label?: string }) => {
    const toolkit = String(input.toolkit || "").trim().toLowerCase();
    const key = deps.secrets.get(COMPOSIO_SECRET);
    if (!key) throw new Error("未配置 COMPOSIO_API_KEY");
    const userId = ensureUserId();
    // 以远端为准：拉列表，找该 toolkit 最新 ACTIVE
    const remote = await listConnectedAccounts(key, userId);
    const hit = remote
      .filter((a) => a.toolkit === toolkit && !/DISABLED|DELETED|EXPIRED|FAILED/i.test(a.status))
      .at(-1);
    if (!hit) {
      throw new Error(`还没在 Composio 看到「${toolkit}」已连接账号。请先在浏览器完成授权，再点确认或「同步账号」。`);
    }
    const existing = (composioCfg.accounts || []).find((a) => a.composioConnectionId === hit.id || a.id === hit.id);
    if (existing) return existing;
    const cap = canAddAccount(composioCfg.accounts, toolkit);
    if (!cap.ok) throw new Error(cap.error);
    const acc: ComposioAccount = {
      id: hit.id,
      toolkit,
      label: (input.label || hit.label || toolkit).slice(0, 40),
      connectedAt: Date.now(),
      composioConnectionId: hit.id,
      status: hit.status,
    };
    composioCfg.accounts = [...(composioCfg.accounts || []), acc];
    composioCfg.pendingAuth = (composioCfg.pendingAuth || []).filter((p) => p.toolkit !== toolkit);
    saveComposio();
    // 钉账号后重建 session，让 MCP 工具真正可用
    try {
      const session = await createToolRouterSession(key, {
        userId,
        connectedAccounts: accountsToConnectedMap(composioCfg.accounts),
        manageConnections: true,
      });
      composioCfg.sessionId = session.sessionId;
      composioCfg.mcpUrl = session.mcpUrl;
      saveComposio();
      await attachMcp(session.sessionId, session.mcpUrl);
    } catch { /* 账号已记上；session 可稍后「接通」 */ }
    return acc;
  });

  ipcMain.handle("composio:removeAccount", (_e, id: string) => {
    composioCfg.accounts = (composioCfg.accounts || []).filter((a) => a.id !== id && a.composioConnectionId !== id);
    saveComposio();
    return true;
  });

  ipcMain.handle("composio:checkMcpUrl", (_e, url: string) =>
    isAllowedComposioUrl(String(url || ""), composioCfg.allowedHosts));

  ipcMain.handle("composio:bumpInbound", (_e, kind: "expired" | "overflow" | "pulled", n?: number) => {
    composioCfg.inboundStats = bumpInboundStat(composioCfg.inboundStats, kind, n ?? 1);
    saveComposio();
    return composioCfg.inboundStats;
  });

  ipcMain.handle("composio:openUrl", (_e, url: string) => {
    const u = String(url || "").trim();
    if (!/^https?:\/\//i.test(u)) throw new Error("只打开 http(s)");
    return shell.openExternal(u);
  });

  // ---- Pair R ----
  const ensurePairServer = async () => {
    if (!pairServer) {
      pairServer = new PairServer(pairStore, {
        listInbox: () => deps.inboxList(),
        listBots: () => deps.store.listBots().map((b) => {
          const state = mergeDisplayStates(deps.threadGate.list(b.id).map((x) => x.state));
          return {
            id: b.id, name: b.name, section: b.section || "", chiefOfStaff: !!b.chiefOfStaff, state,
          };
        }),
        listThreads: (botId) => deps.store.listUserThreads(botId).slice(0, 30).map((s) => ({
          id: s.id, title: s.title, updatedAt: s.updatedAt, runState: deps.threadGate.stateOf(s.id),
        })),
        listMessages: (sessionId, limit = 50) => {
          const msgs = deps.store.listMessages(sessionId).slice(-(limit || 50));
          return msgs.map((m) => ({
            id: m.id, role: m.role, from: m.from, kind: m.kind, createdAt: m.createdAt,
            content: typeof m.content === "string" ? m.content.slice(0, 4000) : m.content,
          }));
        },
        respondConsent: (id, decision) => deps.consentRespond(id, decision),
        sendChat: deps.sendChat
          ? (botId, sessionId, text) => deps.sendChat!(botId, sessionId, text)
          : undefined,
        createThread: deps.createThread
          ? (botId, title) => deps.createThread!(botId, title)
          : undefined,
        listBoard: deps.listBoard ? () => deps.listBoard!() : undefined,
        reviewIssue: deps.reviewIssue
          ? (id, decision, note) => deps.reviewIssue!(id, decision, note)
          : undefined,
        transcribeAudio: deps.transcribeAudio
          ? (audioBase64, mime) => deps.transcribeAudio!(audioBase64, mime)
          : undefined,
        synthesizeSpeech: deps.synthesizeSpeech
          ? (text) => deps.synthesizeSpeech!(text)
          : undefined,
        answerChoice: deps.answerChoice
          ? (sessionId, msgId, choiceId, answer) => deps.answerChoice!(sessionId, msgId, choiceId, answer)
          : undefined,
        markDone: deps.markDone
          ? (id) => deps.markDone!(id)
          : undefined,
      });
    }
    if (!pairServer.listeningPort || !pairServer.listeningHttpsPort) {
      const tls = await ensureLocalPairTls(deps.home);
      await pairServer.start(
        "0.0.0.0",
        savedPairPort,
        tls ? { key: tls.key, cert: tls.cert, httpsPort: savedHttpsPort } : undefined,
      );
      let changed = false;
      if (pairServer.listeningPort && pairServer.listeningPort !== savedPairPort) {
        savedPairPort = pairServer.listeningPort;
        changed = true;
      }
      if (pairServer.listeningHttpsPort && pairServer.listeningHttpsPort !== savedHttpsPort) {
        savedHttpsPort = pairServer.listeningHttpsPort;
        changed = true;
      }
      if (changed) persistPairsFile();
    }
    return pairServer;
  };

  // 若已有未吊销的授权手机伴侣，桌面端启动时自动在固定端口拉起 HTTP + HTTPS 双栈伴侣服务
  if (pairStore.list().some((p) => p.active)) {
    void ensurePairServer().catch(() => {});
  }

  const getPairStatus = () => {
    const port = pairServer?.listeningPort || savedPairPort;
    const httpsPort = pairServer?.listeningHttpsPort || savedHttpsPort;
    const nets = detectNetBases(port, pairServer?.listeningHttpsPort || 0);
    const all = pairStore.list();
    return {
      listening: !!pairServer?.listeningPort,
      httpsListening: !!pairServer?.listeningHttpsPort,
      port,
      httpsPort,
      active: all.filter((p) => p.active).length,
      revoked: all.filter((p) => !p.active).length,
      ...nets,
    };
  };

  ipcMain.handle("pair:list", () => pairStore.list());
  ipcMain.handle("pair:create", async (_e, label?: string) => {
    const srv = await ensurePairServer();
    const { lanBase, httpsLanBase, tailscaleBase, tailscaleHttpsBase } = detectNetBases(srv.listeningPort, srv.listeningHttpsPort);
    const created = pairStore.create(label || "手机", lanBase);
    const qrOpts = {
      width: 220,
      margin: 2,
      errorCorrectionLevel: "M" as const,
      color: { dark: "#0f172a", light: "#ffffff" },
    };
    const tokParam = encodeURIComponent(created.token);
    const qrDataUrl = await QRCode.toDataURL(created.pairUrl, qrOpts);
    const httpsUrl = httpsLanBase ? `${httpsLanBase}/pair?t=${tokParam}` : undefined;
    const httpsQrDataUrl = httpsUrl ? await QRCode.toDataURL(httpsUrl, qrOpts) : undefined;
    const tailscaleUrl = (tailscaleHttpsBase || tailscaleBase)
      ? `${tailscaleHttpsBase || tailscaleBase}/pair?t=${tokParam}`
      : undefined;
    const tailscaleQrDataUrl = tailscaleUrl ? await QRCode.toDataURL(tailscaleUrl, qrOpts) : undefined;
    return {
      ...created,
      qrDataUrl,
      httpsUrl,
      httpsQrDataUrl,
      tailscaleUrl,
      tailscaleQrDataUrl,
      port: srv.listeningPort,
      httpsPort: srv.listeningHttpsPort,
    };
  });
  ipcMain.handle("pair:revoke", (_e, id: string) => pairStore.revoke(String(id)));
  ipcMain.handle("pair:pruneRevoked", () => pairStore.pruneRevoked());
  ipcMain.handle("pair:ensureServer", async () => {
    await ensurePairServer();
    return getPairStatus();
  });
  ipcMain.handle("pair:status", () => getPairStatus());

  // ---- Sections / Chief S ----
  ipcMain.handle("sections:list", () => deps.store.listDepartments());
  ipcMain.handle(
    "sections:upsert",
    (
      _e,
      input: {
        name: string;
        mission?: string;
        boundaryNote?: string;
        color?: string;
        defaultCwd?: string;
      },
    ) => {
      const saved = deps.store.upsertDepartment(input);
      deps.sendUi?.("app:changed", "bots");
      return saved;
    },
  );
  ipcMain.handle("sections:rename", (_e, from: string, to: string) => {
    const cleanFrom = String(from || "").trim();
    const cleanTo = String(to || "").trim();
    const next = renameSection(deps.store.listBots(), cleanFrom, cleanTo);
    for (const b of next) {
      const cur = deps.store.getBot(b.id);
      if (!cur) continue;
      deps.store.saveBot({
        ...cur,
        section: b.section ?? undefined,
        managedSections: b.managedSections,
      });
    }
    if (cleanFrom && cleanTo && cleanFrom !== cleanTo) {
      deps.store.renameDepartment(cleanFrom, cleanTo);
      deps.memory?.renameNamespace?.(`section:${cleanFrom}`, `section:${cleanTo}`);
    }
    deps.sendUi?.("app:changed", "bots");
    return true;
  });
  ipcMain.handle("sections:delete", (_e, name: string) => {
    const cleanName = String(name || "").trim();
    const next = deleteSection(deps.store.listBots(), cleanName);
    for (const b of next) {
      const cur = deps.store.getBot(b.id);
      if (!cur) continue;
      const row = { ...cur } as typeof cur & { section?: string; managedSections?: string[] };
      if (!b.section) delete row.section;
      else row.section = b.section;
      row.managedSections = b.managedSections;
      deps.store.saveBot(row);
    }
    if (cleanName) deps.store.deleteDepartment(cleanName);
    deps.sendUi?.("app:changed", "bots");
    return true;
  });
  ipcMain.handle(
    "sections:batchConfigure",
    (
      _e,
      sectionName: string,
      patch: {
        agentCwd?: string | null;
        permissionMode?: "ask" | "auto" | "always";
        mission?: string;
        boundaryNote?: string;
        color?: string;
      },
    ) => {
      const sec = String(sectionName || "").trim();
      if (
        sec &&
        (patch.agentCwd !== undefined ||
          patch.mission !== undefined ||
          patch.boundaryNote !== undefined ||
          patch.color !== undefined)
      ) {
        deps.store.upsertDepartment({
          name: sec,
          ...(patch.agentCwd !== undefined ? { defaultCwd: patch.agentCwd ? String(patch.agentCwd).trim() : "" } : {}),
          ...(patch.mission !== undefined ? { mission: patch.mission } : {}),
          ...(patch.boundaryNote !== undefined ? { boundaryNote: patch.boundaryNote } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
        });
      }
      const targets = deps.store.listBots().filter((b) => (b.section || "").trim() === sec);
      let updated = 0;
      for (const b of targets) {
        if (patch.agentCwd !== undefined) {
          const cwd = patch.agentCwd ? String(patch.agentCwd).trim() : "";
          deps.store.saveBot({
            ...b,
            agentCwd: cwd || undefined,
            agentDirs: cwd ? [...new Set([cwd, ...(b.agentDirs ?? [])])] : b.agentDirs,
          });
          if (cwd && deps.consent && !isStrictReadOnlyBot(b)) {
            deps.consent.grantCliAgentPath(b.id, cwd);
            deps.consent.grantTermOpenPath(b.id, cwd);
          }
        }
        if (patch.permissionMode && deps.consent && !isStrictReadOnlyBot(b)) {
          deps.consent.setPermissionMode(b.id, patch.permissionMode);
        }
        updated++;
      }
      deps.sendUi?.("app:changed", "bots");
      return { ok: true, count: updated };
    },
  );
  ipcMain.handle("chief:faults", (_e, chiefId: string) => {
    const chief = deps.store.getBot(chiefId);
    if (!chief) throw new Error("bot 不存在");
    const bots = deps.store.listBots();
    const threads = bots.flatMap((b) =>
      deps.store.listUserThreads(b.id).slice(0, 20).map((s) => {
        let state: string = deps.threadGate.stateOf(s.id);
        let summary = s.title || "部门运行异常";
        let at = s.updatedAt;
        if (state === "idle") {
          const msgs = deps.store.listMessages(s.id).filter((m) => m.kind !== "event");
          const last = msgs[msgs.length - 1];
          if (last && last.role === "assistant") {
            const txt = contentText(last.content).trim();
            if (last.meta?.interrupted) {
              state = "stopped";
              summary = `${s.title || "会话"} · 上次运行中断`;
              at = last.createdAt;
            } else if (/^\s*❌/.test(txt)) {
              state = "error";
              summary = txt.replace(/^\s*❌\s*/, "").slice(0, 140) || "执行报错";
              at = last.createdAt;
            }
          }
        }
        return {
          sessionId: s.id,
          botId: b.id,
          title: s.title,
          summary,
          at,
          state,
        };
      }),
    );
    return {
      managed: managedSectionsOf(chief),
      faults: faultsForChief(chief, bots, threads),
    };
  });
  ipcMain.handle("chief:proposeConfig", (_e, chiefId: string, targetBotId: string, proposal: string) => {
    const chief = deps.store.getBot(chiefId);
    const target = deps.store.getBot(targetBotId);
    if (!chief || !target) throw new Error("bot 不存在");
    if (!canManageBot(chief, target)) throw new Error("你不是该部门的 Chief，不能提议改配置");
    return { text: proposeConfigMessage(chief.name, target.name, String(proposal || "").slice(0, 500)) };
  });
  ipcMain.handle("chief:retryThread", async (_e, chiefId: string, sessionId: string) => {
    const chief = deps.store.getBot(chiefId);
    const sess = deps.store.getSession(sessionId);
    if (!chief || !sess) throw new Error("找不到会话");
    const target = deps.store.getBot(sess.botId);
    if (!target || !canManageBot(chief, target)) throw new Error("无权重试该部门线程");
    // 标记 stopped 后由用户/UI 再发；此处只清 gate 并返回可打开的 sid
    deps.threadGate.setState(sessionId, "stopped");
    deps.resources.releaseSession(sessionId);
    deps.sendUi?.("threads:changed", { botId: sess.botId });
    return { ok: true, sessionId, botId: sess.botId };
  });

  // ---- Places T ----
  ipcMain.handle("places:list", () => {
    const inbox = deps.inboxList() as { needs?: unknown[] };
    const localPending = needsCount({ needs: (inbox?.needs || []) as never });
    const views = places.views((p) =>
      (p.kind === "local" || p.id === places.active().id) ? localPending : 0);
    return { places: views, show: shouldShowPlacesBar(places.list()), activeId: places.active().id };
  });
  ipcMain.handle("places:add", (_e, input: { name: string; kind: "profile" | "remote"; path?: string; url?: string; token?: string; color?: string }) => {
    const row = places.add(input);
    deps.sendUi?.("places:changed", {});
    return { id: row.id, name: row.name, color: row.color, kind: row.kind };
  });
  ipcMain.handle("places:remove", (_e, id: string) => {
    const ok = places.remove(id);
    if (ok) deps.sendUi?.("places:changed", {});
    return ok;
  });
  ipcMain.handle("places:update", (_e, id: string, patch: { name?: string; color?: string; url?: string; token?: string; path?: string }) => {
    const row = places.patch(String(id || ""), patch ?? {});
    if (!row) throw new Error("地点不存在");
    deps.sendUi?.("places:changed", {});
    return { id: row.id, name: row.name, color: row.color, kind: row.kind };
  });
  ipcMain.handle("places:probe", async (_e, id: string) => {
    const row = places.list().find((p) => p.id === String(id || ""));
    if (!row) return { ok: false, latencyMs: 0, error: "节点不存在" };
    if (row.kind === "local") return { ok: true, latencyMs: 0, detail: "本机主工作区在线" };
    if (row.kind === "profile") {
      const ok = Boolean(row.path && existsSync(row.path));
      return { ok, latencyMs: 0, detail: ok ? `本机目录就绪` : "目录尚未初始化（切换时将自动创建）" };
    }
    if (!row.url) return { ok: false, latencyMs: 0, error: "未配置访问地址" };
    const t0 = Date.now();
    try {
      const headers: Record<string, string> = {};
      if (row.token) headers.Authorization = `Bearer ${row.token}`;
      const res = await fetch(row.url, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
      });
      const latencyMs = Date.now() - t0;
      return {
        ok: res.status < 500,
        status: res.status,
        latencyMs,
        detail: `HTTP ${res.status} · ${latencyMs}ms`,
      };
    } catch (e) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });
  ipcMain.handle("places:pickDir", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择隔离工作区数据目录（HARNESS_HOME）",
      properties: ["openDirectory", "createDirectory"],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle("places:switch", (_e, id: string) => {
    const row = places.switchTo(id);
    deps.sendUi?.("places:changed", {});
    if (row.kind === "profile") {
      return {
        ok: true,
        kind: row.kind,
        path: row.path || null,
        message: `切换到「${row.name}」需要用该配置档重启（HARNESS_HOME，数据不与当前合并）。`,
        needsRelaunch: true,
      };
    }
    if (row.kind === "remote") {
      return {
        ok: true,
        kind: row.kind,
        url: row.url || null,
        message: `远程地点「${row.name}」：可打开其地址；本窗仍是本机库，数据不合并。`,
        needsRelaunch: false,
        openUrl: row.url || null,
      };
    }
    return { ok: true, kind: row.kind, message: `已回到「${row.name}」`, needsRelaunch: false };
  });

  /** T2：本机另一配置档 — 设 HARNESS_HOME 后 relaunch */
  ipcMain.handle("places:relaunch", (_e, id: string) => {
    const row = places.list().find((p) => p.id === id);
    if (!row || row.kind !== "profile" || !row.path) {
      throw new Error("只能重启到本机配置档地点");
    }
    const target = String(row.path).trim();
    if (!target) throw new Error("地点路径为空");
    mkdirSync(target, { recursive: true });
    places.switchTo(id);
    process.env.HARNESS_HOME = target;
    app.relaunch({ args: process.argv.slice(1) });
    app.exit(0);
    return { ok: true };
  });

  ipcMain.handle("places:openUrl", (_e, url: string) => {
    const u = String(url || "").trim();
    if (!/^https?:\/\//i.test(u)) throw new Error("只打开 http(s) 地址");
    return shell.openExternal(u);
  });

  // resource lock inspect (debug / host panel)
  ipcMain.handle("resources:list", () =>
    deps.resources.list().map(({ key, holder }) => ({
      key,
      botId: holder.botId,
      sessionId: holder.sessionId,
      user: !!holder.user,
      since: holder.since,
    })));

  return {
    composioAllowedHosts: () => composioCfg.allowedHosts || [],
    isComposioUrlOk: (url: string) => isAllowedComposioUrl(url, composioCfg.allowedHosts),
    resources: deps.resources,
    releaseHost: () => deps.resources.release(RESOURCE_KEY_HOST, { user: true }),
  };
}
