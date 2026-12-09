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
  generatePipelineDraft,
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
  notifyDesktop?: (input: { title: string; body: string }) => Promise<void> | void;
}

export function registerIntegrationsAndPipelinesIpc(deps: IntegrationsPipelinesDeps) {
  const { home, store, board, secrets, mcp, allMcpServers, runtime, channelBridges, sendUi, notifyDesktop } = deps;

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
      error: s.error,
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
      const clientTarget = mcpServersForClient(servers, home).find((s) => s.id === nextServer.id) ?? nextServer;
      const st = await mcp.reloadServer(clientTarget);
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
    mcp.disconnectServer(serverId);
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
    async (_e, id: string, kv: Record<string, string>, opts?: { pathArg?: string }) => {
      const spec = getIntegrationSpec(String(id || ""));
      if (!spec) return { ok: false, error: `未知应用集成：${id}` };
      for (const [k, v] of Object.entries(kv || {})) {
        const val = String(v || "").trim();
        if (val) {
          const field = spec.secrets?.find((s) => s.secretKey === k);
          secrets.set(k, val, field?.label || k, { note: `${spec.name} 应用集成密钥` });
        }
      }
      // 若更新了目录/数据库路径参数，同步写回 mcpServers 配置
      let servers = allMcpServers();
      if (spec.kind === "mcp" && spec.mcp?.pathArgIndex !== undefined && opts?.pathArg?.trim()) {
        const serverId = spec.mcp.serverId;
        const idx = spec.mcp.pathArgIndex;
        const nextPath = opts.pathArg.trim();
        const updated = servers.map((s) => {
          if (s.id !== serverId) return s;
          const nextArgs = [...(s.args ?? spec.mcp!.args)];
          nextArgs[idx] = nextPath;
          return { ...s, args: nextArgs };
        });
        servers = ensureBuiltinMcpServers(updated, home);
        store.writeConfig({ ...store.readConfig(), mcpServers: servers });
      }
      // 单 Server 增量热重载，避免断开其他正在工作的 MCP 进程
      const clientList = mcpServersForClient(servers, home);
      const targetSrv = spec.mcp ? clientList.find((s) => s.id === spec.mcp!.serverId) : undefined;
      const st = targetSrv ? await mcp.reloadServer(targetSrv) : undefined;
      sendUi("app:changed", "integrations");
      return { ok: true, connected: st ? !st.error : undefined, tools: st?.tools, error: st?.error };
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
    const clientTarget = mcpServersForClient(servers, home).find((s) => s.id === serverId) ?? exists;
    const st = await mcp.reloadServer(clientTarget);
    sendUi("app:changed", "integrations");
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
    runStep: async ({ pipelineId, pipelineName, step, prompt, signal }) => {
      const bot =
        (step.botId ? store.getBot(step.botId) : undefined) ??
        store.listBots().find((b) => b.isMaster) ??
        store.listBots()[0];
      if (!bot) throw new Error("本机尚未配置可用的智能体");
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
        { onBlock: () => {}, unattended: true, signal },
      );
      sendUi("messages:new", { sessionId, from: bot.id, to: "user" });
      return { text: r.text, sessionId };
    },
    notifyChannel: async (channelId, text) => {
      const r = await channelBridges.testSend(channelId, text);
      return r.ok;
    },
    notifyDesktop,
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
        notifyCondition?: string;
        notifyDesktopOnFinish?: boolean;
        createIssueOnFinish?: boolean;
      },
    ) => pipelines.upsert(input),
  );
  ipcMain.handle("pipelines:setEnabled", (_e, id: string, enabled: boolean) =>
    pipelines.setEnabled(String(id || ""), !!enabled),
  );
  ipcMain.handle("pipelines:remove", (_e, id: string) => pipelines.remove(String(id || "")));
  ipcMain.handle("pipelines:cancel", (_e, id: string) => pipelines.cancelRun(String(id || "")));
  ipcMain.handle("pipelines:generateDraft", (_e, prompt: string) =>
    generatePipelineDraft(String(prompt || ""), store.listBots()),
  );
  ipcMain.handle(
    "pipelines:runNow",
    async (_e, id: string, payloadOrOpts?: string | { payload?: string; file?: string }) => {
      const opts =
        typeof payloadOrOpts === "string"
          ? { payload: payloadOrOpts }
          : payloadOrOpts && typeof payloadOrOpts === "object"
            ? payloadOrOpts
            : { payload: "用户在面板手动一键触发" };
      return pipelines.triggerPipeline(String(id || ""), {
        payload: opts.payload || (opts.file ? `模拟文件测试：${opts.file}` : "用户在面板手动一键触发"),
        file: opts.file || undefined,
      });
    },
  );
  ipcMain.handle("pipelines:pickDir", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择要监听的本地目录或 Git 仓库",
      properties: ["openDirectory"],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  ipcMain.handle("pipelines:pickFile", async () => {
    const r = await dialog.showOpenDialog({
      title: "选择用于试跑流水线的测试文件",
      properties: ["openFile"],
    });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });

  return { pipelines };
}
