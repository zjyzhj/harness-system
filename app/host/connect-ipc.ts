/**
 * Vault / Contacts / Logins / Webhooks / Connect 网关与短链桥 IPC（从 app/main.ts 拆出）
 */
import { ipcMain } from "electron";
import type { ConnectorStore } from "../../core/connectors";
import { CONNECT_INSTALL_CARDS } from "../../core/connectors";
import type { ContactStore } from "../../core/contacts";
import type { LoginStore } from "../../core/login-store";
import type { Vault } from "../../core/vault";
import {
  clearShareBridgeCreds,
  deleteShareBridgeLink,
  listShareBridgeLinks,
  probeShareBridge,
  saveShareBridgeCreds,
  shareBridgeStatus,
} from "../../core/share-bridge";
import {
  clearCloudflareCreds,
  cloudflareCredsStatus,
  provisionShareBridge,
  saveCloudflareCreds,
} from "../../core/share-bridge-provision";

export interface ConnectIpcDeps {
  appRoot: string;
  vault: Vault;
  contacts: ContactStore;
  logins: LoginStore;
  connectors: ConnectorStore;
  gatewaySnapshot: () => any;
  applyGatewaySettings: (input: {
    enabled: boolean;
    port?: number;
    host?: string;
    allowRemote?: boolean;
    requireHmac?: boolean;
  }) => Promise<any>;
  copyGatewayMsgToken: () => any;
  rotateGatewayMsgToken: () => Promise<any>;
}

export function registerConnectIpc(deps: ConnectIpcDeps) {
  const {
    appRoot,
    vault,
    contacts,
    logins,
    connectors,
    gatewaySnapshot,
    applyGatewaySettings,
    copyGatewayMsgToken,
    rotateGatewayMsgToken,
  } = deps;

  ipcMain.handle("vault:list", (_e, query?: string) => (query ? vault.search(query) : vault.list()));
  ipcMain.handle("vault:catalog", () => vault.catalog());
  ipcMain.handle("contacts:list", () => contacts.list());
  ipcMain.handle("contacts:upsert", (_e, input: { id?: string; name: string; email?: string; phone?: string; address?: string; hint?: string; note?: string }) =>
    contacts.upsert(input));
  ipcMain.handle("contacts:remove", (_e, id: string) => contacts.remove(id));
  ipcMain.handle("logins:list", () => logins.list());
  ipcMain.handle("logins:upsert", (_e, input: { id?: string; website: string; username: string; password?: string; hint?: string; note?: string }) =>
    logins.upsert(input));
  ipcMain.handle("logins:remove", (_e, id: string) => logins.remove(id));
  ipcMain.handle("connectors:listWebhooks", () => connectors.listWebhooks());
  ipcMain.handle("connectors:upsertWebhook", (_e, input: { id?: string; name: string; url: string; note?: string; headers?: Record<string, string> }) =>
    connectors.upsertWebhook(input));
  ipcMain.handle("connectors:removeWebhook", (_e, id: string) => connectors.removeWebhook(id));
  ipcMain.handle("connect:cards", () => CONNECT_INSTALL_CARDS);
  ipcMain.handle("connect:gateway", () => gatewaySnapshot());
  ipcMain.handle("connect:setGateway", async (_e, input: {
    enabled: boolean;
    port?: number;
    host?: string;
    allowRemote?: boolean;
    requireHmac?: boolean;
  }) => applyGatewaySettings(input ?? { enabled: false }));
  ipcMain.handle("connect:probeGateway", async () => {
    const info = gatewaySnapshot();
    if (!info.running || !info.port) return { ok: false, error: "网关未在运行", info };
    try {
      const host = info.host || "127.0.0.1";
      const r = await fetch(`http://${host}:${info.port}/health`, { signal: AbortSignal.timeout(3000) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean };
      return { ok: r.ok && j.ok !== false, status: r.status, info };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), info };
    }
  });
  ipcMain.handle("connect:gatewayMsgToken", () => copyGatewayMsgToken());
  ipcMain.handle("connect:rotateGatewayMsgToken", async () => rotateGatewayMsgToken());
  ipcMain.handle("connect:shareBridge", () => ({
    ...shareBridgeStatus(),
    cloudflare: cloudflareCredsStatus(),
  }));
  ipcMain.handle("connect:saveShareBridge", (_e, input: { base: string; putKey?: string; ttlDays?: number }) =>
    saveShareBridgeCreds(input ?? { base: "" }));
  ipcMain.handle("connect:clearShareBridge", () => clearShareBridgeCreds());
  ipcMain.handle("connect:probeShareBridge", async () => probeShareBridge());
  ipcMain.handle("connect:cloudflare", () => cloudflareCredsStatus());
  ipcMain.handle("connect:saveCloudflare", (_e, input: { apiToken?: string; accountId?: string }) =>
    saveCloudflareCreds(input ?? {}));
  ipcMain.handle("connect:clearCloudflare", () => clearCloudflareCreds());
  ipcMain.handle("connect:provisionShareBridge", async (_e, input?: { apiToken?: string; accountId?: string; subdomain?: string; ttlDays?: number }) =>
    provisionShareBridge({
      appRoot,
      apiToken: input?.apiToken,
      accountId: input?.accountId,
      subdomain: input?.subdomain,
      ttlDays: input?.ttlDays,
    }));
  ipcMain.handle("connect:listShareLinks", async () => listShareBridgeLinks());
  ipcMain.handle("connect:deleteShareLink", async (_e, id: string) => {
    await deleteShareBridgeLink(id);
    return { ok: true };
  });
}
