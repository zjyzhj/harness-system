/**
 * 瞬态上下文隔离分身编排引擎（Ephemeral Subagent Orchestrator）
 *
 * 与「持久化部门 Bot（Organizational Agents）」构成双层协同架构：
 * - 上层部门 Bot：拥有持久岗位职责、长期记忆、审批边界与跨职能审阅制衡（PM / UI / 研发 / 安全审阅）
 * - 下层瞬态 Subagent：即用即毁、零侧栏会话污染、独立干净上下文，解决大项目开发中的两大顽疾：
 *   1. Context Rot（上下文腐化）：Explore / Verify / Oracle 分身在独立沙盒上下文里吞吐数万字原始代码或编译日志，
 *      只向父会话返回高信噪比结构化结论与精确 `文件:行号`。
 *   2. 重型工程并发施工：cli_worker 分身直接驱动本机已就绪的成熟 Coding CLI（Claude Code / Codex / Cursor / Agy 等），
 *      在同仓多任务并行（subagent.parallel）时自动创建独立 Git Worktree 分支并发施工，并附带真实 Git Diff 核验报告。
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import type { Bot, Provider } from "./types";
import type { CompletionResult, WireTurn } from "./adapters/openai-compat";
import { supportsNativeTools } from "./adapters/openai-compat";
import { isStrictReadOnlyBot } from "./bot-permission-profile";
import { createWorktree, isGitRepo, mergeWorktreeBranch, removeWorktree } from "./git-worktree";
import { summarizeRepoChanges } from "./repo-summary";
import type { SmartRouter } from "./smart-router";
import type { ProviderCenter } from "./provider-center";
import type { TurnCtx, ToolOutcome } from "./runtime/types";
import { CALL_TOOL, mapPool, parseToolBlocks, stripToolBlocks } from "./runtime/turn-helpers";

export type SubagentMode = "explore" | "cli_worker" | "verify" | "oracle";

export interface SubagentTaskSpec {
  id?: string;
  title?: string;
  mode: SubagentMode;
  task: string;
  cwd?: string;
  cli?: string;
  /** cli_worker 是否在独立 Git Worktree 分支中隔离施工（同仓并行时自动开启） */
  isolateWorktree?: boolean;
  /** cli_worker 隔离分支完工后是否自动无冲突合入主工程并回收临时目录（默认 true；有冲突时自动保留分支不污染主仓） */
  autoMerge?: boolean;
  /** verify 模式可选自定义验收命令（不传则按工程类型自动推导 typecheck/test/build） */
  command?: string;
}

export type WorktreeMergeStatus = "merged" | "no_changes" | "conflict" | "retained";

export interface SubagentTaskResult {
  id: string;
  title: string;
  mode: SubagentMode;
  ok: boolean;
  engineUsed: string;
  cwd?: string;
  baseRepo?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  mergeStatus?: WorktreeMergeStatus;
  mergeNote?: string;
  durationMs: number;
  summary: string;
  repoChanges?: string;
}

/** 瞬态只读分身（explore / oracle）允许调用的零副作用探测工具白名单 */
const READONLY_SUBAGENT_TOOLS = new Set([
  "fs.read",
  "fs.glob",
  "fs.search",
  "fs.list",
  "kb.search",
  "memory.search",
  "recall",
  "web.search",
  "web.fetch",
]);

export interface SubagentOrchestratorDeps {
  providers: ProviderCenter;
  smartRouter: SmartRouter;
  getAirGapMode: () => boolean;
  getSmartTierEnabled: () => boolean;
  getMaxParallel: () => number;
  getTierPins?: () => {
    fastProviderId?: string;
    codingProviderId?: string;
    oracleProviderId?: string;
  };
  getWorktreeBaseDir: () => string;
  resolveDefaultCwd: (bot: Bot, explicitCwd?: string) => string;
  /** 当源仓库已获目录信任或 Bot 处于受信任模式时，让新建的隔离 Worktree 自动继承免弹窗信任 */
  inheritWorktreeTrust?: (bot: Bot, baseRepo: string, worktreePath: string) => void;
  /** 复用父运行时只读工具执行器（带完整路径权限、DLP 与审计） */
  runReadOnlyTool: (
    bot: Bot,
    tool: string,
    args: Record<string, unknown>,
    turn: TurnCtx,
  ) => Promise<ToolOutcome>;
  /** 复用父运行时成熟 Coding CLI 调度（带目录授权、租约锁、CLI 容灾与线程记忆） */
  runCodingJob: (
    bot: Bot,
    args: Record<string, unknown>,
    turn: TurnCtx,
  ) => Promise<{ ok: boolean; output: string; cwd?: string; cliUsed?: string }>;
  /** 执行独立编译/测试验收命令 */
  runVerifyShell: (
    bot: Bot,
    command: string,
    cwd: string,
    turn: TurnCtx,
  ) => Promise<{ ok: boolean; output: string }>;
  onUsage?: (bot: Bot, provider: Provider, model: string | undefined, r?: Pick<CompletionResult, "usage"> | null) => void;
}

/** 根据工程目录特征自动推导标准静态检查/测试命令 */
export function inferVerifyCommand(cwd: string): string | null {
  if (!cwd || !existsSync(cwd)) return null;
  if (existsSync(join(cwd, "package.json"))) {
    if (existsSync(join(cwd, "bun.lock")) || existsSync(join(cwd, "bun.lockb"))) {
      return "bun test --bail || bunx tsc --noEmit";
    }
    if (existsSync(join(cwd, "tsconfig.json"))) {
      return "npx tsc --noEmit";
    }
    return "npm test";
  }
  if (existsSync(join(cwd, "Package.swift"))) return "swift build";
  if (existsSync(join(cwd, "Cargo.toml"))) return "cargo check";
  if (existsSync(join(cwd, "go.mod"))) return "go test ./...";
  if (existsSync(join(cwd, "pyproject.toml")) || existsSync(join(cwd, "pytest.ini"))) return "pytest -q";
  return null;
}

/** 零成本（<3ms）提取目标仓库顶层+二级目录骨架与技术栈特征，让 Explore/Oracle 分身第 0 轮即看清工程全局 */
export function buildRepoSkeletonSnapshot(cwd: string): string {
  if (!cwd || !existsSync(cwd)) return "";
  const SKIP = new Set([
    ".git", "node_modules", "dist", "build", ".next", ".nuxt", ".turbo",
    "DerivedData", "Pods", "target", "__pycache__", ".venv", "venv", "coverage", ".cache",
  ]);
  try {
    const topEntries = readdirSync(cwd, { withFileTypes: true })
      .filter((e) => !SKIP.has(e.name) && !e.name.startsWith(".DS_Store"))
      .slice(0, 36);
    const treeLines: string[] = [];
    for (const ent of topEntries) {
      if (ent.isDirectory()) {
        let subNames: string[] = [];
        try {
          subNames = readdirSync(join(cwd, ent.name))
            .filter((n) => !SKIP.has(n) && !n.startsWith("."))
            .slice(0, 10);
        } catch {
          /* ignore */
        }
        treeLines.push(`- ${ent.name}/${subNames.length ? ` (${subNames.join(", ")})` : ""}`);
      } else {
        treeLines.push(`- ${ent.name}`);
      }
    }
    const stackHints: string[] = [];
    const pkgPath = join(cwd, "package.json");
    if (existsSync(pkgPath) && statSync(pkgPath).size < 64_000) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string; scripts?: Record<string, string> };
        const scripts = Object.keys(pkg.scripts ?? {}).slice(0, 8);
        stackHints.push(`Node/TS 工程${pkg.name ? ` (${pkg.name})` : ""}${scripts.length ? ` · scripts: ${scripts.join(", ")}` : ""}`);
      } catch {
        /* ignore */
      }
    }
    if (existsSync(join(cwd, "Package.swift"))) stackHints.push("Swift Package 工程 (Package.swift)");
    if (topEntries.some((e) => e.name.endsWith(".xcodeproj") || e.name.endsWith(".xcworkspace"))) {
      stackHints.push("Apple Xcode iOS/macOS 工程");
    }
    if (existsSync(join(cwd, "Cargo.toml"))) stackHints.push("Rust Cargo 工程");
    if (existsSync(join(cwd, "go.mod"))) stackHints.push("Go Module 工程");
    if (existsSync(join(cwd, "pyproject.toml"))) stackHints.push("Python 工程 (pyproject.toml)");

    return [
      `【工程骨架地图（预扫描 · ${cwd}）】`,
      stackHints.length ? `技术栈特征：${stackHints.join(" | ")}` : "",
      treeLines.join("\n"),
    ]
      .filter(Boolean)
      .join("\n");
  } catch {
    return "";
  }
}

export class SubagentOrchestrator {
  constructor(private deps: SubagentOrchestratorDeps) {}

  /** 运行单个瞬态 Subagent（上下文完全隔离，不写入侧栏会话消息表） */
  async spawnOne(
    parentBot: Bot,
    spec: SubagentTaskSpec,
    turn: TurnCtx,
    slotIndex = 0,
    internalOpts?: { deferAutoMerge?: boolean },
  ): Promise<SubagentTaskResult> {
    const t0 = Date.now();
    const id = spec.id?.trim() || `sub-${Date.now().toString(36)}-${slotIndex + 1}`;
    const mode: SubagentMode = ["explore", "cli_worker", "verify", "oracle"].includes(spec.mode)
      ? spec.mode
      : "explore";
    const title = (spec.title?.trim() || spec.task.trim().slice(0, 42) || `${mode} 分身`).slice(0, 64);
    const task = spec.task.trim();

    if (!task) {
      return {
        id,
        title,
        mode,
        ok: false,
        engineUsed: "none",
        durationMs: 0,
        summary: "❌ subagent 任务描述（task）不能为空",
      };
    }

    // 物理只读审阅/合规边界硬拦截：绝不允许借 subagent 派生 cli_worker 绕过只读红线
    if (isStrictReadOnlyBot(parentBot) && mode === "cli_worker") {
      return {
        id,
        title,
        mode,
        ok: false,
        engineUsed: "blocked-by-sandbox",
        durationMs: Date.now() - t0,
        summary: `🛑 物理边界拦截：当前岗位「${parentBot.name}」为独立只读审阅/合规边界（computer=off），禁止派生可写 cli_worker 施工分身。请改用 mode="explore" 或 mode="oracle" 进行只读审计。`,
      };
    }

    if (mode === "cli_worker") {
      const workerRes = await this.runCliWorker(parentBot, { ...spec, id, title, mode, task }, turn, t0, slotIndex);
      if (!internalOpts?.deferAutoMerge && workerRes.worktreePath && workerRes.worktreeBranch && workerRes.baseRepo) {
        return this.reconcileWorktreeResult(workerRes, spec.autoMerge !== false, turn);
      }
      return workerRes;
    }

    if (mode === "verify") {
      return this.runVerifyWorker(parentBot, { ...spec, id, title, mode, task }, turn, t0);
    }

    return this.runCognitiveReadOnlySubagent(parentBot, { ...spec, id, title, mode, task }, turn, t0);
  }

  /**
   * Map-Reduce 并行扇出多个瞬态分身：
   * - 自动检测同 Git 仓库的多个 cli_worker 并强制开启独立 Git Worktree 分支隔离，彻底避免锁争抢与互相覆盖
   * - 按 maxParallelSubagents 并发池调度，实时推送汇总进度
   */
  async spawnParallel(
    parentBot: Bot,
    specs: SubagentTaskSpec[],
    turn: TurnCtx,
  ): Promise<{ ok: boolean; results: SubagentTaskResult[]; formatted: string }> {
    const cleanSpecs = specs.filter((s) => s && typeof s.task === "string" && s.task.trim()).slice(0, 8);
    if (!cleanSpecs.length) {
      return { ok: false, results: [], formatted: "❌ subagent.parallel 需要至少 1 个有效的子任务（tasks 数组）" };
    }

    // 预扫描：若 ≥2 个 cli_worker 指向同一个 Git 仓库目录，自动升级为 isolateWorktree = true
    const cwdCounts = new Map<string, number>();
    const resolvedCwds = cleanSpecs.map((s) => {
      if (s.mode !== "cli_worker") return "";
      const c = this.deps.resolveDefaultCwd(parentBot, s.cwd);
      return c ? resolve(c) : "";
    });
    for (const c of resolvedCwds) {
      if (c) cwdCounts.set(c, (cwdCounts.get(c) ?? 0) + 1);
    }

    const prepared = cleanSpecs.map((s, idx) => {
      const rc = resolvedCwds[idx];
      const autoIsolate = s.mode === "cli_worker" && rc && (cwdCounts.get(rc) ?? 0) > 1;
      return {
        ...s,
        id: s.id || `sub-${idx + 1}`,
        isolateWorktree: s.isolateWorktree ?? Boolean(autoIsolate),
      };
    });

    const maxParallel = Math.min(8, Math.max(1, this.deps.getMaxParallel()));
    let finishedCount = 0;
    turn.onToolProgress?.(`🚀 已并行派生 ${prepared.length} 个瞬态分身（并发度 ${Math.min(maxParallel, prepared.length)}）…`);

    const itemsWithIdx = prepared.map((spec, idx) => ({ spec, idx }));
    const results = await mapPool(itemsWithIdx, maxParallel, async ({ spec, idx }) => {
      if (turn.signal?.aborted) {
        return {
          id: spec.id || `sub-${idx + 1}`,
          title: spec.title || spec.task.slice(0, 36),
          mode: spec.mode,
          ok: false,
          engineUsed: "aborted",
          durationMs: 0,
          summary: "（已取消）",
        } satisfies SubagentTaskResult;
      }
      const res = await this.spawnOne(
        parentBot,
        spec,
        {
          ...turn,
          onToolProgress: (subNote) => {
            turn.onToolProgress?.(
              `⚡ 分身 [${idx + 1}/${prepared.length} · ${spec.title || spec.mode}]：${subNote.slice(0, 160)}`,
            );
          },
        },
        idx,
        { deferAutoMerge: true },
      );
      finishedCount += 1;
      turn.onToolProgress?.(
        `✅ 并行分身进度 ${finishedCount}/${prepared.length}：[${res.mode}] ${res.title} (${(res.durationMs / 1000).toFixed(1)}s)`,
      );
      return res;
    });

    // 所有并行分身执行完毕后，按序把隔离 Git Worktree 分支安全合流回用户主仓库（无冲突自动合入并清理临时目录，有冲突安全保留分支不脏主仓）
    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      const spec = prepared[i]!;
      if (r.worktreePath && r.worktreeBranch && r.baseRepo) {
        results[i] = await this.reconcileWorktreeResult(r, spec.autoMerge !== false, turn);
      }
    }

    const okCount = results.filter((r) => r.ok).length;
    const formatted = this.formatBatchReport(results, okCount);
    return {
      ok: okCount > 0,
      results,
      formatted,
    };
  }

  /** 模式 1 & 4：Explore（极速只读扫仓）与 Oracle（顶级推理架构/安全会诊） */
  private async runCognitiveReadOnlySubagent(
    parentBot: Bot,
    spec: SubagentTaskSpec & { id: string; title: string },
    turn: TurnCtx,
    t0: number,
  ): Promise<SubagentTaskResult> {
    const tier = spec.mode === "oracle" ? "oracle" : "fast";
    const candidates = this.deps.providers.list();
    const pins = this.deps.getTierPins?.();
    const routed = this.deps.smartRouter.routeModelForTier(tier, candidates, {
      preferredId: tier === "oracle" ? undefined : parentBot.providerId || undefined,
      pinnedTierProviderId: tier === "oracle" ? pins?.oracleProviderId : pins?.fastProviderId,
      airGapMode: this.deps.getAirGapMode(),
      enableSmartTierRouting: this.deps.getSmartTierEnabled(),
    });
    const provider = routed.provider
      ? this.deps.providers.get(routed.provider.id)
      : this.deps.providers.get(parentBot.providerId) ?? this.deps.providers.getDefault();

    if (!provider) {
      return {
        id: spec.id,
        title: spec.title,
        mode: spec.mode,
        ok: false,
        engineUsed: "no-provider",
        durationMs: Date.now() - t0,
        summary: "❌ 暂无可用模型供应商执行只读分身任务",
      };
    }

    const model = provider.id === parentBot.providerId && parentBot.model ? parentBot.model : provider.model;
    const engineLabel = `${provider.name}${model ? `/${model}` : ""} [${tier}]`;
    const cwd = this.deps.resolveDefaultCwd(parentBot, spec.cwd);
    const native = supportsNativeTools(provider, model);
    const maxRounds = spec.mode === "oracle" ? 8 : 10;

    const toolGuide =
      `可用只读工具（严禁任何修改操作）：\n` +
      `- fs.glob: 参数 {pattern, path?, limit?}\n` +
      `- fs.search: 参数 {query, path?, glob?, regex?, limit?}\n` +
      `- fs.read: 参数 {path, startLine?, endLine?}\n` +
      `- fs.list: 参数 {path}\n` +
      `- kb.search / memory.search / web.search / web.fetch\n` +
      (native
        ? `请通过函数 call_tool(tool, args) 调用以上只读工具（同轮可并发调用多个工具快速定位）。`
        : `需要工具时输出 \`\`\`tool\n{"tool":"fs.search","args":{"query":"...","path":"..."}}\n\`\`\`（同轮可输出多个工具块并发读取）。`);

    const systemPrompt =
      spec.mode === "oracle"
        ? `你是 Harness 瞬态高阶架构与安全会诊专家（Oracle Subagent，只读隔离上下文）。\n` +
          `父智能体：${parentBot.name}（${parentBot.role}）${cwd ? `\n目标工程目录：${cwd}` : ""}\n` +
          `${toolGuide}\n` +
          `【输出要求】先按需查阅真实代码核实依据，再输出高密度结构化结论（控制在 1800 字以内）：\n` +
          `1. 核心判定 / 根因结论；2. 关键代码证据（精确到 绝对路径:行号）；3. 边界风险点；4. 最小可行执行方案。`
        : `你是 Harness 瞬态代码探路分身（Explore Subagent，只读隔离上下文）。你的职责是在独立上下文中替主线程快速检索与阅读大量文件，只把高信噪比摘要传回主线程。\n` +
          `父智能体：${parentBot.name}（${parentBot.role}）${cwd ? `\n目标工程目录：${cwd}` : ""}\n` +
          `${toolGuide}\n` +
          `【输出要求】高效使用 fs.glob / fs.search / fs.read 定位事实，最终输出紧凑结构化摘要（控制在 1500 字以内）：\n` +
          `1. 核心发现与调用链；2. 关键文件与精确行号清单（path:startLine-endLine）；3. 相关接口签名与修改注意点。不要粘贴大段冗余源码。`;

    const tail: WireTurn[] = [];
    const exchange: Array<{ role: "user" | "assistant"; content: string }> = [];
    const skeleton = cwd ? buildRepoSkeletonSnapshot(cwd) : "";
    const initialUser = [
      `【分身任务】${spec.task}`,
      cwd ? `【默认检索路径】${cwd}` : "",
      skeleton,
    ]
      .filter(Boolean)
      .join("\n\n");
    let finalReply = "";

    try {
      for (let round = 0; round < maxRounds; round++) {
        if (turn.signal?.aborted) break;
        const reqSignal = turn.signal
          ? AbortSignal.any([turn.signal, AbortSignal.timeout(180_000)])
          : AbortSignal.timeout(180_000);

        const r = await this.deps.providers.complete(provider, {
          model,
          system: systemPrompt,
          user: native || exchange.length === 0 ? initialUser : exchange.at(-1)!.content,
          ...(native && tail.length ? { tail } : {}),
          ...(!native && exchange.length > 1
            ? {
                history: [
                  { sessionId: spec.id, from: "user", to: parentBot.id, role: "user", content: initialUser, kind: "chat", createdAt: t0 },
                  ...exchange.slice(0, -1).map((m, i) => ({
                    sessionId: spec.id,
                    from: m.role === "assistant" ? parentBot.id : "user",
                    to: parentBot.id,
                    role: m.role,
                    content: m.content,
                    kind: "chat" as const,
                    createdAt: t0 + i + 1,
                  })),
                ],
              }
            : {}),
          ...(native ? { tools: [CALL_TOOL] } : {}),
          signal: reqSignal,
        });
        this.deps.smartRouter.recordProviderOutcome(provider.id, true);
        this.deps.onUsage?.(parentBot, provider, model, r);

        type ParsedSubCall = { callId: string; tool: string; args: Record<string, unknown> };
        const structBlocks = (r.content ?? []).filter(
          (b): b is Extract<import("./types").ContentBlock, { type: "tool_call" }> => b.type === "tool_call",
        );
        const nativeCalls: ParsedSubCall[] = structBlocks.map((c, idx) => {
          const rawArgs = (c.args && typeof c.args === "object" ? c.args : {}) as Record<string, unknown>;
          const toolName = c.tool === CALL_TOOL.name ? String(rawArgs.tool ?? rawArgs.name ?? "") : String(c.tool ?? "");
          const innerArgs =
            c.tool === CALL_TOOL.name && rawArgs.args && typeof rawArgs.args === "object" && !Array.isArray(rawArgs.args)
              ? (rawArgs.args as Record<string, unknown>)
              : c.tool === CALL_TOOL.name
              ? Object.fromEntries(Object.entries(rawArgs).filter(([k]) => k !== "tool" && k !== "name"))
              : rawArgs;
          return { callId: c.callId || `subcall-${round}-${idx}`, tool: toolName.trim(), args: innerArgs };
        });
        const textCalls: ParsedSubCall[] = nativeCalls.length
          ? []
          : parseToolBlocks(r.text).map((c, idx) => ({
              callId: c.callId || `subtxt-${round}-${idx}`,
              tool: c.tool.trim(),
              args: c.args ?? {},
            }));
        const calls: ParsedSubCall[] = (nativeCalls.length ? nativeCalls : textCalls).slice(0, 6);

        if (!calls.length) {
          finalReply = stripToolBlocks(r.text).trim();
          break;
        }

        turn.onToolProgress?.(
          `${spec.mode === "oracle" ? "🧠 会诊核查" : "🔍 探路检索"}（第 ${round + 1} 轮）：${calls.map((c) => c.tool).join(" · ")}`,
        );

        const toolResults = await Promise.all(
          calls.map(async (c) => {
            if (!READONLY_SUBAGENT_TOOLS.has(c.tool)) {
              return {
                call: c,
                output: `❌ 只读分身（${spec.mode}）禁止调用非只读工具 ${c.tool}，仅允许使用 ${Array.from(READONLY_SUBAGENT_TOOLS).join(", ")}`,
              };
            }
            const baseInjected =
              cwd && (c.tool === "fs.glob" || c.tool === "fs.search" || c.tool === "fs.list") && !c.args.path
                ? { ...c.args, path: cwd }
                : c.args;
            const injectedArgs =
              cwd && c.tool.startsWith("fs.") ? { ...baseInjected, extraRoots: [cwd] } : baseInjected;
            const out = await this.deps.runReadOnlyTool(parentBot, c.tool, injectedArgs, turn);
            return { call: c, output: out.output.slice(0, 4500) };
          }),
        );

        if (native && nativeCalls.length) {
          tail.push({
            role: "assistant",
            content: stripToolBlocks(r.text),
            toolCalls: calls.map((c) => ({
              id: c.callId,
              name: CALL_TOOL.name,
              args: { tool: c.tool, args: c.args },
            })),
          });
          for (const tr of toolResults) {
            tail.push({ role: "tool", id: tr.call.callId, content: tr.output });
          }
        } else {
          exchange.push(
            { role: "assistant", content: r.text },
            {
              role: "user",
              content: `[工具执行返回]\n${toolResults.map((tr) => `工具 ${tr.call.tool} 结果：\n${tr.output}`).join("\n\n")}\n\n请继续检索或直接输出精炼结构化结论。`,
            },
          );
        }
      }

      if (!finalReply && !turn.signal?.aborted) {
        const wrap = await this.deps.providers.complete(provider, {
          model,
          system: `${systemPrompt}\n\n检索轮数已达上限，不要再调用工具，请立即将已掌握的事实汇总为精炼结构化结论。`,
          user:
            tail.length > 0
              ? `${initialUser}\n\n${tail.filter((t) => t.role === "tool").map((t) => t.content).join("\n\n").slice(-10_000)}`
              : `${initialUser}\n\n${exchange.map((m) => m.content).join("\n\n").slice(-10_000)}`,
          signal: AbortSignal.timeout(90_000),
        });
        this.deps.onUsage?.(parentBot, provider, model, wrap);
        finalReply = stripToolBlocks(wrap.text).trim();
      }

      const clipped = (finalReply || "（分身未产出有效结论）").slice(0, 3200);
      return {
        id: spec.id,
        title: spec.title,
        mode: spec.mode,
        ok: Boolean(finalReply),
        engineUsed: engineLabel,
        ...(cwd ? { cwd } : {}),
        durationMs: Date.now() - t0,
        summary: clipped,
      };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      this.deps.smartRouter.recordProviderOutcome(provider.id, false, errMsg);
      return {
        id: spec.id,
        title: spec.title,
        mode: spec.mode,
        ok: false,
        engineUsed: engineLabel,
        ...(cwd ? { cwd } : {}),
        durationMs: Date.now() - t0,
        summary: `❌ 分身执行异常：${errMsg.slice(0, 300)}`,
      };
    }
  }

  /** 模式 2：成熟 Coding CLI 施工分身（支持自动独立 Git Worktree 隔离并发 + 真实 Git Diff 核验） */
  private async runCliWorker(
    parentBot: Bot,
    spec: SubagentTaskSpec & { id: string; title: string },
    turn: TurnCtx,
    t0: number,
    slotIndex: number,
  ): Promise<SubagentTaskResult> {
    const baseCwd = this.deps.resolveDefaultCwd(parentBot, spec.cwd);
    if (!baseCwd) {
      return {
        id: spec.id,
        title: spec.title,
        mode: "cli_worker",
        ok: false,
        engineUsed: "cli:none",
        durationMs: Date.now() - t0,
        summary: "❌ cli_worker 分身缺少工程目录（cwd）：请传入 cwd 或先为岗位绑定工程目录 / PROJECT_ROOT。",
      };
    }

    let targetCwd = baseCwd;
    let worktreePath: string | undefined;
    let worktreeBranch: string | undefined;

    if (spec.isolateWorktree && (await isGitRepo(baseCwd).catch(() => false))) {
      const wtSlug = `${spec.id}-${randomUUID().slice(0, 4)}`;
      const wt = await createWorktree(baseCwd, wtSlug, this.deps.getWorktreeBaseDir());
      if (wt.ok) {
        targetCwd = wt.worktreePath;
        worktreePath = wt.worktreePath;
        worktreeBranch = wt.branch;
        this.deps.inheritWorktreeTrust?.(parentBot, baseCwd, wt.worktreePath);
        turn.onToolProgress?.(`🌿 已创建独立 Git Worktree 隔离分支 ${wt.branch} → ${wt.worktreePath}`);
      }
    }

    const slotId = `sub-${spec.id}-${slotIndex}`;
    const job = await this.deps.runCodingJob(
      parentBot,
      {
        task: spec.task,
        cwd: targetCwd,
        ...(spec.cli ? { cli: spec.cli } : {}),
        slotId,
        fresh: Boolean(worktreePath),
      },
      turn,
    );

    const repoChanges = await summarizeRepoChanges(targetCwd).catch(() => "");
    return {
      id: spec.id,
      title: spec.title,
      mode: "cli_worker",
      ok: job.ok,
      engineUsed: job.cliUsed ? `cli:${job.cliUsed}` : "cli:auto",
      cwd: job.cwd ?? targetCwd,
      baseRepo: baseCwd,
      ...(worktreePath ? { worktreePath } : {}),
      ...(worktreeBranch ? { worktreeBranch } : {}),
      ...(repoChanges ? { repoChanges } : {}),
      durationMs: Date.now() - t0,
      summary: job.output.slice(0, 3600),
    };
  }

  /** 将隔离 Worktree 中的改动自动安全合流回用户主仓库（无冲突自动合入+清理目录；有冲突安全中止保留分支供一键处理） */
  private async reconcileWorktreeResult(
    res: SubagentTaskResult,
    autoMerge: boolean,
    turn: TurnCtx,
  ): Promise<SubagentTaskResult> {
    if (!res.worktreePath || !res.worktreeBranch || !res.baseRepo) return res;
    if (!res.ok) {
      // 执行失败时若隔离目录无任何实质文件修改则自动清理垃圾工作树，有半成品修改则保留供排查
      const hasChanges = Boolean(res.repoChanges && !res.repoChanges.includes("没有新的文件改动"));
      if (!hasChanges) {
        await removeWorktree(res.baseRepo, res.worktreePath, { deleteBranch: true, branch: res.worktreeBranch }).catch(() => null);
        return { ...res, worktreePath: undefined, worktreeBranch: undefined };
      }
      return {
        ...res,
        mergeStatus: "retained",
        mergeNote: `分身执行未完全成功，已保留隔离分支 ${res.worktreeBranch} 供检查`,
      };
    }

    if (!autoMerge) {
      return {
        ...res,
        mergeStatus: "retained",
        mergeNote: `已按 autoMerge=false 保留独立分支 ${res.worktreeBranch} 待确认合入`,
      };
    }

    turn.onToolProgress?.(`🔀 正在将隔离分支 ${res.worktreeBranch} 安全合入主工程 ${res.baseRepo}…`);
    const merged = await mergeWorktreeBranch(res.baseRepo, res.worktreePath, res.worktreeBranch, {
      commitMessage: `feat(subagent): ${res.title}`,
      cleanup: true,
      autoStashMain: true,
    }).catch((e) => ({
      ok: false,
      commits: 0,
      conflict: false,
      summary: undefined,
      error: e instanceof Error ? e.message : String(e),
    }));

    if (merged.ok) {
      const status: WorktreeMergeStatus = (merged.commits ?? 0) > 0 ? "merged" : "no_changes";
      return {
        ...res,
        mergeStatus: status,
        mergeNote: merged.summary || `已将 ${res.worktreeBranch} 无冲突合入主工程并回收隔离目录`,
      };
    }

    return {
      ...res,
      mergeStatus: "conflict",
      mergeNote: merged.error || `分支 ${res.worktreeBranch} 与主工程存在冲突，已安全中止合并并保留隔离目录`,
    };
  }

  /** 模式 3：独立编译/类型检查/单测验收分身（吞吐冗长报错，返回精炼诊断） */
  private async runVerifyWorker(
    parentBot: Bot,
    spec: SubagentTaskSpec & { id: string; title: string },
    turn: TurnCtx,
    t0: number,
  ): Promise<SubagentTaskResult> {
    const cwd = this.deps.resolveDefaultCwd(parentBot, spec.cwd);
    if (!cwd) {
      return {
        id: spec.id,
        title: spec.title,
        mode: "verify",
        ok: false,
        engineUsed: "verify:shell",
        durationMs: Date.now() - t0,
        summary: "❌ verify 验收分身需要有效的工程目录 cwd",
      };
    }

    const cmd = spec.command?.trim() || inferVerifyCommand(cwd);
    if (!cmd) {
      return {
        id: spec.id,
        title: spec.title,
        mode: "verify",
        ok: false,
        engineUsed: "verify:shell",
        cwd,
        durationMs: Date.now() - t0,
        summary: `❌ 未能在 ${cwd} 自动推导出构建/测试命令，请在参数 command 中显式传入（如 "bun test" 或 "xcodebuild ..."）`,
      };
    }

    turn.onToolProgress?.(`🧪 正在独立上下文执行验收命令：${cmd}`);
    const execRes = await this.deps.runVerifyShell(parentBot, cmd, cwd, turn);
    const rawLog = execRes.output.trim();

    // 若日志很短或完全成功，无需再烧一次模型总结，直接精炼返回
    if (execRes.ok && rawLog.length <= 1200) {
      return {
        id: spec.id,
        title: spec.title,
        mode: "verify",
        ok: true,
        engineUsed: `verify:${cmd.slice(0, 32)}`,
        cwd,
        durationMs: Date.now() - t0,
        summary: `✅ 验收通过（命令：\`${cmd}\`）\n${rawLog}`,
      };
    }

    // 日志冗长或报错时，用极速路由模型在独立上下文压缩提炼精确报错定位，绝不把数千行堆栈灌入主会话
    const routed = this.deps.smartRouter.routeModelForTier("fast", this.deps.providers.list(), {
      pinnedTierProviderId: this.deps.getTierPins?.()?.fastProviderId,
      airGapMode: this.deps.getAirGapMode(),
      enableSmartTierRouting: this.deps.getSmartTierEnabled(),
    });
    const provider = routed.provider ? this.deps.providers.get(routed.provider.id) : this.deps.providers.getDefault();
    if (provider && rawLog.length > 900) {
      try {
        const digest = await this.deps.providers.complete(provider, {
          model: provider.model,
          temperature: 0,
          system:
            "你是构建与测试日志诊断专家。将下方终端原始输出提炼为不超过 800 字的精炼验收报告：1) 总体通过/失败统计；2) 每个失败项的精确文件路径、行号与核心报错原文；3) 直接修复建议。禁止废话。",
          user: `【验收目标】${spec.task}\n【执行命令】${cmd}\n【退出状态】${execRes.ok ? "PASS" : "FAIL"}\n【原始日志（头尾摘录）】\n${rawLog.slice(0, 3500)}\n...\n${rawLog.slice(-6500)}`,
          signal: AbortSignal.timeout(45_000),
        });
        this.deps.onUsage?.(parentBot, provider, provider.model, digest);
        return {
          id: spec.id,
          title: spec.title,
          mode: "verify",
          ok: execRes.ok,
          engineUsed: `verify:${cmd.slice(0, 28)}+${provider.name}`,
          cwd,
          durationMs: Date.now() - t0,
          summary: `${execRes.ok ? "✅ 验收通过" : "❌ 验收未通过"}（命令：\`${cmd}\`）\n${stripToolBlocks(digest.text).trim()}`,
        };
      } catch {
        /* 降级返回截断尾部日志 */
      }
    }

    return {
      id: spec.id,
      title: spec.title,
      mode: "verify",
      ok: execRes.ok,
      engineUsed: `verify:${cmd.slice(0, 32)}`,
      cwd,
      durationMs: Date.now() - t0,
      summary: `${execRes.ok ? "✅ 验收通过" : "❌ 验收未通过"}（命令：\`${cmd}\`）\n${rawLog.slice(-2200)}`,
    };
  }

  formatSingleReport(res: SubagentTaskResult): string {
    const modeLabel =
      res.mode === "cli_worker"
        ? "⚡ CLI 施工分身"
        : res.mode === "verify"
        ? "🧪 独立验收分身"
        : res.mode === "oracle"
        ? "🧠 Oracle 会诊分身"
        : "🔍 Explore 探路分身";
    const wtState =
      res.mergeStatus === "merged"
        ? `🔀 已合入主工程并清理 (${res.worktreeBranch})`
        : res.mergeStatus === "no_changes"
        ? `无新增提交·已清理隔离目录`
        : res.mergeStatus === "conflict"
        ? `⚠️ 合并冲突待处理: ${res.worktreeBranch}`
        : res.worktreeBranch
        ? `隔离分支: ${res.worktreeBranch} (${res.worktreePath})`
        : res.cwd
        ? `目录: ${res.cwd}`
        : "";
    const meta = [
      `${modeLabel}「${res.title}」`,
      `引擎: ${res.engineUsed}`,
      `耗时: ${(res.durationMs / 1000).toFixed(1)}s`,
      wtState,
    ]
      .filter(Boolean)
      .join(" · ");
    const mergeBanner =
      res.mergeStatus === "merged"
        ? `\n✅ 【Worktree 自动合流】${res.mergeNote}`
        : res.mergeStatus === "conflict" || res.mergeStatus === "retained"
        ? `\n⚠️ 【待处理隔离分支 repo="${res.baseRepo || ""}" path="${res.worktreePath || ""}" branch="${res.worktreeBranch || ""}"】\n${res.mergeNote || ""}`
        : "";
    return `【${meta}】${mergeBanner}\n${res.summary}${res.repoChanges && !res.summary.includes("【仓库改动】") ? `\n\n${res.repoChanges}` : ""}`;
  }

  private formatBatchReport(results: SubagentTaskResult[], okCount: number): string {
    const header = `【并行瞬态分身汇总报告 · 成功 ${okCount}/${results.length}】`;
    const sections = results.map((r, idx) => {
      const badge = r.ok ? "✅" : "❌";
      return `--- [${idx + 1}] ${badge} ${this.formatSingleReport(r)}`;
    });
    return `${header}\n\n${sections.join("\n\n")}`;
  }
}
