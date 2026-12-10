/* 记忆、技能、定时任务、MCP 工具的管理接口（设置页用） */
import { dialog, ipcMain } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { memoryStats, memoRewriteMessages, type MemorySystem } from "../../core/memory-system";
import { draftSkillWithAI, BUILTIN_SKILL_TEMPLATES, parseSkill, type SkillRegistry } from "../../core/skill-registry";
import { skillFromText } from "../../core/bot-runtime";
import type { Store } from "../../core/store";
import type { Scheduler } from "../../core/scheduler";
import type { McpClient, McpServerConfig } from "../../core/mcp-client";
import { ensureBuiltinMcpServers, isBuiltinMcpId, mcpServersForClient } from "../../core/builtin-mcp";
import type { ProviderCenter } from "../../core/provider-center";
import type { ToolExecutor } from "../../core/tool-executor";
import type { AgentStatus } from "../../core/types";
import { registerCloudInboundTokens, unregisterCloudInboundTokens } from "../../core/share-bridge";
import { buildCalendarEvents, startOfLocalDay, statusLabel, type CalView } from "../../core/routine-calendar";

export function registerKnowledgeIpc(deps: { store: Store; memory: MemorySystem; skills: SkillRegistry; scheduler: Scheduler; mcp: McpClient; providers: ProviderCenter; executor: ToolExecutor; statuses: Map<string, AgentStatus>; home: string; onMcpRemoved?: (serverId: string) => void }) {
  const { store, memory, skills, scheduler, mcp, providers, executor, statuses, home, onMcpRemoved } = deps;
  const syncRegister = (token?: string | null) => {
    if (!token) return;
    void registerCloudInboundTokens([token]).catch(() => {});
  };
  const syncUnregister = (token?: string | null) => {
    if (!token) return;
    void unregisterCloudInboundTokens([token]).catch(() => {});
  };
  ipcMain.handle("memory:list", (_e, botId: string) => memory.list(botId));
  ipcMain.handle("memory:stats", (_e, botId: string) => {
    return memoryStats(memory.list(botId));
  });
  ipcMain.handle("memory:search", (_e, botId: string, q: string) => memory.search(botId, q, 10));
  ipcMain.handle("memory:retrieve", async (_e, botId: string, q: string) => { const r = await memory.retrieve(botId, q, 10); return r; });
  ipcMain.handle("memory:namespaces", () => memory.namespaces());
  ipcMain.handle("memory:memo", (_e, ns: string) => memory.memoOf(ns));
  ipcMain.handle("memory:setMemo", (_e, ns: string, text: string) => memory.setMemo(ns, text));
  ipcMain.handle("memory:rewriteMemo", async (_e, ns: string) => {
    const p = providers.getDefault();
    if (!p) throw new Error("无默认 provider，无法生成总结");
    return memory.rewriteMemo(ns, async (cur, recent) => {
      const msg = memoRewriteMessages(cur, recent);
      const r = await providers.complete(p, { system: msg.system, user: msg.user });
      return r.text.trim() || cur;
    });
  });
  ipcMain.handle("memory:merge", (_e, ns: string) => memory.mergeDuplicate(ns));
  ipcMain.handle("memory:evict", (_e, ns: string, budget: number) => memory.evict(ns, budget));
  ipcMain.handle("tools:run", async (_e, tool: string, args: any) => executor.run(tool, args));
  ipcMain.handle("mcp:list", () => mcp.listTools());
  ipcMain.handle("mcp:servers", () => mcp.status());
  /** 保存 MCP server 列表到 config 并重连（删除远程 MCP 时自动清理对应 OAuth 2.1 令牌） */
  ipcMain.handle("mcp:saveServers", async (_e, servers: McpServerConfig[]) => {
    const prevIds = new Set(((store.readConfig().mcpServers as McpServerConfig[] | undefined) ?? []).map((s) => s.id));
    // 内置电脑操控不可删：UI 若漏传也会被补回
    const next = ensureBuiltinMcpServers(servers.filter((s) => !isBuiltinMcpId(s.id) || s.builtin !== false), home);
    const nextIds = new Set(next.map((s) => s.id));
    for (const oldId of prevIds) {
      if (!nextIds.has(oldId)) onMcpRemoved?.(oldId);
    }
    store.writeConfig({ ...store.readConfig(), mcpServers: next });
    await mcp.reload(mcpServersForClient(next, home));
    return mcp.status();
  });
  ipcMain.handle("mcp:call", async (_e, serverId: string, tool: string, args: any) => mcp.callTool(serverId, tool, args));
  ipcMain.handle("mcp:ping", async (_e, serverId: string) => mcp.pingServer(String(serverId || "")));
  ipcMain.handle("mcp:resources", (_e, serverId?: string) => mcp.listResources(serverId ? String(serverId) : undefined));
  ipcMain.handle("mcp:readResource", async (_e, serverId: string, uri: string) => mcp.readResource(String(serverId || ""), String(uri || "")));
  ipcMain.handle("mcp:prompts", (_e, serverId?: string) => mcp.listPrompts(serverId ? String(serverId) : undefined));
  ipcMain.handle("mcp:getPrompt", async (_e, serverId: string, name: string, args?: Record<string, string>) =>
    mcp.getPrompt(String(serverId || ""), String(name || ""), args ?? {}),
  );
  ipcMain.handle("mcp:diagnostics", (_e, serverId?: string) => mcp.diagnostics(serverId ? String(serverId) : undefined));
  /** 单 Server 增量更新/重连（不重启其他在线 MCP 进程） */
  ipcMain.handle("mcp:reloadServer", async (_e, server: McpServerConfig) => {
    const cur = ensureBuiltinMcpServers((store.readConfig().mcpServers as McpServerConfig[] | undefined) ?? [], home);
    const next = ensureBuiltinMcpServers([...cur.filter((s) => s.id !== server.id), server], home);
    store.writeConfig({ ...store.readConfig(), mcpServers: next });
    const resolved = mcpServersForClient(next, home).find((s) => s.id === server.id) ?? server;
    return mcp.reloadServer(resolved);
  });
  ipcMain.handle("mcp:serversAll", () => {
    const cfg = (store.readConfig().mcpServers as McpServerConfig[] | undefined) ?? [];
    const all = ensureBuiltinMcpServers(cfg, home);
    const live = mcp.status();
    return all.map((s) => {
      const st = live.find((x) => x.id === s.id);
      return {
        ...s,
        tools: st?.tools ?? 0,
        resources: st?.resources ?? 0,
        prompts: st?.prompts ?? 0,
        latencyMs: st?.latencyMs,
        stderrTail: st?.stderrTail,
        error: s.enabled === false ? undefined : st?.error,
        connected: s.enabled !== false && !!st && !st.error,
      };
    });
  });
  ipcMain.handle("status:list", () => [...statuses.values()]);
  ipcMain.handle("memory:add", (_e, botId: string, entry: any) => memory.add(botId, entry));
  ipcMain.handle("memory:update", (_e, nsOrBotId: string, id: string, content: string, kind?: string) =>
    memory.update(nsOrBotId, id, String(content || "").trim(), kind as any));
  ipcMain.handle("memory:delete", (_e, botId: string, id: string) => memory.delete(botId, id));
  ipcMain.handle("memory:autoDream", async (_e, nsOrBotId: string, opts?: { removeIds?: string[]; rewriteMemo?: boolean }) => {
    const res = memory.autoDream(nsOrBotId, Array.isArray(opts?.removeIds) ? opts!.removeIds : []);
    let memoUpdated = false;
    if (opts?.rewriteMemo && memory.durableEntries(nsOrBotId).length >= 2) {
      const p = providers.getDefault();
      if (p) {
        try {
          await memory.rewriteMemo(nsOrBotId, async (cur, recent) => {
            const msg = memoRewriteMessages(cur, recent);
            const r = await providers.complete(p, { system: msg.system, user: msg.user });
            return r.text.trim() || cur;
          });
          memoUpdated = true;
        } catch { /* 无可用 LLM 时仍保留合并与冲突诊断结果 */ }
      }
    }
    return { ...res, memoUpdated };
  });
  /** 从其它助手导入记忆：每行一条，或 JSON 数组 [{kind,content}] */
  ipcMain.handle("memory:import", (_e, botId: string, payload: string | Array<{ kind?: string; content: string }>, opts?: { namespace?: string }) => {
    const ns = opts?.namespace;
    const items: Array<{ kind: string; content: string }> = [];
    if (typeof payload === "string") {
      const trimmed = payload.trim();
      if (trimmed.startsWith("[")) {
        try {
          const arr = JSON.parse(trimmed) as unknown;
          if (Array.isArray(arr)) {
            for (const x of arr) {
              if (x && typeof x === "object" && typeof (x as { content?: unknown }).content === "string") {
                const kind = String((x as { kind?: string }).kind || "fact");
                items.push({ kind: ["rule", "preference", "fact", "event", "note", "summary"].includes(kind) ? kind : "fact", content: (x as { content: string }).content.trim() });
              }
            }
          }
        } catch { /* fall through to lines */ }
      }
      if (!items.length) {
        for (const line of trimmed.split(/\n+/)) {
          const c = line.replace(/^[-*•\d.)\s]+/, "").trim();
          if (c.length >= 2) items.push({ kind: "fact", content: c });
        }
      }
    } else if (Array.isArray(payload)) {
      for (const x of payload) {
        const c = String(x?.content ?? "").trim();
        if (c.length < 2) continue;
        const kind = String(x?.kind || "fact");
        items.push({ kind: ["rule", "fact", "event", "note", "summary"].includes(kind) ? kind : "fact", content: c });
      }
    }
    let n = 0;
    for (const it of items.slice(0, 200)) {
      memory.add(botId, { kind: it.kind as any, content: it.content, tags: ["import"], source: "manual", namespace: ns });
      n++;
    }
    return { ok: true, count: n };
  });
  const checkBinAvailable = (binName: string): boolean => {
    const clean = binName.trim();
    if (!clean) return true;
    const dirs = [
      join(homedir(), ".local/bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      ...(process.env.PATH ?? "").split(delimiter),
    ];
    for (const d of dirs) {
      if (!d) continue;
      if (existsSync(join(d, clean))) return true;
    }
    return false;
  };

  ipcMain.handle("skills:list", () =>
    skills.list().map((s) => ({
      ...s,
      isBuiltinTemplate: Boolean(BUILTIN_SKILL_TEMPLATES[s.key]),
      requiresStatus: (s.requires ?? []).map((bin) => ({ bin, ok: checkBinAvailable(bin) })),
    })),
  );
  ipcMain.handle("skills:create", async (_e, text: string) => {
    const ask = text.replace(/^\s*(?:创建|新增|加一个|做一个)\s*(?:技能|skill)\s*[:：为是]?\s*/, "").trim() || text;
    const p = providers.get(store.listBots().find((b) => b.isMaster)?.providerId ?? "") ?? providers.getDefault();
    if (p) {
      const draft = await draftSkillWithAI(ask, (req) => providers.complete(p, req)).catch(() => null);
      if (draft) return skills.save(draft);
    }
    const parsed = skillFromText(`创建技能：${ask}`);
    if (!parsed) throw new Error("没听懂要创建的技能，试试：自动周报，每周五总结本周工作");
    return skills.create(parsed.key, parsed.markdown);
  });
  ipcMain.handle("skills:createRaw", (_e, key: string, markdown: string) => skills.create(key, markdown));
  ipcMain.handle("skills:setEnabled", (_e, key: string, enabled: boolean) => skills.setEnabled(key, enabled));
  ipcMain.handle("skills:delete", (_e, key: string) => skills.delete(key));
  ipcMain.handle("skills:forBot", (_e, botId: string) => skills.visibleTo(botId));
  ipcMain.handle("skills:save", (_e, input: { key?: string; name: string; description: string; body: string; owner?: string; enabled?: boolean; always?: boolean; requires?: string[] }) => skills.save(input));
  ipcMain.handle("skills:importFile", async (_e, rawMarkdown?: string, suggestedKey?: string) => {
    let md = typeof rawMarkdown === "string" ? rawMarkdown : "";
    let keySeed = suggestedKey || "";
    if (!md.trim()) {
      const picked = await dialog.showOpenDialog({
        title: "导入技能 Markdown 文件（SKILL.md）",
        properties: ["openFile"],
        filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }],
      });
      if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
      const filePath = picked.filePaths[0];
      md = readFileSync(filePath, "utf8");
      const base = basename(filePath, ".md");
      keySeed = base.toLowerCase() === "skill" ? basename(join(filePath, "..")) : base;
    }
    const parsed = parseSkill(keySeed || "imported-skill", "import.md", md);
    if (parsed) {
      const saved = skills.save({
        name: parsed.name,
        description: parsed.description,
        body: parsed.body,
        owner: parsed.owner,
        always: parsed.always,
        requires: parsed.requires,
        enabled: true,
      });
      return { ok: true, skill: saved };
    }
    // 无 frontmatter 时，把首行 H1 当名字、全文当正文自动规范化导入
    const firstHeading = md.match(/^#\s+(.+)$/m)?.[1]?.trim() || keySeed || "导入技能";
    const saved = skills.save({
      name: firstHeading.slice(0, 40),
      description: `导入技能「${firstHeading.slice(0, 40)}」，按正文规范执行。`,
      body: md,
      enabled: true,
    });
    return { ok: true, skill: saved };
  });
  ipcMain.handle("skills:templates", () =>
    Object.entries(BUILTIN_SKILL_TEMPLATES).map(([key, md]) => {
      const parsed = parseSkill(key, key, md);
      return {
        key,
        name: parsed?.name ?? key,
        description: parsed?.description ?? "",
        installed: !!skills.get(key),
      };
    }),
  );
  ipcMain.handle("skills:installTemplate", (_e, key: string, botId?: string) => {
    const md = BUILTIN_SKILL_TEMPLATES[key];
    if (!md) throw new Error(`没有模板「${key}」`);
    const parsed = parseSkill(key, key, md);
    if (!parsed) throw new Error(`模板「${key}」格式无效`);
    if (botId) {
      return skills.save({
        name: parsed.name,
        description: parsed.description,
        body: parsed.body,
        owner: botId,
      });
    }
    const existing = skills.get(key);
    if (existing) return existing;
    return skills.create(key, md);
  });
  ipcMain.handle("tasks:list", (_e, botId?: string) => botId ? scheduler.listForBot(botId) : scheduler.list());
  /** G12 L1：例行日历事件 */
  ipcMain.handle("tasks:calendar", (_e, opts?: { view?: CalView; botId?: string | null; day?: number }) => {
    const view = opts?.view ?? "day";
    const now = Date.now();
    const start = opts?.day ? startOfLocalDay(opts.day) : startOfLocalDay(now);
    const events = buildCalendarEvents(scheduler.list(), { view, now, botId: opts?.botId, startOfDay: start });
    return {
      view,
      start,
      events: events.map((e) => ({ ...e, statusLabel: statusLabel(e.status) })),
    };
  });
  ipcMain.handle("tasks:create", (_e, input: any) => {
    const t = scheduler.create(input);
    syncRegister(t.webhookToken);
    return t;
  });
  ipcMain.handle("tasks:update", (_e, id: string, patch: Record<string, unknown>) => scheduler.patchPublic(id, patch));
  ipcMain.handle("tasks:delete", (_e, id: string) => {
    const prev = scheduler.get(id)?.webhookToken;
    scheduler.delete(id);
    syncUnregister(prev);
  });
  ipcMain.handle("tasks:setEnabled", (_e, id: string, enabled: boolean) => scheduler.setEnabled(id, enabled));
  // 立刻返回「执行中」，避免 UI 等整轮对话（可长达数分钟）把界面卡住
  ipcMain.handle("tasks:runNow", async (_e, id: string) => scheduler.runNow(id, { wait: false }));
  ipcMain.handle("tasks:ensureWebhook", (_e, id: string) => {
    const t = scheduler.ensureWebhookToken(id);
    syncRegister(t?.webhookToken);
    return t;
  });
  ipcMain.handle("tasks:rotateWebhook", (_e, id: string) => {
    const prev = scheduler.get(id)?.webhookToken;
    const t = scheduler.rotateWebhookToken(id);
    syncUnregister(prev);
    syncRegister(t?.webhookToken);
    return t;
  });
  ipcMain.handle("tasks:clearWebhook", (_e, id: string) => {
    const prev = scheduler.get(id)?.webhookToken;
    const t = scheduler.clearWebhookToken(id);
    syncUnregister(prev);
    return t;
  });
}
