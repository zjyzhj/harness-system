/**
 * 通用交付契约内核（Universal MissionContract）
 * 融合三大生产级范式：
 * - Anthropic Default-FAIL Contract：所有交付项默认 passes=false，仅客观验证器或独立无偏 Evaluator 有权翻绿
 * - OpenCode 防压缩失忆教训 + OpenHands keep_first 锚点：持久化在聊天历史之外，上下文压缩永不丢失目标与已完成态
 * - Paperclip Goal Ancestry + 单一真相投影：自动单向投影到聊天 Todo 进度条、看板与群聊动态流
 *
 * 100% 领域无关：适用于深度调研、跨境选品、内容矩阵、法务合规、桌面自动化及软件研发。
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

export type MissionDomain = "general" | "research" | "content" | "commerce" | "audit" | "ops" | "coding";
export type DeliverableKind = "artifact" | "research" | "code" | "action" | "decision";

/** 通用验证配方步骤（100% 领域无关：命令检查 / 产物结构检查 / 多模态视觉验收） */
export interface VerifyRecipeStep {
  kind: "exec" | "artifact" | "visual";
  /** 可选：人类可读说明 */
  label?: string;
  /** exec：要执行的验证命令 */
  command?: string;
  /** exec：期望 stdout/stderr 命中的正则（可选） */
  expectRegex?: string;
  /** artifact：要校验的文件路径列表 */
  paths?: string[];
  /** visual：要交由多模态评估器审查的图片/截图/渲染产物路径 */
  visualPaths?: string[];
  /** visual/artifact：客观验收评分维度 */
  rubric?: string[];
  /** 本地共享资源互斥键（如 repo:/path、device:default、browser:default），执行时自动持有 ResourceLock */
  resourceKey?: string;
  /** 单步超时毫秒数 */
  timeoutMs?: number;
}

export interface MissionDeliverable {
  id: string;
  title: string;
  kind: DeliverableKind;
  acceptanceCriteria: string[];
  /** 可选：依赖的前置交付物 ID（驱动 Wave 并行波次与非阻塞 DAG 绕行） */
  dependsOn?: string[];
  /** 可选：规格先行的可度量质量/视觉/合规评分细则（Rubric-First） */
  rubric?: string[];
  /** 可选：交付物自带的通用验证配方（exec / artifact / visual） */
  verifyRecipe?: VerifyRecipeStep[];
  /** 可选：该交付物归属的文件/目录路径（多 Agent 并行时防写冲突与 L0 存在性校验） */
  ownedPaths?: string[];
  /** 可选：负责该交付物的岗位/角色名 */
  ownerRole?: string;
  /** 若当前分支命中人工拍板门禁，记录挂起的决策 ID（非阻塞绕行） */
  awaitingDecisionId?: string;
  /** 自动返工重试计数 */
  retryCount?: number;
  /** Default-FAIL：默认 false，仅验证器或独立 Evaluator 签发通过后翻转 true */
  passes: boolean;
  /** 交付物路径或结构化通过证据 */
  evidence?: string;
  /** 最近一次未通过的根因说明 */
  lastError?: string;
  verifiedAt?: number;
}

export interface MissionVerifySnapshot {
  level: "L0" | "L1" | "L2";
  ok: boolean;
  summary: string;
  screenshots?: string[];
  at: number;
}

export interface MissionProgressEntry {
  at: number;
  actor: string;
  note: string;
}

export interface MissionContract {
  missionId: string;
  sessionId: string;
  title: string;
  /** Goal Ancestry：最高层用户目标，子任务永不跑偏 */
  goal: string;
  domain: MissionDomain;
  workspaceDir?: string;
  specPath?: string;
  verifyCommands?: { l0?: string; l1?: string; l2?: string };
  deliverables: MissionDeliverable[];
  latestVerify?: MissionVerifySnapshot;
  progressLog: MissionProgressEntry[];
  createdAt: number;
  updatedAt: number;
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
}

export class MissionContractStore {
  private dir: string;

  constructor(homeDir: string) {
    this.dir = join(homeDir, "missions");
    mkdirSync(this.dir, { recursive: true });
  }

  private sessionFile(sessionId: string): string {
    return join(this.dir, `${safeId(sessionId)}.json`);
  }

  private projectMirrorFile(workspaceDir?: string): string | null {
    if (!workspaceDir) return null;
    const abs = resolve(workspaceDir);
    if (!existsSync(abs)) return null;
    return join(abs, ".harness", "mission.json");
  }

  get(sessionId: string, workspaceDir?: string): MissionContract | null {
    const bySession = readJsonSafe<MissionContract | null>(this.sessionFile(sessionId), null);
    if (bySession && bySession.missionId) return bySession;
    const mirror = this.projectMirrorFile(workspaceDir);
    if (mirror && existsSync(mirror)) {
      const fromProj = readJsonSafe<MissionContract | null>(mirror, null);
      if (fromProj && fromProj.missionId) return fromProj;
    }
    return null;
  }

  list(limit = 20): MissionContract[] {
    if (!existsSync(this.dir)) return [];
    const files = readdirSync(this.dir).filter((f) => f.endsWith(".json"));
    const items: MissionContract[] = [];
    for (const f of files) {
      const rec = readJsonSafe<MissionContract | null>(join(this.dir, f), null);
      if (rec && rec.missionId) items.push(rec);
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  }

  save(contract: MissionContract): MissionContract {
    const next: MissionContract = {
      ...contract,
      progressLog: (contract.progressLog ?? []).slice(-30),
      updatedAt: Date.now(),
    };
    writeJsonAtomic(this.sessionFile(next.sessionId), next);
    const mirror = this.projectMirrorFile(next.workspaceDir);
    if (mirror) {
      try {
        const existingMirror = readJsonSafe<MissionContract | null>(mirror, null);
        // 子委派 b2b 会话不得覆盖父级主控会话已落盘的 .harness/mission.json 权威契约
        const isChildClobberingParent =
          next.sessionId.startsWith("b2b-") &&
          Boolean(existingMirror?.sessionId) &&
          !existingMirror!.sessionId.startsWith("b2b-") &&
          existingMirror!.sessionId !== next.sessionId;
        if (!isChildClobberingParent) {
          mkdirSync(join(resolve(next.workspaceDir!), ".harness"), { recursive: true });
          writeJsonAtomic(mirror, next);
        }
      } catch { /* 工作目录只读或临时目录时忽略镜像写入 */ }
    }
    return next;
  }

  /** 初始化通用交付契约：所有交付项强制 Default-FAIL (passes: false) */
  init(input: {
    sessionId: string;
    title: string;
    goal: string;
    domain?: MissionDomain;
    workspaceDir?: string;
    specPath?: string;
    verifyCommands?: { l0?: string; l1?: string; l2?: string };
    deliverables: Array<{
      id?: string;
      title: string;
      kind?: DeliverableKind;
      acceptanceCriteria?: string[];
      dependsOn?: string[];
      rubric?: string[];
      verifyRecipe?: VerifyRecipeStep[];
      ownedPaths?: string[];
      ownerRole?: string;
    }>;
    actor?: string;
  }): MissionContract {
    const now = Date.now();
    const deliverables: MissionDeliverable[] = input.deliverables
      .map((d, i) => ({
        id: (d.id || `D${i + 1}`).trim(),
        title: String(d.title || "").trim(),
        kind: d.kind ?? (input.domain === "coding" ? "code" : input.domain === "research" ? "research" : "artifact"),
        acceptanceCriteria: (d.acceptanceCriteria ?? []).map((x) => String(x).trim()).filter(Boolean),
        ...(d.dependsOn?.length ? { dependsOn: d.dependsOn.map((x) => String(x).trim()).filter(Boolean) } : {}),
        ...(d.rubric?.length ? { rubric: d.rubric.map((x) => String(x).trim()).filter(Boolean) } : {}),
        ...(d.verifyRecipe?.length ? { verifyRecipe: d.verifyRecipe } : {}),
        ...(d.ownedPaths?.length ? { ownedPaths: d.ownedPaths.map(String) } : {}),
        ...(d.ownerRole ? { ownerRole: String(d.ownerRole) } : {}),
        // Default-FAIL 硬规则：新建交付项一律从 false 开始
        passes: false,
      }))
      .filter((d) => d.title.length > 0);

    const contract: MissionContract = {
      missionId: `mis_${now.toString(36)}_${randomUUID().slice(0, 6)}`,
      sessionId: input.sessionId,
      title: input.title.trim() || input.goal.slice(0, 48),
      goal: input.goal.trim(),
      domain: input.domain ?? "general",
      ...(input.workspaceDir ? { workspaceDir: resolve(input.workspaceDir) } : {}),
      ...(input.specPath ? { specPath: input.specPath } : {}),
      ...(input.verifyCommands ? { verifyCommands: input.verifyCommands } : {}),
      deliverables,
      progressLog: [{ at: now, actor: input.actor || "system", note: `初始化交付契约（共 ${deliverables.length} 项，全部默认待验收）` }],
      createdAt: now,
      updatedAt: now,
    };
    return this.save(contract);
  }

  /** 仅验证流水线或独立 Evaluator 调用：按真实证据翻转 passes 状态 */
  applyEvaluations(
    sessionId: string,
    updates: Array<{ id: string; passes: boolean; evidence?: string; lastError?: string }>,
    opts?: { actor?: string; verify?: MissionVerifySnapshot; workspaceDir?: string },
  ): MissionContract | null {
    const cur = this.get(sessionId, opts?.workspaceDir);
    if (!cur) return null;
    const now = Date.now();
    const map = new Map(updates.map((u) => [u.id.trim().toLowerCase(), u]));
    let passedDelta = 0;
    const nextDeliverables = cur.deliverables.map((d) => {
      const hit = map.get(d.id.toLowerCase()) ?? map.get(d.title.toLowerCase());
      if (!hit) return d;
      if (hit.passes && !d.passes) passedDelta++;
      return {
        ...d,
        passes: Boolean(hit.passes),
        evidence: hit.evidence ?? d.evidence,
        lastError: hit.passes ? undefined : (hit.lastError ?? d.lastError),
        verifiedAt: now,
      };
    });
    const passedCount = nextDeliverables.filter((d) => d.passes).length;
    const note = opts?.verify
      ? `执行 ${opts.verify.level} 验证（${opts.verify.ok ? "通过" : "未通过"}）· 契约通过 ${passedCount}/${nextDeliverables.length}`
      : `验收更新（新增通过 ${passedDelta} 项）· 当前 ${passedCount}/${nextDeliverables.length}`;
    return this.save({
      ...cur,
      deliverables: nextDeliverables,
      ...(opts?.verify ? { latestVerify: opts.verify } : {}),
      progressLog: [...cur.progressLog, { at: now, actor: opts?.actor || "evaluator", note }],
    });
  }

  appendProgress(sessionId: string, actor: string, note: string, workspaceDir?: string): MissionContract | null {
    const cur = this.get(sessionId, workspaceDir);
    if (!cur) return null;
    return this.save({
      ...cur,
      progressLog: [...cur.progressLog, { at: Date.now(), actor, note: note.slice(0, 260) }],
    });
  }

  /** 将某个交付物分支标记为等待人类异步拍板（不阻塞其它无依赖分支） */
  markAwaitingDecision(
    sessionId: string,
    deliverableId: string,
    decisionId: string,
    workspaceDir?: string,
  ): MissionContract | null {
    const cur = this.get(sessionId, workspaceDir);
    if (!cur) return null;
    const nextDeliverables = cur.deliverables.map((d) =>
      d.id.toLowerCase() === deliverableId.trim().toLowerCase()
        ? { ...d, awaitingDecisionId: decisionId }
        : d,
    );
    return this.save({
      ...cur,
      deliverables: nextDeliverables,
      progressLog: [...cur.progressLog, { at: Date.now(), actor: "human-gate", note: `交付项 ${deliverableId} 挂起等待异步拍板（${decisionId}），其余分支继续推进` }],
    });
  }

  /** 用户拍板完成后解除对应分支的挂起态 */
  clearAwaitingDecision(
    sessionId: string,
    decisionId: string,
    resolutionNote: string,
    workspaceDir?: string,
  ): MissionContract | null {
    const cur = this.get(sessionId, workspaceDir);
    if (!cur) return null;
    let touched = false;
    const nextDeliverables = cur.deliverables.map((d) => {
      if (d.awaitingDecisionId !== decisionId) return d;
      touched = true;
      const copy = { ...d };
      delete copy.awaitingDecisionId;
      return copy;
    });
    if (!touched) return cur;
    return this.save({
      ...cur,
      deliverables: nextDeliverables,
      progressLog: [...cur.progressLog, { at: Date.now(), actor: "human-gate", note: `已收到人类拍板（${decisionId}）：${resolutionNote.slice(0, 140)}` }],
    });
  }
}

/** 计算当前可安全并行推进的下一波次（Wave）：遵循 dependsOn 依赖图、跳过 awaitingDecisionId，并按 ownedPaths 排重防写冲突 */
export function computeReadyWave(
  contract: MissionContract,
  maxParallel = 3,
): {
  ready: MissionDeliverable[];
  awaitingHuman: MissionDeliverable[];
  blocked: MissionDeliverable[];
  passed: MissionDeliverable[];
} {
  const passedIds = new Set(contract.deliverables.filter((d) => d.passes).map((d) => d.id.toLowerCase()));
  const passed: MissionDeliverable[] = [];
  const awaitingHuman: MissionDeliverable[] = [];
  const blocked: MissionDeliverable[] = [];
  const candidates: MissionDeliverable[] = [];

  for (const d of contract.deliverables) {
    if (d.passes) {
      passed.push(d);
      continue;
    }
    if (d.awaitingDecisionId) {
      awaitingHuman.push(d);
      continue;
    }
    const deps = d.dependsOn ?? [];
    const depsMet = deps.every((dep) => passedIds.has(dep.toLowerCase()));
    if (!depsMet) {
      blocked.push(d);
      continue;
    }
    candidates.push(d);
  }

  // 路径冲突检测：同波次并行项的 ownedPaths 不能重叠（无 ownedPaths 声明时仅允许单独串行或首个并行）
  const ready: MissionDeliverable[] = [];
  const claimedPaths: string[] = [];
  const pathsOverlap = (a: string, b: string) => {
    const na = a.replace(/\/+$/, "").toLowerCase();
    const nb = b.replace(/\/+$/, "").toLowerCase();
    return na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
  };

  for (const cand of candidates) {
    if (ready.length >= Math.max(1, maxParallel)) break;
    const own = (cand.ownedPaths ?? []).map((p) => p.trim()).filter(Boolean);
    if (ready.length === 0) {
      ready.push(cand);
      claimedPaths.push(...own);
      continue;
    }
    if (own.length === 0 || claimedPaths.length === 0) continue;
    const conflict = own.some((p) => claimedPaths.some((c) => pathsOverlap(p, c)));
    if (!conflict) {
      ready.push(cand);
      claimedPaths.push(...own);
    }
  }

  return { ready, awaitingHuman, blocked, passed };
}

/** 生成确定性 Clean-Room 跨里程碑交接摘要（严格 <= 1500 字，供全新零污染上下文会话水合） */
export function buildCleanRoomHandoff(
  contract: MissionContract,
  opts?: { gitHead?: string; recentNote?: string; waveIndex?: number },
): string {
  const wave = computeReadyWave(contract);
  const lines: string[] = [
    `# Clean-Room Milestone Handoff · ${contract.title}`,
    `- Mission ID: ${contract.missionId} | Domain: ${contract.domain} | Wave: #${opts?.waveIndex ?? 1}`,
    `- Goal: ${contract.goal.slice(0, 220)}`,
    ...(contract.workspaceDir ? [`- Workspace: ${contract.workspaceDir}`] : []),
    ...(opts?.gitHead ? [`- Git HEAD: ${opts.gitHead}`] : []),
    "",
    `## 已验证通过（${wave.passed.length}/${contract.deliverables.length}）`,
    ...(wave.passed.length
      ? wave.passed.map((d) => `- ✅ [${d.id}] ${d.title}${d.evidence ? ` — ${d.evidence.slice(0, 80)}` : ""}`)
      : ["- （尚无已翻绿项）"]),
    "",
    `## 当前待推进波次（Ready Wave: ${wave.ready.length} 项）`,
    ...(wave.ready.length
      ? wave.ready.map(
          (d) =>
            `- ⏳ [${d.id}] ${d.title}${d.rubric?.length ? ` | Rubric: ${d.rubric.slice(0, 3).join("；")}` : ""}${d.lastError ? ` | 上轮缺陷: ${d.lastError.slice(0, 90)}` : ""}`,
        )
      : ["- （无立即就绪项）"]),
  ];
  if (wave.awaitingHuman.length) {
    lines.push("", `## 挂起待人类拍板（不阻塞其它分支）`, ...wave.awaitingHuman.map((d) => `- ⏸ [${d.id}] ${d.title}（决策 ${d.awaitingDecisionId}）`));
  }
  if (contract.latestVerify) {
    lines.push("", `## 最近客观验证`, `- ${contract.latestVerify.level} ${contract.latestVerify.ok ? "PASS" : "FAIL"}: ${contract.latestVerify.summary.slice(0, 140)}`);
  }
  if (opts?.recentNote) {
    lines.push("", `## 交接备注`, opts.recentNote.slice(0, 220));
  }
  const text = lines.join("\n").trim();
  return text.length > 1500 ? `${text.slice(0, 1488)}\n…(已截断)` : text;
}

/** 将 Clean-Room 交接摘要原子落盘至 <workspaceDir>/.harness/handoff.md */
export function writeCleanRoomHandoff(
  contract: MissionContract,
  opts?: { gitHead?: string; recentNote?: string; waveIndex?: number },
): { content: string; filePath?: string } {
  const content = buildCleanRoomHandoff(contract, opts);
  if (!contract.workspaceDir || !existsSync(resolve(contract.workspaceDir))) {
    return { content };
  }
  try {
    const dir = join(resolve(contract.workspaceDir), ".harness");
    mkdirSync(dir, { recursive: true });
    const filePath = join(dir, "handoff.md");
    writeFileSync(filePath, content, "utf8");
    return { content, filePath };
  } catch {
    return { content };
  }
}

/** 自动单向投影为 SessionTodoLedger 步骤数组（单一真相源，杜绝手工记两套账） */
export function projectContractToTodoSteps(
  contract: MissionContract,
): Array<{ id: string; title: string; status: "pending" | "in_progress" | "done" | "failed"; note?: string }> {
  let foundActive = false;
  return contract.deliverables.map((d) => {
    if (d.passes) {
      return { id: d.id, title: d.title, status: "done", ...(d.evidence ? { note: d.evidence.slice(0, 120) } : {}) };
    }
    if (d.lastError) {
      return { id: d.id, title: d.title, status: "failed", note: d.lastError.slice(0, 140) };
    }
    if (!foundActive) {
      foundActive = true;
      return { id: d.id, title: d.title, status: "in_progress" };
    }
    return { id: d.id, title: d.title, status: "pending" };
  });
}

/** 生成 keep_first 目标锚点（上下文压缩永不丢失，借鉴 Manus Recitation + OpenHands keep_first） */
export function formatMissionAnchor(contract: MissionContract): string {
  const total = contract.deliverables.length;
  const passed = contract.deliverables.filter((d) => d.passes).length;
  const lines = contract.deliverables.map((d) => {
    const icon = d.passes ? "✅" : d.lastError ? "❌" : "⬜";
    const extra = d.passes && d.evidence ? `（证据：${d.evidence.slice(0, 60)}）` : d.lastError ? `（阻断：${d.lastError.slice(0, 70)}）` : "";
    return `  ${icon} [${d.id}] ${d.title}${extra}`;
  });
  const verifyLine = contract.latestVerify
    ? `\n最近验证：${contract.latestVerify.level} ${contract.latestVerify.ok ? "✅ 通过" : "❌ 未通过"} — ${contract.latestVerify.summary.slice(0, 120)}`
    : "";
  return (
    `【当前交付契约（唯一真相源 · ${passed}/${total} 已通过 · 禁止在全部通过前提前宣称完工）】\n` +
    `终极目标：${contract.goal.slice(0, 220)}${contract.specPath ? `\n规格文件：${contract.specPath}` : ""}\n` +
    `${lines.join("\n")}${verifyLine}`
  );
}
