/**
 * G10：把写工程外包给本机 Coding CLI（Agent 模式）。
 * 与 adapters/cli.ts 的「聊天 ask」分离——本模块只服务工具 cli.agent。
 * 可用后端见 coding-agents 注册表（探测驱动，不手写死名单）。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { overlayCliEnv } from "./adapters/cli";
import {
  agentBin,
  buildCodingAgentArgs,
  getCodingAgent,
  parseCodingAgentId,
  pickCodingAgent,
  probeCodingAgents,
  type AgentArgOpts,
  type CodingAgentId,
} from "./coding-agents";
import { formatCliProgressTail, parseAgentOutput } from "./coding-thread";

/** @deprecated 使用 CodingAgentId；保留别名以兼容旧测例 */
export type CliName = CodingAgentId;
export type { CodingAgentId };

export interface CliAgentRequest {
  task: string;
  cwd: string;
  cli: CodingAgentId;
  /** 派工 bot 名，写入给 CLI 的提示 */
  botName?: string;
  /** 可选短约束（记忆规则摘录等），限长由调用方裁 */
  constraints?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 运行中进度（stdout/stderr 尾部摘要） */
  onProgress?: (tail: string) => void;
  /** 续我们记下的 CLI 会话。失败且提供了 fallbackPrompt 时只新开一次 */
  resumeId?: string;
  /** Claude 新开时指定的 UUID */
  createSessionId?: string;
  /** 续会话失败时改用的提示（含工作线） */
  fallbackPrompt?: string;
  /** 已拼好的提示。不传则按 resumeId 现拼 */
  promptText?: string;
  /** 测试可注入 */
  spawnImpl?: typeof spawn;
  /** 已信任时带上的配置和密钥。只进子进程环境，不写审计。 */
  env?: Record<string, string>;
  home?: string;
  harnessHome?: string;
  /** 并行瞬态分身专属槽位号（同一 bot 在不同隔离 Worktree 目录并发跑多个 CLI Worker 时区分槽位） */
  slotId?: string;
}

export interface CliAgentResult {
  ok: boolean;
  cli: CodingAgentId;
  cwd: string;
  output: string;
  exitCode: number;
  cancelled?: boolean;
  timedOut?: boolean;
  /** 解析到的或我们指定的 CLI 会话号 */
  sessionId?: string;
  /** 这次是续会话失败后新开的 */
  resumedThenFresh?: boolean;
  /** 退出码非 0 且输出像是会话不存在 */
  resumeMissing?: boolean;
  /** 这次结束后进程还在（同目录下次不用重新启动） */
  keptAlive?: boolean;
  /** 这次没有新起进程，任务送进了已经空闲的常驻进程 */
  reused?: boolean;
}

export class CliAgentPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliAgentPathError";
  }
}

/** `~/工程` 展开成家目录下的绝对路径。`~别人` 不展开 */
function expandTilde(text: string, home: string): string {
  if (text === "~") return home;
  if (text.startsWith("~/")) return join(home, text.slice(2));
  return text;
}

function isAllowedHarnessWorktreeSubdir(targetPath: string, harnessRoot: string): boolean {
  const wtPrefix = join(harnessRoot, "worktrees") + sep;
  return targetPath.startsWith(wtPrefix) && targetPath.length > wtPrefix.length;
}

/** 解析并校验工程根：拒绝 /、家目录本身、Harness 数据目录（但允许由系统创建的 worktrees/<子工作树> 隔离工程目录） */
export function resolveAgentCwd(raw: string, opts?: { home?: string; harnessHome?: string; autoCreate?: boolean }): string {
  const home = opts?.home ?? homedir();
  const text = expandTilde(raw.trim(), home);
  if (!text) throw new CliAgentPathError("需要工程目录 cwd（或先 env.set PROJECT_ROOT）");
  if (!isAbsolute(text)) throw new CliAgentPathError("工程目录必须是绝对路径，不要用相对路径");
  const abs = resolve(text);
  const homeReal = safeReal(home);
  if (abs === "/" || abs === "/Volumes" || abs === homeReal) {
    throw new CliAgentPathError("不能对系统根目录或用户家目录整棵树派工，请指定具体工程目录");
  }
  const harness = opts?.harnessHome?.trim();
  if (harness) {
    const h = safeReal(harness);
    if (h && (abs === h || abs.startsWith(h + sep)) && !isAllowedHarnessWorktreeSubdir(abs, h)) {
      throw new CliAgentPathError("不能对 Harness 数据目录派工（含密钥与配置）");
    }
  }
  if (!existsSync(abs)) {
    const parent = dirname(abs);
    const parentIsVolumeMount = parent === "/" || parent === "/Volumes";
    if (opts?.autoCreate !== false && !parentIsVolumeMount && existsSync(parent)) {
      try {
        mkdirSync(abs, { recursive: true });
      } catch {
        throw new CliAgentPathError(`目录不存在且自动初始化失败：${abs}`);
      }
    } else {
      throw new CliAgentPathError(`目录不存在：${abs}`);
    }
  }
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new CliAgentPathError(`无法解析路径：${abs}`);
  }
  if (!statSync(real).isDirectory()) throw new CliAgentPathError(`不是目录：${real}`);
  if (real === "/" || real === "/Volumes" || real === homeReal) {
    throw new CliAgentPathError("不能对系统根目录或用户家目录整棵树派工，请指定具体工程目录");
  }
  if (harness) {
    const h = safeReal(harness);
    if (h && (real === h || real.startsWith(h + sep)) && !isAllowedHarnessWorktreeSubdir(real, h)) {
      throw new CliAgentPathError("不能对 Harness 数据目录派工（含密钥与配置）");
    }
  }
  return real;
}

function safeReal(p: string): string {
  try {
    return existsSync(p) ? realpathSync(p) : resolve(p);
  } catch {
    return resolve(p);
  }
}

export function buildAgentPrompt(req: Pick<CliAgentRequest, "task" | "cwd" | "botName" | "constraints"> & { brief?: string; resume?: boolean }): string {
  const task = req.task.trim();
  if (req.resume) {
    const parts = [`【任务】${task}`];
    if (req.constraints?.trim()) parts.push(`【约束】${req.constraints.trim().slice(0, 800)}`);
    parts.push("【交付】沿用本会话已有上下文，只完成这次任务。用简洁中文说明改了哪些文件、怎么验证。");
    return parts.join("\n");
  }
  const who = req.botName?.trim() || "Harness bot";
  const parts = [
    `【角色】你是用户本机工程上的 coding agent，由 Harness bot「${who}」派来完成任务。`,
    `【工程】工作目录（cwd）= ${req.cwd}`,
  ];
  if (req.brief?.trim()) parts.push(`【进行中】\n${req.brief.trim().slice(0, 4096)}`);
  parts.push(`【任务】${task}`);
  if (req.constraints?.trim()) parts.push(`【约束】${req.constraints.trim().slice(0, 2000)}`);
  parts.push(
    "【垂直交付标准】必须一次输出高完成度的垂直可用切片（真实业务逻辑、真实持久化/数据流、完整空态/异常态/交互细节与真实资源，严禁交仅能编译的空壳骨架或伪 Mock 糊弄）；退出前必须自己跑通编译与测试命令并附真实输出。",
    "【交付】改完后用简洁中文说明改了哪些文件、跑了什么验证及真实结果；不要索要 Harness 内部工具或向用户要 API Key。",
    "【执行】本派工会话已关闭 Bash 沙箱限制；需要读写工程外路径、起本机面板时直接做，不要空转「沙箱跑不通再换路」的说辞。",
  );
  return parts.join("\n");
}

/** Agent 模式参数（注册表驱动） */
export function agentCliArgs(cli: CodingAgentId, prompt: string, cwd: string, opts?: AgentArgOpts): string[] {
  return buildCodingAgentArgs(cli, prompt, cwd, opts);
}

export async function pickInstalledCli(preferred?: CodingAgentId | null): Promise<CodingAgentId | null> {
  return pickCodingAgent(preferred);
}

const busySlots = new Set<string>();
const busyCwds = new Set<string>();

export function isCliAgentBusy(botId: string, slotId?: string): boolean {
  const slotKey = slotId ? `${botId}::${slotId}` : botId;
  return busySlots.has(slotKey);
}

/** 该工程目录当前是否已有任意 Coding CLI 正在施工（供多 Bot 自动升级 Worktree 隔离使用） */
export function isCliAgentCwdBusy(cwd: string): boolean {
  const target = safeReal(cwd);
  return busyCwds.has(target) || busyCwds.has(resolve(cwd));
}

/** 该 Bot 是否有任意无头 Coding CLI 进程（含并行 Subagent Worktree 槽位）正在执行（供委派心跳防误杀使用） */
export function hasActiveCliAgentForBot(botId: string): boolean {
  if (busySlots.has(botId)) return true;
  const prefix = `${botId}::`;
  for (const k of busySlots) {
    if (k.startsWith(prefix)) return true;
  }
  return false;
}

export async function runCliAgent(botId: string, req: CliAgentRequest): Promise<CliAgentResult> {
  const slotKey = req.slotId ? `${botId}::${req.slotId}` : botId;
  if (busySlots.has(slotKey)) {
    return {
      ok: false,
      cli: req.cli,
      cwd: req.cwd,
      output: "❌ 该 bot 已有一个 cli.agent 在跑，等它结束再派（如需并发请使用 subagent.parallel 开启独立 Worktree 隔离槽位）",
      exitCode: -1,
    };
  }
  const cwd = resolveAgentCwd(req.cwd, { home: req.home, harnessHome: req.harnessHome });
  if (busyCwds.has(cwd)) {
    return {
      ok: false,
      cli: req.cli,
      cwd,
      output: `❌ 工程目录 ${cwd} 已有一个 Coding CLI 正在施工，禁止同目录双写冲突（请启用 isolateWorktree 或等待前序完成）`,
      exitCode: -1,
    };
  }
  const bin = agentBin(req.cli);
  if (!bin || !getCodingAgent(req.cli)?.agent) {
    return {
      ok: false,
      cli: req.cli,
      cwd,
      output: `❌ 未知或不支持派工的 Coding Agent：${req.cli}。以设置 → 模型里的实时探测为准。`,
      exitCode: -1,
    };
  }
  // 测试注入 spawnImpl 时跳过本机探测
  if (!req.spawnImpl) {
    const items = await probeCodingAgents();
    const cap = items.find((x) => x.id === req.cli);
    if (!cap?.ready) {
      return {
        ok: false,
        cli: req.cli,
        cwd,
        output: `❌ ${req.cli} 未就绪（未安装、未登录或不支持派工，bin: ${bin}）。到设置 → 模型刷新探测，或省略 cli 让系统自动选已就绪项。`,
        exitCode: -1,
      };
    }
  }
  const prompt = req.promptText ?? buildAgentPrompt({ ...req, cwd, resume: !!req.resumeId });
  const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 20 * 60_000, 60_000), 60 * 60_000);
  const spawnFn = req.spawnImpl ?? spawn;
  const useProcessGroup = !req.spawnImpl;

  busySlots.add(slotKey);
  busyCwds.add(cwd);
  try {
    const first = await spawnAgent({
      cli: req.cli,
      bin,
      cwd,
      args: agentCliArgs(req.cli, prompt, cwd, { resumeId: req.resumeId, createSessionId: req.createSessionId }),
      timeoutMs,
      signal: req.signal,
      spawnFn,
      onProgress: req.onProgress,
      useProcessGroup,
      resumeId: req.resumeId,
      createSessionId: req.createSessionId,
      extraEnv: req.env,
    });
    if (first.resumeMissing && req.resumeId && req.fallbackPrompt && !req.signal?.aborted) {
      const freshId = req.cli === "claude" ? randomUUID() : undefined;
      const second = await spawnAgent({
        cli: req.cli,
        bin,
        cwd,
        args: agentCliArgs(req.cli, req.fallbackPrompt, cwd, { createSessionId: freshId }),
        timeoutMs,
        signal: req.signal,
        spawnFn,
        onProgress: req.onProgress,
        useProcessGroup,
        createSessionId: freshId,
        extraEnv: req.env,
      });
      return { ...second, resumedThenFresh: true, output: `（上次 CLI 会话续不上，已新开并带上工作线）\n${second.output}` };
    }
    return first;
  } finally {
    busySlots.delete(slotKey);
    busyCwds.delete(cwd);
  }
}

/** 测试用：清 busy 锁 */
export function resetCliAgentBusyForTests() {
  busySlots.clear();
  busyCwds.clear();
}

function spawnAgent(opts: {
  cli: CodingAgentId;
  bin: string;
  cwd: string;
  args: string[];
  timeoutMs: number;
  signal?: AbortSignal;
  spawnFn: typeof spawn;
  onProgress?: (tail: string) => void;
  useProcessGroup?: boolean;
  resumeId?: string;
  createSessionId?: string;
  extraEnv?: Record<string, string>;
}): Promise<CliAgentResult> {
  const { cli, bin, cwd, args, timeoutMs, signal, spawnFn, onProgress, useProcessGroup, resumeId, createSessionId, extraEnv } = opts;
  return new Promise((resolvePromise) => {
    let proc: ChildProcess;
    try {
      const env = overlayCliEnv(extraEnv);
      const safeArgs = args.map((a) => (a.includes("\0") ? a.replace(/\0/g, "") : a));
      proc = spawnFn(bin, safeArgs, {
        stdio: ["ignore", "pipe", "pipe"],
        env,
        cwd,
        // 独立进程组：停止/超时时整组杀掉（含 CLI 拉起的子 agent）
        detached: !!useProcessGroup,
      });
    } catch (e) {
      resolvePromise({
        ok: false,
        cli,
        cwd,
        output: `❌ 启动 ${cli} 失败：${e instanceof Error ? e.message : String(e)}`,
        exitCode: -1,
      });
      return;
    }

    let out = "";
    let err = "";
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let lastProgressAt = 0;

    const pushProgress = () => {
      if (!onProgress) return;
      const now = Date.now();
      if (now - lastProgressAt < 900) return;
      lastProgressAt = now;
      const human = formatCliProgressTail(out || err);
      if (human) onProgress(human);
    };

    const finish = (exitCode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const raw = (out.trim() || err.trim()).slice(-12_000);
      const parsed = parseAgentOutput(raw, exitCode);
      const sessionId = parsed.sessionId || (!resumeId ? createSessionId : resumeId);
      const body = (parsed.text || raw).slice(-12_000);
      const ok = exitCode === 0 && !timedOut && !cancelled;
      let output = body || (cancelled ? "（已取消）" : timedOut ? "（超时，无输出）" : `（无输出，退出码 ${exitCode}）`);
      if (cancelled) output = `⏹ 已停止 ${cli} 派工。\n${output}`;
      else if (timedOut) output = `⏱ ${cli} 派工超时（${Math.round(timeoutMs / 60000)} 分钟）。\n${output}`;
      else if (!ok) output = `❌ ${cli} 退出码 ${exitCode}\n${output}`;
      else output = `✅ ${cli} 已在 ${cwd} 完成派工。\n${output}`;
      resolvePromise({ ok, cli, cwd, output, exitCode, cancelled, timedOut, sessionId, resumeMissing: parsed.resumeMissing });
    };

    const onAbort = () => {
      cancelled = true;
      killAgentTree(proc, !!useProcessGroup);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      finish(-1);
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killAgentTree(proc, !!useProcessGroup);
    }, timeoutMs);

    proc.stdout?.on("data", (d) => {
      out += d.toString();
      if (out.length > 400_000) out = out.slice(-200_000);
      pushProgress();
    });
    proc.stderr?.on("data", (d) => {
      err += d.toString();
      if (err.length > 200_000) err = err.slice(-100_000);
      pushProgress();
    });
    proc.on("error", (e) => {
      err += e.message;
      finish(-1);
    });
    proc.on("close", (code) => finish(code ?? -1));
  });
}

/** 与 bash.run 对齐：优先杀进程组，再回落单进程 */
function killAgentTree(proc: ChildProcess, processGroup: boolean) {
  const pid = proc.pid;
  if (processGroup && pid) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      /* ignore */
    }
    setTimeout(() => {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        /* ignore */
      }
    }, 1500);
    return;
  }
  try {
    proc.kill("SIGTERM");
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    try {
      if (!proc.killed) proc.kill("SIGKILL");
    } catch {
      /* ignore */
    }
  }, 1500);
}

/** 解析 cwd：显式 → PROJECT_ROOT 环境可见值 → bot 绑定 */
export function resolveCwdInput(args: Record<string, unknown>, fallbacks: { projectRoot?: string; agentCwd?: string }): string {
  const fromArgs = typeof args.cwd === "string" ? args.cwd.trim() : "";
  if (fromArgs) return fromArgs;
  if (fallbacks.projectRoot?.trim()) return fallbacks.projectRoot.trim();
  if (fallbacks.agentCwd?.trim()) return fallbacks.agentCwd.trim();
  return "";
}

export function parseCliName(raw: unknown): CodingAgentId | undefined {
  return parseCodingAgentId(raw);
}
