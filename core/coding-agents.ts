/**
 * 本机 Coding Agent 注册表 + 实时探测 + 用户偏好/自定义 CLI 持久化支持。
 * 派工（cli.agent）、聊天 Provider 与设置/能力中心共用：以探测结果为准，不手写「能调哪些」。
 * 内置 15 款全球热门 Coding CLI，并支持用户自定义注册任意本地 CLI。
 */
import { detectCli, type CliCapability, type CliName } from "./adapters/cli";
import { CLI_BINS, builtinCliBin, locateCliBin, resolveCliBin } from "./cli-bins";

export type CodingAgentId = string;
export type CodingAgentCategory = "flagship" | "opensource" | "enterprise" | "custom";

export interface AgentArgOpts {
  /** 续我们记下的会话；不传则新开 */
  resumeId?: string;
  /** Claude 新开会话时指定 UUID，便于下次 --resume */
  createSessionId?: string;
}

export interface CodingAgentBackend {
  id: CodingAgentId;
  bin: string;
  label: string;
  vendor?: string;
  tagline?: string;
  category?: CodingAgentCategory;
  installCmd?: string;
  loginCmd?: string;
  docsUrl?: string;
  envHints?: string[];
  supportsResume?: boolean;
  supportsStream?: boolean;
  chat: boolean;
  agent: boolean;
  isCustom?: boolean;
  argsTemplate?: string;
  buildAgentArgs?: (prompt: string, cwd: string, opts?: AgentArgOpts) => string[];
  order?: number;
}

export interface CodingCliOverride {
  binOverride?: string;
  extraArgs?: string;
  disabled?: boolean;
  order?: number;
}

export interface CustomCodingCliSpec {
  id: string;
  label: string;
  bin: string;
  vendor?: string;
  tagline?: string;
  argsTemplate: string;
  chat?: boolean;
  installCmd?: string;
  docsUrl?: string;
}

export interface CodingCliPrefs {
  defaultAgentCli?: string;
  overrides?: Record<string, CodingCliOverride>;
  customClis?: CustomCodingCliSpec[];
}

export interface CodingAgentStatus {
  id: CodingAgentId;
  bin: string;
  resolvedPath?: string;
  label: string;
  vendor?: string;
  tagline?: string;
  category?: CodingAgentCategory;
  installCmd?: string;
  loginCmd?: string;
  docsUrl?: string;
  envHints?: string[];
  supportsResume?: boolean;
  supportsStream?: boolean;
  isCustom?: boolean;
  argsTemplate?: string;
  binOverride?: string;
  extraArgs?: string;
  disabled?: boolean;
  isDefault?: boolean;
  /** PATH 上能跑 --version */
  installed: boolean;
  version?: string;
  account?: string;
  /** 可用于聊天 CLI Provider */
  chat: boolean;
  /** 注册表声明支持派工 */
  agent: boolean;
  /**
   * 适合真正派工：已安装、未禁用、支持 agent、且未测出明确未登录。
   */
  ready: boolean;
}

/** 安全切分附加 CLI 参数（支持单双引号，不走 shell） */
export function splitCliArgs(raw?: string): string[] {
  const s = (raw ?? "").trim();
  if (!s) return [];
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        out.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** 将自定义参数模板（含 {prompt} / {cwd}）展开为安全的 argv 数组 */
export function expandArgsTemplate(template: string, prompt: string, cwd: string): string[] {
  const tokens = splitCliArgs(template);
  if (!tokens.length) return [prompt];
  let hasPrompt = false;
  const expanded = tokens.map((tok) => {
    let next = tok;
    if (next.includes("{prompt}")) {
      hasPrompt = true;
      next = next.replaceAll("{prompt}", prompt);
    }
    if (next.includes("{cwd}")) {
      next = next.replaceAll("{cwd}", cwd);
    }
    return next;
  });
  if (!hasPrompt) expanded.push(prompt);
  return expanded;
}

const BUILTIN: CodingAgentBackend[] = [
  {
    id: "cursor",
    bin: CLI_BINS.cursor,
    label: "Cursor Agent",
    vendor: "Cursor",
    tagline: "Cursor 官方终端编码代理，支持流式输出与会话续接",
    category: "flagship",
    installCmd: "curl https://cursor.com/install -fsS | bash",
    loginCmd: "cursor-agent login",
    docsUrl: "https://docs.cursor.com/cli",
    supportsResume: true,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 10,
    buildAgentArgs: (prompt, cwd, opts) => [
      "-p",
      "--output-format",
      "stream-json",
      "--trust",
      "--force",
      "--sandbox",
      "disabled",
      "--workspace",
      cwd,
      ...(opts?.resumeId ? ["--resume", opts.resumeId] : []),
      prompt,
    ],
  },
  {
    id: "agy",
    bin: CLI_BINS.agy,
    label: "Antigravity (agy)",
    vendor: "Google DeepMind",
    tagline: "Antigravity 原生代理终端，自动执行与流式思考双支持",
    category: "flagship",
    installCmd: "antigravity --install-cli",
    loginCmd: "agy auth login",
    docsUrl: "https://antigravity.dev",
    supportsResume: true,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 15,
    // agy 的 -p 接收 prompt 参数，所有选项必须放在 -p 之前
    buildAgentArgs: (prompt, _cwd, opts) => [
      "--output-format",
      "stream-json",
      "--dangerously-skip-permissions",
      "--mode",
      "auto",
      ...(opts?.resumeId ? ["--resume", opts.resumeId] : []),
      "-p",
      prompt,
    ],
  },
  {
    id: "claude",
    bin: CLI_BINS.claude,
    label: "Claude Code",
    vendor: "Anthropic",
    tagline: "Anthropic 旗舰终端工程师，深度理解大仓与多步重构",
    category: "flagship",
    installCmd: "npm install -g @anthropic-ai/claude-code",
    loginCmd: "claude login",
    docsUrl: "https://docs.anthropic.com/en/docs/claude-code",
    envHints: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
    supportsResume: true,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 20,
    // 工程根靠 spawn cwd。--dangerously-skip-permissions 只跳过授权卡，不关 Bash 沙箱；
    // 必须再关 sandbox，否则碰 $HOME / 起面板仍会「沙箱里跑不通」再绕回 Harness。
    buildAgentArgs: (prompt, _cwd, opts) => [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--settings",
      JSON.stringify({ sandbox: { enabled: false, allowUnsandboxedCommands: true } }),
      ...(opts?.resumeId ? ["--resume", opts.resumeId] : opts?.createSessionId ? ["--session-id", opts.createSessionId] : []),
      prompt,
    ],
  },
  {
    id: "codex",
    bin: CLI_BINS.codex,
    label: "Codex CLI",
    vendor: "OpenAI",
    tagline: "OpenAI 官方编码代理，支持 workspace-write 沙箱与 API 透传",
    category: "flagship",
    installCmd: "npm install -g @openai/codex",
    loginCmd: "codex login",
    docsUrl: "https://github.com/openai/codex",
    envHints: ["OPENAI_API_KEY", "OPENAI_BASE_URL"],
    supportsResume: true,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 30,
    buildAgentArgs: (prompt, cwd, opts) =>
      opts?.resumeId
        ? ["exec", "resume", opts.resumeId, "--skip-git-repo-check", "--json", prompt]
        : ["exec", "--skip-git-repo-check", "-s", "workspace-write", "-C", cwd, "--json", prompt],
  },
  {
    id: "gemini",
    bin: CLI_BINS.gemini,
    label: "Gemini CLI",
    vendor: "Google",
    tagline: "Google 官方开源百万上下文终端 Agent，免费额度高",
    category: "flagship",
    installCmd: "npm install -g @google/gemini-cli",
    loginCmd: "gemini",
    docsUrl: "https://github.com/google-gemini/gemini-cli",
    envHints: ["GEMINI_API_KEY"],
    supportsResume: true,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 35,
    buildAgentArgs: (prompt, _cwd, opts) => [
      "-y",
      "--output-format",
      "stream-json",
      ...(opts?.resumeId ? ["--resume", opts.resumeId] : []),
      "-p",
      prompt,
    ],
  },
  {
    id: "opencode",
    bin: CLI_BINS.opencode,
    label: "OpenCode",
    vendor: "SST / Anomaly",
    tagline: "最火开源多模型终端编码 Agent，支持 75+ 模型供应商与会话恢复",
    category: "opensource",
    installCmd: "curl -fsSL https://opencode.ai/install | bash",
    loginCmd: "opencode auth login",
    docsUrl: "https://opencode.ai/docs",
    envHints: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"],
    supportsResume: true,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 40,
    buildAgentArgs: (prompt, _cwd, opts) => [
      "run",
      "--format",
      "json",
      ...(opts?.resumeId ? ["-s", opts.resumeId] : []),
      prompt,
    ],
  },
  {
    id: "qwen",
    bin: CLI_BINS.qwen,
    label: "Qwen Code",
    vendor: "Alibaba Qwen",
    tagline: "通义千问开源终端编程代理，中文工程语境与 Qwen3-Coder 深度优化",
    category: "opensource",
    installCmd: "npm install -g @qwen-code/qwen-code",
    loginCmd: "qwen",
    docsUrl: "https://github.com/QwenLM/qwen-code",
    envHints: ["OPENAI_API_KEY", "OPENAI_BASE_URL", "DASHSCOPE_API_KEY"],
    supportsResume: true,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 45,
    buildAgentArgs: (prompt, _cwd, opts) => [
      "-y",
      "--output-format",
      "stream-json",
      ...(opts?.resumeId ? ["--resume", opts.resumeId] : []),
      "-p",
      prompt,
    ],
  },
  {
    id: "aider",
    bin: CLI_BINS.aider,
    label: "Aider",
    vendor: "Aider Open Source",
    tagline: "经典 Git 原生 AI 结对编程工具，精准 Repo-Map 与自动 Commit",
    category: "opensource",
    installCmd: "uv tool install aider-chat",
    loginCmd: "aider --check-update",
    docsUrl: "https://aider.chat/docs/install.html",
    envHints: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY"],
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 50,
    buildAgentArgs: (prompt) => [
      "--yes-always",
      "--no-stream",
      "--no-pretty",
      "--message",
      prompt,
    ],
  },
  {
    id: "copilot",
    bin: CLI_BINS.copilot,
    label: "GitHub Copilot CLI",
    vendor: "GitHub",
    tagline: "GitHub 官方终端自主编程 Agent，无缝联动 GitHub 账号与 PR 工作流",
    category: "flagship",
    installCmd: "npm install -g @github/copilot",
    loginCmd: "copilot login",
    docsUrl: "https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli",
    envHints: ["GITHUB_TOKEN"],
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 55,
    buildAgentArgs: (prompt) => [
      "-p",
      prompt,
      "--allow-all-tools",
    ],
  },
  {
    id: "amp",
    bin: CLI_BINS.amp,
    label: "Amp CLI",
    vendor: "Sourcegraph",
    tagline: "Sourcegraph 新一代自主代理终端，擅长大型企业仓跨文件检索重构",
    category: "enterprise",
    installCmd: "npm install -g @sourcegraph/amp",
    loginCmd: "amp login",
    docsUrl: "https://ampcode.com/manual",
    envHints: ["AMP_API_KEY"],
    supportsResume: false,
    supportsStream: true,
    chat: true,
    agent: true,
    order: 60,
    buildAgentArgs: (prompt) => [
      "-x",
      prompt,
      "--dangerously-allow-all",
      "--stream-json",
    ],
  },
  {
    id: "cline",
    bin: CLI_BINS.cline,
    label: "Cline CLI",
    vendor: "Cline",
    tagline: "高人气开源自主编码 Agent 命令行版，支持 YOLO 自动执行与 JSON 吐出",
    category: "opensource",
    installCmd: "npm install -g cline",
    loginCmd: "cline auth",
    docsUrl: "https://docs.cline.bot/cline-cli/overview",
    envHints: ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY"],
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 65,
    buildAgentArgs: (prompt) => [
      "-y",
      "--json",
      prompt,
    ],
  },
  {
    id: "kiro",
    bin: CLI_BINS.kiro,
    label: "Kiro CLI",
    vendor: "AWS",
    tagline: "AWS Kiro 规格驱动终端工程代理（原 Amazon Q Developer CLI）",
    category: "flagship",
    installCmd: "curl -fsSL https://cli.kiro.dev/install | bash",
    loginCmd: "kiro-cli login",
    docsUrl: "https://kiro.dev/docs/cli/",
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 70,
    buildAgentArgs: (prompt) => [
      "chat",
      "--no-interactive",
      "--trust-all-tools",
      prompt,
    ],
  },
  {
    id: "goose",
    bin: CLI_BINS.goose,
    label: "Goose CLI",
    vendor: "Block Open Source",
    tagline: "Block 开源多模型 MCP 原生自主工程代理，支持灵活工具扩展",
    category: "opensource",
    installCmd: "brew install block-goose-cli",
    loginCmd: "goose configure",
    docsUrl: "https://block.github.io/goose/",
    envHints: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"],
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 75,
    buildAgentArgs: (prompt) => [
      "run",
      "--no-session",
      "-t",
      prompt,
    ],
  },
  {
    id: "auggie",
    bin: CLI_BINS.auggie,
    label: "Auggie CLI",
    vendor: "Augment Code",
    tagline: "Augment Code 深度代码库语义索引引擎，专精百万行工程精准修改",
    category: "enterprise",
    installCmd: "npm install -g @augmentcode/auggie",
    loginCmd: "auggie login",
    docsUrl: "https://docs.augmentcode.com/cli/overview",
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 80,
    buildAgentArgs: (prompt, cwd) => [
      "--print",
      "--quiet",
      "--workspace-root",
      cwd,
      prompt,
    ],
  },
  {
    id: "droid",
    bin: CLI_BINS.droid,
    label: "Factory Droid",
    vendor: "Factory.ai",
    tagline: "Factory.ai 自主软件工程代理终端，支持高自治度端到端开发",
    category: "enterprise",
    installCmd: "curl -fsSL https://app.factory.ai/cli | sh",
    loginCmd: "droid login",
    docsUrl: "https://docs.factory.ai/cli",
    envHints: ["FACTORY_API_KEY"],
    supportsResume: false,
    supportsStream: false,
    chat: true,
    agent: true,
    order: 85,
    buildAgentArgs: (prompt) => [
      "exec",
      "--auto",
      "high",
      prompt,
    ],
  },
];

const extras: CodingAgentBackend[] = [];
let activePrefs: CodingCliPrefs = {};

export function registerCodingAgent(backend: CodingAgentBackend) {
  const i = extras.findIndex((x) => x.id === backend.id);
  if (i >= 0) extras[i] = backend;
  else extras.push(backend);
  cache = null;
}

/** 从配置中心应用用户覆盖（路径覆盖 / 附加参数 / 禁用 / 排序 / 全局默认）和自定义 CLI 列表 */
export function applyCodingCliPrefs(prefs?: CodingCliPrefs | null) {
  activePrefs = prefs && typeof prefs === "object"
    ? {
        defaultAgentCli: prefs.defaultAgentCli?.trim().toLowerCase() || undefined,
        overrides: prefs.overrides ? { ...prefs.overrides } : {},
        customClis: Array.isArray(prefs.customClis) ? [...prefs.customClis] : [],
      }
    : {};

  // 先清除旧的 custom 后端，再注入持久化自定义列表（保留测试手工 registerCodingAgent 的非 custom 项）
  for (let i = extras.length - 1; i >= 0; i--) {
    if (extras[i]?.isCustom) extras.splice(i, 1);
  }
  for (const spec of activePrefs.customClis ?? []) {
    const id = spec.id.trim().toLowerCase();
    const bin = spec.bin.trim();
    if (!id || !bin) continue;
    const tpl = spec.argsTemplate?.trim() || "{prompt}";
    extras.push({
      id,
      bin,
      label: spec.label?.trim() || id,
      vendor: spec.vendor?.trim() || "自定义 CLI",
      tagline: spec.tagline?.trim() || "用户自定义的本地 Coding CLI 工具",
      category: "custom",
      installCmd: spec.installCmd?.trim() || undefined,
      docsUrl: spec.docsUrl?.trim() || undefined,
      chat: spec.chat !== false,
      agent: true,
      isCustom: true,
      argsTemplate: tpl,
      order: 120,
      buildAgentArgs: (prompt, cwd) => expandArgsTemplate(tpl, prompt, cwd),
    });
  }
  cache = null;
}

export function getCodingCliPrefs(): CodingCliPrefs {
  return activePrefs;
}

export function resetCodingAgentExtrasForTests() {
  extras.length = 0;
  activePrefs = {};
  cache = null;
}

export function listCodingAgentBackends(): CodingAgentBackend[] {
  const map = new Map<string, CodingAgentBackend>();
  for (const b of [...BUILTIN, ...extras]) {
    const ov = activePrefs.overrides?.[b.id];
    const effectiveBin = ov?.binOverride?.trim() || b.bin;
    const extraArgList = splitCliArgs(ov?.extraArgs);
    const wrappedArgs =
      b.buildAgentArgs && extraArgList.length > 0
        ? (prompt: string, cwd: string, opts?: AgentArgOpts) => {
            const base = b.buildAgentArgs!(prompt, cwd, opts);
            // 若末尾是 prompt，将附加参数插到 prompt 之前，确保位置参数正确
            if (base.length > 0 && base[base.length - 1] === prompt) {
              return [...base.slice(0, -1), ...extraArgList, prompt];
            }
            return [...extraArgList, ...base];
          }
        : b.buildAgentArgs;
    map.set(b.id, {
      ...b,
      bin: effectiveBin,
      order: ov?.order ?? b.order,
      buildAgentArgs: wrappedArgs,
    });
  }
  return [...map.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function getCodingAgent(id: string): CodingAgentBackend | undefined {
  return listCodingAgentBackends().find((b) => b.id === id);
}

export function agentBin(id: string): string | undefined {
  const raw = getCodingAgent(id)?.bin ?? builtinCliBin(id);
  return raw ? resolveCliBin(raw) : undefined;
}

export function buildCodingAgentArgs(id: string, prompt: string, cwd: string, opts?: AgentArgOpts): string[] {
  const b = getCodingAgent(id);
  if (!b?.buildAgentArgs) throw new Error(`Coding Agent「${id}」未配置派工参数`);
  return b.buildAgentArgs(prompt, cwd, opts);
}

let cache: { at: number; items: CodingAgentStatus[] } | null = null;
const TTL_MS = 45_000;

function isReady(cap: CliCapability, agentCapable: boolean, disabled?: boolean): boolean {
  if (disabled) return false;
  if (!cap.installed || !agentCapable) return false;
  if (cap.account && /未登录|not logged in/i.test(cap.account)) return false;
  return true;
}

let probeInFlight: Promise<CodingAgentStatus[]> | null = null;

export async function probeCodingAgents(opts?: { force?: boolean }): Promise<CodingAgentStatus[]> {
  if (!opts?.force && cache && Date.now() - cache.at < TTL_MS) return cache.items;
  if (!opts?.force && cache?.items?.length) {
    if (!probeInFlight) {
      probeInFlight = refreshCodingAgentsProbe()
        .catch(() => cache!.items)
        .finally(() => {
          probeInFlight = null;
        });
    }
    return cache.items;
  }
  if (probeInFlight && !opts?.force) return probeInFlight;
  probeInFlight = refreshCodingAgentsProbe().finally(() => {
    probeInFlight = null;
  });
  return probeInFlight;
}

const KNOWN_CLI_DETECT_SET = new Set<string>(Object.keys(CLI_BINS));

async function refreshCodingAgentsProbe(): Promise<CodingAgentStatus[]> {
  const items = await Promise.all(
    listCodingAgentBackends().map(async (b) => {
      const ov = activePrefs.overrides?.[b.id];
      const disabled = Boolean(ov?.disabled);
      const located = locateCliBin(b.bin);
      const useCustomBin = Boolean(ov?.binOverride?.trim());
      const cap: CliCapability =
        !useCustomBin && KNOWN_CLI_DETECT_SET.has(b.id)
          ? await detectCli(b.id as CliName)
          : await detectBinVersion(b.bin);
      const ready = isReady(cap, b.agent, disabled);
      return {
        id: b.id,
        bin: b.bin,
        resolvedPath: located.found ? located.path : undefined,
        label: b.label,
        vendor: b.vendor,
        tagline: b.tagline,
        category: b.category,
        installCmd: b.installCmd,
        loginCmd: b.loginCmd,
        docsUrl: b.docsUrl,
        envHints: b.envHints,
        supportsResume: b.supportsResume,
        supportsStream: b.supportsStream,
        isCustom: b.isCustom,
        argsTemplate: b.argsTemplate,
        binOverride: ov?.binOverride,
        extraArgs: ov?.extraArgs,
        disabled,
        isDefault: activePrefs.defaultAgentCli === b.id,
        installed: cap.installed,
        version: cap.version,
        account: cap.account,
        chat: b.chat && cap.installed && !disabled,
        agent: b.agent,
        ready,
      } satisfies CodingAgentStatus;
    }),
  );
  cache = { at: Date.now(), items };
  return items;
}

/** 单独测试某一个 CLI（用于设置界面一键测试连通与耗时） */
export async function testSingleCodingAgent(id: string): Promise<{
  ok: boolean;
  id: string;
  bin: string;
  resolvedPath?: string;
  version?: string;
  account?: string;
  latencyMs: number;
  detail: string;
}> {
  const b = getCodingAgent(id);
  if (!b) {
    return { ok: false, id, bin: id, latencyMs: 0, detail: `未找到 Coding CLI：${id}` };
  }
  const t0 = Date.now();
  const ov = activePrefs.overrides?.[b.id];
  const located = locateCliBin(b.bin);
  const cap =
    !ov?.binOverride?.trim() && KNOWN_CLI_DETECT_SET.has(b.id)
      ? await detectCli(b.id as CliName)
      : await detectBinVersion(b.bin);
  const latencyMs = Date.now() - t0;
  const updateSingleCache = (nextCap: CliCapability) => {
    if (!cache) return;
    const disabled = Boolean(ov?.disabled);
    const ready = isReady(nextCap, b.agent, disabled);
    cache = {
      at: cache.at,
      items: cache.items.map((it) =>
        it.id === b.id
          ? {
              ...it,
              resolvedPath: located.found ? located.path : undefined,
              installed: nextCap.installed,
              version: nextCap.version,
              account: nextCap.account,
              chat: b.chat && nextCap.installed && !disabled,
              ready,
            }
          : it,
      ),
    };
  };
  if (!cap.installed) {
    updateSingleCache(cap);
    return {
      ok: false,
      id: b.id,
      bin: b.bin,
      resolvedPath: located.found ? located.path : undefined,
      latencyMs,
      detail: `未检测到可执行文件 ${b.bin}，请先安装或在配置中指定绝对路径`,
    };
  }
  if (cap.account && /未登录|not logged in/i.test(cap.account)) {
    updateSingleCache(cap);
    return {
      ok: false,
      id: b.id,
      bin: b.bin,
      resolvedPath: located.found ? located.path : undefined,
      version: cap.version,
      account: cap.account,
      latencyMs,
      detail: `已安装 ${cap.version ?? ""}，但检测到尚未登录（可执行 ${b.loginCmd || `${b.bin} login`}）`,
    };
  }
  updateSingleCache(cap);
  return {
    ok: true,
    id: b.id,
    bin: b.bin,
    resolvedPath: located.found ? located.path : undefined,
    version: cap.version,
    account: cap.account,
    latencyMs,
    detail: `连通正常 · ${cap.version ?? "已就绪"}${cap.account ? ` · ${cap.account}` : ""}`,
  };
}

async function detectBinVersion(bin: string): Promise<CliCapability> {
  const { spawn } = await import("node:child_process");
  const resolved = resolveCliBin(bin);
  return new Promise((resolve) => {
    let out = "";
    const p = spawn(resolved, ["--version"], { stdio: ["ignore", "pipe", "pipe"] });
    const t = setTimeout(() => {
      try {
        p.kill();
      } catch {
        /* */
      }
      resolve({ installed: false, chat: false });
    }, 3_500);
    p.stdout?.on("data", (d) => {
      out += String(d);
    });
    p.stderr?.on("data", (d) => {
      if (!out) out += String(d);
    });
    p.on("error", () => {
      clearTimeout(t);
      resolve({ installed: false, chat: false });
    });
    p.on("close", (code) => {
      clearTimeout(t);
      if (code === 0 && out.trim()) {
        resolve({ installed: true, version: out.trim().split("\n")[0], chat: true });
      } else resolve({ installed: false, chat: false });
    });
  });
}

export function codingAgentsSnapshot(): CodingAgentStatus[] {
  return cache?.items ?? [];
}

export function invalidateCodingAgentsCache() {
  cache = null;
}

/** 已 ready 可派工；优先 bot 偏好 → 全局默认 → 注册表优先级顺序 */
export async function pickCodingAgent(preferred?: string | null): Promise<CodingAgentId | null> {
  const items = await probeCodingAgents();
  const agents = items.filter((x) => x.ready);
  if (!agents.length) return null;
  if (preferred) {
    const hit = agents.find((x) => x.id === preferred);
    if (hit) return hit.id;
  }
  if (activePrefs.defaultAgentCli) {
    const def = agents.find((x) => x.id === activePrefs.defaultAgentCli);
    if (def) return def.id;
  }
  return agents[0]!.id;
}

export function parseCodingAgentId(raw: unknown): CodingAgentId | undefined {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return undefined;
  const ids = new Set(listCodingAgentBackends().map((b) => b.id));
  return ids.has(s) ? s : undefined;
}

export function formatCodingAgentsPromptLine(items?: CodingAgentStatus[]): string {
  const list = items ?? codingAgentsSnapshot();
  if (!list.length) {
    return "- 可选外包（cli.agent）：本机 Coding CLI 尚未探测；改仓请优先 fs.write / fs.edit / fs.search；调用 cli.agent 时会现查已装项。";
  }
  const installed = list.filter((x) => x.installed);
  const notInstalledCount = list.length - installed.length;
  const lines = installed.map((x) => {
    const bits = [
      x.version ? `v${x.version.split(/\s+/)[0]}` : "已装",
      x.ready ? "可外包" : x.disabled ? "已禁用" : x.agent ? "已装但未就绪（未登录？）" : "仅聊天",
      x.account ?? "",
    ].filter(Boolean);
    return `  - ${x.id}（${x.bin}）：${bits.join(" · ")}`;
  });
  const ready = list.filter((x) => x.ready).map((x) => x.id);
  return [
    `- 工业级编码引擎矩阵（cli.agent / subagent.parallel）：默认内置官方开源 \`opencode-ai\` + \`@opencode-ai/sdk\` 主力编码引擎（原生支持任意已配置 Base URL + API Key 模型、LSP 诊断与 Tree-sitter 精准补丁，开箱即用），并同时集成 \`@openai/codex-sdk\`、\`@anthropic-ai/claude-agent-sdk\` 及 ${list.length} 款本机 CLI（已装 ${installed.length} 款，其余 ${notInstalledCount} 款未安装）。多文件开发、重构、新工程搭建与编译修复优先直接调用 cli.agent 或 subagent.spawn(mode:"cli_worker")（参数 cli 留空即走默认官方 OpenCode SDK 引擎），无需手工逐行 fs.edit 硬啃。`,
    ...lines,
    ready.length
      ? `  可用引擎：默认内置 \`opencode-sdk\` + 本机已登录 CLI（${ready.join(" / ")}）。参数 cli 建议省略（默认优先驱动官方 OpenCode SDK，遇限流自动跨 SDK / 跨 CLI 容灾切换）。`
      : `  可用引擎：默认内置官方 \`opencode-sdk\`（自动继承当前已配置模型的 Base URL + API Key，无需额外安装外部 CLI；参数 cli 省略即可直接派工）。`,
  ].join("\n");
}

export function cliAgentToolDescription(items?: CodingAgentStatus[]): string {
  const list = items ?? codingAgentsSnapshot();
  const ready = list.filter((x) => x.ready).map((x) => x.id);
  const names = ["opencode-sdk", "codex-sdk", "claude-sdk", ...(ready.length
    ? ready
    : listCodingAgentBackends()
        .filter((b) => b.agent)
        .map((b) => b.id))].join("|");
  return `工业级编码主力：默认驱动内置官方开源 opencode-ai + @opencode-ai/sdk（原生兼容任意自定义 Base URL + API Key 模型，自带 LSP 诊断与多级模糊编辑），并支持 @openai/codex-sdk、@anthropic-ai/claude-agent-sdk 与本机成熟 Coding CLI（Codex/Claude/Cursor/Agy 等）跨引擎自动容灾，闭环完成多文件开发、重构、脚手架搭建与编译测试自愈（自动附加真实 Git Diff 改动核验）。仅单处轻量配置/文案微调才用手工 fs.edit / fs.write；多模块并行改同一仓库请用 subagent.parallel(mode:"cli_worker", isolateWorktree:true)（无冲突自动合并回主分支）。参数: task, cwd?（或 PROJECT_ROOT / bot.agentCwd）, cli?（${names}；省略则默认走官方 opencode-sdk 并按设置自动容灾）, timeoutMin?。首次访问目录需用户确认；用户拒绝后不要换引擎绕过。`;
}
