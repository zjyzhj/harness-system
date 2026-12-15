/**
 * 通用长程无人值守巡航引擎（AutopilotEngine）
 * 融合 Temporal Durable Execution + Anthropic Long-Running Harness + Gas Town 原则：
 * 1. Clean-Room 跨里程碑接力：每波次结束落盘 .harness/handoff.md，开启全新零污染上下文会话推进下一波次，跑 8 小时智商不衰减
 * 2. Wave 并行波次调度 + 非阻塞 DAG 绕行：无路径冲突的就绪交付项并行推进，命中人工拍板的分支挂起而不阻塞其它分支
 * 3. 客观推进速率看门狗（Progress Velocity Watchdog）：连续 2 波次 0 客观增量 → 自动策略升级（Oracle 根因会诊）→ 仍无进展则优雅驻停通知人类，绝不空烧额度
 * 4. 原生防休眠钩子（Electron powerSaveBlocker）+ 任务级范围租约（Scoped Lease）+ 429 指数退避重试
 * 5. 自动产出结构化「交付验收总览卡（Executive Delivery Summary）」
 */
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  computeReadyWave,
  writeCleanRoomHandoff,
  type MissionContract,
  type MissionContractStore,
  type MissionDeliverable,
} from "./mission-contract";
import { runVerifyPipeline, type VerifyPipelineReport, type VisualEvaluatorFn } from "./verify-pipeline";
import type { DecisionInboxStore } from "./decision-inbox";
import { globalResourceLocks, type ResourceLockManager } from "./resource-lock";

export interface ScopedLease {
  id: string;
  missionId: string;
  allowedRoots: string[];
  allowExecInRoots: boolean;
  denyExternalSend: boolean;
  createdAt: number;
  expiresAt: number;
}

function canonicalPath(raw: string): string {
  const abs = resolve(raw);
  try {
    return realpathSync(abs);
  } catch {
    const parent = dirname(abs);
    if (parent && parent !== abs) {
      try {
        return join(realpathSync(parent), abs.slice(parent.length + 1));
      } catch { /* ignore */ }
    }
    return abs;
  }
}

export function isPathWithinScopedLease(lease: ScopedLease | null | undefined, targetPath: string): boolean {
  if (!lease || Date.now() >= lease.expiresAt) return false;
  const abs = canonicalPath(targetPath);
  return lease.allowedRoots.some((root) => {
    const r = canonicalPath(root);
    return abs === r || abs.startsWith(`${r}/`);
  });
}

export type AutopilotStatus =
  | "running"
  | "completed"
  | "paused_human"
  | "parked_stalled"
  | "stopped"
  | "budget_reached";

export interface AutopilotRunState {
  missionId: string;
  rootSessionId: string;
  botId: string;
  status: AutopilotStatus;
  waveIndex: number;
  maxWaves: number;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  consecutiveZeroDeltaWaves: number;
  escalatedOnce: boolean;
  activeWaveDeliverableIds: string[];
  lastHandoffPath?: string;
  lease?: ScopedLease;
  parkReason?: string;
  deliverySummary?: string;
}

export interface AutopilotWaveExecutorInput {
  waveIndex: number;
  cleanSessionId: string;
  rootSessionId: string;
  botId: string;
  contract: MissionContract;
  deliverables: MissionDeliverable[];
  handoffMarkdown: string;
  escalateMode: boolean;
  signal: AbortSignal;
}

export interface AutopilotDeps {
  missions: MissionContractStore;
  decisions?: DecisionInboxStore;
  resourceLocks?: ResourceLockManager;
  evaluateVisual?: VisualEvaluatorFn;
  /** 执行单个 Clean-Room 波次（由宿主注入，驱动 BotRuntime.handleStream） */
  executeWave: (input: AutopilotWaveExecutorInput) => Promise<{ ok: boolean; summary?: string; rateLimited?: boolean; error?: string }>;
  /** 可选：在每波次前/后记录 Git/文件检查点 */
  onCheckpoint?: (contract: MissionContract, waveIndex: number) => Promise<void> | void;
  /** 可选：控制 Electron powerSaveBlocker（true=开启防休眠，false=释放） */
  onPowerLockChange?: (active: boolean) => void;
  /** 可选：向 UI 与通知渠道广播巡航状态 */
  onStateChange?: (state: AutopilotRunState) => void;
  /** 可选：当全部翻绿或优雅驻停时推送通知（桌面通知/飞书等） */
  onNotify?: (title: string, body: string, state: AutopilotRunState) => void;
}

function readGitHead(cwd?: string): string | undefined {
  if (!cwd || !existsSync(cwd)) return undefined;
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8", timeout: 2500 }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function objectiveProgressSignature(contract: MissionContract): string {
  const passedIds = contract.deliverables
    .filter((d) => d.passes)
    .map((d) => d.id)
    .sort()
    .join(",");
  const evidenced = contract.deliverables
    .filter((d) => d.evidence)
    .map((d) => `${d.id}:${d.evidence!.slice(0, 32)}`)
    .sort()
    .join("|");
  const verifyTag = contract.latestVerify ? `${contract.latestVerify.level}:${contract.latestVerify.ok}` : "none";
  return `${passedIds}::${evidenced}::${verifyTag}`;
}

/** 合成晨间交付验收总览卡（Executive Delivery Summary） */
export function buildExecutiveDeliverySummary(
  contract: MissionContract,
  state: AutopilotRunState,
  lastVerify?: VerifyPipelineReport | null,
): string {
  const passed = contract.deliverables.filter((d) => d.passes);
  const pending = contract.deliverables.filter((d) => !d.passes && !d.awaitingDecisionId);
  const waiting = contract.deliverables.filter((d) => !d.passes && Boolean(d.awaitingDecisionId));
  const durMin = Math.max(0.1, ((state.finishedAt ?? Date.now()) - state.startedAt) / 60_000).toFixed(1);
  const badge =
    state.status === "completed"
      ? "✅ 全部交付翻绿完成"
      : state.status === "paused_human"
        ? "⏸ 等待人工拍板（无阻塞分支已全部跑完）"
        : state.status === "parked_stalled"
          ? "🛑 客观增量看门狗优雅驻停（防止空烧额度）"
          : state.status === "budget_reached"
            ? "⏱ 已达波次/时长安全上限"
            : "⏹ 已手动停止";

  const lines: string[] = [
    `## 📋 交付验收总览 · ${contract.title}`,
    `- **状态**：${badge}（共推进 ${state.waveIndex} 个 Clean-Room 波次 · 耗时 ${durMin} 分钟）`,
    `- **交付达标**：${passed.length} / ${contract.deliverables.length} 项通过${waiting.length ? ` · ${waiting.length} 项待拍板` : ""}${pending.length ? ` · ${pending.length} 项未完成` : ""}`,
  ];
  if (state.parkReason) lines.push(`- **驻停诊断**：${state.parkReason}`);
  if (lastVerify) {
    lines.push(`- **最近客观验证**：${lastVerify.ok ? "✅" : "❌"} ${lastVerify.highestLevelPassed} — ${lastVerify.l0.summary}${lastVerify.l1 ? ` ｜ ${lastVerify.l1.summary}` : ""}`);
  }
  if (passed.length) {
    lines.push("", "### ✅ 已验收交付物");
    for (const d of passed) {
      lines.push(`- **[${d.id}] ${d.title}**${d.evidence ? ` — ${d.evidence.slice(0, 120)}` : ""}`);
    }
  }
  if (waiting.length) {
    lines.push("", "### ⏸ 待人类拍板（点击决策卡后自动续跑）");
    for (const d of waiting) {
      lines.push(`- **[${d.id}] ${d.title}**（决策单：\`${d.awaitingDecisionId}\`）`);
    }
  }
  if (pending.length) {
    lines.push("", "### ⬜ 待继续项");
    for (const d of pending) {
      lines.push(`- **[${d.id}] ${d.title}**${d.lastError ? ` — 缺陷：${d.lastError.slice(0, 120)}` : ""}`);
    }
  }
  if (state.lastHandoffPath) {
    lines.push("", `> Clean-Room 断点交接文件：\`${state.lastHandoffPath}\``);
  }
  return lines.join("\n");
}

export class AutopilotEngine {
  private runs = new Map<string, { state: AutopilotRunState; abort: AbortController; promise?: Promise<AutopilotRunState> }>();
  private leases = new Map<string, ScopedLease>();

  constructor(private deps: AutopilotDeps) {}

  /** 为指定任务签发或更新任务级范围租约 */
  grantLease(input: {
    missionId: string;
    allowedRoots: string[];
    allowExecInRoots?: boolean;
    denyExternalSend?: boolean;
    ttlHours?: number;
  }): ScopedLease {
    const now = Date.now();
    const lease: ScopedLease = {
      id: `lease_${now.toString(36)}`,
      missionId: input.missionId,
      allowedRoots: [...new Set(input.allowedRoots.map((r) => resolve(r)))],
      allowExecInRoots: input.allowExecInRoots !== false,
      denyExternalSend: input.denyExternalSend !== false,
      createdAt: now,
      expiresAt: now + Math.max(0.5, Math.min(24, input.ttlHours ?? 8)) * 3600_000,
    };
    this.leases.set(input.missionId, lease);
    return lease;
  }

  getActiveLeaseForPath(targetPath: string): ScopedLease | null {
    const now = Date.now();
    for (const [mid, lease] of this.leases.entries()) {
      if (now >= lease.expiresAt) {
        this.leases.delete(mid);
        continue;
      }
      const run = this.runs.get(mid);
      if (run?.state.status === "running" && isPathWithinScopedLease(lease, targetPath)) {
        return lease;
      }
    }
    return null;
  }

  getState(missionId: string): AutopilotRunState | null {
    return this.runs.get(missionId)?.state ?? null;
  }

  listRuns(): AutopilotRunState[] {
    return Array.from(this.runs.values())
      .map((x) => x.state)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private syncPowerLock(): void {
    const anyRunning = Array.from(this.runs.values()).some((x) => x.state.status === "running");
    this.deps.onPowerLockChange?.(anyRunning);
  }

  stop(missionId: string): boolean {
    const entry = this.runs.get(missionId);
    if (!entry) return false;
    entry.abort.abort();
    entry.state.status = "stopped";
    entry.state.finishedAt = Date.now();
    entry.state.updatedAt = Date.now();
    this.deps.onStateChange?.(entry.state);
    this.syncPowerLock();
    return true;
  }

  /** 启动或恢复某个交付契约的 Clean-Room 长程巡航循环 */
  start(opts: {
    rootSessionId: string;
    botId: string;
    workspaceDir?: string;
    maxWaves?: number;
    maxParallelPerWave?: number;
    lease?: ScopedLease;
    backoffBaseMs?: number;
  }): AutopilotRunState {
    const contract = this.deps.missions.get(opts.rootSessionId, opts.workspaceDir);
    if (!contract) {
      throw new Error("当前会话尚无 MissionContract 交付契约，无法启动 Autopilot 巡航。");
    }
    const existing = this.runs.get(contract.missionId);
    if (existing && existing.state.status === "running") {
      return existing.state;
    }

    if (opts.lease) {
      this.leases.set(contract.missionId, opts.lease);
    } else if (contract.workspaceDir && !this.leases.has(contract.missionId)) {
      this.grantLease({ missionId: contract.missionId, allowedRoots: [contract.workspaceDir] });
    }

    const abort = new AbortController();
    const state: AutopilotRunState = {
      missionId: contract.missionId,
      rootSessionId: opts.rootSessionId,
      botId: opts.botId,
      status: "running",
      waveIndex: existing?.state.waveIndex ?? 0,
      maxWaves: Math.max(1, Math.min(40, opts.maxWaves ?? 12)),
      startedAt: existing?.state.startedAt ?? Date.now(),
      updatedAt: Date.now(),
      consecutiveZeroDeltaWaves: 0,
      escalatedOnce: false,
      activeWaveDeliverableIds: [],
      lease: this.leases.get(contract.missionId),
    };

    const entry = { state, abort, promise: undefined as Promise<AutopilotRunState> | undefined };
    this.runs.set(contract.missionId, entry);
    this.syncPowerLock();
    this.deps.onStateChange?.(state);

    entry.promise = this.runLoop(entry, opts.workspaceDir, opts.maxParallelPerWave ?? 2, opts.backoffBaseMs ?? 1500);
    return state;
  }

  /** 供单测与同步调用等待本次巡航结束 */
  async waitForCompletion(missionId: string): Promise<AutopilotRunState | null> {
    const entry = this.runs.get(missionId);
    if (!entry) return null;
    if (entry.promise) return entry.promise;
    return entry.state;
  }

  private async runLoop(
    entry: { state: AutopilotRunState; abort: AbortController },
    workspaceDir: string | undefined,
    maxParallel: number,
    backoffBaseMs: number,
  ): Promise<AutopilotRunState> {
    const { state, abort } = entry;
    let lastVerify: VerifyPipelineReport | null = null;
    let rateLimitRetries = 0;

    try {
      while (!abort.signal.aborted) {
        const cur = this.deps.missions.get(state.rootSessionId, workspaceDir);
        if (!cur) {
          state.status = "stopped";
          state.parkReason = "未找到持久化 MissionContract 契约";
          break;
        }

        const wave = computeReadyWave(cur, maxParallel);
        if (wave.passed.length === cur.deliverables.length && cur.deliverables.length > 0) {
          state.status = "completed";
          break;
        }
        if (wave.ready.length === 0) {
          if (wave.awaitingHuman.length > 0) {
            state.status = "paused_human";
            state.parkReason = `所有无依赖分支已处理完毕，剩余 ${wave.awaitingHuman.length} 项正等待人类在拍板收件箱点选决策。`;
          } else {
            state.status = "parked_stalled";
            state.parkReason = "存在无法解锁的依赖循环或阻塞交付项，已优雅驻停待人工排查。";
          }
          break;
        }
        if (state.waveIndex >= state.maxWaves) {
          state.status = "budget_reached";
          state.parkReason = `已达到本次巡航最大波次安全上限（${state.maxWaves} 波次），已保存全部断点交接。`;
          break;
        }

        state.waveIndex += 1;
        state.activeWaveDeliverableIds = wave.ready.map((d) => d.id);
        state.updatedAt = Date.now();
        const beforeSig = objectiveProgressSignature(cur);
        const gitHead = readGitHead(cur.workspaceDir);
        const handoff = writeCleanRoomHandoff(cur, { gitHead, waveIndex: state.waveIndex });
        state.lastHandoffPath = handoff.filePath;
        this.deps.onStateChange?.(state);

        // 开启全新零污染上下文会话 ID（Clean-Room Relay）
        const cleanSessionId = `ap-w${state.waveIndex}-${cur.missionId}`;
        const escalateMode = state.consecutiveZeroDeltaWaves >= 1 && !state.escalatedOnce;
        if (escalateMode) state.escalatedOnce = true;

        const execRes = await this.deps.executeWave({
          waveIndex: state.waveIndex,
          cleanSessionId,
          rootSessionId: state.rootSessionId,
          botId: state.botId,
          contract: cur,
          deliverables: wave.ready,
          handoffMarkdown: handoff.content,
          escalateMode,
          signal: abort.signal,
        });

        if (abort.signal.aborted) {
          state.status = "stopped";
          break;
        }

        // 429 限流指数退避重试（绝不死循环，上限 3 次）
        if (execRes.rateLimited && rateLimitRetries < 3) {
          rateLimitRetries++;
          const waitMs = backoffBaseMs * Math.pow(2, rateLimitRetries - 1);
          await new Promise((r) => setTimeout(r, waitMs));
          state.waveIndex -= 1;
          continue;
        }
        rateLimitRetries = 0;

        // 波次完工后自动运行客观分级验证，并记录断点快照
        const refreshed = this.deps.missions.get(state.rootSessionId, workspaceDir) ?? cur;
        lastVerify = await runVerifyPipeline({
          contract: refreshed,
          workspaceDir: refreshed.workspaceDir ?? workspaceDir,
          maxLevel: "L2",
          resourceLocks: this.deps.resourceLocks ?? globalResourceLocks,
          evaluateVisual: this.deps.evaluateVisual,
        });
        this.deps.missions.appendProgress(
          state.rootSessionId,
          "autopilot",
          `Wave #${state.waveIndex} 结束（验证 ${lastVerify.ok ? "PASS" : "FAIL"} · ${lastVerify.highestLevelPassed}）`,
          workspaceDir,
        );
        await this.deps.onCheckpoint?.(refreshed, state.waveIndex);

        // 客观推进速率看门狗（Progress Velocity Watchdog）
        const afterContract = this.deps.missions.get(state.rootSessionId, workspaceDir) ?? refreshed;
        const afterSig = objectiveProgressSignature(afterContract);
        if (afterSig === beforeSig) {
          state.consecutiveZeroDeltaWaves += 1;
        } else {
          state.consecutiveZeroDeltaWaves = 0;
        }

        const nextHandoff = writeCleanRoomHandoff(afterContract, {
          gitHead: readGitHead(afterContract.workspaceDir),
          waveIndex: state.waveIndex,
          recentNote: execRes.summary ?? execRes.error,
        });
        state.lastHandoffPath = nextHandoff.filePath;

        if (state.consecutiveZeroDeltaWaves >= 2) {
          state.status = "parked_stalled";
          state.parkReason =
            `客观推进看门狗触发：连续 ${state.consecutiveZeroDeltaWaves} 个波次未产生新增翻绿交付或客观进展（已自动尝试策略升级），为防止空烧额度已优雅驻停。` +
            (execRes.error ? `最近异常：${execRes.error.slice(0, 140)}` : "");
          break;
        }
      }
    } catch (err) {
      state.status = abort.signal.aborted ? "stopped" : "parked_stalled";
      state.parkReason = err instanceof Error ? err.message : String(err);
    } finally {
      state.activeWaveDeliverableIds = [];
      state.finishedAt = Date.now();
      state.updatedAt = Date.now();
      const finalContract = this.deps.missions.get(state.rootSessionId, workspaceDir);
      if (finalContract) {
        state.deliverySummary = buildExecutiveDeliverySummary(finalContract, state, lastVerify);
      }
      this.deps.onStateChange?.(state);
      this.syncPowerLock();
      if (finalContract && state.status !== "stopped") {
        this.deps.onNotify?.(
          state.status === "completed" ? `✅ ${finalContract.title} 巡航交付完成` : `⏸ ${finalContract.title} 需要关注`,
          state.parkReason ?? `已完成 ${finalContract.deliverables.filter((d) => d.passes).length}/${finalContract.deliverables.length} 项交付`,
          state,
        );
      }
    }
    return state;
  }
}
