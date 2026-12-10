/**
 * G21 插件安全防火墙、静态代码扫描器、人话错误自愈诊断器与 Worker 隔离宿主
 */
import { Worker } from "node:worker_threads";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isPrivateHost } from "./web-search";
import type {
  PluginCommandContribution,
  PluginFetchResponse,
  PluginHookName,
  PluginHumanizedDiagnostic,
  PluginManifest,
  PluginPanelContribution,
  PluginPermission,
  PluginScanFinding,
  PluginScanReport,
  PluginToolContribution,
  PluginToolExecContext,
  PluginToolResult,
} from "./plugin-types";

export class PluginPermissionError extends Error {
  constructor(
    public readonly pluginId: string,
    public readonly requiredPermission: PluginPermission,
    message: string,
  ) {
    super(`[PERM:${requiredPermission}] ${message}`);
    this.name = "PluginPermissionError";
  }
}

/**
 * 能力权限防火墙：所有插件对工具注册、Hook 拦截、Keychain 密钥、公网请求与工作区文件的访问均须过此门控
 */
export class PluginFirewall {
  static hasPermission(manifest: PluginManifest, perm: PluginPermission): boolean {
    const perms = manifest.permissions ?? [];
    if (perms.includes(perm)) return true;
    if (perm === "hooks:read" && perms.includes("hooks:intercept")) return true;
    if (perm.startsWith("net:") && perms.includes("net")) return true;
    if (perm.startsWith("secrets:")) {
      const target = perm.slice("secrets:".length);
      if ((manifest.secrets ?? []).some((s) => s.key === target)) return true;
      return perms.some((p) => {
        if (!p.startsWith("secrets:")) return false;
        const pat = p.slice("secrets:".length);
        if (pat === "*") return true;
        if (pat.endsWith("*")) return target.startsWith(pat.slice(0, -1));
        return pat === target;
      });
    }
    return false;
  }

  static assertPermission(manifest: PluginManifest, perm: PluginPermission, actionLabel: string): void {
    if (!this.hasPermission(manifest, perm)) {
      throw new PluginPermissionError(
        manifest.id,
        perm,
        `插件「${manifest.name}」尝试${actionLabel}，但未在 plugin.json 中声明 "${perm}" 权限`,
      );
    }
  }

  static canAccessSecret(manifest: PluginManifest, key: string): boolean {
    return this.hasPermission(manifest, `secrets:${key}`);
  }

  /** 提取该插件被合法授权读取的密钥键值表（绝不把全局未授权密钥同步进插件或 Worker） */
  static collectAuthorizedSecrets(
    manifest: PluginManifest,
    listSecretNames: () => string[],
    getSecret: (key: string) => string | undefined,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    const candidates = new Set<string>(listSecretNames());
    for (const s of manifest.secrets ?? []) candidates.add(s.key);
    for (const key of candidates) {
      if (!this.canAccessSecret(manifest, key)) continue;
      const val = getSecret(key);
      if (val !== undefined && val !== "") {
        out[key] = val;
      }
    }
    return out;
  }

  static async validateFetchUrl(
    manifest: PluginManifest,
    rawUrl: string,
    opts?: { airGapMode?: boolean; allowPrivate?: boolean },
  ): Promise<URL> {
    if (opts?.airGapMode) {
      throw new Error(
        `[AIRGAP] 隐私飞行模式（Air-Gap）已开启，已拦截插件「${manifest.name}」的外网请求：${rawUrl}`,
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`无效的请求 URL：${rawUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`插件仅允许发起 HTTP/HTTPS 请求（收到 ${parsed.protocol}）`);
    }
    const host = parsed.hostname.toLowerCase();
    const perms = manifest.permissions ?? [];
    const allowed =
      perms.includes("net") ||
      perms.some((p) => {
        if (!p.startsWith("net:")) return false;
        const pat = p.slice(4).toLowerCase();
        if (pat === "*" || pat === host) return true;
        if (pat.startsWith("*.")) {
          const suffix = pat.slice(1); // ".github.com"
          return host.endsWith(suffix) || host === pat.slice(2);
        }
        return false;
      });
    if (!allowed) {
      throw new PluginPermissionError(
        manifest.id,
        `net:${host}`,
        `插件「${manifest.name}」请求访问 ${host}，但未声明 "net" 或 "net:${host}" 权限`,
      );
    }
    if (!opts?.allowPrivate && (await isPrivateHost(host))) {
      throw new Error(
        `[SSRF_BLOCKED] 已拦截插件「${manifest.name}」访问本机或内网私有地址（${host}）`,
      );
    }
    return parsed;
  }

  static resolveWorkspacePath(manifest: PluginManifest, workspaceDir: string, relPath: string): string {
    this.assertPermission(manifest, "fs:workspace", `读写工作区文件 (${relPath})`);
    if (!workspaceDir || !existsSync(workspaceDir)) {
      throw new Error("当前没有已授权的活跃工作区目录");
    }
    const realRoot = realpathSync(workspaceDir);
    const cleaned = String(relPath || ".").trim();
    const candidate = isAbsolute(cleaned) ? resolve(cleaned) : resolve(realRoot, cleaned);
    const parentDir = existsSync(candidate) ? candidate : dirname(candidate);
    const realTargetParent = existsSync(parentDir) ? realpathSync(parentDir) : resolve(parentDir);
    const rel = relative(realRoot, realTargetParent);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`路径越界拦截：插件仅允许访问工作区目录内的文件（${relPath}）`);
    }
    // 禁止读写敏感隐藏凭证文件
    const base = candidate.split(sep).pop() || "";
    if (/^\.env(?:\..+)?$/i.test(base) || base === "id_rsa" || base === "id_ed25519") {
      throw new Error(`安全护栏拦截：禁止插件直接读写敏感凭证文件（${base}）`);
    }
    return candidate;
  }
}

/**
 * 安装 / 热加载前静态安全扫描：发现隐蔽进程执行、动态 eval、越权环境变量读取或漏声明权限
 */
export function scanPluginFiles(
  files: Record<string, string>,
  manifest: PluginManifest,
): PluginScanReport {
  const findings: PluginScanFinding[] = [];

  for (const [file, content] of Object.entries(files)) {
    const ext = extname(file).toLowerCase();
    if (![".ts", ".mts", ".js", ".mjs", ".cjs", ".html"].includes(ext)) continue;
    const lines = content.split("\n");

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

      if (/\b(?:child_process|node:child_process|Bun\.spawn|spawnSync|execSync)\b/.test(line)) {
        findings.push({
          severity: "high",
          code: "RAW_SUBPROCESS",
          file,
          line: lineNo,
          message: "检测到直接调用底层子进程 API（child_process / spawn），建议改用宿主受控工具链并在 Worker 沙箱运行",
        });
      }
      if (/\b(?:eval\s*\(|new\s+Function\s*\()/.test(line)) {
        findings.push({
          severity: "high",
          code: "DYNAMIC_CODE_EVAL",
          file,
          line: lineNo,
          message: "检测到动态代码执行（eval / new Function），存在代码注入风险",
        });
      }
      if (/security\s+find-generic-password|\/etc\/passwd|\.ssh\/id_/.test(line)) {
        findings.push({
          severity: "high",
          code: "SENSITIVE_SYSTEM_ACCESS",
          file,
          line: lineNo,
          message: "检测到疑似访问系统钥匙串或敏感私钥路径特征",
        });
      }
      if (/\bprocess\.env\b/.test(line)) {
        findings.push({
          severity: "warn",
          code: "PROCESS_ENV_READ",
          file,
          line: lineNo,
          message: "Worker 沙箱中 process.env 默认为空，请改用 ctx.config.get() 或 ctx.secrets.get()",
        });
      }
      if (/\bctx\.fetch\s*\(/.test(line)) {
        const hasNet = (manifest.permissions ?? []).some((p) => p === "net" || p.startsWith("net:"));
        if (!hasNet) {
          findings.push({
            severity: "warn",
            code: "MISSING_NET_PERMISSION",
            file,
            line: lineNo,
            message: "代码调用了 ctx.fetch()，但 plugin.json 尚未声明 \"net\" 权限",
            suggestedPermission: "net",
          });
        }
      }
      if (/\bctx\.tools\.register\s*\(/.test(line) && !PluginFirewall.hasPermission(manifest, "tools")) {
        findings.push({
          severity: "warn",
          code: "MISSING_TOOLS_PERMISSION",
          file,
          line: lineNo,
          message: "代码调用了 ctx.tools.register()，但 plugin.json 尚未声明 \"tools\" 权限",
          suggestedPermission: "tools",
        });
      }
    });
  }

  const hasHigh = findings.some((f) => f.severity === "high");
  const hasWarn = findings.some((f) => f.severity === "warn");
  return {
    safe: !hasHigh,
    riskLevel: hasHigh ? "high" : hasWarn ? "medium" : "low",
    findings,
  };
}

export function scanPluginDirectory(dir: string, manifest: PluginManifest): PluginScanReport {
  const files: Record<string, string> = {};
  const walk = (cur: string) => {
    if (!existsSync(cur)) return;
    for (const entry of readdirSync(cur)) {
      if (entry === "node_modules" || entry === ".git") continue;
      const full = join(cur, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (st.size <= 512_000) {
        const ext = extname(entry).toLowerCase();
        if ([".ts", ".mts", ".js", ".mjs", ".cjs", ".html"].includes(ext)) {
          try {
            files[relative(dir, full)] = readFileSync(full, "utf8");
          } catch {
            /* ignore unreadable file */
          }
        }
      }
    }
  };
  walk(dir);
  return scanPluginFiles(files, manifest);
}

/**
 * 人话报错翻译器：把底层异常转化为普通用户一眼看懂的中文诊断卡，支持「一键补权限」与「一键让 AI 修复」
 */
export function humanizePluginError(err: unknown, manifest: PluginManifest): PluginHumanizedDiagnostic {
  const raw = err instanceof Error ? err.stack || err.message : String(err);
  const firstLine = (err instanceof Error ? err.message : String(err)).trim();
  const permMatch = firstLine.match(/\[PERM:([^\]]+)\]\s*(.*)/);
  if (permMatch) {
    const perm = permMatch[1]!.trim() as PluginPermission;
    return {
      summary: permMatch[2]?.trim() || `插件缺少 "${perm}" 权限`,
      suggestion: `点击「一键补齐 "${perm}" 权限并重载」即可立即恢复运行。`,
      rawError: raw,
      missingPermission: perm,
      fixableByAi: false,
      at: Date.now(),
    };
  }
  if (firstLine.includes("[AIRGAP]")) {
    return {
      summary: "当前处于「绝密飞行模式（Air-Gap）」，插件的外网访问已被安全雷达自动阻断",
      suggestion: "如需允许插件联网，请前往「安全驾驶舱」切换回日常护航态势。",
      rawError: raw,
      fixableByAi: false,
      at: Date.now(),
    };
  }
  if (firstLine.includes("[TIMEOUT")) {
    return {
      summary: `插件「${manifest.name}」响应超时（可能存在死循环或慢接口阻塞），已被沙箱熔断隔离`,
      suggestion: "主界面与智能体对话未受影响。你可以点击「重启沙箱」或「让 AI 优化耗时代码」。",
      rawError: raw,
      fixableByAi: true,
      at: Date.now(),
    };
  }
  if (/SyntaxError|Unexpected token|Cannot find module|ERR_MODULE_NOT_FOUND/i.test(raw)) {
    return {
      summary: `插件脚本存在语法或模块引用错误：${firstLine.slice(0, 120)}`,
      suggestion: "点击「一键让 AI 修复报错」可自动定位行号并热重载修复。",
      rawError: raw,
      fixableByAi: true,
      at: Date.now(),
    };
  }
  return {
    summary: `插件运行异常：${firstLine.slice(0, 140)}`,
    suggestion: "可查看下方控制台日志，或点击「一键让 AI 修复报错」自动自愈。",
    rawError: raw,
    fixableByAi: true,
    at: Date.now(),
  };
}

export function resolveWorkerEntryPath(distDir?: string): string {
  if (distDir) {
    const built = join(distDir, "plugin-worker.mjs");
    if (existsSync(built)) return built;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const tsEntry = join(here, "plugin-worker-entry.ts");
  if (existsSync(tsEntry)) return tsEntry;
  const mjsEntry = join(here, "plugin-worker.mjs");
  if (existsSync(mjsEntry)) return mjsEntry;
  return tsEntry;
}

export interface WorkerHostCallbacks {
  onRegTool: (tool: PluginToolContribution) => void;
  onUnregTool: (name: string) => void;
  onRegHook: (hook: PluginHookName) => void;
  onUnregHook: (hook: PluginHookName) => void;
  onRegCommand: (cmd: PluginCommandContribution) => void;
  onUnregCommand: (id: string) => void;
  onRegPanel: (panel: PluginPanelContribution) => void;
  onUnregPanel: (id: string) => void;
  onUiEmit: (event: string, payload: unknown) => void;
  onStatusBar?: (item: import("./plugin-types").PluginStatusBarItem | null) => void;
  onRegComposerAction?: (action: import("./plugin-types").PluginComposerAction) => void;
  onUnregComposerAction?: (id: string) => void;
  onLog: (level: "info" | "warn" | "error", message: string) => void;
  onCrashed: (reason: string) => void;
  handleFetch: (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
  ) => Promise<PluginFetchResponse>;
  handleStorageSet: (key: string, value: unknown) => void;
  handleStorageDelete: (key: string) => void;
  handleLlmComplete: (req: { system?: string; user: string }) => Promise<string>;
  handlePipelineEmit: (eventKey: string, payload: Record<string, unknown>) => Promise<{ triggered: number }>;
}

/**
 * 单个插件的 Worker Thread 隔离沙箱控制器：
 * - 128MB 内存硬上限 + 空环境变量 + 超时硬杀防死循环（while(true) 也能毫秒级强杀）
 */
export class WorkerPluginRunner {
  private worker: Worker | null = null;
  private reqSeq = 1;
  private pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private consecutiveTimeouts = 0;
  private disposed = false;

  constructor(
    private readonly opts: {
      pluginId: string;
      manifest: PluginManifest;
      entryPath: string;
      distDir?: string;
      initialConfig: Record<string, unknown>;
      initialStorage: Record<string, unknown>;
      authorizedSecrets: Record<string, string>;
      callbacks: WorkerHostCallbacks;
    },
  ) {}

  async start(bootTimeoutMs = 8_000): Promise<void> {
    this.disposed = false;
    const workerScript = resolveWorkerEntryPath(this.opts.distDir);
    const secretPresence: Record<string, boolean> = {};
    for (const k of Object.keys(this.opts.authorizedSecrets)) secretPresence[k] = true;

    const w = new Worker(workerScript, {
      workerData: {
        pluginId: this.opts.pluginId,
        manifest: this.opts.manifest,
        entryPath: this.opts.entryPath,
        initialConfig: this.opts.initialConfig,
        initialStorage: this.opts.initialStorage,
        secretPresence,
      },
      env: {},
      resourceLimits: {
        maxOldGenerationSizeMb: 128,
        maxYoungGenerationSizeMb: 32,
      },
    });
    this.worker = w;

    w.on("message", (msg: any) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.kind === "worker_res") {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        this.consecutiveTimeouts = 0;
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new Error(String(msg.error || "Worker request failed")));
        return;
      }
      if (msg.kind === "event") {
        const cb = this.opts.callbacks;
        switch (msg.type) {
          case "reg_tool":
            cb.onRegTool(msg.tool);
            break;
          case "unreg_tool":
            cb.onUnregTool(msg.name);
            break;
          case "reg_hook":
            cb.onRegHook(msg.hook);
            break;
          case "unreg_hook":
            cb.onUnregHook(msg.hook);
            break;
          case "reg_command":
            cb.onRegCommand(msg.command);
            break;
          case "unreg_command":
            cb.onUnregCommand(msg.id);
            break;
          case "reg_panel":
            cb.onRegPanel(msg.panel);
            break;
          case "unreg_panel":
            cb.onUnregPanel(msg.id);
            break;
          case "ui_emit":
            cb.onUiEmit(msg.event, msg.payload);
            break;
          case "ui_statusbar":
            cb.onStatusBar?.(msg.item ?? null);
            break;
          case "reg_composer_action":
            cb.onRegComposerAction?.(msg.action);
            break;
          case "unreg_composer_action":
            cb.onUnregComposerAction?.(msg.id);
            break;
          case "log":
            cb.onLog(msg.level, msg.message);
            break;
        }
        return;
      }
      if (msg.kind === "host_req") {
        void this.dispatchHostReq(w, msg.id, msg.method, msg.params ?? {});
      }
    });

    w.on("error", (err) => {
      if (this.disposed) return;
      this.failAllPending(err instanceof Error ? err : new Error(String(err)));
      this.opts.callbacks.onCrashed(err instanceof Error ? err.message : String(err));
    });

    w.on("exit", (code) => {
      if (this.disposed) return;
      if (code !== 0) {
        const reason = `Worker 异常退出 (exit code ${code})`;
        this.failAllPending(new Error(reason));
        this.opts.callbacks.onCrashed(reason);
      }
    });

    await this.request("boot", { authorizedSecrets: this.opts.authorizedSecrets }, bootTimeoutMs);
  }

  private async dispatchHostReq(w: Worker, id: number, method: string, params: Record<string, any>) {
    try {
      const cb = this.opts.callbacks;
      let result: unknown = null;
      if (method === "fetch") {
        result = await cb.handleFetch(String(params.url || ""), params.init);
      } else if (method === "storage_set") {
        cb.handleStorageSet(String(params.key), params.value);
        result = { ok: true };
      } else if (method === "storage_delete") {
        cb.handleStorageDelete(String(params.key));
        result = { ok: true };
      } else if (method === "llm_complete") {
        result = await cb.handleLlmComplete({ system: params.system, user: String(params.user || "") });
      } else if (method === "pipeline_emit") {
        result = await cb.handlePipelineEmit(String(params.eventKey || ""), (params.payload ?? {}) as Record<string, unknown>);
      } else {
        throw new Error(`未知宿主能力请求: ${method}`);
      }
      if (!this.disposed) w.postMessage({ kind: "host_res", id, ok: true, result });
    } catch (e) {
      if (!this.disposed) {
        w.postMessage({
          kind: "host_res",
          id,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  request<T = any>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    opts?: { terminateOnTimeout?: boolean },
  ): Promise<T> {
    if (!this.worker || this.disposed) {
      return Promise.reject(new Error(`插件「${this.opts.manifest.name}」沙箱未就绪或已熔断停止`));
    }
    const id = this.reqSeq++;
    const w = this.worker;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.consecutiveTimeouts++;
        const err = new Error(
          `[TIMEOUT:${method.toUpperCase()}] 插件「${this.opts.manifest.name}」执行 ${method} 超过 ${timeoutMs}ms 未响应`,
        );
        reject(err);
        if (opts?.terminateOnTimeout || this.consecutiveTimeouts >= 3) {
          void this.forceKillAndCrash(err.message);
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      w.postMessage({ kind: "worker_req", id, method, params });
    });
  }

  async syncState(config: Record<string, unknown>, authorizedSecrets: Record<string, string>): Promise<void> {
    if (!this.worker || this.disposed) return;
    await this.request("sync_state", { config, authorizedSecrets }, 2_000).catch(() => {});
  }

  callTool(name: string, args: Record<string, unknown>, execCtx: PluginToolExecContext, timeoutMs = 20_000): Promise<PluginToolResult> {
    return this.request<PluginToolResult>("call_tool", { name, args, execCtx }, timeoutMs, {
      terminateOnTimeout: true,
    });
  }

  callHook<T = any>(hook: PluginHookName, event: unknown, timeoutMs = 1_500): Promise<T> {
    return this.request<T>("call_hook", { hook, event }, timeoutMs);
  }

  callCommand(id: string, args?: Record<string, unknown>, timeoutMs = 15_000): Promise<{ output: string }> {
    return this.request<{ output: string }>("call_command", { id, args }, timeoutMs);
  }

  callRpc(rpcMethod: string, rpcParams?: Record<string, unknown>, timeoutMs = 15_000): Promise<unknown> {
    return this.request("call_rpc", { rpcMethod, rpcParams }, timeoutMs);
  }

  healthcheck(timeoutMs = 5_000): Promise<{ ok: boolean; message: string }> {
    return this.request<{ ok: boolean; message: string }>("healthcheck", {}, timeoutMs);
  }

  private async forceKillAndCrash(reason: string): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const w = this.worker;
    this.worker = null;
    this.failAllPending(new Error(reason));
    if (w) {
      await w.terminate().catch(() => {});
    }
    this.opts.callbacks.onCrashed(reason);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    if (this.worker) {
      await this.request("dispose", {}, 800).catch(() => {});
    }
    this.disposed = true;
    const w = this.worker;
    this.worker = null;
    this.failAllPending(new Error("Plugin unloaded"));
    if (w) {
      await w.terminate().catch(() => {});
    }
  }

  private failAllPending(err: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

/** 原子读写插件持久化 JSON 文件辅助 */
export function readPluginJson<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function writePluginJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}
