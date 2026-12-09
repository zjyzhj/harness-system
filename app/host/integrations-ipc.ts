/**
 * 全域应用集成中心（Integrations Hub）+ 事件驱动自动化流水线（Event Pipelines）IPC 注册模块
 */
import { app, dialog, ipcMain } from "electron";
import {
  buildIntegrationMcpConfig,
  getIntegrationSpec,
  resolveIntegrationStatuses,
} from "../../core/integrations-catalog";
import {
  isMacosPlatform,
  runMacosNativeAction,
  type MacosNativeModuleId,
} from "../../core/macos-native-tools";
import {
  EventPipelineManager,
  PIPELINE_BLUEPRINTS,
  type PipelineStepConfig,
  type PipelineTriggerConfig,
} from "../../core/event-pipelines";
import { ensureBuiltinMcpServers, mcpServersForClient } from "../../core/builtin-mcp";
import type { McpClient, McpServerConfig } from "../../core/mcp-client";
import type { SecretStore } from "../../core/secret-store";
import type { Store } from "../../core/store";
import type { IssueBoard } from "../../core/issue-board";
import type { BotRuntime } from "../../core/bot-runtime";
import type { ChannelBridgeManager } from "../../core/channel-bridge";

export interface IntegrationsPipelinesDeps {
  home: string;
  store: Store;
  board?: IssueBoard;
  secrets: SecretStore;
  mcp: McpClient;
  allMcpServers: () => McpServerConfig[];
  runtime: BotRuntime;
  channelBridges: ChannelBridgeManager;
  sendUi: (channel: string, payload: unknown) => void;
}

export function registerIntegrationsAndPipelinesIpc(deps: IntegrationsPipelinesDeps) {
  const { home, store, board, secrets, mcp, allMcpServers, runtime, channelBridges, sendUi } = deps;

  const readMacosFlags = (): Record<string, boolean> => {
    const cfg = store.readConfig() as Record<string, unknown>;
    const raw = cfg.macosNativeModules;
    return raw && typeof raw === "object" ? { ...(raw as Record<string, boolean>) } : {};
  };

  const writeMacosFlags = (next: Record<string, boolean>) => {
    store.writeConfig({ ...(store.readConfig() as Record<string, unknown>), macosNativeModules: next });
  };

  // ==================== 全域应用集成中心 IPC ====================
  ipcMain.handle("integrations:list", () => {
    const existingSecretKeys = new Set(secrets.list().map((s) => s.name));
    const mcpServers = allMcpServers();
    const mcpLiveStatus = mcp.status().map((s) => ({
      id: s.id,
      connected: !s.error && s.enabled !== false,
      tools: s.tools,
    }));
    const items = resolveIntegrationStatuses({
      isMacos: isMacosPlatform(),
      macosEnabledMap: readMacosFlags(),
      mcpServers,
      mcpLiveStatus,
      existingSecretKeys,
    });
    return {
      isMacos: isMacosPlatform(),
      items,
      readyCount: items.filter((x) => x.ready).length,
      installedCount: items.filter((x) => x.installed).length,
    };
  });

  ipcMain.handle(
    "integrations:install",
    async (
      _e,
      id: string,
      opts?: { secrets?: Record<string, string>; pathArg?: string },
    ) => {
      const spec = getIntegrationSpec(String(id || ""));
      if (!spec) return { ok: false, error: `未知应用集成：${id}` };

      if (spec.kind === "macos_native") {
        const flags = readMacosFlags();
        flags[spec.macosModule || spec.id] = true;
        writeMacosFlags(flags);
        sendUi("app:changed", "integrations");
        return { ok: true, name: spec.name };
      }

      if (opts?.secrets && typeof opts.secrets === "object") {
        for (const [k, v] of Object.entries(opts.secrets)) {
          const val = String(v || "").trim();
          if (val) {
            const field = spec.secrets?.find((s) => s.secretKey === k);
            secrets.set(k, val, field?.label || k, { note: `${spec.name} 应用集成密钥` });
          }
        }
      }

      const nextServer = buildIntegrationMcpConfig(spec, { pathArg: opts?.pathArg });
      const cur = allMcpServers();
      const servers = ensureBuiltinMcpServers(
        [...cur.filter((s) => s.id !== nextServer.id), nextServer],
        home,
      );
      store.writeConfig({ ...store.readConfig(), mcpServers: servers });
      await mcp.reload(mcpServersForClient(servers, home));
      const st = mcp.status().find((s) => s.id === nextServer.id);
      sendUi("app:changed", "integrations");
      return {
        ok: true,
        name: spec.name,
        serverId: nextServer.id,
        connected: !!st && !st.error,
        tools: st?.tools ?? 0,
        error: st?.error,
      };
    },
  );

  ipcMain.handle("integrations:uninstall", async (_e, id: string) => {
    const spec = getIntegrationSpec(String(id || ""));
    if (!spec) return { ok: false, error: `未知应用集成：${id}` };
    if (spec.kind === "macos_native") {
      const flags = readMacosFlags();
      flags[spec.macosModule || spec.id] = false;
      writeMacosFlags(flags);
      sendUi("app:changed", "integrations");
      return { ok: true };
    }
    const serverId = spec.mcp!.serverId;
    const cur = allMcpServers();
    const servers = ensureBuiltinMcpServers(cur.filter((s) => s.id !== serverId), home);
    store.writeConfig({ ...store.readConfig(), mcpServers: servers });
    await mcp.reload(mcpServersForClient(servers, home));
    sendUi("app:changed", "integrations");
    return { ok: true };
  });

  ipcMain.handle("integrations:toggleMacos", (_e, moduleId: MacosNativeModuleId, enabled: boolean) => {
    const flags = readMacosFlags();
    flags[String(moduleId)] = !!enabled;
    writeMacosFlags(flags);
    sendUi("app:changed", "integrations");
    return { ok: true, enabled: !!enabled };
  });

  ipcMain.handle(
    "integrations:saveSecrets",
    async (_e, id: string, kv: Record<string, string>) => {
      const spec = getIntegrationSpec(String(id || ""));
      if (!spec) return { ok: false, error: `未知应用集成：${id}` };
      for (const [k, v] of Object.entries(kv || {})) {
        const val = String(v || "").trim();
        if (val) {
          const field = spec.secrets?.find((s) => s.secretKey === k);
          secrets.set(k, val, field?.label || k, { note: `${spec.name} 应用集成密钥` });
        }
      }
      // 同步刷新 MCP 连接以便新密钥立即生效
      const servers = allMcpServers();
      await mcp.reload(mcpServersForClient(servers, home));
      sendUi("app:changed", "integrations");
      return { ok: true };
    },
  );

  ipcMain.handle("integrations:test", async (_e, id: string) => {
    const spec = getIntegrationSpec(String(id || ""));
    if (!spec) return { ok: false, detail: `未知集成：${id}`, latencyMs: 0 };

    if (spec.kind === "macos_native" && spec.macosModule) {
      const r = await runMacosNativeAction(spec.macosModule, "list", { limit: 6 });
      return {
        ok: r.ok,
        detail: r.ok ? r.output : r.error || "调用失败",
        latencyMs: r.latencyMs,
      };
    }

    const t0 = Date.now();
    const serverId = spec.mcp!.serverId;
    const servers = allMcpServers();
    const exists = servers.find((s) => s.id === serverId);
    if (!exists) {
      return { ok: false, detail: "尚未安装此 MCP 集成，请先点击一键安装", latencyMs: Date.now() - t0 };
    }
    await mcp.reload(mcpServersForClient(servers, home));
    const st = mcp.status().find((s) => s.id === serverId);
    if (st && !st.error) {
      return {
        ok: true,
        detail: `已连通 MCP「${st.name}」，在线可用工具 ${st.tools} 个`,
        latencyMs: Date.now() - t0,
      };
    }
    return {
      ok: false,
      detail: st?.error || "MCP 进程未就绪，请检查本机 npx/uvx 环境或所需密钥",
      latencyMs: Date.now() - t0,
    };
  });

  ipcMain.handle(
    "integrations:runMacos",
    async (_e, moduleId: MacosNativeModuleId, action: string, args?: Record<string, unknown>) =>
      runMacosNativeAction(moduleId, action, args || {}),
  );

  // ==================== 事件驱动多智能体自动化流水线 IPC ====================
  const pipelines = new EventPipelineManager(home, {
    runStep: async ({ pipelineId, pipelineName, step, prompt }) => {
      const bot =
        (step.botId ? store.getBot(step.botId) : undefined) ??
        store.listBots().find((b) => b.isMaster) ??
        store.listBots()[0];
      if (!bot) throw new Error("本机尚未配置可用的智能体");
      // 每次流水线步骤使用独立隔离的 sessionId，避免跨次触发、并发触发或同 Bot 多步骤互相污染上下文
      const runSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const sessionId = `pipe-${pipelineId}-${step.id || bot.id}-${runSuffix}`;
      store.ensureSession(sessionId, bot.id, `流水线 · ${pipelineName} · ${step.title || step.id || bot.name}`);
      const r = await runtime.handleStream(
        {
          bot,
          from: "user",
          text: prompt,
          sessionId,
          history: [],
        },
        { onBlock: () => {}, unattended: true },
      );
      sendUi("messages:new", { sessionId, from: bot.id, to: "user" });
      return r.text;
    },
    notifyChannel: async (channelId, text) => {
      const r = await channelBridges.testSend(channelId, text);
      return r.ok;
    },
    createIssue: async ({ title, description, assigneeBotId }) => {
      if (!board) return;
      board.create({
        title,
        description,
        priority: "medium",
        assigneeBotId,
      });
      sendUi("issues:changed", {});
    },
    onChange: () => sendUi("app:changed", "pipelines"),
  });

  pipelines.startAll();
  app.on("before-quit", () => pipelines.stopAll());

  ipcMain.handle("pipelines:list", () => pipelines.list());
  ipcMain.handle("pipelines:blueprints", () => PIPELINE_BLUEPRINTS);
  ipcMain.handle("pipelines:runs", (_e, pipelineId?: string, limit?: number) =>
    pipelines.listRuns(pipelineId ? String(pipelineId) : undefined, limit ? Number(limit) : 30),
  );
  ipcMain.handle(
    "pipelines:upsert",
    (
      _e,
      input: {
        id?: string;
        name: string;
        description?: string;
        enabled?: boolean;
        trigger: PipelineTriggerConfig;
        steps: PipelineStepConfig[];
        notifyChannelId?: string;
        createIssueOnFinish?: boolean;
      },
    ) => pipelines.upsert(input),
  );
  ipcMain.handle("pipelines:setEnabled", (_e, id: string, enabled: boolean) =>
    pipelines.setEnabled(String(id || ""), !!enabled),
  );
  ipcMain.handle("pipelines:remove", (_e, id: string) => pipelines.remove(String(id || "")));
  ipcMain.handle(
    "pipelines:runNow",
    async (_e, id: string, payload?: string) =>
      pipelines.triggerPipeline(String(id || ""), { payload: payload || "用户在面板手动一键触发" }),
  );
  ipcMain.handle("pipelines:pickDir", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择要监听的本地目录或 Git 仓库",
      properties: ["openDirectory"],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });

  return { pipelines };
}
