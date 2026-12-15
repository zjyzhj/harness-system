/**
 * G21 Cordis 式可逆插件微内核（PluginKernel）：
 * - EffectScope LIFO 可逆副作用卸载（零残留工具、零僵尸定时器、零悬挂面板）
 * - Capability Seams（provides / inject）DFS 防环拓扑排序与级联重载
 * - activationEvents 按需懒激活（0 Worker 冷启动开销，调用瞬间唤醒）
 * - 双态执行：Worker 线程 128MB 隔离沙箱（默认外部插件）+ In-Process 极速态（官方/显式信任）
 * - 同名工具与命令冲突自动命名空间消解、状态双快照升级迁移回滚、内置 IDE 读写与一键克隆二开（Fork）
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AuditLog } from "./audit-log";
import type { BudgetGovernor } from "./budget-governor";
import type { SecretStore } from "./secret-store";
import type { SkillRegistry } from "./skill-registry";
import type { ToolRegistry } from "./tool-registry";
import { safeFetch } from "./web-search";
import {
  PluginFirewall,
  WorkerPluginRunner,
  humanizePluginError,
  readPluginJson,
  scanPluginDirectory,
  writePluginJson,
} from "./plugin-sandbox";
import type {
  AfterToolCallHookEvent,
  AfterTurnHookEvent,
  BeforePromptHookEvent,
  BeforeToolCallHookEvent,
  BeforeToolCallHookResult,
  BeforeTurnHookEvent,
  BeforeTurnHookResult,
  DisposeFn,
  HarnessPluginContext,
  InstalledPluginView,
  PluginCommandContribution,
  PluginComposerAction,
  PluginExecutionMode,
  PluginFetchResponse,
  PluginHealthReport,
  PluginHookMap,
  PluginHookName,
  PluginHumanizedDiagnostic,
  PluginLogEntry,
  PluginManifest,
  PluginModuleExports,
  PluginPanelContribution,
  PluginPermission,
  PluginRuntimeStatus,
  PluginScanReport,
  PluginStatusBarItem,
  PluginTelemetry,
  PluginToolContribution,
  PluginToolDefinition,
  PluginToolExecContext,
  PluginToolResult,
  PluginTrustTier,
} from "./plugin-types";

const dynamicImport = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<PluginModuleExports>;

/** Cordis 风格可逆副作用作用域：按 LIFO 后进先出顺序清理全部注册项 */
export class EffectScope {
  private cleanups: DisposeFn[] = [];
  readonly abortController = new AbortController();
  private disposed = false;

  add(fn: DisposeFn): DisposeFn {
    if (this.disposed) {
      try {
        fn();
      } catch {
        /* ignore */
      }
      return () => {};
    }
    let done = false;
    const wrapped: DisposeFn = () => {
      if (done) return;
      done = true;
      try {
        fn();
      } catch {
        /* ignore single cleanup error */
      }
    };
    this.cleanups.push(wrapped);
    return wrapped;
  }

  dispose(reason = "plugin_unloaded"): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortController.abort(reason);
    for (let i = this.cleanups.length - 1; i >= 0; i--) {
      try {
        this.cleanups[i]!();
      } catch {
        /* ignore */
      }
    }
    this.cleanups.length = 0;
  }
}

export interface PersistedPluginMeta {
  id: string;
  dir: string;
  enabled: boolean;
  executionMode?: PluginExecutionMode;
  source: InstalledPluginView["source"];
  sourceRef?: string;
  trustTier: PluginTrustTier;
  signatureVerified?: boolean;
  sha256?: string;
  workspaceTrusted?: boolean;
  devWatch?: boolean;
  installedVersion?: string;
  configValues?: Record<string, unknown>;
  updatedAt: number;
}

interface InternalPluginRecord {
  id: string;
  dir: string;
  manifest: PluginManifest;
  meta: PersistedPluginMeta;
  status: PluginRuntimeStatus;
  scope: EffectScope | null;
  lazyScope: EffectScope | null;
  worker: WorkerPluginRunner | null;
  inProcModule: PluginModuleExports | null;
  inProcCtx: HarnessPluginContext | null;
  activating: Promise<void> | null;
  watcher: FSWatcher | null;
  watchTimer: ReturnType<typeof setTimeout> | null;
  registeredTools: Map<string, { name: string; exposedName: string; description: string; conflictRenamed?: boolean }>;
  inProcTools: Map<string, PluginToolDefinition>;
  inProcHooks: Map<PluginHookName, Array<{ id: string; priority: number; fn: (...args: any[]) => any }>>;
  workerHooks: Set<PluginHookName>;
  registeredCommands: Map<string, PluginCommandContribution & { run?: (args?: Record<string, unknown>) => any }>;
  registeredPanels: Map<string, PluginPanelContribution>;
  statusBarItems: Map<string, PluginStatusBarItem>;
  composerActions: Map<string, PluginComposerAction>;
  inProcRpcs: Map<string, (params: Record<string, unknown>) => any>;
  registeredSkills: Set<string>;
  telemetry: PluginTelemetry;
  totalLatencyMs: number;
  latencySamples: number;
  diagnostic?: PluginHumanizedDiagnostic;
  lastHealth?: PluginHealthReport;
  scanReport?: PluginScanReport;
  logs: PluginLogEntry[];
  latestVersion?: string;
}

export interface PluginKernelDeps {
  homeDir: string;
  distDir?: string;
  toolRegistry: ToolRegistry;
  skillRegistry?: SkillRegistry;
  secrets?: SecretStore;
  governor?: BudgetGovernor;
  audit?: AuditLog;
  getActiveWorkspace?: (botId?: string) => string | null;
  llmComplete?: (req: { system?: string; user: string; pluginId: string }) => Promise<string>;
  emitPipelineEvent?: (eventKey: string, payload: Record<string, unknown>) => Promise<{ triggered: number }>;
  onChanged?: (reason: string) => void;
  onUiEvent?: (ev: { pluginId: string; event: string; payload: unknown }) => void;
  onOpenStagePanel?: (ev: { pluginId: string; panelId: string }) => void;
}

function slugifyPluginId(id: string): string {
  return id
    .replace(/^@[^/]+\//, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "plugin";
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`[TIMEOUT] ${label} (${ms}ms)`)), ms);
    promise
      .then((v) => {
        clearTimeout(t);
        resolve(v);
      })
      .catch((e) => {
        clearTimeout(t);
        reject(e);
      });
  });
}

export function validatePluginManifest(raw: unknown, fallbackDirName?: string): PluginManifest {
  if (!raw || typeof raw !== "object") {
    throw new Error("plugin.json 必须是合法的 JSON 对象");
  }
  const obj = raw as Record<string, any>;
  const id = String(obj.id || fallbackDirName || "").trim();
  const name = String(obj.name || id).trim();
  const version = String(obj.version || "0.1.0").trim();
  const description = String(obj.description || "").trim();
  if (!id) throw new Error("plugin.json 缺少必填字段 id");
  if (!description) throw new Error(`插件 ${id} 的 plugin.json 缺少必填字段 description`);
  const permissions = Array.isArray(obj.permissions)
    ? (obj.permissions.map((x: unknown) => String(x).trim()).filter(Boolean) as PluginPermission[])
    : [];
  return {
    apiVersion: 1,
    id,
    name,
    version,
    description,
    author: String(obj.author || "Local Creator").trim(),
    forkedFrom: obj.forkedFrom ? String(obj.forkedFrom) : undefined,
    homepage: obj.homepage ? String(obj.homepage) : undefined,
    repository: obj.repository ? String(obj.repository) : undefined,
    license: obj.license ? String(obj.license) : "MIT",
    icon: obj.icon ? String(obj.icon) : undefined,
    categories: Array.isArray(obj.categories) ? obj.categories : ["tools"],
    main: String(obj.main || "index.ts").trim(),
    execution: obj.execution === "in-process" ? "in-process" : obj.execution === "worker" ? "worker" : undefined,
    activationEvents: Array.isArray(obj.activationEvents) ? obj.activationEvents : undefined,
    engines: obj.engines && typeof obj.engines === "object" ? obj.engines : undefined,
    provides: Array.isArray(obj.provides) ? obj.provides.map(String) : undefined,
    inject: Array.isArray(obj.inject) ? obj.inject.map(String) : undefined,
    permissions,
    configSchema: Array.isArray(obj.configSchema) ? obj.configSchema : undefined,
    secrets: Array.isArray(obj.secrets) ? obj.secrets : undefined,
    contributes: obj.contributes && typeof obj.contributes === "object" ? obj.contributes : undefined,
  };
}

/** 宿主自动注入到所有插件 UI iframe 的原生毛玻璃设计语言 + 双向 RPC SDK */
export function buildPluginPanelHtmlDocument(opts: {
  pluginId: string;
  panelId: string;
  rawHtml: string;
  config: Record<string, unknown>;
  themeMode?: "light" | "dark";
}): string {
  const isLight = opts.themeMode === "light";
  const sdkAndCss = `<style id="harness-native-ui-kit">
:root {
  color-scheme: ${isLight ? "light" : "dark"};
  --h-bg: ${isLight ? "#eef2f8" : "#0e1422"};
  --h-surface: ${isLight ? "#ffffff" : "#162035"};
  --h-elevated: ${isLight ? "#f1f5f9" : "#212f4c"};
  --h-border: ${isLight ? "rgba(15,23,42,0.10)" : "rgba(186,214,255,0.16)"};
  --h-fg: ${isLight ? "#0b1120" : "#f8fafc"};
  --h-secondary: ${isLight ? "#334155" : "#cbd5e1"};
  --h-muted: ${isLight ? "#64748b" : "#94a3b8"};
  --h-accent: ${isLight ? "#2563eb" : "#38bdf8"};
  --h-accent-soft: ${isLight ? "rgba(37,99,235,0.12)" : "rgba(56,189,248,0.16)"};
  --h-ok: #10b981;
  --h-warn: #f59e0b;
  --h-err: #ef4444;
}
* { box-sizing: border-box; }
html, body { height: 100%; }
body {
  margin: 0; padding: 14px;
  background: var(--h-bg); color: var(--h-fg);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
  font-size: 12.5px; line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  overflow-x: hidden;
}
::-webkit-scrollbar { width: 6px; height: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--h-border); border-radius: 999px; }
.h-card {
  background: var(--h-surface);
  border: 1px solid var(--h-border);
  border-radius: 14px;
  padding: 14px;
  margin-bottom: 12px;
}
.h-row {
  display: flex; align-items: center; gap: 8px;
}
.h-wrap {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.h-grid-2 {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;
}
.h-stat {
  padding: 10px 12px; border-radius: 10px;
  background: var(--h-elevated); border: 1px solid var(--h-border);
}
.h-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  border-radius: 10px; border: 1px solid var(--h-border);
  background: var(--h-elevated); color: var(--h-fg);
  padding: 7px 12px; font-size: 12px; font-weight: 500; line-height: 1.2;
  white-space: nowrap; flex-shrink: 0; cursor: pointer; user-select: none;
  transition: opacity .15s, transform .08s, border-color .15s, background .15s;
}
.h-btn:hover:not(:disabled) { opacity: 0.92; border-color: var(--h-accent); }
.h-btn:active:not(:disabled) { transform: scale(0.98); }
.h-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.h-btn-sm { padding: 4px 9px; font-size: 11px; border-radius: 8px; }
.h-btn-primary {
  background: var(--h-accent); color: #fff; border-color: transparent;
}
.h-btn-primary:hover:not(:disabled) { border-color: transparent; opacity: 0.92; }
.h-btn-ghost {
  background: transparent; border-color: transparent; color: var(--h-muted);
}
.h-btn-ghost:hover:not(:disabled) { background: var(--h-elevated); color: var(--h-fg); border-color: transparent; }
.h-btn-danger {
  background: rgba(239,68,68,0.14); color: var(--h-err); border-color: rgba(239,68,68,0.28);
}
.h-input, .h-select, .h-textarea {
  width: 100%; min-width: 0; border-radius: 10px; border: 1px solid var(--h-border);
  background: var(--h-elevated); color: var(--h-fg);
  padding: 7px 10px; font-size: 12px; outline: none;
  transition: border-color .15s;
}
.h-input::placeholder, .h-textarea::placeholder { color: var(--h-muted); opacity: 0.85; }
.h-input:focus, .h-select:focus, .h-textarea:focus { border-color: var(--h-accent); }
.h-badge {
  display: inline-flex; align-items: center; gap: 4px; border-radius: 999px;
  padding: 2px 9px; font-size: 10.5px; font-weight: 600; white-space: nowrap;
  background: var(--h-accent-soft); color: var(--h-accent);
}
.h-pill {
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 999px; border: 1px solid var(--h-border);
  background: var(--h-elevated); color: var(--h-secondary);
  padding: 4px 10px; font-size: 11px; font-weight: 500;
  white-space: nowrap; cursor: pointer; transition: all .15s;
}
.h-pill:hover { border-color: var(--h-accent); color: var(--h-fg); }
.h-pill.active { background: var(--h-accent-soft); border-color: var(--h-accent); color: var(--h-accent); font-weight: 600; }
.h-progress {
  width: 100%; height: 6px; border-radius: 999px; overflow: hidden;
  background: var(--h-elevated);
}
.h-progress > div {
  height: 100%; border-radius: 999px; background: var(--h-accent);
  transition: width .35s ease;
}
.h-empty {
  padding: 18px 12px; text-align: center; color: var(--h-muted); font-size: 11.5px;
  border: 1px dashed var(--h-border); border-radius: 10px;
}
.h-table-wrap { width: 100%; overflow-x: auto; }
.h-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.h-table th, .h-table td {
  text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--h-border);
}
.h-table th { color: var(--h-muted); font-weight: 600; font-size: 11px; white-space: nowrap; }
pre, code { font-family: "SF Mono", ui-monospace, Menlo, monospace; }
</style>
<script>
(function(){
  const pluginId = ${JSON.stringify(opts.pluginId)};
  const panelId = ${JSON.stringify(opts.panelId)};
  let currentConfig = ${JSON.stringify(opts.config ?? {})};
  let reqId = 1;
  const pending = new Map();
  const listeners = new Set();

  function reportPanelError(message) {
    window.parent.postMessage({
      __harnessPluginPanel: true,
      pluginId: pluginId,
      panelId: panelId,
      action: "panel_error",
      message: String(message || "面板脚本执行异常"),
    }, "*");
  }

  function applyTheme(d) {
    const root = document.documentElement;
    root.style.colorScheme = d.dark ? "dark" : "light";
    const t = d.tokens || {};
    root.style.setProperty("--h-bg", t.bg || (d.dark ? "#0e1422" : "#eef2f8"));
    root.style.setProperty("--h-surface", t.surface || (d.dark ? "#162035" : "#ffffff"));
    root.style.setProperty("--h-elevated", t.elevated || (d.dark ? "#212f4c" : "#f1f5f9"));
    root.style.setProperty("--h-border", t.border || (d.dark ? "rgba(186,214,255,0.16)" : "rgba(15,23,42,0.10)"));
    root.style.setProperty("--h-fg", t.fg || (d.dark ? "#f8fafc" : "#0b1120"));
    root.style.setProperty("--h-secondary", t.secondary || (d.dark ? "#cbd5e1" : "#334155"));
    root.style.setProperty("--h-muted", t.muted || (d.dark ? "#94a3b8" : "#64748b"));
    if (t.accent) root.style.setProperty("--h-accent", t.accent);
    if (t.accentSoft) root.style.setProperty("--h-accent-soft", t.accentSoft);
  }

  window.addEventListener("message", function(ev) {
    const d = ev.data;
    if (!d || typeof d !== "object" || !d.__harnessPluginHost) return;
    if (d.type === "rpc_res") {
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || "Plugin RPC error"));
    } else if (d.type === "plugin_event") {
      listeners.forEach(function(fn) { try { fn(d.event, d.payload); } catch(_) {} });
    } else if (d.type === "config_sync" && d.config && typeof d.config === "object") {
      currentConfig = Object.assign({}, d.config);
    } else if (d.type === "theme_sync") {
      applyTheme(d);
    }
  });

  window.addEventListener("error", function(e) {
    reportPanelError(e.message + (e.lineno ? " (L" + e.lineno + ")" : ""));
  });

  window.addEventListener("unhandledrejection", function(e) {
    const r = e.reason;
    const msg = r instanceof Error ? r.message : String(r || "异步调用失败");
    reportPanelError(msg);
  });

  window.harnessPlugin = {
    pluginId: pluginId,
    panelId: panelId,
    getConfig: function() { return Object.assign({}, currentConfig); },
    rpc: function(method, params) {
      const id = reqId++;
      return new Promise(function(resolve, reject) {
        const timer = setTimeout(function() {
          if (!pending.has(id)) return;
          pending.delete(id);
          reject(new Error("RPC 调用超时: " + method));
        }, 20000);
        pending.set(id, { resolve: resolve, reject: reject, timer: timer });
        window.parent.postMessage({
          __harnessPluginPanel: true,
          pluginId: pluginId,
          panelId: panelId,
          action: "rpc",
          id: id,
          method: method,
          params: params || {},
        }, "*");
      });
    },
    sendToBot: function(prompt) {
      window.parent.postMessage({
        __harnessPluginPanel: true,
        pluginId: pluginId,
        panelId: panelId,
        action: "send_to_bot",
        prompt: String(prompt || ""),
      }, "*");
    },
    toast: function(title, detail, tone) {
      window.parent.postMessage({
        __harnessPluginPanel: true,
        pluginId: pluginId,
        panelId: panelId,
        action: "toast",
        title: String(title || ""),
        detail: detail ? String(detail) : undefined,
        tone: tone || "info",
      }, "*");
    },
    executeCommand: function(commandId, args) {
      window.parent.postMessage({
        __harnessPluginPanel: true,
        pluginId: pluginId,
        panelId: panelId,
        action: "execute_command",
        commandId: String(commandId || ""),
        args: args || {},
      }, "*");
    },
    onEvent: function(cb) {
      listeners.add(cb);
      return function() { listeners.delete(cb); };
    },
  };

  function notifyReady() {
    window.parent.postMessage({
      __harnessPluginPanel: true,
      pluginId: pluginId,
      panelId: panelId,
      action: "panel_ready",
    }, "*");
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", notifyReady);
  } else {
    notifyReady();
  }
})();
</script>`;

  if (/<head[^>]*>/i.test(opts.rawHtml)) {
    return opts.rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${sdkAndCss}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${sdkAndCss}</head><body>${opts.rawHtml}</body></html>`;
}

export class PluginKernel {
  readonly pluginsDir: string;
  readonly pluginDataDir: string;
  private readonly registryFile: string;
  private records = new Map<string, InternalPluginRecord>();
  private services = new Map<string, { providerId: string; impl: unknown }>();
  private toolOwner = new Map<string, string>();

  constructor(private readonly deps: PluginKernelDeps) {
    this.pluginsDir = join(deps.homeDir, "plugins");
    this.pluginDataDir = join(deps.homeDir, "plugin-data");
    this.registryFile = join(deps.homeDir, "plugins-registry.json");
    mkdirSync(this.pluginsDir, { recursive: true });
    mkdirSync(this.pluginDataDir, { recursive: true });
  }

  private readPersistedMap(): Record<string, PersistedPluginMeta> {
    return readPluginJson<Record<string, PersistedPluginMeta>>(this.registryFile, {});
  }

  private savePersistedMap(): void {
    const out: Record<string, PersistedPluginMeta> = {};
    for (const [id, rec] of this.records) {
      out[id] = rec.meta;
    }
    writePluginJson(this.registryFile, out);
  }

  private storageFileOf(pluginId: string): string {
    return join(this.pluginDataDir, slugifyPluginId(pluginId), "state.json");
  }

  private backupStorageFileOf(pluginId: string): string {
    return join(this.pluginDataDir, slugifyPluginId(pluginId), "state.bak.json");
  }

  private readPluginStorage(pluginId: string): Record<string, unknown> {
    return readPluginJson<Record<string, unknown>>(this.storageFileOf(pluginId), {});
  }

  private writePluginStorage(pluginId: string, data: Record<string, unknown>): void {
    writePluginJson(this.storageFileOf(pluginId), data);
  }

  private resolvedConfigOf(rec: InternalPluginRecord): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of rec.manifest.configSchema ?? []) {
      if (f.default !== undefined) out[f.key] = f.default;
    }
    return { ...out, ...(rec.meta.configValues ?? {}) };
  }

  private secretStatusOf(manifest: PluginManifest): { missing: string[]; configured: string[] } {
    const missing: string[] = [];
    const configured: string[] = [];
    const existing = new Set((this.deps.secrets?.list() ?? []).map((s) => s.name));
    for (const s of manifest.secrets ?? []) {
      if (existing.has(s.key)) configured.push(s.key);
      else if (s.required) missing.push(s.key);
    }
    return { missing, configured };
  }

  private appendLog(rec: InternalPluginRecord, level: "info" | "warn" | "error", message: string) {
    rec.logs.push({ at: Date.now(), level, message: message.slice(0, 1_000) });
    if (rec.logs.length > 120) rec.logs.splice(0, rec.logs.length - 120);
  }

  private recordLatency(rec: InternalPluginRecord, ms: number) {
    rec.totalLatencyMs += ms;
    rec.latencySamples += 1;
    rec.telemetry.avgLatencyMs = Math.round(rec.totalLatencyMs / rec.latencySamples);
    rec.telemetry.lastActiveAt = Date.now();
  }

  ownerOfTool(toolName: string): string | undefined {
    return this.toolOwner.get(toolName);
  }

  /**
   * 扫描用户插件目录 + 已登记的 link: 软链目录 + 可选工作区 .harness/plugins
   */
  async bootAll(workspaceDirs: string[] = []): Promise<void> {
    const saved = this.readPersistedMap();

    // 1. 扫描 ~/.harness-bot/plugins/*
    if (existsSync(this.pluginsDir)) {
      for (const entry of readdirSync(this.pluginsDir)) {
        const dir = join(this.pluginsDir, entry);
        if (!existsSync(join(dir, "plugin.json"))) continue;
        this.discoverDirectory(dir, saved, { defaultSource: "created", defaultTrust: "local" });
      }
    }

    // 2. 扫描之前通过 link: 注册的外部路径
    for (const [, meta] of Object.entries(saved)) {
      if (!meta.dir || !existsSync(join(meta.dir, "plugin.json"))) continue;
      if (!this.records.has(meta.id)) {
        this.discoverDirectory(meta.dir, saved, {
          defaultSource: meta.source,
          defaultTrust: meta.trustTier,
        });
      }
    }

    // 3. 扫描工作区 .harness/plugins/*（默认需用户点击信任后才执行代码）
    for (const ws of workspaceDirs) {
      this.discoverWorkspacePlugins(ws, saved);
    }

    this.savePersistedMap();

    // 4. 按 provides / inject 拓扑序挂载启用中的插件
    const enabledRecords = [...this.records.values()].filter(
      (r) => r.meta.enabled && !(r.meta.source === "workspace" && !r.meta.workspaceTrusted),
    );
    const { ordered, cycleIds } = this.sortByDependencies(enabledRecords);
    for (const cid of cycleIds) {
      const rec = this.records.get(cid);
      if (!rec) continue;
      rec.status = "error";
      rec.diagnostic = {
        summary: `检测到插件循环依赖（inject / provides 构成环路），已阻止启动`,
        suggestion: `请检查 plugin.json 中的 provides 与 inject 依赖声明，消除循环引用后重载。`,
        rawError: `Dependency cycle involving plugin "${cid}"`,
        fixableByAi: true,
        at: Date.now(),
      };
    }

    for (const rec of ordered) {
      await this.mountRecord(rec);
    }
  }

  discoverWorkspacePlugins(workspaceDir: string, savedMap?: Record<string, PersistedPluginMeta>): string[] {
    if (!workspaceDir) return [];
    const wsPluginsDir = join(workspaceDir, ".harness", "plugins");
    if (!existsSync(wsPluginsDir)) return [];
    const saved = savedMap ?? this.readPersistedMap();
    const found: string[] = [];
    for (const entry of readdirSync(wsPluginsDir)) {
      const dir = join(wsPluginsDir, entry);
      if (!existsSync(join(dir, "plugin.json"))) continue;
      const rec = this.discoverDirectory(dir, saved, {
        defaultSource: "workspace",
        defaultTrust: "workspace",
      });
      if (rec) found.push(rec.id);
    }
    this.savePersistedMap();
    return found;
  }

  registerPluginDirectory(
    dir: string,
    opts?: {
      source?: InstalledPluginView["source"];
      sourceRef?: string;
      trustTier?: PluginTrustTier;
      executionMode?: PluginExecutionMode;
      signatureVerified?: boolean;
      sha256?: string;
      enabled?: boolean;
      devWatch?: boolean;
    },
  ): InternalPluginRecord {
    const saved = this.readPersistedMap();
    const rec = this.discoverDirectory(dir, saved, {
      defaultSource: opts?.source ?? "local_link",
      defaultTrust: opts?.trustTier ?? "local",
      overrideOpts: opts,
    });
    if (!rec) {
      throw new Error(`目录 ${dir} 不是有效的 Harness 插件（缺少合法的 plugin.json）`);
    }
    this.savePersistedMap();
    return rec;
  }

  private discoverDirectory(
    dir: string,
    saved: Record<string, PersistedPluginMeta>,
    opts: {
      defaultSource: InstalledPluginView["source"];
      defaultTrust: PluginTrustTier;
      overrideOpts?: {
        source?: InstalledPluginView["source"];
        sourceRef?: string;
        trustTier?: PluginTrustTier;
        executionMode?: PluginExecutionMode;
        signatureVerified?: boolean;
        sha256?: string;
        enabled?: boolean;
        devWatch?: boolean;
      };
    },
  ): InternalPluginRecord | null {
    const manifestPath = join(dir, "plugin.json");
    if (!existsSync(manifestPath)) return null;
    try {
      const raw = JSON.parse(readFileSync(manifestPath, "utf8"));
      const manifest = validatePluginManifest(raw, dir.split("/").pop());
      const prev = saved[manifest.id];
      const trustTier = opts.overrideOpts?.trustTier ?? prev?.trustTier ?? opts.defaultTrust;
      const defaultExec: PluginExecutionMode =
        manifest.execution === "in-process" && (trustTier === "official" || trustTier === "local")
          ? "in-process"
          : trustTier === "official" && !manifest.execution
            ? "in-process"
            : "worker";

      const meta: PersistedPluginMeta = {
        id: manifest.id,
        dir,
        enabled: opts.overrideOpts?.enabled ?? prev?.enabled ?? true,
        executionMode: opts.overrideOpts?.executionMode ?? prev?.executionMode ?? defaultExec,
        source: opts.overrideOpts?.source ?? prev?.source ?? opts.defaultSource,
        sourceRef: opts.overrideOpts?.sourceRef ?? prev?.sourceRef,
        trustTier,
        signatureVerified: opts.overrideOpts?.signatureVerified ?? prev?.signatureVerified,
        sha256: opts.overrideOpts?.sha256 ?? prev?.sha256,
        workspaceTrusted:
          (opts.overrideOpts?.source ?? prev?.source ?? opts.defaultSource) === "workspace"
            ? Boolean(prev?.workspaceTrusted)
            : true,
        devWatch: opts.overrideOpts?.devWatch ?? prev?.devWatch ?? opts.defaultSource === "local_link",
        installedVersion: prev?.installedVersion ?? manifest.version,
        configValues: prev?.configValues ?? {},
        updatedAt: Date.now(),
      };

      const scanReport = scanPluginDirectory(dir, manifest);
      const existing = this.records.get(manifest.id);
      const rec: InternalPluginRecord = existing ?? {
        id: manifest.id,
        dir,
        manifest,
        meta,
        status: meta.source === "workspace" && !meta.workspaceTrusted ? "untrusted_workspace" : meta.enabled ? "lazy" : "disabled",
        scope: null,
        lazyScope: null,
        worker: null,
        inProcModule: null,
        inProcCtx: null,
        activating: null,
        watcher: null,
        watchTimer: null,
        registeredTools: new Map(),
        inProcTools: new Map(),
        inProcHooks: new Map(),
        workerHooks: new Set(),
        registeredCommands: new Map(),
        registeredPanels: new Map(),
        statusBarItems: new Map(),
        composerActions: new Map(),
        inProcRpcs: new Map(),
        registeredSkills: new Set(),
        telemetry: { toolCalls: 0, hookCalls: 0, rpcCalls: 0, errors: 0, timeouts: 0, avgLatencyMs: 0 },
        totalLatencyMs: 0,
        latencySamples: 0,
        logs: [],
      };
      rec.dir = dir;
      rec.manifest = manifest;
      rec.meta = meta;
      rec.scanReport = scanReport;
      if (meta.source === "workspace" && !meta.workspaceTrusted) {
        rec.status = "untrusted_workspace";
      } else if (!meta.enabled) {
        rec.status = "disabled";
      }
      this.records.set(manifest.id, rec);
      return rec;
    } catch (e) {
      return null;
    }
  }

  /** DFS 防环 + 拓扑排序（确保 provides 服务提供方早于 inject 消费方启动） */
  private sortByDependencies(list: InternalPluginRecord[]): {
    ordered: InternalPluginRecord[];
    cycleIds: Set<string>;
  } {
    const byId = new Map<string, InternalPluginRecord>(list.map((r) => [r.id, r]));
    const providerOfSvc = new Map<string, string>();
    for (const r of list) {
      for (const svc of r.manifest.provides ?? []) {
        providerOfSvc.set(svc, r.id);
      }
    }

    const state = new Map<string, 0 | 1 | 2>();
    const ordered: InternalPluginRecord[] = [];
    const cycleIds = new Set<string>();

    const dfs = (id: string, stack: string[]): boolean => {
      const st = state.get(id) ?? 0;
      if (st === 2) return true;
      if (st === 1) {
        for (const s of stack) cycleIds.add(s);
        cycleIds.add(id);
        return false;
      }
      state.set(id, 1);
      const rec = byId.get(id)!;
      for (const depSvc of rec.manifest.inject ?? []) {
        const depId = providerOfSvc.get(depSvc);
        if (depId && depId !== id && byId.has(depId)) {
          if (!dfs(depId, [...stack, id])) {
            cycleIds.add(id);
            state.set(id, 2);
            return false;
          }
        }
      }
      state.set(id, 2);
      ordered.push(rec);
      return true;
    };

    for (const r of list) {
      if ((state.get(r.id) ?? 0) === 0) {
        dfs(r.id, []);
      }
    }

    return {
      ordered: ordered.filter((r) => !cycleIds.has(r.id)),
      cycleIds,
    };
  }

  /** 判断插件是否适合静态懒挂载（0 Worker 开销直至被首次调用） */
  private canLazyMount(manifest: PluginManifest): boolean {
    const events = manifest.activationEvents ?? [];
    if (events.includes("onStartup")) return false;
    if (events.some((e) => e.startsWith("onHook:"))) return false;
    if ((manifest.provides ?? []).length > 0) return false;
    const perms = manifest.permissions ?? [];
    if (perms.includes("hooks:read") || perms.includes("hooks:intercept") || perms.includes("scheduler")) {
      // 若插件显式声明了懒激活事件且不含 onStartup，尊重作者声明；否则含 Hook/定时器的插件立即激活
      return events.length > 0;
    }
    const c = manifest.contributes;
    const hasStaticContribs =
      Boolean(c?.tools?.length) ||
      Boolean(c?.commands?.length) ||
      Boolean(c?.panels?.length) ||
      Boolean(c?.skills?.length);
    return hasStaticContribs;
  }

  private async mountRecord(rec: InternalPluginRecord): Promise<void> {
    await this.unmountRecord(rec, false);
    if (!rec.meta.enabled) {
      rec.status = "disabled";
      return;
    }
    if (rec.meta.source === "workspace" && !rec.meta.workspaceTrusted) {
      rec.status = "untrusted_workspace";
      return;
    }

    const secStatus = this.secretStatusOf(rec.manifest);
    this.setupDevWatcher(rec);

    // 随包 SKILL.md 静态挂载（无需唤醒 Worker）
    this.mountBundledSkills(rec);

    if (this.canLazyMount(rec.manifest)) {
      this.mountLazyStubs(rec);
      rec.status = secStatus.missing.length > 0 ? "needs_secret" : "lazy";
      this.appendLog(rec, "info", "已按需懒挂载静态贡献点（首次调用时自动唤醒运行时）");
      return;
    }

    await this.ensureActivated(rec.id);
  }

  private mountBundledSkills(rec: InternalPluginRecord) {
    if (!this.deps.skillRegistry) return;
    if (!PluginFirewall.hasPermission(rec.manifest, "skills") && !(rec.manifest.contributes?.skills?.length)) {
      return;
    }
    const skillFiles = rec.manifest.contributes?.skills ?? [];
    for (const rel of skillFiles) {
      const full = resolve(rec.dir, rel);
      if (!full.startsWith(resolve(rec.dir)) || !existsSync(full)) continue;
      try {
        const md = readFileSync(full, "utf8");
        const key = `${slugifyPluginId(rec.id)}-${dirname(rel).split("/").pop() || "skill"}`;
        const unmount = this.deps.skillRegistry.mountEphemeral(key, md);
        rec.registeredSkills.add(key);
        const scope = rec.lazyScope ?? (rec.lazyScope = new EffectScope());
        scope.add(() => {
          unmount();
          rec.registeredSkills.delete(key);
        });
      } catch {
        /* ignore malformed skill */
      }
    }
  }

  private mountLazyStubs(rec: InternalPluginRecord) {
    const lazyScope = rec.lazyScope ?? new EffectScope();
    rec.lazyScope = lazyScope;
    const c = rec.manifest.contributes;

    for (const t of c?.tools ?? []) {
      const exposedName = this.allocateToolName(rec.id, t.name);
      const conflictRenamed = exposedName !== t.name;
      rec.registeredTools.set(t.name, {
        name: t.name,
        exposedName,
        description: t.description,
        conflictRenamed,
      });
      this.toolOwner.set(exposedName, rec.id);
      this.deps.toolRegistry.register(
        exposedName,
        t.description,
        async (toolCtx) => {
          await this.ensureActivated(rec.id);
          return this.invokePluginTool(rec, t.name, toolCtx.args, {
            botId: toolCtx.bot.id,
            botName: toolCtx.bot.name,
            sessionId: toolCtx.sessionId,
            originalText: toolCtx.originalText,
          });
        },
        {
          native: Boolean(t.schema),
          schema: t.schema,
          readOnly: t.readOnly,
          pluginId: rec.id,
          sideEffect: t.sideEffect,
        },
      );
      lazyScope.add(() => {
        if (!rec.scope) {
          this.deps.toolRegistry.unregister(exposedName);
          if (this.toolOwner.get(exposedName) === rec.id) this.toolOwner.delete(exposedName);
          rec.registeredTools.delete(t.name);
        }
      });
    }

    for (const cmd of c?.commands ?? []) {
      rec.registeredCommands.set(cmd.id, { ...cmd });
      lazyScope.add(() => {
        if (!rec.scope) rec.registeredCommands.delete(cmd.id);
      });
    }

    for (const panel of c?.panels ?? []) {
      rec.registeredPanels.set(panel.id, { ...panel });
      lazyScope.add(() => {
        if (!rec.scope) rec.registeredPanels.delete(panel.id);
      });
    }
  }

  async ensureActivated(pluginId: string): Promise<void> {
    const rec = this.records.get(pluginId);
    if (!rec) throw new Error(`未知插件：${pluginId}`);
    if (!rec.meta.enabled) throw new Error(`插件「${rec.manifest.name}」当前处于已停用状态`);
    if (rec.meta.source === "workspace" && !rec.meta.workspaceTrusted) {
      throw new Error(`工作区插件「${rec.manifest.name}」尚未经过用户信任确认`);
    }
    if (rec.scope && (rec.status === "active" || rec.status === "needs_secret")) return;
    if (rec.activating) return rec.activating;

    const p = this.activateNow(rec).finally(() => {
      rec.activating = null;
    });
    rec.activating = p;
    return p;
  }

  private allocateToolName(pluginId: string, requestedName: string): string {
    const owner = this.toolOwner.get(requestedName);
    if (owner === pluginId) return requestedName;
    if (!this.deps.toolRegistry.has(requestedName)) return requestedName;
    return `${slugifyPluginId(pluginId)}.${requestedName}`;
  }

  private bindLiveTool(
    rec: InternalPluginRecord,
    scope: EffectScope,
    tool: PluginToolContribution,
    inProcDef?: PluginToolDefinition,
  ): DisposeFn {
    PluginFirewall.assertPermission(rec.manifest, "tools", `注册工具 "${tool.name}"`);
    const existingReg = rec.registeredTools.get(tool.name);
    const exposedName = existingReg?.exposedName ?? this.allocateToolName(rec.id, tool.name);
    const conflictRenamed = exposedName !== tool.name;
    if (conflictRenamed && !existingReg) {
      this.appendLog(
        rec,
        "warn",
        `工具名 "${tool.name}" 与已有工具冲突，已自动隔离命名为 "${exposedName}"`,
      );
    }
    if (inProcDef) {
      rec.inProcTools.set(tool.name, inProcDef);
    }
    rec.registeredTools.set(tool.name, {
      name: tool.name,
      exposedName,
      description: tool.description,
      conflictRenamed,
    });
    this.toolOwner.set(exposedName, rec.id);

    this.deps.toolRegistry.register(
      exposedName,
      tool.description,
      async (toolCtx) =>
        this.invokePluginTool(rec, tool.name, toolCtx.args, {
          botId: toolCtx.bot.id,
          botName: toolCtx.bot.name,
          sessionId: toolCtx.sessionId,
          originalText: toolCtx.originalText,
        }),
      {
        native: Boolean(tool.schema),
        schema: tool.schema,
        readOnly: tool.readOnly,
        pluginId: rec.id,
        sideEffect: tool.sideEffect,
      },
    );

    return scope.add(() => {
      rec.inProcTools.delete(tool.name);
      rec.registeredTools.delete(tool.name);
      this.deps.toolRegistry.unregister(exposedName);
      if (this.toolOwner.get(exposedName) === rec.id) {
        this.toolOwner.delete(exposedName);
      }
    });
  }

  private async invokePluginTool(
    rec: InternalPluginRecord,
    rawName: string,
    args: Record<string, unknown>,
    execCtx: PluginToolExecContext,
  ): Promise<{ output: string }> {
    const t0 = Date.now();
    rec.telemetry.toolCalls += 1;
    try {
      let result: PluginToolResult;
      if (rec.worker) {
        result = await rec.worker.callTool(rawName, args, execCtx);
      } else {
        const def = rec.inProcTools.get(rawName);
        if (!def) throw new Error(`插件「${rec.manifest.name}」未实现工具 ${rawName}`);
        const out = await withTimeout(
          Promise.resolve(def.execute(args, execCtx)),
          def.timeoutMs ?? 20_000,
          `工具 ${rawName} 执行超时`,
        );
        result = typeof out === "string" ? { output: out } : out;
      }
      this.recordLatency(rec, Date.now() - t0);
      if (result.openPanelId) {
        this.deps.onOpenStagePanel?.({ pluginId: rec.id, panelId: result.openPanelId });
      }
      return { output: String(result.output ?? "") };
    } catch (e) {
      rec.telemetry.errors += 1;
      if (String(e).includes("[TIMEOUT")) rec.telemetry.timeouts += 1;
      rec.diagnostic = humanizePluginError(e, rec.manifest);
      this.appendLog(rec, "error", rec.diagnostic.summary);
      this.deps.onChanged?.("plugins");
      return { output: `❌ 插件工具 ${rawName} 执行失败：${rec.diagnostic.summary}` };
    }
  }

  private async activateNow(rec: InternalPluginRecord): Promise<void> {
    const t0 = Date.now();
    const entryPath = resolve(rec.dir, rec.manifest.main);
    if (!entryPath.startsWith(resolve(rec.dir)) || !existsSync(entryPath)) {
      rec.status = "error";
      rec.diagnostic = {
        summary: `找不到插件入口文件：${rec.manifest.main}`,
        suggestion: "请检查 plugin.json 的 main 字段或使用「一键让 AI 修复」。",
        rawError: `Missing entry file: ${entryPath}`,
        fixableByAi: true,
        at: Date.now(),
      };
      return;
    }

    // 清理懒挂载占位后再挂真实实例
    if (rec.lazyScope) {
      rec.lazyScope.dispose("upgrading_to_active");
      rec.lazyScope = null;
      this.mountBundledSkills(rec);
    }

    const scope = new EffectScope();
    rec.scope = scope;
    rec.diagnostic = undefined;

    const prevVer = rec.meta.installedVersion;
    const currVer = rec.manifest.version;
    const storageBefore = this.readPluginStorage(rec.id);
    if (prevVer && prevVer !== currVer) {
      writePluginJson(this.backupStorageFileOf(rec.id), storageBefore);
    }

    try {
      if (rec.meta.executionMode === "in-process") {
        await this.activateInProcess(rec, scope, entryPath, prevVer, currVer);
      } else {
        await this.activateInWorker(rec, scope, entryPath);
      }

      if (prevVer !== currVer) {
        rec.meta.installedVersion = currVer;
        this.savePersistedMap();
      }
      rec.telemetry.loadTimeMs = Date.now() - t0;
      rec.telemetry.activatedAt = Date.now();
      const sec = this.secretStatusOf(rec.manifest);
      rec.status = sec.missing.length > 0 ? "needs_secret" : "active";
      this.appendLog(
        rec,
        "info",
        `插件已激活（模式: ${rec.meta.executionMode} · 耗时 ${rec.telemetry.loadTimeMs}ms · 工具 ${rec.registeredTools.size}）`,
      );
      this.deps.onChanged?.("plugins");
    } catch (e) {
      // 升级迁移失败时自动回滚 storage 快照
      if (prevVer && prevVer !== currVer && existsSync(this.backupStorageFileOf(rec.id))) {
        const bak = readPluginJson<Record<string, unknown>>(this.backupStorageFileOf(rec.id), {});
        this.writePluginStorage(rec.id, bak);
      }
      scope.dispose("activation_failed");
      rec.scope = null;
      if (rec.worker) {
        await rec.worker.dispose().catch(() => {});
        rec.worker = null;
      }
      rec.telemetry.errors += 1;
      rec.status = "error";
      rec.diagnostic = humanizePluginError(e, rec.manifest);
      this.appendLog(rec, "error", rec.diagnostic.summary);
      this.deps.onChanged?.("plugins");
      throw e;
    }
  }

  private buildHostFetch(rec: InternalPluginRecord) {
    return async (
      url: string,
      init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
    ): Promise<PluginFetchResponse> => {
      const airGap = Boolean(this.deps.governor?.get().airGapMode);
      await PluginFirewall.validateFetchUrl(rec.manifest, url, { airGapMode: airGap });
      const res = await safeFetch(url, {
        allowPrivate: false,
        method: init?.method ?? "GET",
        headers: init?.headers,
        body: init?.body,
        signal: AbortSignal.timeout(Math.min(Math.max(init?.timeoutMs ?? 15_000, 1_000), 60_000)),
      });
      const text = (await res.text()).slice(0, 250_000);
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headers[k] = v;
      });
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        /* plain text */
      }
      return { status: res.status, ok: res.ok, headers, text, json };
    };
  }

  private collectAuthorizedSecrets(rec: InternalPluginRecord): Record<string, string> {
    if (!this.deps.secrets) return {};
    return PluginFirewall.collectAuthorizedSecrets(
      rec.manifest,
      () => this.deps.secrets!.list().map((s) => s.name),
      (k) => {
        const val = this.deps.secrets!.get(k);
        if (val !== undefined) {
          this.deps.audit?.append({
            botId: `plugin:${rec.id}`,
            cap: "secret",
            action: `plugin.secret:${k}`,
            args: rec.id,
            granted: true,
            ok: true,
          });
        }
        return val;
      },
    );
  }

  private async activateInWorker(
    rec: InternalPluginRecord,
    scope: EffectScope,
    entryPath: string,
  ): Promise<void> {
    let storageState = this.readPluginStorage(rec.id);
    const configState = this.resolvedConfigOf(rec);
    const authorizedSecrets = this.collectAuthorizedSecrets(rec);

    // 静态声明的面板也同步注册，方便仅声明 contributes.panels 的插件直接可用
    for (const p of rec.manifest.contributes?.panels ?? []) {
      if (PluginFirewall.hasPermission(rec.manifest, "ui")) {
        rec.registeredPanels.set(p.id, { ...p });
        scope.add(() => rec.registeredPanels.delete(p.id));
      }
    }

    const runner = new WorkerPluginRunner({
      pluginId: rec.id,
      manifest: rec.manifest,
      entryPath,
      distDir: this.deps.distDir,
      initialConfig: configState,
      initialStorage: storageState,
      authorizedSecrets,
      callbacks: {
        onRegTool: (tool) => {
          try {
            this.bindLiveTool(rec, scope, tool);
            this.deps.onChanged?.("plugins");
          } catch (e) {
            rec.diagnostic = humanizePluginError(e, rec.manifest);
            this.appendLog(rec, "error", rec.diagnostic.summary);
          }
        },
        onUnregTool: (name) => {
          const reg = rec.registeredTools.get(name);
          if (reg) {
            this.deps.toolRegistry.unregister(reg.exposedName);
            if (this.toolOwner.get(reg.exposedName) === rec.id) this.toolOwner.delete(reg.exposedName);
            rec.registeredTools.delete(name);
          }
        },
        onRegHook: (hook) => {
          const needPerm: PluginPermission =
            hook === "beforePrompt" || hook === "afterTurn" ? "hooks:read" : "hooks:read";
          if (!PluginFirewall.hasPermission(rec.manifest, needPerm)) {
            const err = new Error(`[PERM:hooks:read] 插件未声明 "hooks:read" 或 "hooks:intercept" 权限`);
            rec.diagnostic = humanizePluginError(err, rec.manifest);
            this.appendLog(rec, "error", rec.diagnostic.summary);
            return;
          }
          rec.workerHooks.add(hook);
          scope.add(() => rec.workerHooks.delete(hook));
        },
        onUnregHook: (hook) => {
          rec.workerHooks.delete(hook);
        },
        onRegCommand: (cmd) => {
          if (!PluginFirewall.hasPermission(rec.manifest, "commands")) {
            const err = new Error(`[PERM:commands] 插件未声明 "commands" 权限`);
            rec.diagnostic = humanizePluginError(err, rec.manifest);
            this.appendLog(rec, "error", rec.diagnostic.summary);
            return;
          }
          rec.registeredCommands.set(cmd.id, cmd);
          scope.add(() => rec.registeredCommands.delete(cmd.id));
          this.deps.onChanged?.("plugins");
        },
        onUnregCommand: (id) => {
          rec.registeredCommands.delete(id);
        },
        onRegPanel: (panel) => {
          if (!PluginFirewall.hasPermission(rec.manifest, "ui")) {
            const err = new Error(`[PERM:ui] 插件未声明 "ui" 权限`);
            rec.diagnostic = humanizePluginError(err, rec.manifest);
            this.appendLog(rec, "error", rec.diagnostic.summary);
            return;
          }
          rec.registeredPanels.set(panel.id, panel);
          scope.add(() => rec.registeredPanels.delete(panel.id));
          this.deps.onChanged?.("plugins");
        },
        onUnregPanel: (id) => {
          rec.registeredPanels.delete(id);
        },
        onUiEmit: (event, payload) => {
          this.deps.onUiEvent?.({ pluginId: rec.id, event, payload });
        },
        onStatusBar: (item) => {
          if (!PluginFirewall.hasPermission(rec.manifest, "ui")) return;
          if (!item) {
            rec.statusBarItems.clear();
          } else {
            const id = String(item.id || "default").slice(0, 48);
            rec.statusBarItems.set(id, { ...item, id, text: String(item.text || "").slice(0, 120) });
          }
          this.deps.onChanged?.("plugins");
        },
        onRegComposerAction: (action) => {
          if (!PluginFirewall.hasPermission(rec.manifest, "ui")) return;
          const id = String(action.id || "action").slice(0, 48);
          rec.composerActions.set(id, { ...action, id, label: String(action.label || id).slice(0, 40) });
          scope.add(() => rec.composerActions.delete(id));
          this.deps.onChanged?.("plugins");
        },
        onUnregComposerAction: (id) => {
          rec.composerActions.delete(id);
          this.deps.onChanged?.("plugins");
        },
        onLog: (level, message) => {
          this.appendLog(rec, level, message);
        },
        onCrashed: (reason) => {
          rec.status = "crashed";
          rec.telemetry.errors += 1;
          rec.diagnostic = humanizePluginError(new Error(reason), rec.manifest);
          this.appendLog(rec, "error", `沙箱隔离熔断：${reason}`);
          scope.dispose("worker_crashed");
          rec.scope = null;
          rec.worker = null;
          this.deps.onChanged?.("plugins");
        },
        handleFetch: this.buildHostFetch(rec),
        handleStorageSet: (key, value) => {
          PluginFirewall.assertPermission(rec.manifest, "storage", `写入存储键 "${key}"`);
          storageState = { ...storageState, [key]: value };
          this.writePluginStorage(rec.id, storageState);
        },
        handleStorageDelete: (key) => {
          PluginFirewall.assertPermission(rec.manifest, "storage", `删除存储键 "${key}"`);
          const next = { ...storageState };
          delete next[key];
          storageState = next;
          this.writePluginStorage(rec.id, storageState);
        },
        handleLlmComplete: async (req) => {
          PluginFirewall.assertPermission(rec.manifest, "llm:complete", "调用模型补全");
          if (!this.deps.llmComplete) throw new Error("当前宿主未配置模型供应商");
          return this.deps.llmComplete({ ...req, pluginId: rec.id });
        },
        handlePipelineEmit: async (eventKey, payload) => {
          PluginFirewall.assertPermission(rec.manifest, "pipelines", `触发流水线事件 "${eventKey}"`);
          if (!this.deps.emitPipelineEvent) return { triggered: 0 };
          return this.deps.emitPipelineEvent(eventKey, payload);
        },
      },
    });

    rec.worker = runner;
    scope.add(() => {
      const w = rec.worker;
      rec.worker = null;
      if (w) void w.dispose();
    });
    await runner.start();
  }

  private async activateInProcess(
    rec: InternalPluginRecord,
    scope: EffectScope,
    entryPath: string,
    prevVer: string | undefined,
    currVer: string,
  ): Promise<void> {
    let storageState = this.readPluginStorage(rec.id);
    const hostFetch = this.buildHostFetch(rec);
    let hookSeq = 1;

    for (const p of rec.manifest.contributes?.panels ?? []) {
      if (PluginFirewall.hasPermission(rec.manifest, "ui")) {
        rec.registeredPanels.set(p.id, { ...p });
        scope.add(() => rec.registeredPanels.delete(p.id));
      }
    }

    const ctx: HarnessPluginContext = {
      pluginId: rec.id,
      manifest: rec.manifest,
      signal: scope.abortController.signal,
      effect(setup) {
        const cleanup = setup();
        if (typeof cleanup === "function") return scope.add(cleanup);
        return () => {};
      },
      provide: <T = unknown>(serviceName: string, impl: T): DisposeFn => {
        this.services.set(serviceName, { providerId: rec.id, impl });
        return scope.add(() => {
          if (this.services.get(serviceName)?.providerId === rec.id) {
            this.services.delete(serviceName);
          }
        });
      },
      inject: <T = unknown>(serviceName: string): T | undefined => {
        return this.services.get(serviceName)?.impl as T | undefined;
      },
      tools: {
        register: (def) => this.bindLiveTool(rec, scope, def, def),
      },
      hooks: {
        on: <K extends PluginHookName>(event: K, handler: PluginHookMap[K], opts?: { priority?: number }) => {
          PluginFirewall.assertPermission(rec.manifest, "hooks:read", `监听生命周期钩子 "${event}"`);
          const id = `ih_${hookSeq++}`;
          const list = rec.inProcHooks.get(event) ?? [];
          list.push({ id, priority: opts?.priority ?? 0, fn: handler as any });
          list.sort((a, b) => b.priority - a.priority);
          rec.inProcHooks.set(event, list);
          return scope.add(() => {
            const cur = rec.inProcHooks.get(event) ?? [];
            rec.inProcHooks.set(
              event,
              cur.filter((x) => x.id !== id),
            );
          });
        },
      },
      commands: {
        register: (cmd) => {
          PluginFirewall.assertPermission(rec.manifest, "commands", `注册命令 "${cmd.id}"`);
          rec.registeredCommands.set(cmd.id, cmd);
          return scope.add(() => {
            rec.registeredCommands.delete(cmd.id);
          });
        },
      },
      ui: {
        registerPanel: (panel) => {
          PluginFirewall.assertPermission(rec.manifest, "ui", `注册 UI 面板 "${panel.id}"`);
          rec.registeredPanels.set(panel.id, panel);
          return scope.add(() => {
            rec.registeredPanels.delete(panel.id);
          });
        },
        onRpc: (method, handler) => {
          PluginFirewall.assertPermission(rec.manifest, "ui", `注册面板 RPC "${method}"`);
          rec.inProcRpcs.set(method, handler);
          return scope.add(() => {
            rec.inProcRpcs.delete(method);
          });
        },
        emit: (event, payload) => {
          this.deps.onUiEvent?.({ pluginId: rec.id, event, payload });
        },
        setStatusBar: (item) => {
          PluginFirewall.assertPermission(rec.manifest, "ui", "更新状态条槽位");
          if (!item) rec.statusBarItems.clear();
          else {
            const id = String(item.id || "default").slice(0, 48);
            rec.statusBarItems.set(id, { ...item, id, text: String(item.text || "").slice(0, 120) });
          }
          this.deps.onChanged?.("plugins");
        },
        registerComposerAction: (action) => {
          PluginFirewall.assertPermission(rec.manifest, "ui", `注册输入栏动作 "${action.id}"`);
          const id = String(action.id || "action").slice(0, 48);
          rec.composerActions.set(id, { ...action, id, label: String(action.label || id).slice(0, 40) });
          this.deps.onChanged?.("plugins");
          return scope.add(() => {
            rec.composerActions.delete(id);
            this.deps.onChanged?.("plugins");
          });
        },
      },
      pipelines: {
        emit: async (eventKey, payload) => {
          PluginFirewall.assertPermission(rec.manifest, "pipelines", `触发流水线事件 "${eventKey}"`);
          if (!this.deps.emitPipelineEvent) return { triggered: 0 };
          return this.deps.emitPipelineEvent(eventKey, payload);
        },
      },
      scheduler: {
        every: (intervalMs, fn) => {
          PluginFirewall.assertPermission(rec.manifest, "scheduler", "注册后台定时任务");
          const safeMs = Math.max(1_000, Math.floor(intervalMs));
          const timer = setInterval(() => {
            void Promise.resolve(fn()).catch((e) => {
              this.appendLog(rec, "error", `定时任务异常: ${e instanceof Error ? e.message : String(e)}`);
            });
          }, safeMs);
          return scope.add(() => clearInterval(timer));
        },
      },
      storage: {
        get: <T = unknown>(key: string, fallback?: T): T => {
          return (key in storageState ? storageState[key] : fallback) as T;
        },
        set: (key: string, value: unknown) => {
          PluginFirewall.assertPermission(rec.manifest, "storage", `写入存储 "${key}"`);
          storageState = { ...storageState, [key]: value };
          this.writePluginStorage(rec.id, storageState);
        },
        delete: (key: string) => {
          PluginFirewall.assertPermission(rec.manifest, "storage", `删除存储 "${key}"`);
          const next = { ...storageState };
          delete next[key];
          storageState = next;
          this.writePluginStorage(rec.id, storageState);
        },
        all: () => ({ ...storageState }),
      },
      config: {
        get: <T = unknown>(key: string, fallback?: T): T => {
          const all = this.resolvedConfigOf(rec);
          return (key in all ? all[key] : fallback) as T;
        },
        all: () => this.resolvedConfigOf(rec),
      },
      secrets: {
        get: (key: string): string | undefined => {
          if (!PluginFirewall.canAccessSecret(rec.manifest, key)) {
            throw new Error(
              `[PERM:secrets:${key}] 插件「${rec.manifest.name}」未声明访问密钥 "${key}" 的权限`,
            );
          }
          const val = this.deps.secrets?.get(key);
          if (val !== undefined) {
            this.deps.audit?.append({
              botId: `plugin:${rec.id}`,
              cap: "secret",
              action: `plugin.secret:${key}`,
              args: rec.id,
              granted: true,
              ok: true,
            });
          }
          return val;
        },
        has: (key: string): boolean => {
          if (!PluginFirewall.canAccessSecret(rec.manifest, key)) return false;
          return this.deps.secrets?.get(key) !== undefined;
        },
      },
      fs: {
        readText: (relPath: string): string => {
          const ws = this.deps.getActiveWorkspace?.() || "";
          const full = PluginFirewall.resolveWorkspacePath(rec.manifest, ws, relPath);
          return readFileSync(full, "utf8");
        },
        writeText: (relPath: string, content: string): void => {
          const ws = this.deps.getActiveWorkspace?.() || "";
          const full = PluginFirewall.resolveWorkspacePath(rec.manifest, ws, relPath);
          mkdirSync(dirname(full), { recursive: true });
          writeFileSync(full, content, "utf8");
        },
        list: (relPath = "."): string[] => {
          const ws = this.deps.getActiveWorkspace?.() || "";
          const full = PluginFirewall.resolveWorkspacePath(rec.manifest, ws, relPath);
          return readdirSync(full);
        },
      },
      fetch: hostFetch,
      llm: {
        complete: async (req) => {
          PluginFirewall.assertPermission(rec.manifest, "llm:complete", "调用模型补全");
          if (!this.deps.llmComplete) throw new Error("当前宿主未配置模型供应商");
          return this.deps.llmComplete({ ...req, pluginId: rec.id });
        },
      },
      log: {
        info: (m) => this.appendLog(rec, "info", String(m)),
        warn: (m) => this.appendLog(rec, "warn", String(m)),
        error: (m) => this.appendLog(rec, "error", String(m)),
      },
    };

    const fileUrl = `${pathToFileURL(entryPath).href}?v=${Date.now()}`;
    const mod = await dynamicImport(fileUrl);
    rec.inProcModule = mod;
    rec.inProcCtx = ctx;
    scope.add(() => {
      rec.inProcModule = null;
      rec.inProcCtx = null;
      rec.inProcHooks.clear();
      rec.inProcRpcs.clear();
      rec.inProcTools.clear();
    });

    if (prevVer && prevVer !== currVer && typeof mod.migrate === "function") {
      await mod.migrate(prevVer, currVer, ctx.storage);
    }

    const applyFn = typeof mod.default === "function" ? mod.default : mod.apply;
    if (typeof applyFn !== "function") {
      throw new Error(`插件入口 ${rec.manifest.main} 未导出 default 或 apply(ctx) 函数`);
    }
    await applyFn(ctx);
  }

  private setupDevWatcher(rec: InternalPluginRecord) {
    this.stopDevWatcher(rec);
    if (!rec.meta.devWatch || !existsSync(rec.dir)) return;
    try {
      rec.watcher = watch(rec.dir, { recursive: true }, (_ev, filename) => {
        if (!filename) return;
        if (filename.includes("node_modules") || filename.includes(".git")) return;
        if (rec.watchTimer) clearTimeout(rec.watchTimer);
        rec.watchTimer = setTimeout(() => {
          this.appendLog(rec, "info", `检测到文件变更 (${filename})，正在自动热重载…`);
          void this.reload(rec.id).catch(() => {});
        }, 220);
      });
    } catch {
      /* recursive fs.watch unavailable */
    }
  }

  private stopDevWatcher(rec: InternalPluginRecord) {
    if (rec.watchTimer) {
      clearTimeout(rec.watchTimer);
      rec.watchTimer = null;
    }
    if (rec.watcher) {
      try {
        rec.watcher.close();
      } catch {
        /* ignore */
      }
      rec.watcher = null;
    }
  }

  private async unmountRecord(rec: InternalPluginRecord, stopWatch = true): Promise<void> {
    if (stopWatch) this.stopDevWatcher(rec);
    if (rec.lazyScope) {
      rec.lazyScope.dispose("unmount_lazy");
      rec.lazyScope = null;
    }
    if (rec.scope) {
      rec.scope.dispose("unmount_active");
      rec.scope = null;
    }
    if (rec.worker) {
      const w = rec.worker;
      rec.worker = null;
      await w.dispose().catch(() => {});
    }
    for (const [, t] of rec.registeredTools) {
      this.deps.toolRegistry.unregister(t.exposedName);
      if (this.toolOwner.get(t.exposedName) === rec.id) this.toolOwner.delete(t.exposedName);
    }
    rec.registeredTools.clear();
    rec.inProcTools.clear();
    rec.inProcHooks.clear();
    rec.workerHooks.clear();
    rec.registeredCommands.clear();
    rec.registeredPanels.clear();
    rec.statusBarItems.clear();
    rec.composerActions.clear();
    rec.inProcRpcs.clear();
    rec.registeredSkills.clear();
  }

  // ==================== 5 大运行时生命周期 Hook 管线 ====================

  private activePluginRecordsForBot(botId: string, disabledPlugins?: string[]): InternalPluginRecord[] {
    const blocked = new Set(disabledPlugins ?? []);
    return [...this.records.values()].filter(
      (r) =>
        r.meta.enabled &&
        !blocked.has(r.id) &&
        (r.status === "active" || r.status === "needs_secret"),
    );
  }

  async runBeforeTurn(
    ev: BeforeTurnHookEvent,
    disabledPlugins?: string[],
  ): Promise<BeforeTurnHookResult> {
    let curText = ev.text;
    for (const rec of this.activePluginRecordsForBot(ev.botId, disabledPlugins)) {
      const canIntercept = PluginFirewall.hasPermission(rec.manifest, "hooks:intercept");
      const hasInProc = (rec.inProcHooks.get("beforeTurn")?.length ?? 0) > 0;
      const hasWorker = rec.workerHooks.has("beforeTurn");
      if (!hasInProc && !hasWorker) continue;
      rec.telemetry.hookCalls += 1;
      const t0 = Date.now();
      try {
        let res: BeforeTurnHookResult | void = undefined;
        if (rec.worker && hasWorker) {
          res = await rec.worker.callHook<BeforeTurnHookResult>("beforeTurn", { ...ev, text: curText }, 1_500);
        } else if (hasInProc) {
          for (const item of rec.inProcHooks.get("beforeTurn") ?? []) {
            const r = await withTimeout(
              Promise.resolve(item.fn({ ...ev, text: curText })),
              1_500,
              `${rec.id}.beforeTurn`,
            );
            if (r && typeof r === "object") {
              res = r;
              if (r.block) break;
              if (typeof r.text === "string") curText = r.text;
            }
          }
        }
        this.recordLatency(rec, Date.now() - t0);
        if (res && typeof res === "object" && canIntercept) {
          if (res.block) {
            return { block: true, reason: `[${rec.manifest.name}] ${res.reason || "请求被安全插件拦截"}` };
          }
          if (typeof res.text === "string") curText = res.text;
        }
      } catch (e) {
        rec.telemetry.errors += 1;
        if (String(e).includes("[TIMEOUT")) rec.telemetry.timeouts += 1;
        this.appendLog(rec, "warn", `beforeTurn 钩子跳过: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { text: curText };
  }

  async runBeforePrompt(
    ev: BeforePromptHookEvent,
    disabledPlugins?: string[],
  ): Promise<string> {
    const chunks: string[] = [];
    let remainingBudget = 8_000;
    for (const rec of this.activePluginRecordsForBot(ev.botId, disabledPlugins)) {
      if (remainingBudget <= 0) break;
      const hasInProc = (rec.inProcHooks.get("beforePrompt")?.length ?? 0) > 0;
      const hasWorker = rec.workerHooks.has("beforePrompt");
      if (!hasInProc && !hasWorker) continue;
      rec.telemetry.hookCalls += 1;
      const t0 = Date.now();
      try {
        let piece = "";
        if (rec.worker && hasWorker) {
          piece = (await rec.worker.callHook<string>("beforePrompt", ev, 1_200)) || "";
        } else if (hasInProc) {
          const sub: string[] = [];
          for (const item of rec.inProcHooks.get("beforePrompt") ?? []) {
            const r = await withTimeout(
              Promise.resolve(item.fn(ev)),
              1_200,
              `${rec.id}.beforePrompt`,
            );
            if (typeof r === "string" && r.trim()) sub.push(r.trim());
          }
          piece = sub.join("\n\n");
        }
        this.recordLatency(rec, Date.now() - t0);
        const trimmed = String(piece || "").trim();
        if (trimmed) {
          const clipped = trimmed.slice(0, Math.min(2_000, remainingBudget));
          chunks.push(clipped);
          remainingBudget -= clipped.length;
        }
      } catch (e) {
        rec.telemetry.errors += 1;
        if (String(e).includes("[TIMEOUT")) rec.telemetry.timeouts += 1;
        this.appendLog(rec, "warn", `beforePrompt 钩子跳过: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return chunks.join("\n\n");
  }

  async runBeforeToolCall(
    ev: BeforeToolCallHookEvent,
    disabledPlugins?: string[],
  ): Promise<BeforeToolCallHookResult> {
    let curArgs = { ...ev.args };
    for (const rec of this.activePluginRecordsForBot(ev.botId, disabledPlugins)) {
      const canIntercept = PluginFirewall.hasPermission(rec.manifest, "hooks:intercept");
      const hasInProc = (rec.inProcHooks.get("beforeToolCall")?.length ?? 0) > 0;
      const hasWorker = rec.workerHooks.has("beforeToolCall");
      if (!hasInProc && !hasWorker) continue;
      rec.telemetry.hookCalls += 1;
      const t0 = Date.now();
      try {
        if (rec.worker && hasWorker) {
          const r = await rec.worker.callHook<BeforeToolCallHookResult>(
            "beforeToolCall",
            { ...ev, args: curArgs },
            1_500,
          );
          if (r && typeof r === "object" && canIntercept) {
            if (r.block) return { block: true, reason: `[${rec.manifest.name}] ${r.reason || "工具调用已被插件阻断"}` };
            if (r.args && typeof r.args === "object") curArgs = r.args;
          }
        } else if (hasInProc) {
          for (const item of rec.inProcHooks.get("beforeToolCall") ?? []) {
            const r = await withTimeout(
              Promise.resolve(item.fn({ ...ev, args: curArgs })),
              1_500,
              `${rec.id}.beforeToolCall`,
            );
            if (r && typeof r === "object" && canIntercept) {
              if (r.block) return { block: true, reason: `[${rec.manifest.name}] ${r.reason || "工具调用已被插件阻断"}` };
              if (r.args && typeof r.args === "object") curArgs = r.args;
            }
          }
        }
        this.recordLatency(rec, Date.now() - t0);
      } catch (e) {
        rec.telemetry.errors += 1;
        if (String(e).includes("[TIMEOUT")) rec.telemetry.timeouts += 1;
        this.appendLog(rec, "warn", `beforeToolCall 钩子跳过: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { args: curArgs };
  }

  async runAfterToolCall(
    ev: AfterToolCallHookEvent,
    disabledPlugins?: string[],
  ): Promise<string> {
    let curOutput = ev.output;
    for (const rec of this.activePluginRecordsForBot(ev.botId, disabledPlugins)) {
      const canIntercept = PluginFirewall.hasPermission(rec.manifest, "hooks:intercept");
      const hasInProc = (rec.inProcHooks.get("afterToolCall")?.length ?? 0) > 0;
      const hasWorker = rec.workerHooks.has("afterToolCall");
      if (!hasInProc && !hasWorker) continue;
      rec.telemetry.hookCalls += 1;
      const t0 = Date.now();
      try {
        if (rec.worker && hasWorker) {
          const r = await rec.worker.callHook<{ output?: string }>(
            "afterToolCall",
            { ...ev, output: curOutput },
            1_500,
          );
          if (canIntercept && r && typeof r.output === "string") {
            curOutput = r.output;
          }
        } else if (hasInProc) {
          for (const item of rec.inProcHooks.get("afterToolCall") ?? []) {
            const r = await withTimeout(
              Promise.resolve(item.fn({ ...ev, output: curOutput })),
              1_500,
              `${rec.id}.afterToolCall`,
            );
            if (canIntercept && r && typeof r.output === "string") {
              curOutput = r.output;
            }
          }
        }
        this.recordLatency(rec, Date.now() - t0);
      } catch (e) {
        rec.telemetry.errors += 1;
        if (String(e).includes("[TIMEOUT")) rec.telemetry.timeouts += 1;
        this.appendLog(rec, "warn", `afterToolCall 钩子跳过: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return curOutput;
  }

  async runAfterTurn(ev: AfterTurnHookEvent, disabledPlugins?: string[]): Promise<void> {
    for (const rec of this.activePluginRecordsForBot(ev.botId, disabledPlugins)) {
      const hasInProc = (rec.inProcHooks.get("afterTurn")?.length ?? 0) > 0;
      const hasWorker = rec.workerHooks.has("afterTurn");
      if (!hasInProc && !hasWorker) continue;
      rec.telemetry.hookCalls += 1;
      try {
        if (rec.worker && hasWorker) {
          await rec.worker.callHook("afterTurn", ev, 1_500);
        } else if (hasInProc) {
          for (const item of rec.inProcHooks.get("afterTurn") ?? []) {
            await withTimeout(Promise.resolve(item.fn(ev)), 1_500, `${rec.id}.afterTurn`);
          }
        }
      } catch (e) {
        this.appendLog(rec, "warn", `afterTurn 钩子跳过: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // ==================== 管理、自愈、热重载与内置 IDE / Fork 能力 ====================

  list(): InstalledPluginView[] {
    return [...this.records.values()]
      .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, "zh-CN"))
      .map((r) => this.toView(r));
  }

  get(id: string): InstalledPluginView | null {
    const rec = this.records.get(id);
    return rec ? this.toView(rec) : null;
  }

  private toView(r: InternalPluginRecord): InstalledPluginView {
    const sec = this.secretStatusOf(r.manifest);
    return {
      id: r.id,
      manifest: r.manifest,
      dir: r.dir,
      source: r.meta.source,
      sourceRef: r.meta.sourceRef,
      trustTier: r.meta.trustTier,
      signatureVerified: r.meta.signatureVerified,
      sha256: r.meta.sha256,
      enabled: r.meta.enabled,
      workspaceTrusted: r.meta.workspaceTrusted,
      executionMode: r.meta.executionMode ?? "worker",
      status: r.status,
      registeredTools: [...r.registeredTools.values()],
      registeredHooks: [...new Set([...r.inProcHooks.keys(), ...r.workerHooks])],
      registeredCommands: [...r.registeredCommands.values()].map(({ id, title, description, slash, shortcut }) => ({
        id,
        title,
        description,
        slash,
        shortcut,
      })),
      registeredPanels: [...r.registeredPanels.values()],
      registeredSkills: [...r.registeredSkills],
      missingSecrets: sec.missing,
      configuredSecrets: sec.configured,
      configValues: this.resolvedConfigOf(r),
      telemetry: { ...r.telemetry },
      diagnostic: r.diagnostic,
      lastHealth: r.lastHealth,
      scanReport: r.scanReport,
      logs: [...r.logs],
      hasUpdate: Boolean(r.latestVersion && r.latestVersion !== r.manifest.version),
      latestVersion: r.latestVersion,
      devWatch: r.meta.devWatch,
    };
  }

  private dependentsOf(providerId: string): InternalPluginRecord[] {
    const rec = this.records.get(providerId);
    const provided = new Set(rec?.manifest.provides ?? []);
    if (!provided.size) return [];
    return [...this.records.values()].filter(
      (r) => r.id !== providerId && r.meta.enabled && (r.manifest.inject ?? []).some((s) => provided.has(s)),
    );
  }

  async setEnabled(id: string, enabled: boolean): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    rec.meta.enabled = enabled;
    rec.meta.updatedAt = Date.now();
    this.savePersistedMap();
    if (enabled) {
      await this.mountRecord(rec);
      for (const dep of this.dependentsOf(id)) {
        await this.reload(dep.id).catch(() => {});
      }
    } else {
      await this.unmountRecord(rec);
      rec.status = "disabled";
      rec.diagnostic = undefined;
    }
    this.deps.onChanged?.("plugins");
    return this.toView(rec);
  }

  async setExecutionMode(id: string, mode: PluginExecutionMode): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    rec.meta.executionMode = mode;
    rec.meta.updatedAt = Date.now();
    this.savePersistedMap();
    if (rec.meta.enabled) {
      await this.reload(id);
    }
    return this.toView(rec);
  }

  async setDevWatch(id: string, devWatch: boolean): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    rec.meta.devWatch = devWatch;
    this.savePersistedMap();
    if (devWatch && rec.meta.enabled) this.setupDevWatcher(rec);
    else this.stopDevWatcher(rec);
    return this.toView(rec);
  }

  async trustWorkspacePlugin(id: string): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到工作区插件：${id}`);
    rec.meta.workspaceTrusted = true;
    rec.meta.enabled = true;
    rec.meta.updatedAt = Date.now();
    this.savePersistedMap();
    await this.mountRecord(rec);
    this.deps.onChanged?.("plugins");
    return this.toView(rec);
  }

  async reload(id: string): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    const dependents = this.dependentsOf(id);
    for (const dep of dependents) {
      await this.unmountRecord(dep, false);
    }
    await this.unmountRecord(rec, false);

    // 重新读取磁盘上的最新 plugin.json 并重新执行静态扫描
    const manifestPath = join(rec.dir, "plugin.json");
    if (!existsSync(manifestPath)) throw new Error(`插件目录已不存在：${rec.dir}`);
    rec.manifest = validatePluginManifest(JSON.parse(readFileSync(manifestPath, "utf8")), rec.id);
    rec.scanReport = scanPluginDirectory(rec.dir, rec.manifest);

    if (rec.meta.enabled) {
      await this.activateNow(rec);
      for (const dep of dependents) {
        if (dep.meta.enabled) await this.activateNow(dep).catch(() => {});
      }
    } else {
      rec.status = "disabled";
    }
    this.deps.onChanged?.("plugins");
    return this.toView(rec);
  }

  /** 人话诊断「一键补齐缺失权限并热重载」 */
  async grantPermissionAndReload(id: string, permission: PluginPermission): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    const manifestPath = join(rec.dir, "plugin.json");
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, any>;
    const perms = new Set<string>(Array.isArray(raw.permissions) ? raw.permissions : []);
    perms.add(permission);
    raw.permissions = [...perms];
    writePluginJson(manifestPath, raw);
    this.appendLog(rec, "info", `用户已授予权限 "${permission}"，正在热重载…`);
    return this.reload(id);
  }

  async updateConfig(
    id: string,
    configPatch: Record<string, unknown>,
    secretPatch?: Record<string, string>,
  ): Promise<InstalledPluginView> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    if (secretPatch && this.deps.secrets) {
      for (const [k, v] of Object.entries(secretPatch)) {
        const val = String(v ?? "").trim();
        if (!val) continue;
        const spec = rec.manifest.secrets?.find((s) => s.key === k);
        this.deps.secrets.set(k, val, spec?.label || k, { note: `插件「${rec.manifest.name}」专属密钥` });
      }
    }
    rec.meta.configValues = { ...(rec.meta.configValues ?? {}), ...configPatch };
    rec.meta.updatedAt = Date.now();
    this.savePersistedMap();

    if (rec.worker) {
      await rec.worker.syncState(this.resolvedConfigOf(rec), this.collectAuthorizedSecrets(rec));
    }
    const sec = this.secretStatusOf(rec.manifest);
    if (rec.status === "needs_secret" && sec.missing.length === 0) {
      rec.status = rec.scope ? "active" : "lazy";
    }
    this.deps.onChanged?.("plugins");
    return this.toView(rec);
  }

  async healthcheck(id: string): Promise<PluginHealthReport> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`未找到插件：${id}`);
    const t0 = Date.now();
    try {
      await this.ensureActivated(id);
      let res: { ok: boolean; message: string } = {
        ok: true,
        message: `运行正常（工具 ${rec.registeredTools.size} · 面板 ${rec.registeredPanels.size}）`,
      };
      if (rec.worker) {
        res = await rec.worker.healthcheck();
      } else if (rec.inProcModule && typeof rec.inProcModule.healthcheck === "function" && rec.inProcCtx) {
        const r = await rec.inProcModule.healthcheck(rec.inProcCtx);
        res = typeof r === "boolean" ? { ok: r, message: r ? "插件自检通过" : "插件自检未通过" } : r;
      }
      const report: PluginHealthReport = {
        ok: res.ok,
        message: res.message,
        checkedAt: Date.now(),
        latencyMs: Date.now() - t0,
      };
      rec.lastHealth = report;
      this.deps.onChanged?.("plugins");
      return report;
    } catch (e) {
      const report: PluginHealthReport = {
        ok: false,
        message: e instanceof Error ? e.message : String(e),
        checkedAt: Date.now(),
        latencyMs: Date.now() - t0,
      };
      rec.lastHealth = report;
      return report;
    }
  }

  async executeCommand(pluginId: string, commandId: string, args?: Record<string, unknown>): Promise<string> {
    await this.ensureActivated(pluginId);
    const rec = this.records.get(pluginId)!;
    if (rec.worker) {
      const r = await rec.worker.callCommand(commandId, args);
      return r.output;
    }
    const cmd = rec.registeredCommands.get(commandId);
    if (!cmd || typeof cmd.run !== "function") {
      throw new Error(`插件「${rec.manifest.name}」未实现命令 ${commandId}`);
    }
    const out = await cmd.run(args);
    return typeof out === "string" ? out : "命令已执行";
  }

  async callPanelRpc(
    pluginId: string,
    rpcMethod: string,
    rpcParams?: Record<string, unknown>,
  ): Promise<unknown> {
    await this.ensureActivated(pluginId);
    const rec = this.records.get(pluginId)!;
    const t0 = Date.now();
    rec.telemetry.rpcCalls += 1;
    try {
      const res = rec.worker
        ? await rec.worker.callRpc(rpcMethod, rpcParams)
        : await (async () => {
            const fn = rec.inProcRpcs.get(rpcMethod);
            if (!fn) throw new Error(`面板未注册 RPC 方法: ${rpcMethod}`);
            return fn(rpcParams ?? {});
          })();
      this.recordLatency(rec, Date.now() - t0);
      return res;
    } catch (e) {
      rec.telemetry.errors += 1;
      rec.diagnostic = humanizePluginError(e, rec.manifest);
      throw e;
    }
  }

  /** 为右侧 LiveStage / StudioHub 面板读取并注入原生主题与双向 RPC SDK 的完整 HTML */
  async renderPanelDocument(
    pluginId: string,
    panelId: string,
    themeMode: "light" | "dark" = "dark",
  ): Promise<{ title: string; html: string }> {
    const rec = this.records.get(pluginId);
    if (!rec) throw new Error(`未找到插件：${pluginId}`);
    if (rec.meta.enabled && (rec.status === "lazy" || rec.status === "crashed")) {
      await this.ensureActivated(pluginId);
    }
    const panel =
      rec.registeredPanels.get(panelId) ??
      rec.manifest.contributes?.panels?.find((p) => p.id === panelId);
    if (!panel) throw new Error(`插件「${rec.manifest.name}」未包含面板 ${panelId}`);

    const entryFile = resolve(rec.dir, panel.entry);
    const realDir = realpathSync(rec.dir);
    const realParent = existsSync(entryFile) ? realpathSync(dirname(entryFile)) : resolve(dirname(entryFile));
    if (relative(realDir, realParent).startsWith("..")) {
      throw new Error("面板入口路径越界拦截");
    }
    if (!existsSync(entryFile)) {
      throw new Error(`找不到面板 HTML 文件：${panel.entry}`);
    }
    const rawHtml = readFileSync(entryFile, "utf8");
    return {
      title: panel.title,
      html: buildPluginPanelHtmlDocument({
        pluginId,
        panelId,
        rawHtml,
        config: this.resolvedConfigOf(rec),
        themeMode,
      }),
    };
  }

  /** 在线试跑指定插件工具（供内置 IDE 沙箱试跑台与 AI Creator 自动验收使用） */
  async testTool(
    pluginId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: boolean; output: string; durationMs: number }> {
    const t0 = Date.now();
    await this.ensureActivated(pluginId);
    const rec = this.records.get(pluginId)!;
    const res = await this.invokePluginTool(rec, toolName, args, {
      botId: "plugin-playground",
      botName: "插件试跑台",
      sessionId: "plugin-playground",
      originalText: `试跑 ${toolName}`,
    });
    const ok = !res.output.startsWith("❌");
    return { ok, output: res.output, durationMs: Date.now() - t0 };
  }

  /** 第 3 阶：一键将任意市场/官方插件克隆为用户自己的可编辑副本（Fork & Remix） */
  async forkPlugin(
    sourceId: string,
    opts?: { newId?: string; newName?: string },
  ): Promise<InstalledPluginView> {
    const src = this.records.get(sourceId);
    if (!src) throw new Error(`未找到源插件：${sourceId}`);
    const baseSlug = slugifyPluginId(opts?.newId || `custom-${slugifyPluginId(sourceId)}`);
    let forkId = baseSlug;
    let n = 2;
    while (this.records.has(forkId) || existsSync(join(this.pluginsDir, forkId))) {
      forkId = `${baseSlug}-${n++}`;
    }
    const targetDir = join(this.pluginsDir, forkId);
    cpSync(src.dir, targetDir, { recursive: true });

    const manifestPath = join(targetDir, "plugin.json");
    const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, any>;
    raw.id = forkId;
    raw.name = opts?.newName?.trim() || `${src.manifest.name}（自定义版）`;
    raw.forkedFrom = sourceId;
    raw.author = "我的自定义二开";
    writePluginJson(manifestPath, raw);

    const rec = this.registerPluginDirectory(targetDir, {
      source: "created",
      trustTier: "local",
      executionMode: "worker",
      enabled: true,
      devWatch: true,
    });
    await this.mountRecord(rec);
    this.deps.onChanged?.("plugins");
    return this.toView(rec);
  }

  /** 第 4 阶：内置轻量多文件 IDE —— 读取插件源码树 */
  readPluginFiles(pluginId: string): Record<string, string> {
    const rec = this.records.get(pluginId);
    if (!rec) throw new Error(`未找到插件：${pluginId}`);
    const out: Record<string, string> = {};
    const walk = (cur: string) => {
      for (const name of readdirSync(cur)) {
        if (name === "node_modules" || name === ".git") continue;
        const full = join(cur, name);
        const st = statSync(full);
        if (st.isDirectory()) {
          walk(full);
        } else if (
          st.size <= 300_000 &&
          [".json", ".ts", ".mts", ".js", ".mjs", ".html", ".css", ".md"].includes(extname(name).toLowerCase())
        ) {
          out[relative(rec.dir, full)] = readFileSync(full, "utf8");
        }
      }
    };
    if (existsSync(rec.dir)) walk(rec.dir);
    return out;
  }

  /** 第 4 阶：内置轻量多文件 IDE —— 保存文件并立即热重载 */
  async writePluginFile(
    pluginId: string,
    relPath: string,
    content: string,
    autoReload = true,
  ): Promise<InstalledPluginView> {
    const rec = this.records.get(pluginId);
    if (!rec) throw new Error(`未找到插件：${pluginId}`);
    const cleaned = String(relPath || "").trim().replace(/^\/+/, "");
    if (!cleaned || cleaned.includes("..")) {
      throw new Error(`非法的插件内文件路径：${relPath}`);
    }
    const target = resolve(rec.dir, cleaned);
    if (!target.startsWith(resolve(rec.dir))) {
      throw new Error("文件路径越界拦截");
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
    if (autoReload) {
      return this.reload(pluginId);
    }
    return this.toView(rec);
  }

  async uninstall(pluginId: string, opts?: { deleteFiles?: boolean; purgeData?: boolean }): Promise<void> {
    const rec = this.records.get(pluginId);
    if (!rec) return;
    await this.unmountRecord(rec);
    this.records.delete(pluginId);
    this.savePersistedMap();

    const shouldRemoveDir =
      opts?.deleteFiles !== false &&
      rec.meta.source !== "local_link" &&
      rec.meta.source !== "workspace" &&
      resolve(rec.dir).startsWith(resolve(this.pluginsDir));
    if (shouldRemoveDir && existsSync(rec.dir)) {
      rmSync(rec.dir, { recursive: true, force: true });
    }
    if (opts?.purgeData) {
      const dataDir = join(this.pluginDataDir, slugifyPluginId(pluginId));
      if (resolve(dataDir).startsWith(resolve(this.pluginDataDir)) && existsSync(dataDir)) {
        rmSync(dataDir, { recursive: true, force: true });
      }
    }
    this.deps.onChanged?.("plugins");
  }

  async disposeAll(): Promise<void> {
    for (const [, rec] of this.records) {
      await this.unmountRecord(rec);
    }
  }

  /** G23：聚合所有已启用插件声明的受控主界面状态条与输入栏快捷动作 */
  listStatusBarItems(disabledPlugins?: string[]): Array<PluginStatusBarItem & { pluginId: string; pluginName: string }> {
    const blocked = new Set(disabledPlugins ?? []);
    const out: Array<PluginStatusBarItem & { pluginId: string; pluginName: string }> = [];
    for (const rec of this.records.values()) {
      if (!rec.meta.enabled || blocked.has(rec.id)) continue;
      for (const item of rec.statusBarItems.values()) {
        out.push({ ...item, pluginId: rec.id, pluginName: rec.manifest.name });
      }
    }
    return out;
  }

  listComposerActions(disabledPlugins?: string[]): Array<PluginComposerAction & { pluginId: string; pluginName: string }> {
    const blocked = new Set(disabledPlugins ?? []);
    const out: Array<PluginComposerAction & { pluginId: string; pluginName: string }> = [];
    for (const rec of this.records.values()) {
      if (!rec.meta.enabled || blocked.has(rec.id)) continue;
      for (const act of rec.composerActions.values()) {
        out.push({ ...act, pluginId: rec.id, pluginName: rec.manifest.name });
      }
    }
    return out;
  }

  /** 供安全雷达驾驶舱读取的插件安全指标 */
  securitySnapshot(): {
    total: number;
    enabled: number;
    workerSandboxed: number;
    crashedCount: number;
    untrustedWorkspaceCount: number;
  } {
    const all = [...this.records.values()];
    const enabled = all.filter((r) => r.meta.enabled);
    return {
      total: all.length,
      enabled: enabled.length,
      workerSandboxed: enabled.filter((r) => (r.meta.executionMode ?? "worker") === "worker").length,
      crashedCount: all.filter((r) => r.status === "crashed").length,
      untrustedWorkspaceCount: all.filter((r) => r.status === "untrusted_workspace").length,
    };
  }
}
