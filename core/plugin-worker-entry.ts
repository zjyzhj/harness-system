/**
 * Worker Thread 隔离沙箱侧启动入口（Electron Node 24 & Bun 双运行时原生兼容）：
 * - 默认在 env:{} 空环境变量与 128MB V8 堆上限下运行
 * - 所有文件、网络、密钥、存储、LLM 能力均通过 MessagePort 受主进程 PluginFirewall 逐次鉴权代理
 */
import { parentPort, workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import type {
  DisposeFn,
  HarnessPluginContext,
  PluginCommandContribution,
  PluginFetchResponse,
  PluginHookMap,
  PluginHookName,
  PluginManifest,
  PluginModuleExports,
  PluginPanelContribution,
  PluginToolDefinition,
  PluginToolExecContext,
} from "./plugin-types";

if (!parentPort) {
  throw new Error("plugin-worker-entry must run inside node:worker_threads");
}

const port = parentPort;
const initData = (workerData ?? {}) as {
  pluginId: string;
  manifest: PluginManifest;
  entryPath: string;
  initialConfig: Record<string, unknown>;
  initialStorage: Record<string, unknown>;
  secretPresence: Record<string, boolean>;
};

let seq = 1;
const pendingHostCalls = new Map<
  number,
  { resolve: (val: any) => void; reject: (err: Error) => void }
>();

function callHost<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
  const id = seq++;
  return new Promise<T>((resolve, reject) => {
    pendingHostCalls.set(id, { resolve, reject });
    port.postMessage({ kind: "host_req", id, method, params: params ?? {} });
  });
}

// 本地缓存镜像（config / storage 同步读零延迟，写入异步同步回主进程原子持久化）
let localConfig: Record<string, unknown> = { ...(initData.initialConfig ?? {}) };
let localStorage: Record<string, unknown> = { ...(initData.initialStorage ?? {}) };
let localSecretPresence: Record<string, boolean> = { ...(initData.secretPresence ?? {}) };
let localSecretValues: Record<string, string> = {};

const disposes: DisposeFn[] = [];
const abortController = new AbortController();
const tools = new Map<string, PluginToolDefinition>();
const hooks = new Map<PluginHookName, Array<{ id: string; priority: number; fn: (...args: any[]) => any }>>();
const commands = new Map<string, PluginCommandContribution & { run: (args?: Record<string, unknown>) => any }>();
const rpcHandlers = new Map<string, (params: Record<string, unknown>) => any>();
let loadedModule: PluginModuleExports | null = null;

// 使用运行时动态 import 规避任何打包器将 import() 静态转写为 CJS require()
const dynamicImport = new Function("specifier", "return import(specifier)") as (
  specifier: string,
) => Promise<PluginModuleExports>;

function pushEffect(fn: DisposeFn): DisposeFn {
  let called = false;
  const once: DisposeFn = () => {
    if (called) return;
    called = true;
    try {
      fn();
    } catch {
      /* ignore individual dispose error */
    }
  };
  disposes.push(once);
  return once;
}

function buildWorkerContext(): HarnessPluginContext {
  const { pluginId, manifest } = initData;

  const ctx: HarnessPluginContext = {
    pluginId,
    manifest,
    signal: abortController.signal,
    effect(setup) {
      const cleanup = setup();
      if (typeof cleanup === "function") return pushEffect(cleanup);
      return () => {};
    },
    provide(serviceName) {
      port.postMessage({ kind: "event", type: "service_provided", serviceName });
      return pushEffect(() => {
        port.postMessage({ kind: "event", type: "service_unprovided", serviceName });
      });
    },
    inject() {
      // 跨 Worker 服务通过异步 RPC 访问，同步 inject 在 Worker 沙箱返回 undefined
      return undefined;
    },
    tools: {
      register(def) {
        tools.set(def.name, def);
        port.postMessage({
          kind: "event",
          type: "reg_tool",
          tool: {
            name: def.name,
            description: def.description,
            schema: def.schema,
            readOnly: def.readOnly,
            sideEffect: def.sideEffect,
            timeoutMs: def.timeoutMs,
          },
        });
        return pushEffect(() => {
          tools.delete(def.name);
          port.postMessage({ kind: "event", type: "unreg_tool", name: def.name });
        });
      },
    },
    hooks: {
      on<K extends PluginHookName>(event: K, handler: PluginHookMap[K], opts?: { priority?: number }) {
        const id = `h_${seq++}`;
        const list = hooks.get(event) ?? [];
        list.push({ id, priority: opts?.priority ?? 0, fn: handler as any });
        list.sort((a, b) => b.priority - a.priority);
        hooks.set(event, list);
        port.postMessage({ kind: "event", type: "reg_hook", hook: event });
        return pushEffect(() => {
          const cur = hooks.get(event) ?? [];
          const next = cur.filter((x) => x.id !== id);
          hooks.set(event, next);
          if (next.length === 0) {
            port.postMessage({ kind: "event", type: "unreg_hook", hook: event });
          }
        });
      },
    },
    commands: {
      register(cmd) {
        commands.set(cmd.id, cmd);
        port.postMessage({
          kind: "event",
          type: "reg_command",
          command: {
            id: cmd.id,
            title: cmd.title,
            description: cmd.description,
            slash: cmd.slash,
            shortcut: cmd.shortcut,
          },
        });
        return pushEffect(() => {
          commands.delete(cmd.id);
          port.postMessage({ kind: "event", type: "unreg_command", id: cmd.id });
        });
      },
    },
    ui: {
      registerPanel(panel: PluginPanelContribution) {
        port.postMessage({ kind: "event", type: "reg_panel", panel });
        return pushEffect(() => {
          port.postMessage({ kind: "event", type: "unreg_panel", id: panel.id });
        });
      },
      onRpc(method, handler) {
        rpcHandlers.set(method, handler);
        return pushEffect(() => {
          rpcHandlers.delete(method);
        });
      },
      emit(event, payload) {
        port.postMessage({ kind: "event", type: "ui_emit", event, payload });
      },
      setStatusBar(item) {
        port.postMessage({ kind: "event", type: "ui_statusbar", item: item ?? null });
      },
      registerComposerAction(action) {
        port.postMessage({ kind: "event", type: "reg_composer_action", action });
        return pushEffect(() => {
          port.postMessage({ kind: "event", type: "unreg_composer_action", id: action.id });
        });
      },
    },
    pipelines: {
      emit(eventKey, payload) {
        return callHost<{ triggered: number }>("pipeline_emit", { eventKey, payload });
      },
    },
    scheduler: {
      every(intervalMs, fn) {
        const safeMs = Math.max(1_000, Math.floor(intervalMs));
        const timer = setInterval(() => {
          void Promise.resolve(fn()).catch((e) => {
            ctx.log.error(`定时任务执行异常: ${e instanceof Error ? e.message : String(e)}`);
          });
        }, safeMs);
        return pushEffect(() => clearInterval(timer));
      },
    },
    storage: {
      get<T = unknown>(key: string, fallback?: T): T {
        return (key in localStorage ? localStorage[key] : fallback) as T;
      },
      set(key: string, value: unknown) {
        localStorage[key] = value;
        void callHost("storage_set", { key, value }).catch((e) => {
          ctx.log.error(`storage.set 失败: ${e instanceof Error ? e.message : String(e)}`);
        });
      },
      delete(key: string) {
        delete localStorage[key];
        void callHost("storage_delete", { key }).catch(() => {});
      },
      all() {
        return { ...localStorage };
      },
    },
    config: {
      get<T = unknown>(key: string, fallback?: T): T {
        return (key in localConfig ? localConfig[key] : fallback) as T;
      },
      all() {
        return { ...localConfig };
      },
    },
    secrets: {
      get(key: string): string | undefined {
        return localSecretValues[key];
      },
      has(key: string): boolean {
        return Boolean(localSecretPresence[key]);
      },
    },
    fs: {
      readText() {
        throw new Error("Worker 沙箱内请通过受控异步文件操作或声明 in-process 信任模式访问同步 fs");
      },
      writeText() {
        throw new Error("Worker 沙箱内请通过受控异步文件操作或声明 in-process 信任模式访问同步 fs");
      },
      list() {
        throw new Error("Worker 沙箱内请通过受控异步文件操作或声明 in-process 信任模式访问同步 fs");
      },
    },
    fetch(url, init) {
      return callHost<PluginFetchResponse>("fetch", { url, init });
    },
    llm: {
      complete(req) {
        return callHost<string>("llm_complete", req);
      },
    },
    log: {
      info(message) {
        port.postMessage({ kind: "event", type: "log", level: "info", message: String(message) });
      },
      warn(message) {
        port.postMessage({ kind: "event", type: "log", level: "warn", message: String(message) });
      },
      error(message) {
        port.postMessage({ kind: "event", type: "log", level: "error", message: String(message) });
      },
    },
  };

  return ctx;
}

/**
 * G23 DSH / Cordis 轻量运行时兼容垫片：
 * 让标准 DeepSeek Harness / Cordis 插件在零改写的情况下直接运行于 Harness 128MB Worker 隔离沙箱内。
 */
function installCordisGlobalShim() {
  const makeSchemaNode = (type: string, extra?: Record<string, unknown>) => {
    const node: any = { type, ...extra };
    node.description = (d: string) => {
      node._description = d;
      return node;
    };
    node.default = (v: unknown) => {
      node._default = v;
      return node;
    };
    node.required = () => {
      node._required = true;
      return node;
    };
    node.role = () => node;
    return node;
  };
  const Schema: any = {
    object: (dict: Record<string, any> = {}) => makeSchemaNode("object", { dict }),
    string: () => makeSchemaNode("string"),
    number: () => makeSchemaNode("number"),
    natural: () => makeSchemaNode("number"),
    boolean: () => makeSchemaNode("boolean"),
    array: (inner?: any) => makeSchemaNode("array", { inner }),
    union: (list: any[] = []) => makeSchemaNode("union", { list }),
    const: (val: unknown) => makeSchemaNode("const", { value: val }),
    any: () => makeSchemaNode("any"),
  };
  class Service {
    ctx: any;
    constructor(ctx: any) {
      this.ctx = ctx;
    }
  }
  (globalThis as any).__harnessCordisShim = {
    Schema,
    Service,
    Context: Object,
    default: { Schema, Service, Context: Object },
  };
}

function attachCordisCompat(ctx: HarnessPluginContext): any {
  const compat: any = ctx;

  // ctx.tool(...) 兼容 DSH 两种写法：ctx.tool({ name, description, parameters, execute }) 或 ctx.tool(name, descOrSchema, fn)
  if (typeof compat.tool !== "function") {
    compat.tool = (nameOrDef: any, second?: any, third?: any) => {
      if (typeof nameOrDef === "object" && nameOrDef !== null) {
        const exec = nameOrDef.execute ?? nameOrDef.handler ?? nameOrDef.run;
        return ctx.tools.register({
          name: String(nameOrDef.name || "dsh_tool"),
          description: String(nameOrDef.description || "DSH 兼容工具"),
          schema: nameOrDef.schema ?? nameOrDef.parameters ?? { type: "object", properties: {} },
          readOnly: nameOrDef.readOnly ?? false,
          sideEffect: nameOrDef.sideEffect ?? "none",
          async execute(args, execCtx) {
            const out = await exec(args, execCtx);
            return typeof out === "string" ? { output: out } : out && typeof out === "object" && "output" in out ? out : { output: JSON.stringify(out ?? null, null, 2) };
          },
        });
      }
      const name = String(nameOrDef || "dsh_tool");
      const fn = typeof third === "function" ? third : typeof second === "function" ? second : async () => "ok";
      const desc = typeof second === "string" ? second : `DSH 兼容工具 ${name}`;
      const schema = typeof second === "object" && second ? second : { type: "object", properties: {} };
      return ctx.tools.register({
        name,
        description: desc,
        schema,
        async execute(args, execCtx) {
          const out = await fn(args, execCtx);
          return typeof out === "string" ? { output: out } : { output: JSON.stringify(out ?? null, null, 2) };
        },
      });
    };
  }

  // ctx.command("name [arg]", "desc").action(({ session }, ...args) => ...)
  if (typeof compat.command !== "function") {
    compat.command = (def: string, description = "") => {
      const cmdId = String(def || "cmd").trim().split(/\s+/)[0]!.replace(/^\/+/, "");
      let desc = String(description || def);
      let actionFn: ((...a: any[]) => any) | null = null;
      const builder: any = {
        alias() {
          return builder;
        },
        option() {
          return builder;
        },
        usage(u: string) {
          desc = `${desc} (${u})`;
          return builder;
        },
        action(fn: (...a: any[]) => any) {
          actionFn = fn;
          ctx.commands.register({
            id: cmdId,
            title: cmdId,
            description: desc,
            async run(args) {
              if (!actionFn) return "ok";
              const textArgs = typeof args?.input === "string" ? args.input : JSON.stringify(args ?? {});
              const res = await actionFn({ session: { content: textArgs }, options: args ?? {} }, textArgs);
              return typeof res === "string" ? res : JSON.stringify(res ?? "ok");
            },
          });
          // 同时暴露给 AI 作为可调用工具
          ctx.tools.register({
            name: `cmd_${cmdId.replace(/[^a-zA-Z0-9_]+/g, "_")}`,
            description: `[DSH 命令 /${cmdId}] ${desc}`,
            schema: {
              type: "object",
              properties: {
                input: { type: "string", description: "命令参数或输入文本" },
              },
            },
            async execute(args) {
              if (!actionFn) return { output: "ok" };
              const input = String(args?.input ?? "");
              const res = await actionFn({ session: { content: input }, options: args ?? {} }, input);
              return { output: typeof res === "string" ? res : JSON.stringify(res ?? "ok") };
            },
          });
          return builder;
        },
      };
      return builder;
    };
  }

  // ctx.on(event, listener) 映射 DSH/Cordis 事件至 Harness Hooks
  if (typeof compat.on !== "function") {
    const eventMap: Record<string, PluginHookName> = {
      "before-prompt": "beforePrompt",
      prompt: "beforePrompt",
      "before-turn": "beforeTurn",
      message: "beforeTurn",
      "before-tool": "beforeToolCall",
      "tool:before": "beforeToolCall",
      "after-tool": "afterToolCall",
      "tool:after": "afterToolCall",
      "after-turn": "afterTurn",
      reply: "afterTurn",
    };
    compat.on = (eventName: string, listener: (...args: any[]) => any) => {
      const mapped = eventMap[String(eventName || "").toLowerCase()];
      if (mapped) return ctx.hooks.on(mapped, listener as any);
      ctx.log.info(`[dsh-compat] 忽略未映射事件: ${eventName}`);
      return () => {};
    };
  }

  if (typeof compat.inject !== "function") {
    compat.inject = (_deps: unknown, cb: (c: any) => any) => {
      if (typeof cb === "function") cb(compat);
      return () => {};
    };
  }

  if (typeof compat.logger !== "function") {
    compat.logger = (scope?: string) => ({
      info: (m: unknown) => ctx.log.info(scope ? `[${scope}] ${String(m)}` : String(m)),
      warn: (m: unknown) => ctx.log.warn(scope ? `[${scope}] ${String(m)}` : String(m)),
      error: (m: unknown) => ctx.log.error(scope ? `[${scope}] ${String(m)}` : String(m)),
      debug: (m: unknown) => ctx.log.info(scope ? `[${scope}] ${String(m)}` : String(m)),
    });
  }

  if (!compat.http) {
    const doReq = async (method: string, url: string, data?: unknown, cfg?: { headers?: Record<string, string> }) => {
      const res = await ctx.fetch(url, {
        method,
        headers: { ...(data !== undefined ? { "Content-Type": "application/json" } : {}), ...(cfg?.headers ?? {}) },
        ...(data !== undefined ? { body: typeof data === "string" ? data : JSON.stringify(data) } : {}),
      });
      try {
        return JSON.parse(res.text);
      } catch {
        return res.text;
      }
    };
    compat.http = {
      get: (url: string, cfg?: { headers?: Record<string, string> }) => doReq("GET", url, undefined, cfg),
      post: (url: string, data?: unknown, cfg?: { headers?: Record<string, string> }) => doReq("POST", url, data, cfg),
      put: (url: string, data?: unknown, cfg?: { headers?: Record<string, string> }) => doReq("PUT", url, data, cfg),
      delete: (url: string, cfg?: { headers?: Record<string, string> }) => doReq("DELETE", url, undefined, cfg),
    };
  }

  return compat;
}

let activeCtx: HarnessPluginContext | null = null;

async function handleWorkerReq(id: number, method: string, params: Record<string, any>) {
  if (method === "boot") {
    installCordisGlobalShim();
    localSecretValues = { ...(params.authorizedSecrets ?? {}) };
    localSecretPresence = {};
    for (const k of Object.keys(localSecretValues)) {
      if (localSecretValues[k]) localSecretPresence[k] = true;
    }
    const fileUrl = `${pathToFileURL(initData.entryPath).href}?v=${Date.now()}`;
    const mod = await dynamicImport(fileUrl);
    loadedModule = mod;
    const applyFn: any = typeof mod.default === "function" ? mod.default : mod.apply;
    if (typeof applyFn !== "function") {
      throw new Error(`插件入口 ${initData.manifest.main} 未导出 default 或 apply(ctx) 函数`);
    }
    activeCtx = buildWorkerContext();
    const compatCtx = attachCordisCompat(activeCtx);
    const isClass = /^\s*class\s/.test(Function.prototype.toString.call(applyFn));
    if (isClass) {
      new applyFn(compatCtx, localConfig);
    } else {
      await applyFn(compatCtx, localConfig);
    }
    return { ok: true };
  }

  if (method === "sync_state") {
    if (params.config) localConfig = { ...params.config };
    if (params.authorizedSecrets) {
      localSecretValues = { ...params.authorizedSecrets };
      localSecretPresence = {};
      for (const k of Object.keys(localSecretValues)) {
        if (localSecretValues[k]) localSecretPresence[k] = true;
      }
    }
    return { ok: true };
  }

  if (method === "call_tool") {
    const def = tools.get(String(params.name));
    if (!def) throw new Error(`插件 ${initData.pluginId} 未注册工具: ${params.name}`);
    const res = await def.execute(
      (params.args ?? {}) as Record<string, unknown>,
      (params.execCtx ?? { botId: "default" }) as PluginToolExecContext,
    );
    return typeof res === "string" ? { output: res } : res;
  }

  if (method === "call_hook") {
    const hookName = params.hook as PluginHookName;
    const list = hooks.get(hookName) ?? [];
    if (hookName === "beforePrompt") {
      const chunks: string[] = [];
      for (const item of list) {
        const r = await item.fn(params.event);
        if (typeof r === "string" && r.trim()) chunks.push(r.trim());
      }
      return chunks.join("\n\n");
    }
    if (hookName === "beforeTurn") {
      let curText = params.event?.text;
      for (const item of list) {
        const r = await item.fn({ ...params.event, text: curText });
        if (r && typeof r === "object") {
          if (r.block) return { block: true, reason: r.reason || "被插件安全规则拦截" };
          if (typeof r.text === "string") curText = r.text;
        }
      }
      return { text: curText };
    }
    if (hookName === "beforeToolCall") {
      let curArgs = params.event?.args;
      for (const item of list) {
        const r = await item.fn({ ...params.event, args: curArgs });
        if (r && typeof r === "object") {
          if (r.block) return { block: true, reason: r.reason || "被插件前置钩子拦截" };
          if (r.args && typeof r.args === "object") curArgs = r.args;
        }
      }
      return { args: curArgs };
    }
    if (hookName === "afterToolCall") {
      let curOutput = params.event?.output;
      for (const item of list) {
        const r = await item.fn({ ...params.event, output: curOutput });
        if (r && typeof r === "object" && typeof r.output === "string") {
          curOutput = r.output;
        }
      }
      return { output: curOutput };
    }
    for (const item of list) {
      await item.fn(params.event);
    }
    return { ok: true };
  }

  if (method === "call_command") {
    const cmd = commands.get(String(params.id));
    if (!cmd) throw new Error(`未找到插件命令: ${params.id}`);
    const out = await cmd.run(params.args);
    return { output: typeof out === "string" ? out : "命令已执行" };
  }

  if (method === "call_rpc") {
    const fn = rpcHandlers.get(String(params.rpcMethod));
    if (!fn) throw new Error(`插件面板未注册 RPC 方法: ${params.rpcMethod}`);
    return await fn((params.rpcParams ?? {}) as Record<string, unknown>);
  }

  if (method === "healthcheck") {
    if (loadedModule && typeof loadedModule.healthcheck === "function" && activeCtx) {
      const r = await loadedModule.healthcheck(activeCtx);
      if (typeof r === "boolean") {
        return { ok: r, message: r ? "插件自检通过" : "插件自检未通过" };
      }
      return r;
    }
    return {
      ok: true,
      message: `运行正常（工具 ${tools.size} · 钩子 ${hooks.size} · 命令 ${commands.size}）`,
    };
  }

  if (method === "dispose") {
    abortController.abort("plugin_unloaded");
    for (let i = disposes.length - 1; i >= 0; i--) {
      try {
        disposes[i]!();
      } catch {
        /* ignore */
      }
    }
    disposes.length = 0;
    tools.clear();
    hooks.clear();
    commands.clear();
    rpcHandlers.clear();
    return { ok: true };
  }

  throw new Error(`未知 Worker 方法: ${method}`);
}

port.on("message", (msg: any) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.kind === "host_res") {
    const pending = pendingHostCalls.get(msg.id);
    if (!pending) return;
    pendingHostCalls.delete(msg.id);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(new Error(String(msg.error || "Host RPC error")));
    return;
  }
  if (msg.kind === "worker_req") {
    void handleWorkerReq(msg.id, msg.method, msg.params ?? {})
      .then((result) => port.postMessage({ kind: "worker_res", id: msg.id, ok: true, result }))
      .catch((err) =>
        port.postMessage({
          kind: "worker_res",
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.stack || err.message : String(err),
        }),
      );
  }
});
