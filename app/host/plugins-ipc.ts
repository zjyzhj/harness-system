/**
 * G21 插件微内核与四源开放插件市场 Electron 主进程 IPC 宿主桥接
 */
import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_STARTER_TEMPLATES } from "../../core/builtin-plugins";
import { ensureBuiltinMcpServers, mcpServersForClient } from "../../core/builtin-mcp";
import type { BudgetGovernor } from "../../core/budget-governor";
import type { McpClient, McpServerConfig } from "../../core/mcp-client";
import {
  OpenEcosystemClient,
  materializeMcpServerConfig,
  type OpenEcosystemItem,
  type OpenEcosystemSource,
} from "../../core/open-ecosystem";
import {
  convertExternalSkillFileToMarkdown,
  detectDshCordisShimCandidate,
  detectMcpRuntimes,
  discoverLocalEcosystem,
  parseExternalPluginFiles,
  preflightMcpServer,
  readLocalExternalPackageDir,
  sanitizeExternalMcpForImport,
} from "../../core/external-ecosystem-importer";
import {
  STARTER_ECOSYSTEM_BUNDLES,
  buildEcosystemProfile,
  buildMcpWrapperPluginFiles,
  checkEcosystemUpdates,
  parseEcosystemProfile,
} from "../../core/ecosystem-pulse";
import type { McpOAuthManager } from "../../core/mcp-oauth";
import type { PluginKernel } from "../../core/plugin-kernel";
import type { PluginMarketplace } from "../../core/plugin-marketplace";
import type {
  NoCodePluginSpec,
  PluginExecutionMode,
  PluginPermission,
} from "../../core/plugin-types";
import type { ProviderCenter } from "../../core/provider-center";
import type { SecretStore } from "../../core/secret-store";
import type { SkillRegistry } from "../../core/skill-registry";
import type { Store } from "../../core/store";

export interface PluginsIpcDeps {
  home: string;
  store: Store;
  kernel: PluginKernel;
  marketplace: PluginMarketplace;
  providers: ProviderCenter;
  skills: SkillRegistry;
  secrets: SecretStore;
  mcp: McpClient;
  mcpOAuth: McpOAuthManager;
  allMcpServers: () => McpServerConfig[];
  governor?: BudgetGovernor;
  getMainWin: () => BrowserWindow | null;
  sendUi: (channel: string, payload: unknown) => void;
}

export function registerPluginsIpc(deps: PluginsIpcDeps) {
  const { home, store, kernel, marketplace, providers, skills, secrets, mcp, mcpOAuth, allMcpServers, governor, getMainWin, sendUi } = deps;
  const openEco = new OpenEcosystemClient({ homeDir: home });
  const activeInstallJobs = new Map<string, { abort: AbortController; skipAiRequested: boolean; canceled: boolean }>();
  let safeModeSavedIds: string[] | null = null;

  const emitInstallProgress = (payload: {
    jobId: string;
    targetName: string;
    kind: "plugin" | "mcp" | "skill" | "dsh";
    step: number;
    totalSteps: number;
    percent: number;
    label: string;
    detail?: string;
    status: "running" | "done" | "error" | "canceled";
    canSkipAi?: boolean;
    result?: Record<string, unknown>;
  }) => {
    sendUi("plugins:install-progress", { ...payload, at: Date.now() });
  };

  ipcMain.handle(
    "ecosystem:cancelInstall",
    (_e, jobId: string, opts?: { fallbackInstant?: boolean }) => {
      const job = activeInstallJobs.get(String(jobId || ""));
      if (!job) return { ok: false };
      if (opts?.fallbackInstant) {
        job.skipAiRequested = true;
      } else {
        job.canceled = true;
      }
      try {
        job.abort.abort(opts?.fallbackInstant ? "skip_ai" : "user_canceled");
      } catch {
        /* ignore */
      }
      return { ok: true };
    },
  );

  ipcMain.handle("plugins:snapshot", () => ({
    installed: kernel.list(),
    catalog: marketplace.catalog(),
    registries: marketplace.listRegistries(),
    templates: PLUGIN_STARTER_TEMPLATES,
    security: kernel.securitySnapshot(),
    statusBarItems: kernel.listStatusBarItems(),
    composerActions: kernel.listComposerActions(),
    safeMode: { active: safeModeSavedIds !== null, savedCount: safeModeSavedIds?.length ?? 0 },
  }));

  ipcMain.handle("plugins:safeModeToggle", async (_e, enable: boolean) => {
    if (enable) {
      const enabledIds = kernel.list().filter((p) => p.enabled).map((p) => p.id);
      safeModeSavedIds = enabledIds;
      for (const id of enabledIds) {
        await kernel.setEnabled(id, false).catch(() => {});
      }
      sendUi("app:changed", "plugins");
      return { ok: true, active: true, affected: enabledIds.length };
    }
    const toRestore = safeModeSavedIds ?? [];
    safeModeSavedIds = null;
    for (const id of toRestore) {
      await kernel.setEnabled(id, true).catch(() => {});
    }
    sendUi("app:changed", "plugins");
    return { ok: true, active: false, affected: toRestore.length };
  });

  ipcMain.handle(
    "plugins:install",
    async (
      _e,
      specifier: string,
      opts?: { approvePermissions?: boolean; secrets?: Record<string, string> },
    ) => {
      const res = await marketplace.install(specifier, opts);
      if (res.ok) sendUi("app:changed", "plugins");
      return res;
    },
  );

  ipcMain.handle("plugins:uninstall", async (_e, pluginId: string, opts?: { purgeData?: boolean }) => {
    await kernel.uninstall(String(pluginId || ""), { purgeData: Boolean(opts?.purgeData) });
    sendUi("app:changed", "plugins");
    return { ok: true };
  });

  ipcMain.handle("plugins:setEnabled", async (_e, pluginId: string, enabled: boolean) => {
    const view = await kernel.setEnabled(String(pluginId || ""), Boolean(enabled));
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view };
  });

  ipcMain.handle("plugins:setExecutionMode", async (_e, pluginId: string, mode: PluginExecutionMode) => {
    const safeMode: PluginExecutionMode = mode === "in-process" ? "in-process" : "worker";
    const view = await kernel.setExecutionMode(String(pluginId || ""), safeMode);
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view };
  });

  ipcMain.handle("plugins:setDevWatch", async (_e, pluginId: string, devWatch: boolean) => {
    const view = await kernel.setDevWatch(String(pluginId || ""), Boolean(devWatch));
    return { ok: true, plugin: view };
  });

  ipcMain.handle("plugins:trustWorkspace", async (_e, pluginId: string) => {
    const view = await kernel.trustWorkspacePlugin(String(pluginId || ""));
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view };
  });

  ipcMain.handle("plugins:reload", async (_e, pluginId: string) => {
    const view = await kernel.reload(String(pluginId || ""));
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view };
  });

  ipcMain.handle("plugins:grantPermission", async (_e, pluginId: string, permission: PluginPermission) => {
    const view = await kernel.grantPermissionAndReload(String(pluginId || ""), permission);
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view };
  });

  ipcMain.handle(
    "plugins:updateConfig",
    async (
      _e,
      pluginId: string,
      configPatch: Record<string, unknown>,
      secretPatch?: Record<string, string>,
    ) => {
      const view = await kernel.updateConfig(
        String(pluginId || ""),
        configPatch ?? {},
        secretPatch,
      );
      sendUi("app:changed", "plugins");
      return { ok: true, plugin: view };
    },
  );

  ipcMain.handle("plugins:healthcheck", async (_e, pluginId: string) => {
    return kernel.healthcheck(String(pluginId || ""));
  });

  ipcMain.handle(
    "plugins:fork",
    async (_e, sourceId: string, opts?: { newId?: string; newName?: string }) => {
      // 若尚未安装源官方插件，先静默安装再克隆二开，做到任何市场卡片都能直接点「一键二开」
      if (!kernel.get(sourceId)) {
        const pre = await marketplace.install(sourceId, { approvePermissions: true });
        if (!pre.ok) return { ok: false, error: pre.error || "无法拉取源插件以进行二开" };
      }
      const forked = await kernel.forkPlugin(String(sourceId || ""), opts);
      sendUi("app:changed", "plugins");
      return { ok: true, plugin: forked };
    },
  );

  ipcMain.handle(
    "plugins:createNoCode",
    async (_e, spec: NoCodePluginSpec, secrets?: Record<string, string>) => {
      const res = await marketplace.createFromNoCode(spec, secrets);
      if (res.ok) sendUi("app:changed", "plugins");
      return res;
    },
  );

  ipcMain.handle("plugins:readFiles", (_e, pluginId: string) => {
    const files = marketplace.previewFiles(String(pluginId || ""));
    if (!files) throw new Error(`未找到插件源码：${pluginId}`);
    return { files };
  });

  ipcMain.handle(
    "plugins:writeFile",
    async (_e, pluginId: string, relPath: string, content: string, autoReload = true) => {
      const view = await kernel.writePluginFile(
        String(pluginId || ""),
        String(relPath || ""),
        String(content ?? ""),
        Boolean(autoReload),
      );
      sendUi("app:changed", "plugins");
      return { ok: true, plugin: view };
    },
  );

  ipcMain.handle(
    "plugins:testTool",
    async (_e, pluginId: string, toolName: string, args?: Record<string, unknown>) => {
      return kernel.testTool(String(pluginId || ""), String(toolName || ""), args ?? {});
    },
  );

  ipcMain.handle(
    "plugins:executeCommand",
    async (_e, pluginId: string, commandId: string, args?: Record<string, unknown>) => {
      const output = await kernel.executeCommand(
        String(pluginId || ""),
        String(commandId || ""),
        args,
      );
      return { ok: true, output };
    },
  );

  ipcMain.handle(
    "plugins:renderPanel",
    async (_e, pluginId: string, panelId: string, themeMode?: "light" | "dark") => {
      return kernel.renderPanelDocument(
        String(pluginId || ""),
        String(panelId || ""),
        themeMode === "light" ? "light" : "dark",
      );
    },
  );

  ipcMain.handle(
    "plugins:panelRpc",
    async (_e, pluginId: string, method: string, params?: Record<string, unknown>) => {
      const result = await kernel.callPanelRpc(String(pluginId || ""), String(method || ""), params);
      return { ok: true, result };
    },
  );

  ipcMain.handle(
    "plugins:addRegistry",
    async (_e, input: { name: string; indexUrl: string; trusted?: boolean }) => {
      const reg = marketplace.addRegistry(input);
      await marketplace.syncRegistries(true).catch(() => {});
      sendUi("app:changed", "plugins");
      return { ok: true, registry: reg };
    },
  );

  ipcMain.handle("plugins:removeRegistry", (_e, id: string) => {
    const removed = marketplace.removeRegistry(String(id || ""));
    sendUi("app:changed", "plugins");
    return { ok: true, removed };
  });

  ipcMain.handle("plugins:syncRegistries", async () => {
    const res = await marketplace.syncRegistries(true);
    sendUi("app:changed", "plugins");
    return res;
  });

  ipcMain.handle("plugins:pickLocalDir", async () => {
    const win = getMainWin();
    const r = await dialog.showOpenDialog(win!, {
      title: "选择本地插件工程目录（含 plugin.json）",
      properties: ["openDirectory"],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    return { canceled: false, path: r.filePaths[0] };
  });

  ipcMain.handle("plugins:pickBundleFile", async () => {
    const win = getMainWin();
    const r = await dialog.showOpenDialog(win!, {
      title: "导入 .hplugin.tgz 离线插件包",
      properties: ["openFile"],
      filters: [{ name: "Harness 插件包", extensions: ["tgz", "gz", "hplugin"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    return { canceled: false, path: r.filePaths[0] };
  });

  ipcMain.handle("plugins:exportBundle", (_e, pluginId: string, revealInFinder = true) => {
    const exported = marketplace.exportBundle(String(pluginId || ""));
    if (revealInFinder) {
      try {
        shell.showItemInFolder(exported.path);
      } catch {
        /* headless safe */
      }
    }
    return { ok: true, ...exported };
  });

  /**
   * 第 2 阶 + 人话报错一键自愈：AI 一句话创建插件 / 连续微调 / 自动修复报错并热挂载
   */
  ipcMain.handle(
    "plugins:aiGenerate",
    async (
      _e,
      prompt: string,
      opts?: { existingPluginId?: string; fixErrorOnly?: boolean },
    ) => {
      const instruction = String(prompt || "").trim();
      const existingId = opts?.existingPluginId?.trim();
      const existingView = existingId ? kernel.get(existingId) : null;
      const existingFiles = existingId ? marketplace.previewFiles(existingId) : null;

      const candidates = providers.list();
      const picked = governor
        ? governor.routeProvider("coding", candidates).provider ?? providers.getDefault()
        : providers.getDefault();

      if (!picked) {
        // 离线无模型兜底：直接用零代码编译器为用户生成一个立即可跑的骨架插件，绝不死路！
        const fallback = await marketplace.createFromNoCode({
          id: existingId,
          name: existingView?.manifest.name || instruction.slice(0, 18) || "自定义智能插件",
          description: instruction || "由本地离线向导生成的自定义插件（可在源码编辑器中继续定制）",
          panel: { enabled: true, title: "自定义插件面板", layout: "requests_log" },
          promptRule: {
            enabled: true,
            kind: "volatile",
            content: `【自定义插件上下文】${instruction || "已激活本地自定义扩展"}`,
          },
        });
        sendUi("app:changed", "plugins");
        return { ...fallback, offlineFallback: true };
      }

      const systemPrompt = `你是 Harness Bot 插件架构师（对标 DeepSeek Harness Cordis 插件契约）。
请根据用户需求生成或修改一个完整可运行的插件，严格只输出一个 JSON 对象（不要包裹 markdown 代码块以外的多余解释）：
{
  "id": "kebab-case-id",
  "name": "中文名称",
  "description": "一句话功能说明",
  "permissions": ["tools", "ui", "storage"],
  "panelTitle": "右侧舞台面板标题（若需要面板）",
  "code": "export default function apply(ctx) { ... }",
  "panelHtml": "<div class=\\"h-card\\">...</div><script>...</script>"
}
插件 SDK 契约：
- ctx.tools.register({ name, description, readOnly, sideEffect: "none"|"write"|"network"|"exec", schema: { type: "object", properties: {...} }, async execute(args) { return { output: "...", openPanelId?: "main" }; } })
- ctx.hooks.on("beforePrompt"|"beforeToolCall"|"afterToolCall", fn)（需声明 "hooks:read" 或 "hooks:intercept"）
- ctx.storage.get(key, fallback) / ctx.storage.set(key, val)（需声明 "storage"）
- ctx.fetch(url, init)（需声明 "net"）
- ctx.ui.onRpc(method, fn) & ctx.ui.emit(event, payload)（需声明 "ui"）
- 面板 HTML 内置 window.harnessPlugin.rpc(method, params)、window.harnessPlugin.onEvent(cb)、window.harnessPlugin.sendToBot(text)，并预置 .h-card / .h-btn / .h-btn-primary / .h-input / .h-table / .h-badge 样式类。
- 严禁使用 child_process、eval、new Function 或 process.env。`;

      const userPayload = existingFiles
        ? `请在以下已有插件基础上修改或修复问题：
【用户诉求】${instruction || "请修复下方运行报错并确保正常热挂载"}
${existingView?.diagnostic ? `【当前报错诊断】${existingView.diagnostic.rawError}` : ""}
【当前文件】
${Object.entries(existingFiles)
  .map(([k, v]) => `--- ${k} ---\n${v}`)
  .join("\n\n")}`
        : `【用户想创建的插件】${instruction}`;

      const completion = await providers.complete(picked, {
        system: systemPrompt,
        user: userPayload,
        signal: AbortSignal.timeout(65_000),
      });

      const jsonRaw = completion.text.match(/\{[\s\S]*\}/)?.[0];
      if (!jsonRaw) {
        return { ok: false, error: "模型未返回合法的插件 JSON 结构，请重试或换用更强编码模型" };
      }

      let parsed: {
        id?: string;
        name?: string;
        description?: string;
        permissions?: PluginPermission[];
        panelTitle?: string;
        code?: string;
        panelHtml?: string;
      };
      try {
        parsed = JSON.parse(jsonRaw);
      } catch (e) {
        return { ok: false, error: `解析模型生成的插件 JSON 失败: ${e instanceof Error ? e.message : String(e)}` };
      }

      const id =
        existingId ||
        String(parsed.id || "ai-plugin")
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "") ||
        `ai-${Date.now().toString(36)}`;
      const name = String(parsed.name || existingView?.manifest.name || id).trim();
      const description = String(parsed.description || existingView?.manifest.description || instruction).trim();
      const code = String(parsed.code || "").trim();
      if (!code) return { ok: false, error: "生成的插件缺少 index.ts 代码" };

      const panelHtml = typeof parsed.panelHtml === "string" ? parsed.panelHtml.trim() : "";
      const perms = new Set<PluginPermission>(
        Array.isArray(parsed.permissions) ? parsed.permissions : ["tools", "storage"],
      );
      if (panelHtml) perms.add("ui");

      const dir = existingView?.dir || join(kernel.pluginsDir, id);
      mkdirSync(dir, { recursive: true });
      const manifest = {
        apiVersion: 1 as const,
        id,
        name,
        version: existingView ? existingView.manifest.version : "0.1.0",
        description,
        author: existingView?.manifest.author || "AI Plugin Studio",
        forkedFrom: existingView?.manifest.forkedFrom,
        main: "index.ts",
        execution: "worker" as const,
        activationEvents: ["onStartup" as const],
        permissions: [...perms],
        ...(panelHtml
          ? {
              contributes: {
                panels: [
                  {
                    id: "main",
                    title: String(parsed.panelTitle || `${name} 面板`),
                    slot: "stage" as const,
                    entry: "ui/index.html",
                  },
                ],
              },
            }
          : {}),
      };

      writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
      writeFileSync(join(dir, "index.ts"), code, "utf8");
      if (panelHtml) {
        mkdirSync(join(dir, "ui"), { recursive: true });
        writeFileSync(join(dir, "ui", "index.html"), panelHtml, "utf8");
      }

      kernel.registerPluginDirectory(dir, {
        source: "created",
        trustTier: "local",
        executionMode: "worker",
        enabled: true,
        devWatch: true,
      });
      const view = await kernel.reload(id);
      sendUi("app:changed", "plugins");
      return { ok: true, plugin: view };
    },
  );

  // ==================== G22 四大公网开源插件生态检索与统一安装通道 ====================

  ipcMain.handle(
    "ecosystem:search",
    async (
      _e,
      query: string,
      opts?: { source?: OpenEcosystemSource; limit?: number },
    ) => {
      const res = await openEco.search(String(query || ""), opts);
      const installedMcpIds = new Set(allMcpServers().map((s) => s.id));
      const installedSkillKeys = new Set(skills.list().map((s) => s.key));
      const installedPluginIds = new Set(kernel.list().map((p) => p.id));
      const items = res.items.map((it) => {
        const installed =
          (it.mcpPlan && installedMcpIds.has(it.mcpPlan.serverId)) ||
          (it.clawhubSlug && installedSkillKeys.has(it.clawhubSlug)) ||
          installedPluginIds.has(it.id) ||
          installedPluginIds.has(`dsh-${it.name.replace(/^@[^/]+\//, "").replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase()}`);
        return { ...it, alreadyInstalled: Boolean(installed) };
      });
      return { ...res, items };
    },
  );

  ipcMain.handle(
    "ecosystem:installMcp",
    async (
      _e,
      plan: NonNullable<OpenEcosystemItem["mcpPlan"]>,
      envValues?: Record<string, string>,
      opts?: { jobId?: string },
    ) => {
      if (!plan?.serverId) return { ok: false, error: "无效的 MCP 安装方案" };
      const jobId = opts?.jobId || `mcp-${plan.serverId}-${Date.now().toString(36)}`;
      emitInstallProgress({
        jobId,
        targetName: plan.name,
        kind: "mcp",
        step: 1,
        totalSteps: 3,
        percent: 25,
        label: "正在校验运行环境并加密写入密钥…",
        detail: plan.url || `${plan.command} ${(plan.args ?? []).join(" ")}`,
        status: "running",
      });

      const pre = preflightMcpServer({ command: plan.command, args: plan.args, url: plan.url });
      if (!pre.ok) {
        emitInstallProgress({
          jobId,
          targetName: plan.name,
          kind: "mcp",
          step: 1,
          totalSteps: 3,
          percent: 100,
          label: pre.hint || "本机缺少运行依赖",
          detail: pre.installCmd ? `建议先运行：${pre.installCmd}` : undefined,
          status: "error",
        });
        return { ok: false, error: pre.hint, missingBin: pre.missingBin, installCmd: pre.installCmd };
      }

      const { config, secretsToSave } = materializeMcpServerConfig(plan, envValues ?? {});
      for (const sec of secretsToSave) {
        secrets.set(sec.key, sec.value, sec.label, { note: `MCP 市场一键安装密钥 (${plan.name})` });
      }
      const cur = allMcpServers();
      const merged = ensureBuiltinMcpServers(
        [...cur.filter((s) => s.id !== config.id), config],
        home,
      );
      store.writeConfig({ ...store.readConfig(), mcpServers: merged });

      emitInstallProgress({
        jobId,
        targetName: plan.name,
        kind: "mcp",
        step: 2,
        totalSteps: 3,
        percent: 65,
        label: plan.command === "npx" || plan.command === "uvx" ? "正在拉取运行包并建立 MCP 2025 握手…" : "正在建立 MCP 2025 握手连接…",
        detail: "首次拉包可能需要数秒，完成后将自动发现全部工具",
        status: "running",
      });

      const resolved = mcpServersForClient(merged, home).find((s) => s.id === config.id) ?? config;
      const st = await mcp.reloadServer(resolved);
      const discoveredTools = mcp.listTools().filter((t) => t.serverId === config.id).map((t) => t.name);
      sendUi("app:changed", "mcp");
      sendUi("app:changed", "integrations");

      const out = {
        ok: true,
        jobId,
        serverId: config.id,
        name: config.name,
        connected: !st.error,
        tools: st.tools,
        toolNames: discoveredTools,
        resources: st.resources,
        prompts: st.prompts,
        latencyMs: st.latencyMs,
        error: st.error,
        stderrTail: st.stderrTail,
      };
      emitInstallProgress({
        jobId,
        targetName: plan.name,
        kind: "mcp",
        step: 3,
        totalSteps: 3,
        percent: 100,
        label: st.error ? "配置已保存，但连接时遇到问题" : `已连通 · 发现 ${st.tools} 个可用工具`,
        detail: st.error || (discoveredTools.length ? `工具：${discoveredTools.slice(0, 4).join("、")}${discoveredTools.length > 4 ? "…" : ""}` : undefined),
        status: st.error ? "error" : "done",
        result: out,
      });
      return out;
    },
  );

  ipcMain.handle("ecosystem:installClawHub", async (_e, slug: string) => {
    const cleanSlug = String(slug || "").trim();
    if (!cleanSlug) return { ok: false, error: "缺少 ClawHub 技能 slug" };
    const fetched = await openEco.fetchClawHubSkillMarkdown(cleanSlug);
    const key = fetched.slug.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 40) || "clawhub-skill";
    const skill = skills.create(key, fetched.markdown);
    sendUi("app:changed", "skills");
    return { ok: true, skill };
  });

  ipcMain.handle(
    "ecosystem:installDsh",
    async (
      _e,
      item: {
        id: string;
        name: string;
        description: string;
        githubRepo?: string;
        npmPackage?: string;
        repositoryUrl?: string;
      },
      opts?: { forceTranspile?: boolean; mode?: "instant" | "ai" | "auto"; jobId?: string },
    ) => {
      const jobId = opts?.jobId || `dsh-${item.name}-${Date.now().toString(36)}`;
      const abort = new AbortController();
      const job = { abort, skipAiRequested: false, canceled: false };
      activeInstallJobs.set(jobId, job);

      const report = (
        step: number,
        percent: number,
        label: string,
        extra?: { detail?: string; status?: "running" | "done" | "error" | "canceled"; canSkipAi?: boolean; result?: Record<string, unknown> },
      ) => {
        emitInstallProgress({
          jobId,
          targetName: item.name,
          kind: "dsh",
          step,
          totalSteps: 4,
          percent,
          label,
          detail: extra?.detail,
          status: extra?.status ?? "running",
          canSkipAi: extra?.canSkipAi,
          result: extra?.result,
        });
      };

      try {
        report(1, 18, "正在拉取开源仓库信息与文档…", { detail: item.githubRepo || item.name });
        let repoFiles: Record<string, string> = {};
        if (item.githubRepo) {
          try {
            const bundle = await openEco.fetchGithubRepoBundle(item.githubRepo);
            repoFiles = bundle.files;
          } catch {
            /* 若无法直连 raw.githubusercontent.com，仍可基于描述进行适配转译 */
          }
        }
        if (job.canceled) {
          report(1, 100, "已取消安装", { status: "canceled" });
          return { ok: false, canceled: true, error: "已取消安装" };
        }

        report(2, 42, "正在探测原生插件 / SKILL.md / DSH 零改写垫片…", {
          detail: Object.keys(repoFiles).length ? `发现文件：${Object.keys(repoFiles).slice(0, 5).join(", ")}` : "未拉到源码文件，将基于简介适配",
        });

        // 1) 若该仓库本身已是 Harness 原生插件（含 apiVersion:1 的 plugin.json），直接走 GitHub 原生安装
        if (repoFiles["plugin.json"]) {
          try {
            const parsedPj = JSON.parse(repoFiles["plugin.json"]);
            if (parsedPj?.apiVersion === 1 && item.githubRepo) {
              const r = await marketplace.install(`github:${item.githubRepo}`, { approvePermissions: true });
              if (r.ok) {
                sendUi("app:changed", "plugins");
                const out = { ok: true, mode: "native_plugin", plugin: r.plugin };
                report(4, 100, "已原生安装并热挂载到 Worker 沙箱", { status: "done", result: out });
                return out;
              }
            }
          } catch { /* fall through */ }
        }

        // 2) 若仓库含 SKILL.md 且用户未强制转译，直接安装到 SkillRegistry
        if (repoFiles["SKILL.md"] && !opts?.forceTranspile) {
          const key = `dsh-${item.name.replace(/^@[^/]+\//, "").replace(/[^a-z0-9_-]+/gi, "-").toLowerCase().slice(0, 36)}`;
          const skill = skills.create(key, repoFiles["SKILL.md"]);
          sendUi("app:changed", "skills");
          const out = { ok: true, mode: "skill", skill };
          report(4, 100, "已原生安装为 Harness 技能", { status: "done", result: out });
          return out;
        }

        const cleanNameSlug = item.name
          .replace(/^@[^/]+\//, "")
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "-")
          .replace(/^-+|-+$/g, "");
        const slug = (cleanNameSlug.startsWith("dsh-") ? cleanNameSlug : `dsh-${cleanNameSlug}`).slice(0, 38);

        // 2.5) 若源码符合标准 DSH/Cordis 特征且未强制转译，优先免 AI 转译直接通过 Worker DSH 兼容垫片原生运行！
        const shimCandidate = !opts?.forceTranspile ? detectDshCordisShimCandidate(repoFiles) : undefined;
        if (shimCandidate) {
          report(3, 72, "命中 DSH/Cordis 零改写垫片，正在挂载 Worker 沙箱…", { detail: shimCandidate.filename });
          const dir = join(kernel.pluginsDir, slug);
          mkdirSync(dir, { recursive: true });
          const perms: PluginPermission[] = ["tools", "hooks:read"];
          if (shimCandidate.needsNetwork) perms.push("net");
          if (shimCandidate.needsStorage) perms.push("storage");
          const manifest = {
            apiVersion: 1 as const,
            id: slug,
            name: `${item.name} (DSH 原生垫片)`,
            version: "0.1.0",
            description: item.description || `DSH/Cordis 零改写运行 (${shimCandidate.filename})`,
            author: `DSH Shim (${item.githubRepo || item.name})`,
            homepage: item.repositoryUrl,
            main: "index.ts",
            execution: "worker" as const,
            activationEvents: ["onStartup" as const],
            permissions: perms,
          };
          writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
          writeFileSync(join(dir, "index.ts"), shimCandidate.code, "utf8");
          kernel.registerPluginDirectory(dir, {
            source: "created",
            sourceRef: item.repositoryUrl || `dsh:${item.name}`,
            trustTier: "local",
            executionMode: "worker",
            enabled: true,
            devWatch: true,
          });
          const view = await kernel.reload(slug);
          if (view.status === "active") {
            sendUi("app:changed", "plugins");
            const out = { ok: true, mode: "dsh_shim", plugin: view };
            report(4, 100, "⚡ 零改写垫片热挂载成功", { status: "done", result: out });
            return out;
          }
          await kernel.uninstall(slug).catch(() => {});
        }

        const installStructuredFallback = async (reason?: string) => {
          report(4, 88, "正在编译稳定适配版并启动 Worker 沙箱自检…", { detail: reason });
          const dir = join(kernel.pluginsDir, slug);
          mkdirSync(join(dir, "ui"), { recursive: true });
          const safeName = `${item.name} (DSH 适配版)`;
          const safeDesc = String(item.description || `DSH 社区插件 ${item.name} 的 Harness 适配版`).trim();
          const readmeExcerpt = (repoFiles["README_ZH.md"] || repoFiles["README.md"] || safeDesc).slice(0, 2800);
          const manifest = {
            apiVersion: 1 as const,
            id: slug,
            name: safeName,
            version: "0.1.0",
            description: safeDesc,
            author: `DSH Adapted (${item.githubRepo || item.name})`,
            homepage: item.repositoryUrl,
            main: "index.ts",
            execution: "worker" as const,
            activationEvents: ["onStartup" as const],
            permissions: ["tools", "hooks:read", "ui", "storage"] as PluginPermission[],
            contributes: {
              panels: [{ id: "main", title: `${item.name} 控制台`, slot: "stage" as const, entry: "ui/index.html" }],
            },
          };
          const code = `const META = ${JSON.stringify({ id: slug, name: item.name, description: safeDesc, repo: item.repositoryUrl || "" })};
const DOC_SNIPPET = ${JSON.stringify(readmeExcerpt)};

export default function apply(ctx) {
  ctx.hooks.on("beforePrompt", () => {
    const enabled = ctx.storage.get("active", true);
    if (!enabled) return "";
    const customNote = ctx.storage.get("note", "");
    return \`[DSH 插件已挂载 · \${META.name}] \${META.description}\${customNote ? " | 用户偏好: " + customNote : ""}\`;
  });

  ctx.tools.register({
    name: "status",
    description: \`查看或更新已适配 DSH 插件「\${META.name}」的运行状态、配置偏好与使用说明\`,
    readOnly: false,
    sideEffect: "none",
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "toggle", "set_note", "docs"], description: "操作类型" },
        note: { type: "string", description: "自定义配置或偏好说明" },
      },
    },
    async execute(args) {
      const action = String(args?.action || "status");
      if (action === "toggle") {
        const next = !ctx.storage.get("active", true);
        ctx.storage.set("active", next);
        return { output: \`已将 \${META.name} 切换为：\${next ? "启用" : "暂停"}\`, openPanelId: "main" };
      }
      if (action === "set_note") {
        const note = String(args?.note || "");
        ctx.storage.set("note", note);
        return { output: \`已保存 \${META.name} 偏好设置：\${note || "(已清空)"}\`, openPanelId: "main" };
      }
      if (action === "docs") {
        return { output: \`## \${META.name}\\n\${DOC_SNIPPET.slice(0, 1400)}\`, openPanelId: "main" };
      }
      const active = ctx.storage.get("active", true);
      const note = ctx.storage.get("note", "");
      return {
        output: \`插件「\${META.name}」当前\${active ? "运行中" : "已暂停"}。说明：\${META.description}\${note ? "\\n自定义偏好：" + note : ""}\`,
        openPanelId: "main",
      };
    },
  });

  ctx.commands.register({
    id: "open",
    title: \`打开 \${META.name} 面板\`,
    description: META.description,
    async run() {
      return \`已激活 \${META.name}（状态：\${ctx.storage.get("active", true) ? "运行中" : "已暂停"}）\`;
    },
  });

  ctx.ui.onRpc("getState", () => ({
    meta: META,
    active: ctx.storage.get("active", true),
    note: ctx.storage.get("note", ""),
    doc: DOC_SNIPPET,
  }));
  ctx.ui.onRpc("saveState", (p) => {
    if (typeof p?.active === "boolean") ctx.storage.set("active", p.active);
    if (typeof p?.note === "string") ctx.storage.set("note", p.note);
    ctx.ui.setStatusBar?.({
      id: "main",
      text: META.name,
      badge: ctx.storage.get("active", true) ? "运行中" : "已暂停",
      tone: ctx.storage.get("active", true) ? "success" : "neutral",
      panelId: "main",
    });
    return { ok: true };
  });
  ctx.ui.setStatusBar?.({
    id: "main",
    text: META.name,
    badge: ctx.storage.get("active", true) ? "已挂载" : "已暂停",
    tooltip: META.description,
    tone: "accent",
    panelId: "main",
  });
  ctx.ui.registerComposerAction?.({
    id: "open-panel",
    label: META.name.replace(/^dsh-/i, ""),
    description: META.description,
    panelId: "main",
  });
}
`;
          const panelHtml = `<div class="h-card" style="display:flex;flex-direction:column;gap:12px">
  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
    <div>
      <div style="font-size:15px;font-weight:700">${item.name}</div>
      <div style="font-size:12px;opacity:.72">${safeDesc.replace(/</g, "&lt;")}</div>
    </div>
    <span class="h-badge" id="status-badge">运行中</span>
  </div>
  <div style="display:flex;gap:8px;flex-wrap:wrap">
    <button class="h-btn h-btn-primary" id="toggle-btn">切换启停</button>
    <button class="h-btn" id="ask-bot">让 AI 基于此插件协助</button>
  </div>
  <div>
    <div style="font-size:12px;font-weight:600;margin-bottom:6px">自定义配置 / 偏好（本地持久化）</div>
    <textarea class="h-input" id="note" rows="3" placeholder="填写该插件的个性化规则、文案或参数偏好..."></textarea>
    <button class="h-btn" id="save-btn" style="margin-top:6px">保存配置</button>
  </div>
  <details style="font-size:11px;opacity:.8">
    <summary style="cursor:pointer;font-weight:600">查看原 DSH 插件文档摘要</summary>
    <pre id="doc" style="white-space:pre-wrap;margin-top:8px;max-height:220px;overflow:auto"></pre>
  </details>
</div>
<script>
(async function () {
  const s = await window.harnessPlugin.rpc("getState");
  let active = !!s.active;
  const badge = document.getElementById("status-badge");
  const noteEl = document.getElementById("note");
  document.getElementById("doc").textContent = s.doc || "";
  noteEl.value = s.note || "";
  const sync = () => { badge.textContent = active ? "运行中" : "已暂停"; };
  sync();
  document.getElementById("toggle-btn").onclick = async () => {
    active = !active;
    await window.harnessPlugin.rpc("saveState", { active });
    sync();
  };
  document.getElementById("save-btn").onclick = async () => {
    await window.harnessPlugin.rpc("saveState", { note: noteEl.value });
  };
  document.getElementById("ask-bot").onclick = () => {
    window.harnessPlugin.sendToBot("请结合已挂载的 DSH 插件「" + s.meta.name + "」帮我执行相关能力。");
  };
})();
</script>`;
          writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
          writeFileSync(join(dir, "index.ts"), code, "utf8");
          writeFileSync(join(dir, "ui", "index.html"), panelHtml, "utf8");
          kernel.registerPluginDirectory(dir, {
            source: "created",
            sourceRef: item.repositoryUrl || `dsh:${item.name}`,
            trustTier: "local",
            executionMode: "worker",
            enabled: true,
            devWatch: true,
          });
          const view = await kernel.reload(slug);
          sendUi("app:changed", "plugins");
          const out = { ok: true, mode: "adapted_fallback" as const, fallbackReason: reason, plugin: view };
          report(4, 100, "已就绪并热挂载到 Worker 沙箱", { detail: reason, status: "done", result: out });
          return out;
        };

        // 极速秒装模式：直接跳掉慢速 AI 等待，2 秒内拿到立即可用的适配版
        if (opts?.mode === "instant") {
          return await installStructuredFallback("已通过极速秒装生成可用版本（随时可在工坊用 AI 深度定制）");
        }

        const candidates = providers.list();
        const apiFirst = candidates.find((p) => p.kind === "openai-compat" && p.apiKey);
        const picked =
          apiFirst ??
          (governor
            ? governor.routeProvider("coding", candidates).provider ?? providers.getDefault()
            : providers.getDefault());

        if (!picked) {
          return await installStructuredFallback("未配置模型，已生成立即可用的本地结构化适配插件");
        }

        const briefDoc = (repoFiles["README_ZH.md"] || repoFiles["README.md"] || "").slice(0, 1600);
        const briefPkg = (repoFiles["package.json"] || "").slice(0, 600);
        const timeoutMs = apiFirst ? 35_000 : 28_000;

        report(3, 64, `正在用 ${picked.name || picked.model || "模型"} 深度重构为 Harness 插件…`, {
          detail: apiFirst ? "预计 8–20 秒（也可随时点击「跳过 AI 立即秒装」）" : "当前为本地 CLI 模型，若觉得慢可随时点击「跳过 AI 立即秒装」",
          canSkipAi: true,
        });

        const timeoutTimer = setTimeout(() => {
          try { abort.abort("timeout"); } catch { /* ignore */ }
        }, timeoutMs);

        let completionText = "";
        try {
          const completion = await providers.complete(picked, {
            system: `你是 DSH → Harness Bot 插件转译器。只输出一个严格合法的 JSON 对象（不要任何解释或多余文字）：
{"name":"中文名","description":"一句话功能","permissions":["tools","ui","storage"],"panelTitle":"面板标题","code":"export default function apply(ctx){...}","panelHtml":"<div class=\\"h-card\\">...</div><script>...</script>"}
规则：仅用 Harness SDK（ctx.tools.register / ctx.hooks.on / ctx.storage / ctx.fetch / ctx.ui.onRpc / ctx.commands.register）；严禁外部 import/child_process/eval/process.env；工具与面板必须能独立真实运行。`,
            user: `DSH插件：${item.name}\n简介：${item.description}\n仓库：${item.repositoryUrl || ""}\n\n${briefPkg ? `package.json:\n${briefPkg}\n\n` : ""}${briefDoc ? `README摘要:\n${briefDoc}` : ""}`,
            signal: abort.signal,
          });
          completionText = completion.text || "";
        } catch (e) {
          clearTimeout(timeoutTimer);
          if (job.canceled) {
            report(3, 100, "已取消安装", { status: "canceled" });
            return { ok: false, canceled: true, error: "已取消安装" };
          }
          if (job.skipAiRequested) {
            return await installStructuredFallback("已按你的选择跳过 AI 等待，秒装可用适配版");
          }
          return await installStructuredFallback(
            `AI 深度重构较慢已自动切换快速适配（${e instanceof Error ? e.message : String(e)}）`,
          );
        } finally {
          clearTimeout(timeoutTimer);
        }

        if (job.canceled) {
          report(3, 100, "已取消安装", { status: "canceled" });
          return { ok: false, canceled: true, error: "已取消安装" };
        }

        const fenced = completionText.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
        const jsonRaw = (fenced || completionText).match(/\{[\s\S]*\}/)?.[0];
        if (!jsonRaw) {
          return await installStructuredFallback("模型输出非 JSON，已自动切换稳定可运行的适配版");
        }

        let parsed: {
          name?: string;
          description?: string;
          permissions?: PluginPermission[];
          panelTitle?: string;
          code?: string;
          panelHtml?: string;
        };
        try {
          parsed = JSON.parse(jsonRaw);
        } catch {
          return await installStructuredFallback("模型 JSON 解析失败，已自动切换稳定可运行的适配版");
        }
        if (!parsed.code?.trim()) {
          return await installStructuredFallback("模型未生成入口代码，已自动切换稳定可运行的适配版");
        }

        report(4, 88, "正在挂载到 128MB Worker 沙箱并执行启动自检…");
        const panelHtml = typeof parsed.panelHtml === "string" ? parsed.panelHtml.trim() : "";
        const perms = new Set<PluginPermission>(
          Array.isArray(parsed.permissions) ? parsed.permissions : ["tools", "storage"],
        );
        if (panelHtml) perms.add("ui");

        const dir = join(kernel.pluginsDir, slug);
        mkdirSync(dir, { recursive: true });
        const manifest = {
          apiVersion: 1 as const,
          id: slug,
          name: String(parsed.name || `${item.name} (DSH 转译)`).trim(),
          version: "0.1.0",
          description: String(parsed.description || item.description).trim(),
          author: `DSH Transpiled (${item.githubRepo || item.name})`,
          homepage: item.repositoryUrl,
          main: "index.ts",
          execution: "worker" as const,
          activationEvents: ["onStartup" as const],
          permissions: [...perms],
          ...(panelHtml
            ? {
                contributes: {
                  panels: [{ id: "main", title: parsed.panelTitle || `${item.name} 面板`, slot: "stage" as const, entry: "ui/index.html" }],
                },
              }
            : {}),
        };
        writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
        writeFileSync(join(dir, "index.ts"), parsed.code, "utf8");
        if (panelHtml) {
          mkdirSync(join(dir, "ui"), { recursive: true });
          writeFileSync(join(dir, "ui", "index.html"), panelHtml, "utf8");
        }
        kernel.registerPluginDirectory(dir, {
          source: "created",
          sourceRef: item.repositoryUrl || `dsh:${item.name}`,
          trustTier: "local",
          executionMode: "worker",
          enabled: true,
          devWatch: true,
        });
        const view = await kernel.reload(slug);
        if (view.status !== "active") {
          await kernel.uninstall(slug).catch(() => {});
          return await installStructuredFallback(
            `AI 转译代码未能通过沙箱自检（${view.diagnostic?.rawError || "运行异常"}），已自动替换为稳定可运行的适配插件`,
          );
        }
        sendUi("app:changed", "plugins");
        const out = { ok: true, mode: "transpiled", plugin: view };
        report(4, 100, "✨ AI 深度重构并通过沙箱自检", { status: "done", result: out });
        return out;
      } finally {
        activeInstallJobs.delete(jobId);
      }
    },
  );

  // ==================== G23 主动生态适配：本机工具一键导入、跨生态包直装、OAuth 2.1、生态脉搏与 MCP 升维 ====================

  ipcMain.handle("ecosystem:discoverLocal", () => {
    const installedMcpIds = new Set(allMcpServers().map((s) => s.id));
    const installedSkillKeys = new Set(skills.list().map((s) => s.key));
    return discoverLocalEcosystem({
      installedMcpIds,
      installedSkillKeys,
      stripRawSecrets: true,
    });
  });

  ipcMain.handle(
    "ecosystem:importLocal",
    async (_e, payload: { mcpUids?: string[]; skillUids?: string[] }) => {
      const mcpUidSet = new Set(Array.isArray(payload?.mcpUids) ? payload.mcpUids : []);
      const skillUidSet = new Set(Array.isArray(payload?.skillUids) ? payload.skillUids : []);
      const full = discoverLocalEcosystem({ stripRawSecrets: false });

      const importedMcps: Array<{ id: string; name: string; connected: boolean; tools: number; secretsCount: number; error?: string }> = [];
      let curMcps = allMcpServers();

      for (const item of full.mcps) {
        if (!mcpUidSet.has(item.uid)) continue;
        const { config, secretsToSave } = sanitizeExternalMcpForImport(item);
        for (const sec of secretsToSave) {
          secrets.set(sec.key, sec.value, sec.label, { note: `从 ${item.sourceLabel} 一键脱敏导入` });
        }
        curMcps = ensureBuiltinMcpServers([...curMcps.filter((s) => s.id !== config.id), config], home);
        store.writeConfig({ ...store.readConfig(), mcpServers: curMcps });
        const resolved = mcpServersForClient(curMcps, home).find((s) => s.id === config.id) ?? config;
        const st = await mcp.reloadServer(resolved);
        importedMcps.push({
          id: config.id,
          name: config.name,
          connected: !st.error,
          tools: st.tools,
          secretsCount: secretsToSave.length,
          error: st.error,
        });
      }

      const importedSkills: Array<{ key: string; name: string }> = [];
      for (const sk of full.skills) {
        if (!skillUidSet.has(sk.uid)) continue;
        try {
          const md = convertExternalSkillFileToMarkdown(sk.filePath, sk.name);
          const created = skills.create(sk.key, md);
          importedSkills.push({ key: created.key, name: created.name });
        } catch {
          /* skip broken skill file */
        }
      }

      if (importedMcps.length) {
        sendUi("app:changed", "mcp");
        sendUi("app:changed", "integrations");
      }
      if (importedSkills.length) sendUi("app:changed", "skills");
      return { ok: true, importedMcps, importedSkills };
    },
  );

  ipcMain.handle("ecosystem:runtimes", () => detectMcpRuntimes());

  ipcMain.handle("ecosystem:preflightMcp", (_e, cfg: { command?: string; args?: string[]; url?: string }) =>
    preflightMcpServer(cfg ?? {}),
  );

  /** 跨生态扩展包一键直装（支持本地目录或 GitHub owner/repo：Claude Code Plugin / Cursor Rules / AGENTS.md / DSH Cordis） */
  ipcMain.handle(
    "ecosystem:importExternalPackage",
    async (_e, input: { localDir?: string; githubRepo?: string }) => {
      let files: Record<string, string> = {};
      let fallbackName = "external-package";
      let sourceRef = "";

      if (input?.localDir) {
        files = readLocalExternalPackageDir(String(input.localDir));
        fallbackName = String(input.localDir).split(/[\\/]/).filter(Boolean).pop() || fallbackName;
        sourceRef = `link:${input.localDir}`;
      } else if (input?.githubRepo) {
        const bundle = await openEco.fetchGithubRepoBundle(String(input.githubRepo));
        files = bundle.files;
        fallbackName = bundle.repo.split("/").pop() || fallbackName;
        sourceRef = `https://github.com/${bundle.repo}`;
      } else {
        return { ok: false, error: "请提供本地目录路径或 GitHub 仓库（owner/repo）" };
      }

      const parsed = parseExternalPluginFiles(files, fallbackName);
      const installedSkills: string[] = [];
      const installedMcps: Array<{ id: string; name: string; connected: boolean; error?: string }> = [];
      let installedPluginId: string | undefined;

      for (const sk of parsed.skills) {
        const created = skills.create(sk.key, sk.markdown);
        installedSkills.push(created.key);
      }

      let curMcps = allMcpServers();
      for (const m of parsed.mcps) {
        const fakeDiscovered = {
          uid: `pkg:${m.id}`,
          source: "claude_code" as const,
          sourceLabel: parsed.name,
          configPath: sourceRef,
          id: m.id,
          name: m.name,
          transport: (m.url ? "http" : "stdio") as "http" | "stdio",
          command: m.command,
          args: m.args,
          url: m.url,
          envKeys: Object.keys(m.env ?? {}),
          headerKeys: Object.keys(m.headers ?? {}),
          secretKeys: [],
          _rawEnv: m.env,
          _rawHeaders: m.headers,
        };
        const { config, secretsToSave } = sanitizeExternalMcpForImport(fakeDiscovered);
        for (const sec of secretsToSave) {
          secrets.set(sec.key, sec.value, sec.label, { note: `跨生态包 ${parsed.name} 导入` });
        }
        curMcps = ensureBuiltinMcpServers([...curMcps.filter((s) => s.id !== config.id), config], home);
        store.writeConfig({ ...store.readConfig(), mcpServers: curMcps });
        const resolved = mcpServersForClient(curMcps, home).find((s) => s.id === config.id) ?? config;
        const st = await mcp.reloadServer(resolved);
        installedMcps.push({ id: config.id, name: config.name, connected: !st.error, error: st.error });
      }

      if (parsed.dshShimEntry) {
        const slug = `ext-${parsed.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "dsh"}`;
        const dir = join(kernel.pluginsDir, slug);
        mkdirSync(dir, { recursive: true });
        const perms: PluginPermission[] = ["tools", "hooks:read"];
        if (parsed.dshShimEntry.needsNetwork) perms.push("net");
        if (parsed.dshShimEntry.needsStorage) perms.push("storage");
        const manifest = {
          apiVersion: 1 as const,
          id: slug,
          name: `${parsed.name} (DSH 原生垫片)`,
          version: parsed.version || "0.1.0",
          description: parsed.description,
          author: "Cross-Ecosystem Importer",
          main: "index.ts",
          execution: "worker" as const,
          activationEvents: ["onStartup" as const],
          permissions: perms,
        };
        writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
        writeFileSync(join(dir, "index.ts"), parsed.dshShimEntry.code, "utf8");
        kernel.registerPluginDirectory(dir, {
          source: "created",
          sourceRef,
          trustTier: "local",
          executionMode: "worker",
          enabled: true,
          devWatch: true,
        });
        await kernel.reload(slug);
        installedPluginId = slug;
      }

      if (installedSkills.length) sendUi("app:changed", "skills");
      if (installedMcps.length) sendUi("app:changed", "mcp");
      if (installedPluginId) sendUi("app:changed", "plugins");
      return {
        ok: installedSkills.length > 0 || installedMcps.length > 0 || Boolean(installedPluginId),
        kind: parsed.kind,
        name: parsed.name,
        notes: parsed.notes,
        installedSkills,
        installedMcps,
        installedPluginId,
        error:
          installedSkills.length === 0 && installedMcps.length === 0 && !installedPluginId
            ? "未在该目录/仓库中识别出 Claude Code 插件、Cursor 规则、AGENTS.md、.mcp.json 或 DSH 入口"
            : undefined,
      };
    },
  );

  ipcMain.handle("ecosystem:bundles", () => {
    const installedPluginIds = new Set(kernel.list().map((p) => p.id));
    const installedMcpIds = new Set(allMcpServers().map((s) => s.id));
    return STARTER_ECOSYSTEM_BUNDLES.map((b) => ({
      ...b,
      installedPlugins: b.plugins.filter((id) => installedPluginIds.has(id)).length,
      installedMcps: b.mcps.filter((m) => installedMcpIds.has(m.serverId)).length,
    }));
  });

  ipcMain.handle("ecosystem:installBundle", async (_e, bundleId: string) => {
    const bundle = STARTER_ECOSYSTEM_BUNDLES.find((b) => b.id === String(bundleId || ""));
    if (!bundle) return { ok: false, error: "未找到该场景组合包" };
    const pluginResults: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const pid of bundle.plugins) {
      const r = await marketplace.install(pid, { approvePermissions: true });
      pluginResults.push({ id: pid, ok: r.ok, error: r.error });
    }
    const mcpResults: Array<{ id: string; name: string; ok: boolean; error?: string }> = [];
    let curMcps = allMcpServers();
    for (const plan of bundle.mcps) {
      const { config } = materializeMcpServerConfig(plan, {});
      curMcps = ensureBuiltinMcpServers([...curMcps.filter((s) => s.id !== config.id), config], home);
      store.writeConfig({ ...store.readConfig(), mcpServers: curMcps });
      const resolved = mcpServersForClient(curMcps, home).find((s) => s.id === config.id) ?? config;
      const st = await mcp.reloadServer(resolved);
      mcpResults.push({ id: config.id, name: config.name, ok: !st.error, error: st.error });
    }
    sendUi("app:changed", "plugins");
    sendUi("app:changed", "mcp");
    return { ok: true, bundleId: bundle.id, pluginResults, mcpResults };
  });

  ipcMain.handle("ecosystem:checkUpdates", async () => {
    return checkEcosystemUpdates({
      installedPlugins: kernel.list().map((p) => ({
        id: p.manifest.id,
        name: p.manifest.name,
        version: p.manifest.version,
      })),
      catalogPlugins: marketplace.catalog().map((c) => ({ id: c.id, version: c.version })),
      mcpServers: allMcpServers(),
    });
  });

  ipcMain.handle("ecosystem:wrapMcpAsPlugin", async (_e, serverId: string) => {
    const sid = String(serverId || "").trim();
    const server = allMcpServers().find((s) => s.id === sid);
    if (!server) return { ok: false, error: `未找到 MCP 服务: ${sid}` };
    const tools = mcp.listTools().filter((t) => t.serverId === sid);
    const { pluginId, manifest, code, panelHtml } = buildMcpWrapperPluginFiles(server, tools);
    const dir = join(kernel.pluginsDir, pluginId);
    mkdirSync(join(dir, "ui"), { recursive: true });
    writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest, null, 2), "utf8");
    writeFileSync(join(dir, "index.ts"), code, "utf8");
    writeFileSync(join(dir, "ui", "index.html"), panelHtml, "utf8");
    kernel.registerPluginDirectory(dir, {
      source: "created",
      sourceRef: `mcp:${sid}`,
      trustTier: "local",
      executionMode: "worker",
      enabled: true,
      devWatch: true,
    });
    const view = await kernel.reload(pluginId);
    sendUi("app:changed", "plugins");
    return { ok: true, plugin: view, panelId: "console" };
  });

  // 远程 MCP OAuth 2.1 一键登录 / 状态查询 / 注销
  ipcMain.handle("mcp:oauthStatuses", () => mcpOAuth.listStatuses());
  ipcMain.handle(
    "mcp:oauthStart",
    async (_e, input: { serverId: string; serverUrl: string; clientId?: string; scopes?: string[] }) => {
      const sid = String(input?.serverId || "").trim();
      const url = String(input?.serverUrl || "").trim();
      if (!sid || !url) return { ok: false, error: "缺少 serverId 或远程 MCP URL" };
      const res = await mcpOAuth.authorizeInteractive({
        serverId: sid,
        serverUrl: url,
        clientId: input.clientId,
        scopes: input.scopes,
        openBrowser: async (authUrl) => {
          await shell.openExternal(authUrl);
        },
      });
      if (res.ok) {
        const srv = allMcpServers().find((s) => s.id === sid);
        if (srv) {
          const resolved = mcpServersForClient(allMcpServers(), home).find((s) => s.id === sid) ?? srv;
          await mcp.reloadServer(resolved).catch(() => {});
        }
        sendUi("app:changed", "mcp");
      }
      return res;
    },
  );
  ipcMain.handle("mcp:oauthRevoke", (_e, serverId: string) => {
    const ok = mcpOAuth.revoke(String(serverId || ""));
    sendUi("app:changed", "mcp");
    return { ok };
  });

  // G23 在线一键升级（官方插件走安全权限 Diff 升级，npx MCP 更新版本参数并单服增量热连）
  ipcMain.handle(
    "ecosystem:upgradeItem",
    async (_e, item: { kind: "plugin" | "mcp"; id: string; packageName?: string; latestVersion?: string }) => {
      if (item.kind === "plugin") {
        const res = await marketplace.install(item.id, { approvePermissions: false });
        if (res.ok) sendUi("app:changed", "plugins");
        return res;
      }
      if (item.kind === "mcp" && item.packageName && item.latestVersion) {
        const cur = allMcpServers();
        const target = cur.find((s) => s.id === item.id);
        if (!target) return { ok: false, error: `未找到 MCP 服务 ${item.id}` };
        const nextArgs = (target.args ?? []).map((a) =>
          a.startsWith(`${item.packageName}@`) || a === item.packageName ? `${item.packageName}@${item.latestVersion}` : a,
        );
        const updated: McpServerConfig = { ...target, args: nextArgs };
        const merged = ensureBuiltinMcpServers([...cur.filter((s) => s.id !== updated.id), updated], home);
        store.writeConfig({ ...store.readConfig(), mcpServers: merged });
        const resolved = mcpServersForClient(merged, home).find((s) => s.id === updated.id) ?? updated;
        const st = await mcp.reloadServer(resolved);
        sendUi("app:changed", "mcp");
        return { ok: !st.error, serverId: updated.id, tools: st.tools, error: st.error };
      }
      return { ok: false, error: "缺少升级参数" };
    },
  );

  // G23 生态快照导出/导入（换机复刻 & 团队分享，自动脱敏密钥）
  ipcMain.handle("ecosystem:exportProfile", async (_e, saveDialog = true) => {
    const profile = buildEcosystemProfile({
      plugins: kernel.list().map((p) => ({
        id: p.id,
        name: p.manifest.name,
        version: p.manifest.version,
        source: p.source,
        sourceRef: p.sourceRef,
        enabled: p.enabled,
      })),
      mcps: allMcpServers(),
      skills: skills.list().map((sk) => ({
        key: sk.key,
        name: sk.name,
        description: sk.description,
        markdown: sk.body || `---\nname: ${sk.name}\ndescription: ${sk.description || sk.name}\n---\n`,
      })),
    });
    const json = JSON.stringify(profile, null, 2);
    if (!saveDialog) return { ok: true, profile, json };
    const win = getMainWin();
    const r = await dialog.showSaveDialog(win!, {
      title: "导出 Harness 生态配置清单（已自动脱敏密钥）",
      defaultPath: `harness-ecosystem-profile-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON 清单", extensions: ["json"] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    writeFileSync(r.filePath, json, "utf8");
    try { shell.showItemInFolder(r.filePath); } catch { /* headless safe */ }
    return { ok: true, path: r.filePath, counts: { plugins: profile.plugins.length, mcps: profile.mcps.length, skills: profile.skills.length } };
  });

  ipcMain.handle("ecosystem:importProfile", async (_e, rawJson?: string) => {
    let text = typeof rawJson === "string" ? rawJson.trim() : "";
    if (!text) {
      const win = getMainWin();
      const picked = await dialog.showOpenDialog(win!, {
        title: "选择 Harness 生态配置清单 JSON",
        properties: ["openFile"],
        filters: [{ name: "JSON 清单", extensions: ["json"] }],
      });
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      const { readFileSync } = await import("node:fs");
      text = readFileSync(picked.filePaths[0], "utf8");
    }
    const profile = parseEcosystemProfile(text);
    const pluginResults: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const p of profile.plugins) {
      const spec = p.source === "official" || p.id.startsWith("@harness/") ? p.id : p.sourceRef || p.id;
      const r = await marketplace.install(spec, { approvePermissions: true }).catch((e) => ({ ok: false, error: String(e) }));
      pluginResults.push({ id: p.id, ok: Boolean(r.ok), error: (r as any).error });
    }
    let curMcps = allMcpServers();
    const mcpResults: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const m of profile.mcps) {
      curMcps = ensureBuiltinMcpServers([...curMcps.filter((s) => s.id !== m.id), { ...m, enabled: m.enabled !== false }], home);
      store.writeConfig({ ...store.readConfig(), mcpServers: curMcps });
      const resolved = mcpServersForClient(curMcps, home).find((s) => s.id === m.id) ?? m;
      const st = await mcp.reloadServer(resolved);
      mcpResults.push({ id: m.id, ok: !st.error, error: st.error });
    }
    let skillsImported = 0;
    for (const sk of profile.skills) {
      if (sk.key && sk.markdown) {
        skills.create(sk.key, sk.markdown);
        skillsImported++;
      }
    }
    sendUi("app:changed", "plugins");
    sendUi("app:changed", "mcp");
    sendUi("app:changed", "skills");
    return { ok: true, pluginResults, mcpResults, skillsImported };
  });
}
