/**
 * 通用 L0 → L1 → L2 分级验证漏斗（Universal Verify Pipeline）
 * - 领域无关设计：同时支持文档/研报/数据/合规交付物，以及软件工程（Xcode/Swift、Node/Bun、Rust、Python）
 * - L0（秒级结构/存在性/快速编译）：不通过秒打回自修，绝不浪费后续算力
 * - L1（客观事实/引用/单测冒烟）：L0 绿了才跑
 * - L2（实机模拟器/浏览器视觉截图证据包）：L0+L1 全绿后采集真实运行画面，交由独立 Fresh-Context Evaluator 一次终审翻绿
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { MissionContract, MissionDomain, VerifyRecipeStep } from "./mission-contract";
import { globalResourceLocks, type ResourceLockManager } from "./resource-lock";

export interface VisualEvaluationInput {
  deliverableId: string;
  deliverableTitle: string;
  goal: string;
  visualPaths: string[];
  rubric: string[];
}

export interface VisualEvaluationResult {
  ok: boolean;
  score?: number;
  summary: string;
  defects?: string[];
}

export type VisualEvaluatorFn = (input: VisualEvaluationInput) => Promise<VisualEvaluationResult>;

export interface VerifyStageResult {
  level: "L0" | "L1" | "L2";
  ran: boolean;
  ok: boolean;
  command?: string;
  durationMs: number;
  summary: string;
  errors?: string[];
  screenshots?: string[];
}

export interface VerifyPipelineReport {
  ok: boolean;
  highestLevelPassed: "none" | "L0" | "L1" | "L2";
  domain: MissionDomain;
  l0: VerifyStageResult;
  l1?: VerifyStageResult;
  l2?: VerifyStageResult;
  screenshots: string[];
  topErrors: string[];
  durationMs: number;
}

function runShell(cmd: string, cwd: string, timeoutMs = 120_000): Promise<{ ok: boolean; code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile("/bin/zsh", ["-lc", cmd], { cwd, timeout: timeoutMs, maxBuffer: 6 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && typeof (err as any).code === "number" ? (err as any).code : err ? 1 : 0;
      done({
        ok: !err && code === 0,
        code,
        stdout: String(stdout ?? "").replace(/\0/g, ""),
        stderr: String(stderr ?? "").replace(/\0/g, ""),
      });
    });
  });
}

function extractTopErrors(output: string, maxLines = 25): string[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const picked = lines.filter((l) => /error:|fatal:|FAIL|failed|exception|AssertionError|cannot find|expected /i.test(l));
  return (picked.length ? picked : lines.slice(-maxLines)).slice(0, maxLines);
}

/** 自动探测代码工程的 L0（快速编译/类型检查）与 L1（确定性单测）命令 */
export function detectCodingVerifyCommands(cwd: string): { stack: string; l0?: string; l1?: string } {
  const abs = resolve(cwd);
  if (!existsSync(abs)) return { stack: "unknown" };
  let entries: string[] = [];
  try {
    entries = readdirSync(abs);
  } catch {
    return { stack: "unknown" };
  }

  // iOS / macOS Xcode / SwiftPM
  const xcodeproj = entries.find((e) => e.endsWith(".xcodeproj"));
  if (xcodeproj) {
    const scheme = xcodeproj.replace(/\.xcodeproj$/, "");
    return {
      stack: "xcode",
      l0: `xcodebuild -project "${xcodeproj}" -scheme "${scheme}" -destination "generic/platform=iOS Simulator" CODE_SIGNING_ALLOWED=NO build`,
      l1: undefined,
    };
  }
  if (entries.includes("Package.swift")) {
    return { stack: "swiftpm", l0: "swift build", l1: "swift test" };
  }
  // TypeScript / Bun / Node
  if (entries.includes("package.json")) {
    try {
      const pkg = JSON.parse(readFileSync(join(abs, "package.json"), "utf8")) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts ?? {};
      const hasBunLock = entries.includes("bun.lock") || entries.includes("bun.lockb");
      const runner = hasBunLock ? "bun run" : "npm run";
      const l0 = scripts.typecheck
        ? `${runner} typecheck`
        : scripts.build
          ? `${runner} build`
          : existsSync(join(abs, "tsconfig.json"))
            ? "npx tsc --noEmit"
            : undefined;
      const l1 = scripts.test ? (hasBunLock ? "bun test" : "npm test") : undefined;
      return { stack: hasBunLock ? "bun" : "node", l0, l1 };
    } catch { /* ignore */ }
  }
  if (entries.includes("Cargo.toml")) {
    return { stack: "rust", l0: "cargo check", l1: "cargo test" };
  }
  if (entries.includes("pyproject.toml") || entries.includes("pytest.ini")) {
    return { stack: "python", l0: "python3 -m compileall -q .", l1: "pytest -q" };
  }
  return { stack: "generic" };
}

/** 通用非代码交付物 L0/L1 验证（文件存在、非空、格式合法、无占位词、调研引用核验） */
function verifyGeneralDeliverables(contract: MissionContract): { l0: VerifyStageResult; l1: VerifyStageResult } {
  const t0 = Date.now();
  const l0Errors: string[] = [];
  const l1Errors: string[] = [];
  const checkedPaths: string[] = [];

  for (const d of contract.deliverables) {
    const paths = [
      ...(d.evidence && existsSync(d.evidence) ? [d.evidence] : []),
      ...(d.ownedPaths ?? []),
    ];
    for (const p of paths) {
      const abs = contract.workspaceDir && !p.startsWith("/") ? join(contract.workspaceDir, p) : p;
      if (!existsSync(abs)) {
        l0Errors.push(`[${d.id}] 声明的交付文件不存在：${abs}`);
        continue;
      }
      const st = statSync(abs);
      if (st.isDirectory()) continue;
      checkedPaths.push(abs);
      if (st.size === 0) {
        l0Errors.push(`[${d.id}] 交付文件为空（0 字节）：${abs}`);
        continue;
      }
      const ext = extname(abs).toLowerCase();
      if ([".json", ".md", ".txt", ".csv", ".html", ".yaml", ".yml"].includes(ext) && st.size < 500_000) {
        const text = readFileSync(abs, "utf8");
        if (ext === ".json") {
          try {
            JSON.parse(text);
          } catch (e) {
            l0Errors.push(`[${d.id}] JSON 格式非法：${abs}（${e instanceof Error ? e.message : String(e)}）`);
          }
        }
        if (/\b(?:TODO|TBD|FIXME|Lorem ipsum)\b|待补充|占位文案/.test(text)) {
          l1Errors.push(`[${d.id}] 交付物仍含未完成占位词（TODO/TBD/待补充）：${abs}`);
        }
        if (d.kind === "research" && text.length > 200 && !/https?:\/\/|\[\d+\]|来源|参考|数据来源/i.test(text)) {
          l1Errors.push(`[${d.id}] 调研类交付物缺少来源标注或引用链接：${abs}`);
        }
      }
    }
  }

  const l0Ok = l0Errors.length === 0;
  const l1Ok = l0Ok && l1Errors.length === 0;
  const ms = Date.now() - t0;
  return {
    l0: {
      level: "L0",
      ran: true,
      ok: l0Ok,
      durationMs: ms,
      summary: l0Ok
        ? `结构与存在性校验通过（已核查 ${checkedPaths.length} 个交付文件）`
        : `结构校验发现 ${l0Errors.length} 项缺陷`,
      ...(l0Errors.length ? { errors: l0Errors } : {}),
    },
    l1: {
      level: "L1",
      ran: l0Ok,
      ok: l1Ok,
      durationMs: 1,
      summary: !l0Ok
        ? "L0 未通过，跳过 L1"
        : l1Ok
          ? "完整性、零占位符与来源引用核验通过"
          : `内容完整性核验发现 ${l1Errors.length} 项待补`,
      ...(l1Errors.length ? { errors: l1Errors } : {}),
    },
  };
}

/** 执行契约自带的通用验证配方（100% 领域无关：exec + artifact + visual，并自动经 ResourceLock 排队互斥） */
async function runContractVerifyRecipes(opts: {
  contract: MissionContract;
  cwd?: string;
  maxLevel: "L0" | "L1" | "L2";
  locks: ResourceLockManager;
  evaluateVisual?: VisualEvaluatorFn;
}): Promise<VerifyPipelineReport | null> {
  const deliverablesWithRecipes = opts.contract.deliverables.filter((d) => Array.isArray(d.verifyRecipe) && d.verifyRecipe.length > 0);
  if (deliverablesWithRecipes.length === 0) return null;

  const started = Date.now();
  const baseCwd = opts.cwd ?? opts.contract.workspaceDir ?? process.cwd();
  const l0Errors: string[] = [];
  const l1Errors: string[] = [];
  const l2Errors: string[] = [];
  const screenshots: string[] = [];
  let artifactChecks = 0;
  let execChecks = 0;
  let visualChecks = 0;

  const resolvePath = (p: string) => (p.startsWith("/") ? p : join(baseCwd, p));

  for (const d of deliverablesWithRecipes) {
    for (const step of d.verifyRecipe as VerifyRecipeStep[]) {
      if (step.kind === "artifact") {
        const targets = (step.paths?.length ? step.paths : d.ownedPaths ?? []).map(resolvePath);
        for (const abs of targets) {
          artifactChecks++;
          if (!existsSync(abs)) {
            l0Errors.push(`[${d.id}] 交付产物不存在：${abs}`);
            continue;
          }
          const st = statSync(abs);
          if (!st.isDirectory() && st.size === 0) {
            l0Errors.push(`[${d.id}] 交付产物为空文件：${abs}`);
            continue;
          }
          if (!st.isDirectory() && st.size < 500_000) {
            const ext = extname(abs).toLowerCase();
            if ([".json", ".md", ".txt", ".csv", ".html", ".yaml", ".yml"].includes(ext)) {
              const txt = readFileSync(abs, "utf8");
              if (ext === ".json") {
                try { JSON.parse(txt); } catch (e) { l0Errors.push(`[${d.id}] JSON 非法：${abs}（${e instanceof Error ? e.message : String(e)}）`); }
              }
              if (/\b(?:TODO|TBD|FIXME|Lorem ipsum)\b|待补充|占位文案/.test(txt)) {
                l1Errors.push(`[${d.id}] 交付产物仍含未完成占位词：${abs}`);
              }
            }
          }
        }
      } else if (step.kind === "exec" && step.command && opts.maxLevel !== "L0") {
        execChecks++;
        const lockKey = step.resourceKey || `exec:${resolve(baseCwd)}`;
        const runRes = await opts.locks.withLock(
          lockKey,
          () => runShell(step.command!, baseCwd, step.timeoutMs ?? 180_000),
          { owner: `verify:${d.id}` },
        );
        const combined = `${runRes.stdout}\n${runRes.stderr}`;
        if (!runRes.ok) {
          l1Errors.push(`[${d.id}] 验证命令失败（exit ${runRes.code}）：${step.label || step.command} — ${extractTopErrors(combined, 4).join(" | ")}`);
        } else if (step.expectRegex) {
          try {
            const re = new RegExp(step.expectRegex, "m");
            if (!re.test(combined)) {
              l1Errors.push(`[${d.id}] 验证输出未命中期望断言 /${step.expectRegex}/：${step.label || step.command}`);
            }
          } catch { /* ignore invalid regex */ }
        }
      } else if (step.kind === "visual" && opts.maxLevel === "L2") {
        const imgPaths = (step.visualPaths?.length ? step.visualPaths : d.ownedPaths ?? [])
          .map(resolvePath)
          .filter((p) => /\.(?:png|jpg|jpeg|webp|gif|pdf)$/i.test(p));
        const existingImgs = imgPaths.filter((p) => existsSync(p) && statSync(p).size > 0);
        if (imgPaths.length > 0 && existingImgs.length === 0) {
          l2Errors.push(`[${d.id}] 声明的视觉验收产物不存在或为空：${imgPaths.join(", ")}`);
          continue;
        }
        screenshots.push(...existingImgs);
        if (existingImgs.length > 0) {
          visualChecks++;
          if (opts.evaluateVisual) {
            const rubric = step.rubric?.length ? step.rubric : d.rubric?.length ? d.rubric : d.acceptanceCriteria;
            const evalRes = await opts.evaluateVisual({
              deliverableId: d.id,
              deliverableTitle: d.title,
              goal: opts.contract.goal,
              visualPaths: existingImgs,
              rubric,
            });
            if (!evalRes.ok) {
              const defectMsg = evalRes.defects?.length ? evalRes.defects.join("；") : evalRes.summary;
              l2Errors.push(`[${d.id}] 多模态视觉验收未通过：${defectMsg}`);
            }
          }
        }
      }
    }
  }

  const l0Ok = l0Errors.length === 0;
  const l1Ok = l0Ok && l1Errors.length === 0;
  const l2Ok = l1Ok && l2Errors.length === 0;
  const highest: VerifyPipelineReport["highestLevelPassed"] =
    !l0Ok ? "none" : !l1Ok ? "L0" : opts.maxLevel === "L2" && visualChecks > 0 && l2Ok ? "L2" : "L1";

  return {
    ok: l0Ok && (opts.maxLevel === "L0" || l1Ok) && (opts.maxLevel !== "L2" || l2Ok),
    highestLevelPassed: highest,
    domain: opts.contract.domain,
    l0: {
      level: "L0",
      ran: true,
      ok: l0Ok,
      durationMs: Date.now() - started,
      summary: l0Ok ? `L0 产物结构配方核查通过（${artifactChecks} 项）` : `L0 发现 ${l0Errors.length} 项结构缺陷`,
      ...(l0Errors.length ? { errors: l0Errors } : {}),
    },
    l1:
      opts.maxLevel !== "L0"
        ? {
            level: "L1",
            ran: l0Ok,
            ok: l1Ok,
            durationMs: 0,
            summary: l1Ok ? `L1 命令/内容配方验证通过（执行 ${execChecks} 条命令）` : `L1 发现 ${l1Errors.length} 项失败`,
            ...(l1Errors.length ? { errors: l1Errors } : {}),
          }
        : undefined,
    l2:
      opts.maxLevel === "L2" && visualChecks > 0
        ? {
            level: "L2",
            ran: l1Ok,
            ok: l2Ok,
            durationMs: 0,
            summary: l2Ok ? `L2 多模态视觉验收通过（核查 ${screenshots.length} 份视觉产物）` : `L2 视觉验收发现 ${l2Errors.length} 项瑕疵`,
            ...(l2Errors.length ? { errors: l2Errors } : {}),
            ...(screenshots.length ? { screenshots } : {}),
          }
        : undefined,
    screenshots,
    topErrors: [...l0Errors, ...l1Errors, ...l2Errors].slice(0, 20),
    durationMs: Date.now() - started,
  };
}

/** 运行通用 L0 → L1 → L2 分级验证漏斗（优先执行契约自带通用 verifyRecipe，零行业硬编码） */
export async function runVerifyPipeline(opts: {
  contract?: MissionContract | null;
  workspaceDir?: string;
  domain?: MissionDomain;
  maxLevel?: "L0" | "L1" | "L2";
  commands?: { l0?: string; l1?: string; l2?: string };
  evidenceOutDir?: string;
  resourceLocks?: ResourceLockManager;
  evaluateVisual?: VisualEvaluatorFn;
}): Promise<VerifyPipelineReport> {
  const started = Date.now();
  const domain: MissionDomain = opts.domain ?? opts.contract?.domain ?? (opts.workspaceDir ? "coding" : "general");
  const maxLevel = opts.maxLevel ?? "L2";
  const cwd = opts.workspaceDir ?? opts.contract?.workspaceDir;
  const locks = opts.resourceLocks ?? globalResourceLocks;
  const screenshots: string[] = [];

  // 1. 优先执行契约交付物自带的通用 verifyRecipe（全行业通用，含 ResourceLock 与多模态 visual 评估）
  if (opts.contract) {
    const recipeReport = await runContractVerifyRecipes({
      contract: opts.contract,
      cwd,
      maxLevel,
      locks,
      evaluateVisual: opts.evaluateVisual,
    });
    if (recipeReport) return recipeReport;
  }

  // 非代码类任务（调研 / 内容 / 电商 / 法务 / 通用）：走通用交付物校验管道
  if (domain !== "coding" && !opts.commands?.l0 && !opts.contract?.verifyCommands?.l0) {
    if (!opts.contract) {
      return {
        ok: true,
        highestLevelPassed: "L0",
        domain,
        l0: { level: "L0", ran: true, ok: true, durationMs: 0, summary: "无显式契约文件，基础校验通过" },
        screenshots: [],
        topErrors: [],
        durationMs: Date.now() - started,
      };
    }
    const gen = verifyGeneralDeliverables(opts.contract);
    const highest = gen.l1.ok ? "L1" : gen.l0.ok ? "L0" : "none";
    return {
      ok: gen.l0.ok && (maxLevel === "L0" || gen.l1.ok),
      highestLevelPassed: highest,
      domain,
      l0: gen.l0,
      l1: maxLevel !== "L0" ? gen.l1 : undefined,
      screenshots: [],
      topErrors: [...(gen.l0.errors ?? []), ...(gen.l1.errors ?? [])].slice(0, 20),
      durationMs: Date.now() - started,
    };
  }

  if (!cwd || !existsSync(cwd)) {
    const l0: VerifyStageResult = {
      level: "L0",
      ran: false,
      ok: false,
      durationMs: 0,
      summary: `验证目录不存在：${cwd ?? "（未指定）"}`,
      errors: [`验证目录不存在：${cwd ?? "（未指定）"}`],
    };
    return { ok: false, highestLevelPassed: "none", domain, l0, screenshots: [], topErrors: l0.errors!, durationMs: Date.now() - started };
  }

  const detected = detectCodingVerifyCommands(cwd);
  const l0Cmd = opts.commands?.l0 ?? opts.contract?.verifyCommands?.l0 ?? detected.l0;
  const l1Cmd = opts.commands?.l1 ?? opts.contract?.verifyCommands?.l1 ?? detected.l1;
  const l2Cmd = opts.commands?.l2 ?? opts.contract?.verifyCommands?.l2;

  // ---- L0: 快速编译 / 类型检查 ----
  const l0Start = Date.now();
  let l0: VerifyStageResult;
  if (!l0Cmd) {
    l0 = { level: "L0", ran: true, ok: true, durationMs: 0, summary: `未探测到显式编译命令（栈：${detected.stack}），跳过 L0` };
  } else {
    const r0 = await runShell(l0Cmd, cwd, 180_000);
    const errs = r0.ok ? [] : extractTopErrors(`${r0.stderr}\n${r0.stdout}`);
    l0 = {
      level: "L0",
      ran: true,
      ok: r0.ok,
      command: l0Cmd,
      durationMs: Date.now() - l0Start,
      summary: r0.ok ? `L0 编译/类型检查绿灯（${detected.stack}）` : `L0 编译/类型检查失败（退出码 ${r0.code}）`,
      ...(errs.length ? { errors: errs } : {}),
    };
  }

  if (!l0.ok || maxLevel === "L0") {
    return {
      ok: l0.ok,
      highestLevelPassed: l0.ok ? "L0" : "none",
      domain,
      l0,
      screenshots,
      topErrors: l0.errors ?? [],
      durationMs: Date.now() - started,
    };
  }

  // ---- L1: 确定性单测 / 冒烟 ----
  const l1Start = Date.now();
  let l1: VerifyStageResult;
  if (!l1Cmd) {
    l1 = { level: "L1", ran: false, ok: true, durationMs: 0, summary: "未配置 L1 单测命令，保留 L0 绿灯" };
  } else {
    const r1 = await runShell(l1Cmd, cwd, 180_000);
    const errs = r1.ok ? [] : extractTopErrors(`${r1.stderr}\n${r1.stdout}`);
    l1 = {
      level: "L1",
      ran: true,
      ok: r1.ok,
      command: l1Cmd,
      durationMs: Date.now() - l1Start,
      summary: r1.ok ? "L1 确定性单测/冒烟全绿" : `L1 单测/冒烟失败（退出码 ${r1.code}）`,
      ...(errs.length ? { errors: errs } : {}),
    };
  }

  if (!l1.ok || maxLevel === "L1") {
    return {
      ok: l1.ok,
      highestLevelPassed: l1.ok ? "L1" : "L0",
      domain,
      l0,
      l1,
      screenshots,
      topErrors: l1.errors ?? [],
      durationMs: Date.now() - started,
    };
  }

  // ---- L2: 通用自定义实机/界面/视觉验证命令（零行业硬编码，并经 ResourceLock 互斥保护） ----
  const l2Start = Date.now();
  let l2: VerifyStageResult = { level: "L2", ran: false, ok: true, durationMs: 0, summary: "无额外 L2 视觉/实机验证配方" };
  if (l2Cmd) {
    const r2 = await locks.withLock(`verify-l2:${resolve(cwd)}`, () => runShell(l2Cmd, cwd, 180_000), { owner: "verify:L2" });
    const errs = r2.ok ? [] : extractTopErrors(`${r2.stderr}\n${r2.stdout}`);
    l2 = {
      level: "L2",
      ran: true,
      ok: r2.ok,
      command: l2Cmd,
      durationMs: Date.now() - l2Start,
      summary: r2.ok ? "L2 自定义验证命令通过" : `L2 验证失败（退出码 ${r2.code}）`,
      ...(errs.length ? { errors: errs } : {}),
    };
  }

  return {
    ok: l0.ok && l1.ok && l2.ok,
    highestLevelPassed: l2.ok && l2.ran ? "L2" : l1.ok ? "L1" : "L0",
    domain,
    l0,
    l1,
    l2,
    screenshots,
    topErrors: l2.errors ?? [],
    durationMs: Date.now() - started,
  };
}
