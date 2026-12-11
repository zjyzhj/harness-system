import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { homedir } from "node:os";
import { join } from "node:path";
import { contentText, type ChatMessage, type Provider } from "../types";
import { CLI_BINS, resolveCliBin, type BuiltinCliId } from "../cli-bins";

/** cursor-agent 工作目录：空沙箱，避免扫启动目录（harness 仓库）拖慢冷启动 */
function cliWorkspaceDir(): string {
  const dir = join(tmpdir(), "harness-cli-cwd");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export type CliName = BuiltinCliId | (string & {});

const CLI_BIN: Record<string, string> = { ...CLI_BINS };
const STREAM_CAPABLE_CLIS = new Set<string>(["claude", "cursor", "agy", "gemini", "qwen", "amp"]);

export interface CliCapability {
  installed: boolean;
  version?: string;
  chat: boolean;
  /** 当前 CLI 登录账号（cursor-agent status 等）；软件本身不存登录态 */
  account?: string;
}

export async function detectCli(name: CliName): Promise<CliCapability> {
  // 探测路径要快：详情栏会调；默认 60s 会把「正在打开…」卡死
  const bin = CLI_BIN[name] ?? name;
  const v = await runQuiet(resolveCliBin(bin), ["--version"], { timeoutMs: 4_000 });
  if (v.code === 0 && (v.stdout.trim() || v.stderr.trim())) {
    const verLine = (v.stdout.trim() || v.stderr.trim()).split("\n")[0];
    const account = await cliAccount(name);
    return { installed: true, version: verLine, chat: true, account };
  }
  return { installed: false, chat: false };
}

/** cursor-agent login 写入的 CLI 身份；与 IDE 钥匙串里的 cursor-access-token 不是同一套 */
function readCursorCliAuthEmail(): string | undefined {
  try {
    const path = join(process.env.HOME ?? homedir(), ".cursor", "cli-config.json");
    const d = JSON.parse(readFileSync(path, "utf8")) as { authInfo?: { email?: string } | null };
    const email = d.authInfo?.email?.trim();
    return email || undefined;
  } catch {
    return undefined;
  }
}

/** 读本机 CLI 登录身份（每次现查；Electron 不缓存） */
async function cliAccount(name: CliName): Promise<string | undefined> {
  if (name !== "cursor") return undefined;
  const r = await runQuiet(resolveCliBin(CLI_BIN.cursor!), ["status"], { timeoutMs: 3_500 });
  const text = `${r.stdout}\n${r.stderr}`.trim();
  if (/not logged in|未登录/i.test(text)) return "未登录";
  const m = text.match(/Logged in as\s+(\S+)/i) || text.match(/登录(?:为|成)\s*(\S+)/);
  const statusEmail = m?.[1]?.replace(/[。.]$/, "");
  const cliEmail = readCursorCliAuthEmail();
  if (cliEmail) return cliEmail;
  if (statusEmail) return `${statusEmail}（IDE 钥匙串，非 CLI login）`;
  return undefined;
}

/**
 * CLI 适配器：spawn 子进程调用。
 * 不同 CLI 参数差异封装在 cliArgs 中；失败抛出可读错误，由上层降级到 API。
 * 模型只取 provider.model：留空即沿用 CLI 本地配置（~/.codex/config.toml、claude/cursor 登录态等），
 * 不使用 bot.model，避免把 API 类模型名错误地塞给 CLI。
 */
export async function completeCli(
  p: Provider,
  user: string,
  system?: string,
  history?: ChatMessage[],
  onDelta?: (text: string) => void,
  signal?: AbortSignal,
  onThinking?: (text: string) => void,
): Promise<string> {
  const cli = p.cliName ?? "claude";
  const prompt = buildPrompt(cli, user, system, history);
  const RETRY_DELAYS_MS = [1200, 2800];

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    let emittedTextChars = 0;
    const trackedDelta = onDelta
      ? (chunk: string) => {
          if (chunk) emittedTextChars += chunk.length;
          onDelta(chunk);
        }
      : undefined;

    try {
      if (trackedDelta && STREAM_CAPABLE_CLIS.has(cli)) {
        return await streamCli(cli, p, prompt, system, trackedDelta, signal, onThinking);
      }
      return await runOnceCli(cli, p, prompt, system, trackedDelta, signal);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const canRetry =
        attempt < RETRY_DELAYS_MS.length &&
        !signal?.aborted &&
        emittedTextChars === 0 &&
        isTransientCliFailure(msg);
      if (!canRetry) throw err;
      await sleepAbortable(RETRY_DELAYS_MS[attempt]!, signal);
      if (signal?.aborted) throw err;
    }
  }
  throw new Error(`${cli} CLI 调用失败`);
}

function isTransientCliFailure(msg: string): boolean {
  if (/未安装|not found|ENOENT|not logged in|未登录|Invalid API|invalid_api_key|unknown model|不存在的模型|usage limit|Spend Limit|月度额度/i.test(msg)) {
    return false;
  }
  return /返回为空|只写了开头就去调工具|429|500|502|503|504|529|rate.?limit|overloaded|timeout|timed out|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|network|temporarily unavailable|连接中断/i.test(
    msg,
  );
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function runOnceCli(
  cli: CliName,
  p: Provider,
  prompt: string,
  system: string | undefined,
  onDelta: ((text: string) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<string> {
  const outDir = cli === "codex" ? mkdtempSync(join(tmpdir(), "harness-codex-")) : undefined;
  const outFile = outDir ? join(outDir, "last.txt") : undefined;
  try {
    const args = cliArgs(cli, prompt, system, p.model, outFile);
    const env = mergeCliEnv(cli, p);
    const { agentBin } = await import("../coding-agents");
    const cmd = agentBin(cli) ?? resolveCliBin(CLI_BIN[cli] ?? cli);
    const r = await runQuiet(cmd, args, { timeoutMs: 420_000, env, signal });
    if (signal?.aborted) {
      throw new Error(`${cli} CLI 调用已超时或取消`);
    }
    if (r.code !== 0) {
      throw new Error(formatCliError(cli, r.code, r.stderr.trim().slice(0, 400) || r.stdout.trim().slice(0, 400)));
    }
    const text = extractOutput(r.stdout, outFile);
    if (!text) {
      const errDetail = r.stderr.trim().slice(0, 360);
      throw new Error(errDetail ? formatCliError(cli, 0, errDetail) : `${cli} CLI 返回为空`);
    }
    if (onDelta) onDelta(text);
    return text;
  } finally {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  }
}

/**
 * claude / cursor-agent / agy / gemini / qwen / amp 流式：stream-json 逐行解析文本增量。
 */
export function streamCliArgs(cli: string, prompt: string, system?: string, model?: string): string[] {
  if (cli === "agy") {
    return [
      "--output-format", "stream-json",
      "--disable-slash-commands",
      ...(model ? ["--model", model] : []),
      "-p", prompt,
    ];
  }
  if (cli === "gemini" || cli === "qwen") {
    return [
      "--output-format", "stream-json",
      ...(model ? ["-m", model] : []),
      "-p", prompt,
    ];
  }
  if (cli === "amp") {
    return [
      "-x", prompt,
      "--stream-json",
    ];
  }
  if (cli === "cursor") {
    // 聊天用 ask：只写完整回复。agent 模式会写一句计划就去调自己的 Shell，
    // 正文停在半句，Harness 还把它当成写完了。改仓库仍走 cli.agent。
    return [
      "-p", "--output-format", "stream-json", "--stream-partial-output",
      "--mode", "ask",
      "--trust", "--sandbox", "enabled", "--workspace", cliWorkspaceDir(),
      ...(model ? ["--model", model] : []),
      prompt,
    ];
  }
  return [
    "-p", prompt,
    "--output-format", "stream-json", "--include-partial-messages", "--verbose",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
    "--tools", "", "--disable-slash-commands", "--no-session-persistence",
    ...(system ? ["--system-prompt", system] : []),
    ...(model ? ["--model", model] : []),
  ];
}

/** 解析一行 stream-json，返回新增文本（cursor 最后会重发一次完整消息，需跳过）与最终结果 */
export function parseStreamLine(cli: string, line: string, acc: string): { delta?: string; result?: string; error?: string; thinking?: string; toolUse?: boolean } {
  let e: any;
  try { e = JSON.parse(line); } catch { return {}; }
  if (cli === "agy") {
    if (e.event === "error") {
      return { error: String(e.error || e.message || "agy CLI 返回错误") };
    }
    if (e.event === "result") {
      const r = e.result ?? {};
      const status = String(r.status || "").toUpperCase();
      if (status && status !== "SUCCESS" && status !== "OK") {
        return { error: String(r.error || r.message || r.response || `agy 状态: ${r.status}`) };
      }
      const resText =
        typeof r.response === "string"
          ? r.response
          : typeof r.text === "string"
            ? r.text
            : typeof r.output === "string"
              ? r.output
              : undefined;
      return { result: resText };
    }
    if (e.event === "step_update" && e.step_update) {
      const su = e.step_update;
      const thinkDelta = su.thinking_delta ?? su.thought_delta;
      if (typeof thinkDelta === "string" && thinkDelta) return { thinking: thinkDelta };
      const textDelta = su.text_delta ?? su.response_delta ?? su.content_delta;
      if (typeof textDelta === "string" && textDelta) return { delta: textDelta };
      if (su.step_type && !["user_input", "agent_response", "thinking", "thought"].includes(String(su.step_type))) {
        return { toolUse: true };
      }
      return {};
    }
    if (e.event) return {};
  }
  if (cli === "gemini" || cli === "qwen") {
    if (e.type === "error") return { error: String(e.message || e.error || `${cli} CLI 返回错误`) };
    if (e.type === "message" && e.role === "assistant" && typeof e.content === "string" && e.content) {
      if (e.delta) return { delta: e.content };
      if (acc && e.content.startsWith(acc)) return { delta: e.content.slice(acc.length) };
      return { delta: e.content };
    }
    if (e.type === "result") {
      if (e.status === "error" || e.is_error) return { error: String(e.error || e.response || `${cli} CLI 返回错误`) };
      return { result: typeof e.response === "string" ? e.response : typeof e.result === "string" ? e.result : undefined };
    }
    return {};
  }
  if (e.type === "result") {
    if (e.is_error) return { error: String(e.result || e.error || "CLI 返回错误") };
    return { result: typeof e.result === "string" ? e.result : undefined };
  }
  if (cli === "claude") {
    const d = e.type === "stream_event" ? e.event : null;
    if (d?.type === "content_block_delta" && d.delta?.type === "text_delta" && d.delta.text) return { delta: d.delta.text };
    return {};
  }
  if (e.type === "assistant") {
    const parts = e.message?.content ?? [];
    const toolUse = parts.some((c: any) => c?.type === "tool_use");
    const text = parts.filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("");
    if (!text) return toolUse ? { toolUse: true } : {};
    if (acc && text === acc) return toolUse ? { toolUse: true } : {};
    if (acc && text.startsWith(acc)) return { delta: text.slice(acc.length), ...(toolUse ? { toolUse: true } : {}) };
    if (acc && acc.startsWith(text) && text.length < acc.length) return toolUse ? { toolUse: true } : {};
    return { delta: text, ...(toolUse ? { toolUse: true } : {}) };
  }
  if (e.type === "thinking" && e.subtype === "delta" && typeof e.text === "string" && e.text) {
    return { thinking: e.text };
  }
  return {};
}

async function streamCli(
  cli: string,
  p: Provider,
  prompt: string,
  system: string | undefined,
  onDelta: (t: string) => void,
  signal?: AbortSignal,
  onThinking?: (t: string) => void,
): Promise<string> {
  const args = streamCliArgs(cli, prompt, system, p.model);
  const env = mergeCliEnv(cli, p);
  const { agentBin } = await import("../coding-agents");
  const cmd = agentBin(cli) ?? resolveCliBin(CLI_BIN[cli] ?? cli);
  return new Promise((resolve, reject) => {
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(cmd, args, {
        stdio: ["ignore", "pipe", "pipe"],
        env,
        cwd: cli === "cursor" || cli === "agy" ? cliWorkspaceDir() : undefined,
      });
    } catch (e) {
      reject(new Error(`${cli} CLI 启动失败: ${e}`));
      return;
    }
    let buf = "", acc = "", err = "", result: string | undefined, failure: string | undefined;
    const plainFallback: string[] = [];
    let sawResult = false, sawTool = false, sawThinking = false, timedOut = false, timeoutKind: "idle" | "max" = "idle";
    // 双时钟心跳超时：深度推理模型放宽至连续 300s 无任何输出才判定卡死；有流式输出自动续期，最高 45 分钟总上限
    const STREAM_IDLE_MS = 300_000;
    const STREAM_MAX_MS = 45 * 60_000;
    let idleTo: ReturnType<typeof setTimeout> | null = null;
    const killHard = () => {
      try { proc.kill("SIGTERM"); } catch { /* ignore */ }
      setTimeout(() => {
        try { if (!proc.killed) proc.kill("SIGKILL"); } catch { /* ignore */ }
      }, 900);
    };
    const clearAllTimers = () => {
      if (idleTo) { clearTimeout(idleTo); idleTo = null; }
      clearTimeout(maxTo);
    };
    const bumpIdle = () => {
      if (idleTo) clearTimeout(idleTo);
      idleTo = setTimeout(() => {
        timedOut = true;
        timeoutKind = "idle";
        killHard();
      }, STREAM_IDLE_MS);
    };
    const maxTo = setTimeout(() => {
      timedOut = true;
      timeoutKind = "max";
      killHard();
    }, STREAM_MAX_MS);
    bumpIdle();
    signal?.addEventListener("abort", () => { clearAllTimers(); killHard(); }, { once: true });
    const handle = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!trimmed.startsWith("{")) {
        if (plainFallback.length < 40) plainFallback.push(trimmed);
        return;
      }
      const r = parseStreamLine(cli, trimmed, acc);
      if (r.thinking) { sawThinking = true; onThinking?.(r.thinking); }
      if (r.toolUse) sawTool = true;
      if (r.delta) { acc += r.delta; onDelta(r.delta); }
      if (r.result !== undefined) { result = r.result; sawResult = true; }
      if (r.error) failure = r.error;
    };
    proc.stdout!.on("data", (d) => {
      bumpIdle();
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    proc.stderr!.on("data", (d) => {
      bumpIdle();
      err += d.toString();
      if (err.length > 64_000) err = err.slice(-32_000);
    });
    proc.on("error", (e) => { clearAllTimers(); reject(new Error(`${cli} CLI 启动失败: ${e.message}`)); });
    proc.on("close", (code) => {
      clearAllTimers();
      handle(buf);
      const final = (result || acc || "").trim();
      const streamed = acc.trim();
      const plainDiag = plainFallback.join("\n").trim();
      if (signal?.aborted) {
        resolve(final);
        return;
      }
      // 超时或只写了开头就去调内置工具：半段绝不能当成完整回复
      if (timedOut || (!sawResult && sawTool)) {
        reject(new Error(timedOut
          ? timeoutKind === "max"
            ? `${cli} 单轮运行已达 45 分钟上限，已安全中止。`
            : `${cli} 连续 5 分钟无新输出（疑似卡死或连接中断），半段不会当成完整回复。`
          : `${cli} 只写了开头就去调工具，正文没有写完。`));
        return;
      }
      // 显式报错或非 0 退出码：即使已流式吐了半句也必须抛错，防止残缺半句被误当成功回复落盘
      if (failure) {
        return reject(new Error(formatCliError(cli, code ?? undefined, failure.slice(0, 400))));
      }
      if (code !== 0 && code !== null) {
        const detail = (err.trim() || plainDiag || final).slice(0, 400) || `退出码 ${code}`;
        return reject(new Error(formatCliError(cli, code, detail)));
      }
      if (!final) {
        const diag = (err.trim() || plainDiag).slice(0, 360);
        if (diag) return reject(new Error(formatCliError(cli, code ?? 0, diag)));
        return reject(new Error(`${cli} CLI 返回为空${sawThinking ? "（仅输出思考过程，未生成正文）" : ""}`));
      }
      if (result && result.trim() && result.trim() !== streamed) {
        if (!streamed) onDelta(result.trim());
        else if (result.trim().startsWith(streamed)) onDelta(result.trim().slice(streamed.length));
      }
      resolve((result && result.trim()) ? result.trim() : final);
    });
  });
}

/** 对话用 cursor / agy：纠正 CLI 默认 Agent 人设，禁止在空临时目录里调内置 Shell/文件工具，强制作为纯对话脑输出正文或 Harness 工具块 */
const CURSOR_CHAT_PREAMBLE =
  "你是 Harness Bot 的对话脑。这一轮必须把完整回复写在正文里，不要只写一句计划、下一步或「先去核对」就结束。" +
  "本软件没有 Cursor IDE 的 Ask/Agent 切换，不要提、不要让用户去切。" +
  "需要看目录、开终端、改用户工程时，按系统设定输出 Harness 工具块（fs.list / term.* / cli.agent 等）；空沙箱里的文件操作对用户工程无效。" +
  "cli.agent 会另起可写的 Coding CLI，那才是改仓库的正路。";

const AGY_CHAT_PREAMBLE =
  "你当前作为 Harness Bot 的推理对话脑运行在空临时目录中，严禁调用你自带的内置文件/终端工具（空目录操作无效且会导致空响应）。" +
  "一切读写工程、执行命令、派工协作均须在正文中按【系统设定】直接输出 Harness 工具块或完整中文结论；绝不要返回空白正文。";

/** CLI 是单轮调用：把最近历史折叠进 prompt；claude 有独立 system 参数，其余 CLI 把 system 也拼进去（并保护 macOS ARG_MAX 上限） */
function buildPrompt(cli: CliName, user: string, system?: string, history?: ChatMessage[]): string {
  const parts: string[] = [];
  const sys = system && cli === "cursor" && system.length > 14_000
    ? `${system.slice(0, 6500)}\n…（中间快照已压缩以加快 CLI 响应）\n${system.slice(-6500)}`
    : system && system.length > 60_000
      ? `${system.slice(0, 28_000)}\n…（系统上下文中间段已裁剪以防超出命令行参数上限）\n${system.slice(-28_000)}`
      : system;
  if (cli === "cursor") parts.push(`[Harness]\n${CURSOR_CHAT_PREAMBLE}`);
  else if (cli === "agy") parts.push(`[Harness]\n${AGY_CHAT_PREAMBLE}`);
  if (sys && cli !== "claude") parts.push(`[系统设定]\n${sys}`);
  const histN = cli === "cursor" ? 12 : 16;
  const rawHist = (history ?? []).slice(-histN);
  // 保护 CLI argv 总字节不超过安全预算（~140k 字符），优先完整保留最近几轮
  let histBudget = 90_000;
  const keptHist: string[] = [];
  for (let i = rawHist.length - 1; i >= 0; i--) {
    const m = rawHist[i]!;
    let body = contentText(m.content);
    if (body.length > 16_000) {
      body = `${body.slice(0, 6000)}\n…（历史长消息中间段已折叠）…\n${body.slice(-8000)}`;
    }
    const line = `${m.role === "assistant" ? "助手" : "用户"}: ${body}`;
    if (histBudget - line.length < 0 && keptHist.length >= 2) break;
    histBudget -= line.length;
    keptHist.unshift(line);
  }
  if (keptHist.length) parts.push(`[对话历史]\n${keptHist.join("\n")}`);
  const safeUser = user.length > 60_000 ? `${user.slice(0, 28_000)}\n…\n${user.slice(-28_000)}` : user;
  if (!parts.length) return safeUser;
  parts.push(`[用户最新消息]\n${safeUser}`);
  return parts.join("\n\n");
}

/** 额度耗尽等：提示本机登录态与换号方式（软件不缓存 Cursor 账号） */
export function formatCliError(cli: string, code: number | undefined, detail: string): string {
  const head = code == null ? `${cli} CLI 调用失败` : `${cli} CLI 调用失败(${code})`;
  const tip = /usage limit|ActionRequiredError|Spend Limit|月度|额度/i.test(detail)
    ? "\n本软件不存 Cursor 登录，每次现调本机 cursor-agent。IDE 换号 ≠ CLI 换号：终端执行 `cursor-agent logout` → `cursor-agent login`，再用 `cursor-agent status` 确认邮箱；或把 bot 模型切到 API（如 DeepSeek）。"
    : "";
  return `${head}: ${detail}${tip}`;
}

/**
 * 从 Cursor Agent / IDE 继承来的变量会劫持本机 CLI 登录（尤其 CURSOR_API_KEY），
 * 导致 logout/换号无效、一直打到 Agent 会话那个 Ultra 账号。spawn 前必须剥掉。
 */
const STRIP_CLI_ENV = [
  "CURSOR_API_KEY",
  "CURSOR_API_ENDPOINT",
  "CURSOR_AGENT",
  "CURSOR_AGENT_STORE_FILES_DIR",
  "CURSOR_AGENT_STORE_SHARED_PATHS",
  "CURSOR_CONVERSATION_ID",
  "CURSOR_REQUEST_ID",
  "CURSOR_EXTENSION_HOST_ROLE",
  "AGENT_TRANSCRIPTS",
  "CLAUDECODE",
  "CODEX_SANDBOX",
];

/** 派工/聊天 spawn 共用：剥掉会劫持本机 CLI 登录的变量。 */
export function strippedCliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of STRIP_CLI_ENV) delete env[k];
  return env;
}

/** 叠上 bot 的配置 / 已信任密钥。不覆盖 PATH、HOME 和会劫持进程的变量。 */
export function overlayCliEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env = strippedCliEnv();
  if (!extra) return env;
  for (const [k, v] of Object.entries(extra)) {
    if (typeof v !== "string" || !v) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
    if (/^(PATH|HOME|TERM|COLORTERM|SHELL|PWD|TMPDIR|NODE_OPTIONS)$/.test(k)) continue;
    if (k.startsWith("LD_") || k.startsWith("DYLD_") || k.startsWith("PTY_")) continue;
    env[k] = v;
  }
  return env;
}

/** 完整子进程 env：干净 process.env + 可选面板透传（仅聊天 Provider） */
function mergeCliEnv(cli: CliName, p: Provider): NodeJS.ProcessEnv {
  const env = strippedCliEnv();
  const extra = cliEnv(cli, p);
  if (extra) Object.assign(env, extra);
  return env;
}

/**
 * CLI 环境变量：把面板配置的 base url / api key 透传给 CLI 子进程。
 * codex 支持 OPENAI_BASE_URL + OPENAI_API_KEY（覆盖 ~/.codex 里的配置），
 * 这样面板统一管理 url/key，codex 只当「会写代码的工具外壳」。
 */
function cliEnv(cli: CliName, p: Provider): NodeJS.ProcessEnv | undefined {
  if (!p.baseUrl && !p.apiKey) return undefined;
  const env: NodeJS.ProcessEnv = {};
  if (p.baseUrl) {
    env.OPENAI_BASE_URL = p.baseUrl;
    env.CODEX_BASE_URL = p.baseUrl;
    if (cli === "claude") env.ANTHROPIC_BASE_URL = p.baseUrl;
  }
  if (p.apiKey) {
    env.OPENAI_API_KEY = p.apiKey;
    env.CODEX_API_KEY = p.apiKey;
    if (cli === "claude") env.ANTHROPIC_API_KEY = p.apiKey;
    if (cli === "gemini") env.GEMINI_API_KEY = p.apiKey;
    if (cli === "qwen") env.DASHSCOPE_API_KEY = p.apiKey;
    if (cli === "amp") env.AMP_API_KEY = p.apiKey;
    if (cli === "droid") env.FACTORY_API_KEY = p.apiKey;
  }
  return env;
}

export function cliArgs(cli: CliName, prompt: string, system?: string, model?: string, outFile?: string): string[] {
  switch (cli) {
    case "agy":
      return [
        "--output-format", "text",
        "--disable-slash-commands",
        ...(model ? ["--model", model] : []),
        "-p", prompt,
      ];
    case "codex":
      return ["exec", "--skip-git-repo-check", "--sandbox", "read-only", ...(model ? ["-m", model] : []), ...(outFile ? ["-o", outFile] : []), prompt];
    case "cursor":
      return [
        "-p", "--output-format", "text", "--mode", "ask", "--trust", "--sandbox", "enabled",
        "--workspace", cliWorkspaceDir(),
        ...(model ? ["--model", model] : []),
        prompt,
      ];
    case "gemini":
    case "qwen":
      return [
        "--output-format", "text",
        ...(model ? ["-m", model] : []),
        "-p", prompt,
      ];
    case "opencode":
      return [
        "run",
        ...(model ? ["-m", model] : []),
        prompt,
      ];
    case "aider":
      return [
        "--yes-always",
        "--no-auto-commits",
        "--no-stream",
        "--no-pretty",
        "--chat-mode", "ask",
        ...(model ? ["--model", model] : []),
        "--message", prompt,
      ];
    case "copilot":
      return [
        "-p", prompt,
        ...(model ? ["--model", model] : []),
      ];
    case "amp":
      return ["-x", prompt];
    case "cline":
      return [prompt];
    case "kiro":
      return ["chat", "--no-interactive", prompt];
    case "goose":
      return ["run", "--no-session", "-t", prompt];
    case "auggie":
      return ["--print", "--quiet", prompt];
    case "droid":
      return ["exec", prompt];
    case "claude":
      return ["-p", prompt, ...(system ? ["--system-prompt", system] : []), ...(model ? ["--model", model] : [])];
    default:
      return [prompt];
  }
}

/** codex exec 的 stdout 混有运行日志，优先读 -o 写出的最终消息 */
function extractOutput(stdout: string, outFile?: string): string {
  if (outFile) {
    try {
      const last = readFileSync(outFile, "utf8").trim();
      if (last) return last;
    } catch {}
  }
  return stdout.trim();
}

function runQuiet(
  cmd: string,
  args: string[],
  opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (opts?.signal?.aborted) {
      resolve({ code: -1, stdout: "", stderr: "aborted" });
      return;
    }
    let proc: ReturnType<typeof spawn>;
    try {
      // opts.env 若已是完整 env（mergeCliEnv）直接用；否则在 process.env 上合并并剥掉 Agent 劫持变量
      let env = opts?.env;
      if (!env) {
        env = strippedCliEnv();
      } else if (!("PATH" in env) || !env.PATH) {
        env = { ...strippedCliEnv(), ...env };
        for (const k of STRIP_CLI_ENV) delete env[k];
      }
      const isolatedCwd = cmd === CLI_BIN.cursor || cmd.endsWith(`/${CLI_BIN.cursor}`) || cmd === CLI_BIN.agy || cmd.endsWith(`/${CLI_BIN.agy}`);
      proc = spawn(cmd, args, {
        stdio: ["ignore", "pipe", "pipe"],
        env,
        cwd: isolatedCwd ? cliWorkspaceDir() : undefined,
      });
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: String(e) });
      return;
    }
    let out = "", err = "";
    let settled = false;
    const killHard = () => {
      try { proc.kill("SIGTERM"); } catch { /* ignore */ }
      setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch { /* ignore */ }
      }, 800);
    };
    const finish = (res: { code: number; stdout: string; stderr: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(to);
      opts?.signal?.removeEventListener("abort", onAbort);
      resolve(res);
    };
    const onAbort = () => {
      killHard();
      finish({ code: -1, stdout: out, stderr: err || "aborted" });
    };
    opts?.signal?.addEventListener("abort", onAbort, { once: true });
    const to = setTimeout(() => {
      killHard();
      finish({ code: -1, stdout: out, stderr: err || "timeout" });
    }, opts?.timeoutMs ?? 60_000);
    proc.stdout!.on("data", (d) => (out += d.toString()));
    proc.stderr!.on("data", (d) => (err += d.toString()));
    proc.on("close", (code) => finish({ code: code ?? -1, stdout: out, stderr: err }));
    proc.on("error", (e) => finish({ code: -1, stdout: "", stderr: e.message }));
  });
}
