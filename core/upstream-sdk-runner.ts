/**
 * 官方上游开源 Coding Agent SDK 零分叉薄适配层（Upstream Official SDK Runner）
 *
 * 设计原则：
 * 1. 零手抄分叉（Zero Fork）：绝不把开源项目的编辑/LSP/Agent 循环抄进本仓维护；
 *    直接通过 package.json 依赖驱动三大权威官方 SDK，一条 `bun update` 即可紧跟上游迭代。
 * 2. 默认引擎：`opencode-ai` + `@opencode-ai/sdk`（MIT，60k+★）。
 *    原生支持动态注入任意自定义 `Base URL + API Key + Model`（DeepSeek / OpenRouter / 通义千问 /
 *    SiliconFlow / Ollama / vLLM / 自建网关 / Anthropic / OpenAI），开箱即享完整 LSP 诊断、
 *    Tree-sitter 语法感知、多级模糊补丁与上下文自动压缩，无需订阅登录。
 * 3. 多引擎协同与自动容灾：同时集成 `@openai/codex-sdk`（Apache-2.0）与 `@anthropic-ai/claude-agent-sdk`，
 *    并与本机已登录 CLI（Claude / Codex / Cursor / Antigravity agy）构成跨 SDK + 跨 CLI 统一容灾矩阵。
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { Config as OpencodeConfig } from "@opencode-ai/sdk";
import { buildAgentPrompt, resolveAgentCwd } from "./cli-agent";

export type UpstreamSdkId = "opencode-sdk" | "codex-sdk" | "claude-sdk";
export type UpstreamCodingEngineId = UpstreamSdkId | "local-cli";

export const DEFAULT_UPSTREAM_CODING_ENGINE: UpstreamCodingEngineId = "opencode-sdk";

export interface UpstreamProviderCredentials {
  providerId?: string;
  providerName?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fastModel?: string;
}

export interface UpstreamMcpBridgeConfig {
  id: string;
  command?: string;
  args?: string[];
  url?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled?: boolean;
}

export interface UpstreamSdkRunRequest {
  sdk: UpstreamSdkId;
  task: string;
  cwd: string;
  botId?: string;
  botName?: string;
  slotId?: string;
  constraints?: string;
  promptText?: string;
  resumeId?: string;
  readOnly?: boolean;
  airGap?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (line: string) => void;
  provider?: UpstreamProviderCredentials;
  /** 桥接宿主已连接的 MCP Servers（消除编码引擎与宿主工具生态割裂） */
  mcpServers?: UpstreamMcpBridgeConfig[];
  env?: Record<string, string>;
  home?: string;
  harnessHome?: string;
}

export interface UpstreamSdkRunResult {
  ok: boolean;
  sdk: UpstreamSdkId;
  cwd: string;
  output: string;
  exitCode: number;
  sessionId?: string;
  cancelled?: boolean;
  timedOut?: boolean;
  tokensUsed?: {
    input: number;
    output: number;
    reasoning?: number;
  };
}

export interface UpstreamSdkPackageInfo {
  id: UpstreamSdkId;
  label: string;
  npmPackages: string[];
  version: string;
  binaryReady: boolean;
  binaryPath?: string;
  supportsCustomBaseUrl: boolean;
  license: string;
}

export interface UpstreamSdkStatusSnapshot {
  defaultEngine: UpstreamCodingEngineId;
  packages: UpstreamSdkPackageInfo[];
}

const DEFAULT_SDK_TIMEOUT_MS = 20 * 60_000; // 20 分钟重度工程单轮预算
const busySdkSlots = new Set<string>();
const busySdkCwds = new Set<string>();

/** 供委派双时钟看门狗查询：该 Bot 是否有正在活跃执行的官方上游 SDK 子任务 */
export function hasActiveUpstreamSdkForBot(botId: string): boolean {
  if (!botId) return false;
  if (busySdkSlots.has(botId)) return true;
  const prefix = `${botId}::`;
  for (const key of busySdkSlots) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

/** 该工程目录当前是否已有任意官方上游 SDK 正在施工（供多 Bot 自动升级 Worktree 隔离使用） */
export function isUpstreamSdkCwdBusy(cwd: string): boolean {
  const abs = resolve(cwd);
  return busySdkCwds.has(abs) || busySdkCwds.has(cwd);
}

function candidateNodeModulesRoots(): string[] {
  const roots: string[] = [];
  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resPath) {
    roots.push(join(resPath, "app.asar.unpacked", "node_modules"));
    roots.push(join(resPath, "node_modules"));
  }
  roots.push(join(process.cwd(), "node_modules"));
  const here = typeof __dirname === "string" ? __dirname : process.cwd();
  roots.push(resolve(here, "..", "node_modules"));
  roots.push(resolve(here, "..", "..", "node_modules"));
  return [...new Set(roots)];
}

function platformOpencodePkgDirs(): string[] {
  const plat = process.platform === "win32" ? "windows" : process.platform;
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  return [
    `opencode-${plat}-${arch}`,
    `opencode-${plat}-${arch}-baseline`,
    "opencode-darwin-arm64",
    "opencode-darwin-x64",
    "opencode-linux-x64",
    "opencode-linux-arm64",
  ];
}

/** 定位随 npm 安装的官方 opencode 原生二进制（兼容开发态、单测态与 Electron asarUnpack 打包态） */
export function resolveBundledOpencodeBinary(): string | null {
  const exe = process.platform === "win32" ? "opencode.exe" : "opencode";
  for (const nm of candidateNodeModulesRoots()) {
    for (const pkg of platformOpencodePkgDirs()) {
      const bin = join(nm, pkg, "bin", exe);
      if (existsSync(bin)) return bin;
    }
    const dotBin = join(nm, ".bin", exe);
    if (existsSync(dotBin)) return dotBin;
  }
  const home = homedir();
  for (const sysCandidate of [
    join(home, ".opencode", "bin", exe),
    "/opt/homebrew/bin/opencode",
    "/usr/local/bin/opencode",
  ]) {
    if (existsSync(sysCandidate)) return sysCandidate;
  }
  return null;
}

/** 定位随 @openai/codex 安装的官方 codex 二进制或系统全局 codex */
export function resolveBundledCodexBinary(): string | null {
  const exe = process.platform === "win32" ? "codex.exe" : "codex";
  const triple =
    process.platform === "darwin" && process.arch === "arm64"
      ? "aarch64-apple-darwin"
      : process.platform === "darwin"
        ? "x86_64-apple-darwin"
        : process.platform === "linux" && process.arch === "arm64"
          ? "aarch64-unknown-linux-musl"
          : "x86_64-unknown-linux-musl";
  for (const nm of candidateNodeModulesRoots()) {
    const vendorCandidates = [
      join(nm, "@openai", "codex", "vendor", triple, "codex", exe),
      join(nm, `@openai/codex-${process.platform}-${process.arch}`, "vendor", triple, "codex", exe),
      join(nm, ".bin", exe),
    ];
    for (const c of vendorCandidates) {
      if (existsSync(c)) return c;
    }
  }
  for (const sysCandidate of ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"]) {
    if (existsSync(sysCandidate)) return sysCandidate;
  }
  return null;
}

function ensureDirOnProcessPath(binDir: string): void {
  if (!binDir) return;
  const delimiter = process.platform === "win32" ? ";" : ":";
  const current = (process.env.PATH || "").split(delimiter).filter(Boolean);
  if (!current.includes(binDir)) {
    process.env.PATH = [binDir, ...current].join(delimiter);
  }
}

export function isLocalEndpointUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  const u = rawUrl.toLowerCase();
  return u.includes("127.0.0.1") || u.includes("localhost") || u.includes("0.0.0.0") || u.includes("[::1]");
}

/** 识别用户配置的 Base URL 属于 Anthropic Messages 协议还是 OpenAI Compatible 协议 */
export function detectUpstreamApiProtocol(provider?: UpstreamProviderCredentials): "anthropic" | "openai-compat" {
  const raw = (provider?.baseUrl || "").trim().toLowerCase();
  if (!raw) return "openai-compat";
  if (raw.includes("/v1/messages") || raw.includes("api.anthropic.com")) {
    return "anthropic";
  }
  if (
    raw.includes("anthropic") &&
    !raw.includes("openrouter") &&
    !raw.includes("openai") &&
    !raw.includes("compatible")
  ) {
    return "anthropic";
  }
  return "openai-compat";
}

/**
 * 归一化任意用户填写的 Base URL：
 * - 自动剥离末尾误填的 `/chat/completions`、`/responses`、`/messages`
 * - 若只填了裸域名（如 `https://api.deepseek.com` 或 `http://127.0.0.1:11434`），自动补齐 `/v1`
 * - 若已有自定义网关前缀（如 `https://openrouter.ai/api/v1`、`.../compatible-mode/v1`、`.../v1beta/openai`），原样保留路径
 */
export function normalizeUpstreamBaseUrl(rawUrl: string): string {
  let cleaned = rawUrl.trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  cleaned = cleaned
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/messages$/i, "")
    .replace(/\/responses$/i, "")
    .replace(/\/+$/, "");
  try {
    const parsed = new URL(cleaned);
    if (!parsed.pathname || parsed.pathname === "/") {
      parsed.pathname = "/v1";
      return parsed.toString().replace(/\/+$/, "");
    }
    return cleaned;
  } catch {
    return cleaned;
  }
}

export function hasUsableProviderCredentials(provider?: UpstreamProviderCredentials): boolean {
  if (!provider) return false;
  const hasUrl = Boolean(provider.baseUrl?.trim());
  const hasKey = Boolean(provider.apiKey?.trim());
  if (hasUrl && (hasKey || isLocalEndpointUrl(provider.baseUrl))) return true;
  if (hasKey && Boolean(provider.model?.trim())) return true;
  return false;
}

/**
 * 生成传给官方 `@opencode-ai/sdk` (`createOpencode`) 的零落盘内存态 Config：
 * - 支持任意自定义 `Base URL + API Key + Model`（OpenAI-compatible 与 Anthropic 双协议自适应）
 * - 自动对齐只读审阅 Bot 权限 (`edit: "deny", bash: "deny"`) 与隐私飞行模式 (`webfetch: "deny"`)
 * - 自动桥接宿主已启用的 MCP Servers 到 OpenCode 原生 `config.mcp`，打通编码引擎与本机生态
 */
export function buildOpencodeSdkConfig(opts: {
  provider?: UpstreamProviderCredentials;
  readOnly?: boolean;
  airGap?: boolean;
  mcpServers?: UpstreamMcpBridgeConfig[];
}): {
  config: OpencodeConfig;
  providerSelection?: { providerID: string; modelID: string };
} {
  const readOnly = Boolean(opts.readOnly);
  const airGap = Boolean(opts.airGap);
  const config: OpencodeConfig = {
    $schema: "https://opencode.ai/config.json",
    autoupdate: false,
    share: "disabled",
    permission: {
      edit: readOnly ? "deny" : "allow",
      bash: readOnly ? "deny" : "allow",
      webfetch: airGap ? "deny" : "allow",
      doom_loop: "deny",
      external_directory: "allow",
    },
  };

  if (opts.mcpServers?.length) {
    const mcpMap: NonNullable<OpencodeConfig["mcp"]> = {};
    for (const srv of opts.mcpServers) {
      if (!srv?.id || srv.enabled === false) continue;
      if (srv.command?.trim()) {
        mcpMap[srv.id] = {
          type: "local",
          command: [srv.command.trim(), ...(srv.args ?? [])],
          ...(srv.env && Object.keys(srv.env).length ? { environment: srv.env } : {}),
          enabled: true,
        };
      } else if (srv.url?.trim()) {
        if (airGap && !isLocalEndpointUrl(srv.url)) continue;
        mcpMap[srv.id] = {
          type: "remote",
          url: srv.url.trim(),
          ...(srv.headers && Object.keys(srv.headers).length ? { headers: srv.headers } : {}),
          enabled: true,
        };
      }
    }
    if (Object.keys(mcpMap).length > 0) {
      config.mcp = mcpMap;
    }
  }

  if (hasUsableProviderCredentials(opts.provider)) {
    const p = opts.provider!;
    const protocol = detectUpstreamApiProtocol(p);
    const normalizedBaseUrl = p.baseUrl?.trim()
      ? normalizeUpstreamBaseUrl(p.baseUrl)
      : protocol === "anthropic"
        ? "https://api.anthropic.com/v1"
        : "https://api.openai.com/v1";
    const apiKey = p.apiKey?.trim() || (isLocalEndpointUrl(normalizedBaseUrl) ? "ollama-local" : "");
    const modelId = (p.model || "").trim() || (protocol === "anthropic" ? "claude-sonnet-4-5" : "gpt-4.1");
    const fastModelId = (p.fastModel || "").trim() || modelId;
    const npmPkg = protocol === "anthropic" ? "@ai-sdk/anthropic" : "@ai-sdk/openai-compatible";

    const modelsMap: NonNullable<NonNullable<OpencodeConfig["provider"]>[string]["models"]> = {
      [modelId]: {
        id: modelId,
        name: modelId,
        tool_call: true,
        attachment: true,
      },
    };
    if (fastModelId !== modelId) {
      modelsMap[fastModelId] = {
        id: fastModelId,
        name: fastModelId,
        tool_call: true,
      };
    }

    config.enabled_providers = ["harness"];
    config.provider = {
      harness: {
        name: p.providerName?.trim() || "Harness Configured Provider",
        npm: npmPkg,
        options: {
          baseURL: normalizedBaseUrl,
          ...(apiKey ? { apiKey } : {}),
          timeout: 600_000,
        },
        models: modelsMap,
      },
    };
    config.model = `harness/${modelId}`;
    config.small_model = `harness/${fastModelId}`;
    return {
      config,
      providerSelection: { providerID: "harness", modelID: modelId },
    };
  }

  return { config };
}

/** 分配本机空闲端口，确保多个并行 Git Worktree 分身同时启动 OpenCode Server 绝不发生 4096 端口冲突 */
export async function allocateFreeLocalPort(): Promise<number> {
  return new Promise<number>((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolvePort(port));
      } else {
        srv.close(() => rejectPort(new Error("无法分配本机空闲端口")));
      }
    });
  });
}

function summarizeOpenCodeToolEvent(part: Record<string, unknown>): string | null {
  if (part.type === "tool") {
    const toolName = String(part.tool || "tool");
    const state = (part.state && typeof part.state === "object" ? part.state : {}) as Record<string, unknown>;
    const status = String(state.status || "");
    const title = typeof state.title === "string" && state.title.trim() ? state.title.trim() : "";
    const input = (state.input && typeof state.input === "object" ? state.input : {}) as Record<string, unknown>;
    const filePath = String(input.filePath || input.path || input.file || "");
    const cmd = String(input.command || "");
    if (status === "running" || status === "pending" || status === "completed") {
      if (cmd) return `💻 [OpenCode] 执行命令：${cmd.slice(0, 140)}`;
      if (filePath) return `📝 [OpenCode] ${toolName}：${filePath}`;
      if (title) return `🔧 [OpenCode] ${toolName}：${title.slice(0, 140)}`;
      return `🔧 [OpenCode] 调用工具：${toolName}`;
    }
  }
  if (part.type === "text" && typeof part.text === "string") {
    const line = part.text.trim().split("\n").pop()?.trim();
    if (line && line.length >= 6) return `💭 ${line.slice(0, 160)}`;
  }
  return null;
}

async function runWithOpencodeSdk(
  req: UpstreamSdkRunRequest,
  cwd: string,
  promptText: string,
  mergedAbort: AbortController,
): Promise<UpstreamSdkRunResult> {
  const opencodeBin = resolveBundledOpencodeBinary();
  if (!opencodeBin) {
    return {
      ok: false,
      sdk: "opencode-sdk",
      cwd,
      output: "未检测到 opencode-ai 原生二进制，请在设置中点击「检查并更新官方开源引擎」或运行 bun install。",
      exitCode: 127,
    };
  }
  ensureDirOnProcessPath(dirname(opencodeBin));

  const localAuthPath = join(req.home ?? homedir(), ".local", "share", "opencode", "auth.json");
  const hasEnvKey = Boolean(
    process.env.OPENAI_API_KEY ||
      process.env.ANTHROPIC_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.DEEPSEEK_API_KEY ||
      process.env.OPENROUTER_API_KEY,
  );
  if (!hasUsableProviderCredentials(req.provider) && !existsSync(localAuthPath) && !hasEnvKey) {
    return {
      ok: false,
      sdk: "opencode-sdk",
      cwd,
      output: "OpenCode SDK 需要配置任意模型的 Base URL + API Key（或本机 Ollama），当前未找到可用模型凭据。",
      exitCode: 2,
    };
  }

  const { createOpencode } = await import("@opencode-ai/sdk");
  const port = await allocateFreeLocalPort();
  const { config, providerSelection } = buildOpencodeSdkConfig({
    ...(req.provider !== undefined ? { provider: req.provider } : {}),
    ...(req.readOnly !== undefined ? { readOnly: req.readOnly } : {}),
    ...(req.airGap !== undefined ? { airGap: req.airGap } : {}),
    ...(req.mcpServers?.length ? { mcpServers: req.mcpServers } : {}),
  });

  req.onProgress?.(
    `🚀 [OpenCode SDK] 启动官方引擎 (${providerSelection ? providerSelection.modelID : "本机默认模型"} @ 127.0.0.1:${port})`,
  );

  const instance = await createOpencode({
    hostname: "127.0.0.1",
    port,
    timeout: 25_000,
    signal: mergedAbort.signal,
    config,
  });

  let sseClosed = false;
  try {
    const { client } = instance;

    // 后台订阅官方 SSE 事件流：实时推送工具/文件修改进度，并自动放行/拦截无人值守权限请求
    void (async () => {
      try {
        const sub = await client.event.subscribe({ query: { directory: cwd } });
        let lastLine = "";
        for await (const rawEv of sub.stream) {
          if (sseClosed || mergedAbort.signal.aborted) break;
          const ev = rawEv as { type?: string; properties?: Record<string, unknown> };
          if (ev.type === "permission.updated" && ev.properties) {
            const permId = String(ev.properties.id || "");
            const sessId = String(ev.properties.sessionID || "");
            if (permId && sessId) {
              await client
                .postSessionIdPermissionsPermissionId({
                  path: { id: sessId, permissionID: permId },
                  query: { directory: cwd },
                  body: { response: req.readOnly ? "reject" : "always" },
                })
                .catch(() => {});
            }
          } else if (ev.type === "message.part.updated" && ev.properties?.part) {
            const summary = summarizeOpenCodeToolEvent(ev.properties.part as Record<string, unknown>);
            if (summary && summary !== lastLine) {
              lastLine = summary;
              req.onProgress?.(summary);
            }
          }
        }
      } catch {
        // Server 关闭时 SSE 自然断开
      }
    })();

    let sessionId = req.resumeId?.trim() || "";
    if (sessionId) {
      const existing = await client.session
        .get({ path: { id: sessionId }, query: { directory: cwd } })
        .catch(() => null);
      if (!existing || !existing.data) {
        sessionId = "";
      }
    }

    if (!sessionId) {
      const created = await client.session.create({
        query: { directory: cwd },
        body: { title: (req.task || "Harness Task").slice(0, 80) },
      });
      if (!created.data?.id) {
        const errText = created.error ? JSON.stringify(created.error) : "创建 OpenCode 会话失败";
        return { ok: false, sdk: "opencode-sdk", cwd, output: errText, exitCode: 1 };
      }
      sessionId = created.data.id;
    }

    const promptRes = await client.session.prompt({
      path: { id: sessionId },
      query: { directory: cwd },
      body: {
        ...(providerSelection ? { model: providerSelection } : {}),
        parts: [{ type: "text", text: promptText }],
      },
    });

    if (promptRes.error || !promptRes.data) {
      const errDetail = promptRes.error ? JSON.stringify(promptRes.error) : "OpenCode 未返回响应数据";
      return {
        ok: false,
        sdk: "opencode-sdk",
        cwd,
        output: `OpenCode SDK 执行失败：${errDetail}`,
        exitCode: 1,
        sessionId,
      };
    }

    const { info, parts } = promptRes.data;
    const textChunks: string[] = [];
    const toolSummaries: string[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let reasoningTokens = 0;

    if (info && typeof info === "object" && "tokens" in info && info.tokens) {
      const t = info.tokens as { input?: number; output?: number; reasoning?: number };
      inputTokens += Number(t.input || 0);
      outputTokens += Number(t.output || 0);
      reasoningTokens += Number(t.reasoning || 0);
    }

    for (const part of parts || []) {
      const p = part as Record<string, unknown>;
      if (p.type === "text" && typeof p.text === "string" && p.text.trim()) {
        textChunks.push(p.text.trim());
      } else if (p.type === "tool") {
        const toolName = String(p.tool || "tool");
        const state = (p.state && typeof p.state === "object" ? p.state : {}) as Record<string, unknown>;
        const title = typeof state.title === "string" ? state.title : "";
        toolSummaries.push(title ? `${toolName}(${title})` : toolName);
      }
    }

    const infoError =
      info && typeof info === "object" && "error" in info && info.error
        ? JSON.stringify(info.error)
        : "";
    if (infoError && textChunks.length === 0) {
      return {
        ok: false,
        sdk: "opencode-sdk",
        cwd,
        output: `OpenCode 模型调用报错：${infoError}`,
        exitCode: 1,
        sessionId,
      };
    }

    const finalOutput =
      textChunks.join("\n\n").trim() ||
      (toolSummaries.length > 0
        ? `OpenCode 已完成 ${toolSummaries.length} 步工具操作：${toolSummaries.slice(-8).join(" → ")}`
        : "（OpenCode 已执行完毕，无额外文本输出）");

    return {
      ok: true,
      sdk: "opencode-sdk",
      cwd,
      output: finalOutput,
      exitCode: 0,
      sessionId,
      tokensUsed: {
        input: inputTokens,
        output: outputTokens,
        reasoning: reasoningTokens,
      },
    };
  } finally {
    sseClosed = true;
    try {
      instance.server.close();
    } catch {
      // ignore close errors
    }
  }
}

async function runWithCodexSdk(
  req: UpstreamSdkRunRequest,
  cwd: string,
  promptText: string,
  mergedAbort: AbortController,
): Promise<UpstreamSdkRunResult> {
  const { Codex } = await import("@openai/codex-sdk");
  const codexBin = resolveBundledCodexBinary();
  const baseUrl = req.provider?.baseUrl?.trim() ? normalizeUpstreamBaseUrl(req.provider.baseUrl) : undefined;
  const apiKey = req.provider?.apiKey?.trim() || undefined;

  const mergedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") mergedEnv[k] = v;
  }
  if (req.env) Object.assign(mergedEnv, req.env);

  const codex = new Codex({
    ...(codexBin ? { codexPathOverride: codexBin } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(apiKey ? { apiKey } : {}),
    env: mergedEnv,
  });

  const threadOpts = {
    ...(req.provider?.model?.trim() ? { model: req.provider.model.trim() } : {}),
    workingDirectory: cwd,
    sandboxMode: (req.readOnly ? "read-only" : "workspace-write") as "read-only" | "workspace-write",
    skipGitRepoCheck: true,
    approvalPolicy: "never" as const,
    networkAccessEnabled: !req.airGap,
  };

  const thread = req.resumeId?.trim()
    ? codex.resumeThread(req.resumeId.trim(), threadOpts)
    : codex.startThread(threadOpts);

  req.onProgress?.(`🚀 [Codex SDK] 启动官方引擎 (${req.provider?.model || "默认模型"})`);
  const { events } = await thread.runStreamed(promptText, { signal: mergedAbort.signal });

  let sessionId = req.resumeId?.trim() || "";
  const messages: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for await (const ev of events) {
    if (ev.type === "thread.started" && ev.thread_id) {
      sessionId = ev.thread_id;
    } else if (ev.type === "item.started" || ev.type === "item.completed") {
      const item = ev.item;
      if (item.type === "command_execution") {
        req.onProgress?.(`💻 [Codex] 执行命令：${item.command.slice(0, 140)}`);
      } else if (item.type === "file_change" && item.changes?.length) {
        req.onProgress?.(`📝 [Codex] 修改文件：${item.changes.map((c) => c.path).join(", ").slice(0, 140)}`);
      } else if (item.type === "mcp_tool_call") {
        req.onProgress?.(`🔧 [Codex] 调用工具：${item.server}.${item.tool}`);
      } else if (ev.type === "item.completed" && item.type === "agent_message" && item.text?.trim()) {
        messages.push(item.text.trim());
        const tail = item.text.trim().split("\n").pop()?.trim();
        if (tail) req.onProgress?.(`💭 ${tail.slice(0, 160)}`);
      }
    } else if (ev.type === "turn.completed" && ev.usage) {
      inputTokens += Number(ev.usage.input_tokens || 0);
      outputTokens += Number(ev.usage.output_tokens || 0);
    } else if (ev.type === "turn.failed") {
      return {
        ok: false,
        sdk: "codex-sdk",
        cwd,
        output: `Codex SDK 执行失败：${ev.error?.message || "未知错误"}`,
        exitCode: 1,
        ...(sessionId ? { sessionId } : {}),
      };
    } else if (ev.type === "error") {
      return {
        ok: false,
        sdk: "codex-sdk",
        cwd,
        output: `Codex SDK 流式错误：${ev.message}`,
        exitCode: 1,
        ...(sessionId ? { sessionId } : {}),
      };
    }
  }

  if (!sessionId && thread.id) sessionId = thread.id;
  return {
    ok: true,
    sdk: "codex-sdk",
    cwd,
    output: messages.join("\n\n").trim() || "（Codex SDK 已执行完毕）",
    exitCode: 0,
    ...(sessionId ? { sessionId } : {}),
    tokensUsed: { input: inputTokens, output: outputTokens },
  };
}

async function runWithClaudeSdk(
  req: UpstreamSdkRunRequest,
  cwd: string,
  promptText: string,
  mergedAbort: AbortController,
): Promise<UpstreamSdkRunResult> {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");

  const mergedEnv: Record<string, string | undefined> = { ...process.env, ...(req.env || {}) };
  if (req.provider?.apiKey?.trim()) {
    mergedEnv.ANTHROPIC_API_KEY = req.provider.apiKey.trim();
  }
  if (req.provider?.baseUrl?.trim()) {
    // Claude Agent SDK 接受不带 /v1/messages 尾缀的 ANTHROPIC_BASE_URL
    mergedEnv.ANTHROPIC_BASE_URL = req.provider.baseUrl
      .trim()
      .replace(/\/v1\/messages\/?$/i, "")
      .replace(/\/v1\/?$/i, "");
  }

  req.onProgress?.(`🚀 [Claude Agent SDK] 启动官方引擎 (${req.provider?.model || "默认模型"})`);

  const stream = query({
    prompt: promptText,
    options: {
      cwd,
      abortController: mergedAbort,
      permissionMode: req.readOnly ? "plan" : "bypassPermissions",
      allowDangerouslySkipPermissions: !req.readOnly,
      ...(req.provider?.model?.trim() ? { model: req.provider.model.trim() } : {}),
      ...(req.resumeId?.trim() ? { resume: req.resumeId.trim() } : {}),
      env: mergedEnv,
    },
  });

  let sessionId = req.resumeId?.trim() || "";
  const assistantTexts: string[] = [];
  let finalResultText = "";
  let isError = false;

  for await (const msg of stream) {
    const m = msg as Record<string, unknown>;
    if (typeof m.session_id === "string" && m.session_id) {
      sessionId = m.session_id;
    }
    if (m.type === "assistant" && m.message && typeof m.message === "object") {
      const content = (m.message as { content?: unknown[] }).content;
      if (Array.isArray(content)) {
        for (const block of content) {
          const b = block as Record<string, unknown>;
          if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
            assistantTexts.push(b.text.trim());
            const tail = b.text.trim().split("\n").pop()?.trim();
            if (tail) req.onProgress?.(`💭 ${tail.slice(0, 160)}`);
          } else if (b.type === "tool_use" && typeof b.name === "string") {
            req.onProgress?.(`🔧 [Claude SDK] 调用工具：${b.name}`);
          }
        }
      }
    } else if (m.type === "result") {
      if (m.is_error === true) isError = true;
      if (typeof m.result === "string" && m.result.trim()) {
        finalResultText = m.result.trim();
      }
    }
  }

  const combined = finalResultText || assistantTexts.join("\n\n").trim();
  return {
    ok: !isError,
    sdk: "claude-sdk",
    cwd,
    output: combined || (isError ? "Claude Agent SDK 执行失败" : "（Claude Agent SDK 已执行完毕）"),
    exitCode: isError ? 1 : 0,
    ...(sessionId ? { sessionId } : {}),
  };
}

/**
 * 统一执行官方上游开源 Coding SDK（带目录级防并发冲突锁、槽位级并行 Worktree 支持与超时熔断）
 */
export async function runUpstreamCodingSdk(req: UpstreamSdkRunRequest): Promise<UpstreamSdkRunResult> {
  const cwd = resolveAgentCwd(req.cwd, {
    ...(req.home !== undefined ? { home: req.home } : {}),
    ...(req.harnessHome !== undefined ? { harnessHome: req.harnessHome } : {}),
  });

  if (busySdkCwds.has(cwd)) {
    return {
      ok: false,
      sdk: req.sdk,
      cwd,
      output: `目录 ${cwd} 已有正在运行的官方 Coding SDK 任务，请等待完成或启用 Git Worktree 隔离并行。`,
      exitCode: 1,
    };
  }

  const slotKey = req.slotId ? `${req.botId || "bot"}::${req.slotId}` : req.botId || `sdk::${cwd}`;
  const promptText =
    req.promptText?.trim() ||
    buildAgentPrompt({
      task: req.task,
      cwd,
      ...(req.botName !== undefined ? { botName: req.botName } : {}),
      ...(req.constraints !== undefined ? { constraints: req.constraints } : {}),
      resume: Boolean(req.resumeId),
    });

  const timeoutMs = Math.max(15_000, req.timeoutMs ?? DEFAULT_SDK_TIMEOUT_MS);
  const mergedAbort = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onParentAbort = () => {
    cancelled = true;
    mergedAbort.abort(req.signal?.reason);
  };
  if (req.signal) {
    if (req.signal.aborted) {
      return { ok: false, sdk: req.sdk, cwd, output: "任务已取消", exitCode: 130, cancelled: true };
    }
    req.signal.addEventListener("abort", onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    mergedAbort.abort(new Error("upstream_sdk_timeout"));
  }, timeoutMs);

  busySdkCwds.add(cwd);
  busySdkSlots.add(slotKey);

  try {
    if (req.sdk === "opencode-sdk") {
      return await runWithOpencodeSdk(req, cwd, promptText, mergedAbort);
    }
    if (req.sdk === "codex-sdk") {
      return await runWithCodexSdk(req, cwd, promptText, mergedAbort);
    }
    return await runWithClaudeSdk(req, cwd, promptText, mergedAbort);
  } catch (err) {
    if (cancelled) {
      return { ok: false, sdk: req.sdk, cwd, output: "已手动停止官方 SDK 编码任务", exitCode: 130, cancelled: true };
    }
    if (timedOut) {
      return {
        ok: false,
        sdk: req.sdk,
        cwd,
        output: `官方 SDK (${req.sdk}) 执行超过 ${Math.round(timeoutMs / 60_000)} 分钟预算上限已自动中止`,
        exitCode: 124,
        timedOut: true,
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      sdk: req.sdk,
      cwd,
      output: `${req.sdk} 调用异常：${msg}`,
      exitCode: 1,
    };
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener("abort", onParentAbort);
    busySdkCwds.delete(cwd);
    busySdkSlots.delete(slotKey);
  }
}

function readInstalledPkgVersion(pkgName: string): string {
  for (const nm of candidateNodeModulesRoots()) {
    const pkgJson = join(nm, ...pkgName.split("/"), "package.json");
    if (existsSync(pkgJson)) {
      try {
        const parsed = JSON.parse(readFileSync(pkgJson, "utf8")) as { version?: string };
        if (parsed.version) return parsed.version;
      } catch {
        // ignore
      }
    }
  }
  return "未安装";
}

/** 读取三大官方开源 SDK 当前已安装版本与二进制就绪状态（供设置面板可视化展示） */
export function getInstalledUpstreamSdkStatus(
  defaultEngine: UpstreamCodingEngineId = DEFAULT_UPSTREAM_CODING_ENGINE,
): UpstreamSdkStatusSnapshot {
  const opencodeBin = resolveBundledOpencodeBinary();
  const codexBin = resolveBundledCodexBinary();
  const claudeVer = readInstalledPkgVersion("@anthropic-ai/claude-agent-sdk");

  return {
    defaultEngine,
    packages: [
      {
        id: "opencode-sdk",
        label: "OpenCode 官方 SDK (opencode-ai + @opencode-ai/sdk)",
        npmPackages: ["opencode-ai", "@opencode-ai/sdk"],
        version: readInstalledPkgVersion("@opencode-ai/sdk"),
        binaryReady: Boolean(opencodeBin),
        ...(opencodeBin ? { binaryPath: opencodeBin } : {}),
        supportsCustomBaseUrl: true,
        license: "MIT",
      },
      {
        id: "codex-sdk",
        label: "OpenAI Codex 官方 SDK (@openai/codex-sdk)",
        npmPackages: ["@openai/codex-sdk", "@openai/codex"],
        version: readInstalledPkgVersion("@openai/codex-sdk"),
        binaryReady: Boolean(codexBin),
        ...(codexBin ? { binaryPath: codexBin } : {}),
        supportsCustomBaseUrl: true,
        license: "Apache-2.0",
      },
      {
        id: "claude-sdk",
        label: "Anthropic Claude Agent 官方 SDK (@anthropic-ai/claude-agent-sdk)",
        npmPackages: ["@anthropic-ai/claude-agent-sdk"],
        version: claudeVer,
        binaryReady: claudeVer !== "未安装",
        supportsCustomBaseUrl: true,
        license: "Anthropic Commercial/SDK",
      },
    ],
  };
}

/**
 * 一键从 npm 官方源热更新三大开源 Coding SDK（零代码分叉维护成本）
 * 在外置卷（如 /Volumes/*）自动启用 `--backend=copyfile --ignore-scripts` 避免 clonefile 失败。
 */
export async function upgradeUpstreamSdks(projectRoot = process.cwd()): Promise<{
  ok: boolean;
  output: string;
  snapshot: UpstreamSdkStatusSnapshot;
}> {
  const pkgs = [
    "opencode-ai",
    "@opencode-ai/sdk",
    "@openai/codex-sdk",
    "@anthropic-ai/claude-agent-sdk",
  ];
  const args = ["update", ...pkgs, "--backend=copyfile", "--ignore-scripts"];
  const bunBin = process.platform === "win32" ? "bun.exe" : "bun";

  return new Promise((resolveUpgrade) => {
    const child = spawn(bunBin, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout?.on("data", (d: Buffer) => {
      out += d.toString();
    });
    child.stderr?.on("data", (d: Buffer) => {
      out += d.toString();
    });
    child.on("error", (err) => {
      resolveUpgrade({
        ok: false,
        output: `无法启动 bun update：${err.message}`,
        snapshot: getInstalledUpstreamSdkStatus(),
      });
    });
    child.on("close", (code) => {
      resolveUpgrade({
        ok: code === 0,
        output: out.trim() || (code === 0 ? "三大官方 SDK 已更新至最新兼容版本" : `更新退出码 ${code}`),
        snapshot: getInstalledUpstreamSdkStatus(),
      });
    });
  });
}
