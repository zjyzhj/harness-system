import { describe, expect, test } from "bun:test";
import {
  accountsToConnectedMap,
  createToolRouterSession,
  listConnectedAccounts,
  createConnectedAccountLink,
} from "../core/composio-client";

function mockFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  return (async (url: string | URL, init?: RequestInit) => {
    const r = handler(String(url), init);
    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

describe("composio-client", () => {
  test("createToolRouterSession reads session_id + mcp.url", async () => {
    const fetchImpl = mockFetch(() => ({
      body: {
        session_id: "sess_1",
        mcp: { url: "https://mcp.composio.dev/tool-router/sess_1", headers: { "x-api-key": "k" } },
      },
    }));
    const r = await createToolRouterSession("key", { userId: "u1" }, fetchImpl);
    expect(r.sessionId).toBe("sess_1");
    expect(r.mcpUrl).toContain("sess_1");
    expect(r.mcpHeaders["x-api-key"]).toBe("k");
  });

  test("listConnectedAccounts maps toolkit/status", async () => {
    const fetchImpl = mockFetch(() => ({
      body: {
        items: [
          { id: "ca_1", toolkit: { slug: "gmail" }, status: "ACTIVE", alias: "work" },
          { id: "ca_2", toolkit_slug: "github", status: "DISABLED" },
        ],
      },
    }));
    const rows = await listConnectedAccounts("key", "u1", fetchImpl);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "ca_1", toolkit: "gmail", label: "work" });
  });

  test("createConnectedAccountLink returns redirect_url", async () => {
    const fetchImpl = mockFetch(() => ({
      body: { redirect_url: "https://connect.example/oauth", connected_account_id: "ca_x" },
    }));
    const r = await createConnectedAccountLink("key", { userId: "u1", authConfigId: "ac_1" }, fetchImpl);
    expect(r.redirectUrl).toContain("oauth");
    expect(r.connectedAccountId).toBe("ca_x");
  });

  test("accountsToConnectedMap only pins composioConnectionId", () => {
    expect(accountsToConnectedMap([
      { id: "local", toolkit: "gmail" },
      { id: "ca_1", toolkit: "gmail", composioConnectionId: "ca_1" },
      { id: "x", toolkit: "github", composioConnectionId: "ca_2" },
    ])).toEqual({ gmail: ["ca_1"], github: ["ca_2"] });
  });
});
