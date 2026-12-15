import React, { useEffect, useState } from "react";
import {
  Shield,
  Fingerprint,
  Plane,
  FlaskConical,
  Cpu,
  HardDrive,
  Camera,
  RotateCcw,
  Database,
  Copy,
  RefreshCw,
  Plug,
  Check,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

interface GovernorState {
  maxDailyTokens: number;
  maxSessionTurns: number;
  maxToolRoundsPerTurn?: number;
  airGapMode: boolean;
  dryRunMode: boolean;
  requireTouchIdHighRisk: boolean;
  autoRouteFastModel: boolean;
  seatbeltSandbox: boolean;
  autoSnapshotBeforeShell: boolean;
  delegationIdleTimeoutSec?: number;
  delegationMaxTimeoutMin?: number;
  preferMatureCliForCoding?: boolean;
  enableSmartTierRouting?: boolean;
  maxParallelSubagents?: number;
  fastProviderId?: string;
  codingProviderId?: string;
  oracleProviderId?: string;
  defaultCodingEngine?: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli";
}

interface RouterSnapState {
  preferMatureCliForCoding: boolean;
  enableSmartTierRouting: boolean;
  maxParallelSubagents: number;
  tiers: {
    fast: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
    coding: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
    oracle: { providerId: string; name: string; model?: string; reason: string; pinned?: boolean } | null;
  };
  readyClis: Array<{ id: string; label: string; healthy: boolean; cooldownSecLeft: number; lastError?: string; rankScore: number }>;
}

interface UpstreamSdkSnapState {
  defaultEngine: "opencode-sdk" | "codex-sdk" | "claude-sdk" | "local-cli";
  packages: Array<{
    id: "opencode-sdk" | "codex-sdk" | "claude-sdk";
    label: string;
    npmPackages: string[];
    version: string;
    binaryReady: boolean;
    binaryPath?: string;
    supportsCustomBaseUrl: boolean;
    license: string;
  }>;
}

interface ProviderOptionItem {
  id: string;
  name: string;
  model?: string;
  kind?: string;
}

interface WsSnap {
  id: string;
  label: string;
  workspaceDir: string;
  cow: boolean;
  fileCount: number;
  createdAt: number;
}

export function ExtremeGovernancePanel() {
  const pushToast = useAppStore((s) => s.pushToast);
  const [gov, setGov] = useState<GovernorState | null>(null);
  const [touchIdAvail, setTouchIdAvail] = useState(false);
  const [seatbeltAvail, setSeatbeltAvail] = useState(false);
  const [ftsStats, setFtsStats] = useState<{ backend: string; indexedDocs: number; dbBytes: number } | null>(null);
  const [snaps, setSnaps] = useState<WsSnap[]>([]);
  const [dailyInput, setDailyInput] = useState("0");
  const [turnsInput, setTurnsInput] = useState("0");
  const [toolRoundsInput, setToolRoundsInput] = useState("0");
  const [idleSecInput, setIdleSecInput] = useState("180");
  const [maxMinInput, setMaxMinInput] = useState("60");
  const [maxParallelInput, setMaxParallelInput] = useState("4");
  const [routerSnap, setRouterSnap] = useState<RouterSnapState | null>(null);
  const [sdkSnap, setSdkSnap] = useState<UpstreamSdkSnapState | null>(null);
  const [providerOptions, setProviderOptions] = useState<ProviderOptionItem[]>([]);
  const [upgradingSdks, setUpgradingSdks] = useState(false);
  const [todayTokens, setTodayTokens] = useState<number | null>(null);
  const [busySnap, setBusySnap] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [g, tid, sb, fts, sl, usg, rSnap, uSnap, provList] = await Promise.all([
      api.extreme.governorGet().catch(() => null),
      api.extreme.touchIdStatus().catch(() => ({ available: false })),
      api.extreme.seatbeltStatus?.().catch(() => ({ available: false })) ?? Promise.resolve({ available: false }),
      api.extreme.searchStats().catch(() => null),
      api.extreme.snapshotList().catch(() => []),
      api.usage?.summary?.().catch(() => null),
      api.extreme.routerStatus?.().catch(() => null) ?? Promise.resolve(null),
      api.extreme.upstreamSdkStatus?.().catch(() => null) ?? Promise.resolve(null),
      api.providers?.list?.().catch(() => []) ?? Promise.resolve([]),
    ]);
    if (g) {
      setGov(g as GovernorState);
      setDailyInput(String(g.maxDailyTokens || 0));
      setTurnsInput(String(g.maxSessionTurns || 0));
      setToolRoundsInput(String(g.maxToolRoundsPerTurn || 0));
      setIdleSecInput(String(g.delegationIdleTimeoutSec ?? 180));
      setMaxMinInput(String(g.delegationMaxTimeoutMin ?? 60));
      setMaxParallelInput(String(g.maxParallelSubagents ?? 4));
    }
    if (rSnap) {
      setRouterSnap(rSnap as RouterSnapState);
    }
    if (uSnap) {
      setSdkSnap(uSnap as UpstreamSdkSnapState);
    }
    if (Array.isArray(provList)) {
      setProviderOptions(
        provList.map((p: any) => ({
          id: String(p.id),
          name: String(p.name || p.id),
          model: p.model ? String(p.model) : undefined,
          kind: p.kind ? String(p.kind) : undefined,
        })),
      );
    }
    setTouchIdAvail(!!tid?.available);
    setSeatbeltAvail(!!sb?.available);
    setFtsStats(fts);
    setSnaps(sl ?? []);
    if (usg && typeof usg === "object" && (usg as any).today) {
      const rows = Object.values((usg as any).today as Record<string, { input?: number; output?: number }>);
      setTodayTokens(rows.reduce((n, r) => n + (Number(r?.input) || 0) + (Number(r?.output) || 0), 0));
    }
  };

  useEffect(() => {
    void load();
    const onSync = () => void load();
    window.addEventListener("harness:governor-updated", onSync);
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "governor" || what === "snapshots") void load();
    });
    return () => {
      window.removeEventListener("harness:governor-updated", onSync);
      unsub?.();
    };
  }, []);

  const updateGov = async (patch: Partial<GovernorState>, label?: string) => {
    const next = (await getBridge()?.extreme.governorSet(patch)) as GovernorState | undefined;
    if (next) {
      setGov(next);
      window.dispatchEvent(new CustomEvent("harness:governor-updated"));
      if (label) pushToast({ tone: "success", title: label });
    }
  };

  if (!gov) return null;

  return (
    <div className="space-y-4">
      {/* 防误操作保护 + 安全策略 + 费用熔断 */}
      <div id="sec-governance" className="craft-card scroll-mt-4 space-y-4 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <Shield className="h-4 w-4 text-[var(--accent)]" />
              <span>防误操作保护、指纹审批与费用上限</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
              给 AI 系上安全带：防止误删文件、防止读取私密目录、防止 Token 跑超预算。点击下方卡片即可立即生效，带「推荐」的选项适合日常常开。
            </p>
          </div>
          {ftsStats && (
            <span
              title="本机全文检索索引状态，用于加速记忆与文档搜索"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]"
            >
              <Database className="h-3 w-3 text-emerald-500" />
              本机索引 {ftsStats.indexedDocs} 条
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void updateGov({ airGapMode: !gov.airGapMode }, !gov.airGapMode ? "已开启离线隐私模式（仅限本机模型 + 断网沙箱）" : "已关闭离线隐私模式")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.airGapMode ? "border-emerald-500/45 bg-[var(--emerald-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Plane className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">离线隐私模式（绝密断网）</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">只用本机大模型、彻底禁止联网和云端工具。适合处理公司机密或敏感资料。</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.airGapMode ? "bg-emerald-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.airGapMode ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ dryRunMode: !gov.dryRunMode }, !gov.dryRunMode ? "已开启改动前先预演（影子演练）" : "已关闭改动前先预演")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.dryRunMode ? "border-amber-500/45 bg-[var(--amber-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">改动前先预演（影子演练）</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">高风险改代码或跑命令前，先生成改动预览清单，等你确认后才真正写入硬盘。</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.dryRunMode ? "bg-amber-500 text-black" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.dryRunMode ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ autoRouteFastModel: !gov.autoRouteFastModel }, "已更新省钱智能路由策略")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.autoRouteFastModel ? "border-[var(--accent)]/45 bg-[var(--accent-soft)]/50" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>省钱智能路由</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">推荐</span>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">起标题、做摘要等简单活自动交给更快的低价/本机模型，复杂任务再调主力模型。</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.autoRouteFastModel ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.autoRouteFastModel ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            disabled={!touchIdAvail && !gov.requireTouchIdHighRisk}
            onClick={async () => {
              if (!gov.requireTouchIdHighRisk) {
                if (!touchIdAvail) {
                  pushToast({ tone: "warn", title: "当前硬件不支持 Touch ID，无法开启指纹确认" });
                  return;
                }
                const ok = await getBridge()?.extreme.touchIdAuth("验证指纹以启用高危操作 Touch ID 审批");
                if (!ok?.ok) {
                  pushToast({ tone: "warn", title: ok?.error || "Touch ID 验证取消" });
                  return;
                }
              }
              await updateGov({ requireTouchIdHighRisk: !gov.requireTouchIdHighRisk }, "已更新 Touch ID 指纹审批策略");
            }}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              gov.requireTouchIdHighRisk ? "border-violet-500/45 bg-violet-500/10" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Fingerprint className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">Touch ID 指纹确认高危操作</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  {touchIdAvail ? "删除重要文件、授出高危权限前弹出指纹确认，防止误点或他人操作。" : "当前这台 Mac 不支持或未启用 Touch ID。"}
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.requireTouchIdHighRisk ? "bg-violet-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.requireTouchIdHighRisk ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            disabled={!seatbeltAvail && !gov.seatbeltSandbox}
            onClick={() => void updateGov({ seatbeltSandbox: !gov.seatbeltSandbox }, !gov.seatbeltSandbox ? "已开启文件隔离沙箱（终端命令仅限当前项目目录）" : "已关闭文件隔离沙箱")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              gov.seatbeltSandbox || gov.airGapMode ? "border-emerald-500/45 bg-[var(--emerald-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>文件隔离沙箱</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">推荐</span>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  {seatbeltAvail
                    ? gov.airGapMode ? "离线隐私模式已自动强制启用（同时阻断外网访问）。" : "AI 跑终端命令时限制只能改当前项目目录，禁止读取 ~/.ssh、~/.aws 等私密钥匙。"
                    : "当前系统不支持 macOS 原生沙箱命令 (sandbox-exec)。"}
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.seatbeltSandbox || gov.airGapMode ? "bg-emerald-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.airGapMode ? "强制开启" : gov.seatbeltSandbox ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ autoSnapshotBeforeShell: !gov.autoSnapshotBeforeShell }, !gov.autoSnapshotBeforeShell ? "已开启跑命令前自动留备份" : "已关闭自动留备份")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.autoSnapshotBeforeShell ? "border-sky-500/45 bg-sky-500/10" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>跑命令前自动留备份</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">推荐</span>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">每次让 AI 运行终端命令或代码工具前，零开销瞬间拍一份文件夹备份，改坏了随时还原。</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.autoSnapshotBeforeShell ? "bg-sky-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.autoSnapshotBeforeShell ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void updateGov(
                { preferMatureCliForCoding: !(gov.preferMatureCliForCoding ?? true) },
                !(gov.preferMatureCliForCoding ?? true)
                  ? "已开启成熟 Coding CLI 优先驱动（多文件工程直接调度 Codex/Claude/Cursor/Agy）"
                  : "已切换为内置编辑器优先模式",
              )
            }
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              (gov.preferMatureCliForCoding ?? true)
                ? "border-indigo-500/45 bg-indigo-500/10"
                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Plug className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>成熟 Coding CLI 优先驱动</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">极限工程</span>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  复杂代码开发优先驱动本机已装好的 Claude Code / Codex / Cursor / Agy 施工，遇额度限流自动跨 CLI 容灾切换。
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${(gov.preferMatureCliForCoding ?? true) ? "bg-indigo-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {(gov.preferMatureCliForCoding ?? true) ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              void updateGov(
                { enableSmartTierRouting: !(gov.enableSmartTierRouting ?? true) },
                "已更新三级认知智能路由（Fast / Coding / Oracle）",
              )
            }
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              (gov.enableSmartTierRouting ?? true)
                ? "border-cyan-500/45 bg-cyan-500/10"
                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-cyan-500" />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>三级认知分层路由 + 瞬态 Subagent</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">推荐</span>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  扫仓探路分身走 Fast 极速模型，主力编码走 Coding 层，架构难点与跨部门审阅自动切 Oracle 顶级推理模型。
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${(gov.enableSmartTierRouting ?? true) ? "bg-cyan-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {(gov.enableSmartTierRouting ?? true) ? "已开启" : "关闭"}
            </span>
          </button>
        </div>

        {/* 官方上游开源 Coding SDK 引擎与实时三级路由健康矩阵 */}
        {routerSnap && (
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <span>官方开源 Coding SDK 与三级认知路由矩阵</span>
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-500">
                    零分叉跟进上游
                  </span>
                </div>
                <div className="text-[10.5px] text-[var(--fg-muted)]">
                  默认驱动官方开源 opencode-ai + @opencode-ai/sdk（原生兼容任意自定义 Base URL + API Key），遇限流自动跨 SDK / CLI 容灾。
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={upgradingSdks}
                  onClick={async () => {
                    setUpgradingSdks(true);
                    try {
                      const res = await getBridge()?.extreme.upstreamSdkUpgrade?.();
                      await load();
                      if (res?.ok) {
                        pushToast({ tone: "success", title: "三大官方开源 Coding SDK 已同步至最新兼容版本" });
                      } else {
                        pushToast({ tone: "error", title: `SDK 更新失败：${res?.output || "请检查网络连接"}` });
                      }
                    } catch (err) {
                      pushToast({ tone: "error", title: formatError(err) });
                    } finally {
                      setUpgradingSdks(false);
                    }
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${upgradingSdks ? "animate-spin" : ""}`} />
                  {upgradingSdks ? "正在更新官方 SDK…" : "一键更新官方开源引擎"}
                </button>
                {routerSnap.readyClis.some((c) => !c.healthy) && (
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.extreme.routerResetHealth?.();
                      await load();
                      pushToast({ tone: "success", title: "已重置 CLI 与模型熔断冷却状态" });
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    <RotateCcw className="h-3 w-3" /> 重置限流冷却
                  </button>
                )}
              </div>
            </div>

            {/* 默认主力编码引擎切换 */}
            <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[var(--fg-primary)]">默认主力编码引擎（cli.agent / 并行分身）</span>
                <select
                  value={gov.defaultCodingEngine || "opencode-sdk"}
                  onChange={(e) =>
                    void updateGov(
                      { defaultCodingEngine: e.target.value as GovernorState["defaultCodingEngine"] },
                      `已切换默认编码引擎为 ${e.target.value}`,
                    )
                  }
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                >
                  <option value="opencode-sdk">官方 OpenCode SDK (opencode-ai + @opencode-ai/sdk) [默认推荐 · 任意 Base URL]</option>
                  <option value="codex-sdk">官方 OpenAI Codex SDK (@openai/codex-sdk)</option>
                  <option value="claude-sdk">官方 Claude Agent SDK (@anthropic-ai/claude-agent-sdk)</option>
                  <option value="local-cli">本机已登录 Coding CLI 优先 (Claude / Codex / Cursor / Agy)</option>
                </select>
              </div>
              {sdkSnap && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {sdkSnap.packages.map((pkg) => {
                    const isDefault = (gov.defaultCodingEngine || "opencode-sdk") === pkg.id;
                    return (
                      <span
                        key={pkg.id}
                        title={`${pkg.label} · 协议 ${pkg.license}${pkg.binaryPath ? ` · ${pkg.binaryPath}` : ""}`}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] ${
                          isDefault
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)]"
                        }`}
                      >
                        {pkg.binaryReady ? <Check className="h-2.5 w-2.5 text-emerald-500" /> : null}
                        {pkg.id} v{pkg.version}
                        {isDefault ? " · 默认" : ""}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 三级认知分层路由展示 + 手动锁定选择器 */}
            <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-3">
              {[
                {
                  key: "fast" as const,
                  govField: "fastProviderId" as const,
                  label: "🔍 Fast 极速探路层",
                  tier: routerSnap.tiers.fast,
                  pinVal: gov.fastProviderId || "",
                },
                {
                  key: "coding" as const,
                  govField: "codingProviderId" as const,
                  label: "⚡ Coding 主力工程层",
                  tier: routerSnap.tiers.coding,
                  pinVal: gov.codingProviderId || "",
                },
                {
                  key: "oracle" as const,
                  govField: "oracleProviderId" as const,
                  label: "🧠 Oracle 深度会诊层",
                  tier: routerSnap.tiers.oracle,
                  pinVal: gov.oracleProviderId || "",
                },
              ].map((item) => (
                <div key={item.key} className="space-y-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-2">
                  <div className="flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
                    <span>{item.label}</span>
                    {item.tier?.pinned && (
                      <span className="rounded bg-indigo-500/15 px-1 py-0.2 text-[9px] text-indigo-500">已锁定</span>
                    )}
                  </div>
                  <div className="truncate font-mono font-medium text-[var(--fg-primary)]">
                    {item.tier ? `${item.tier.name}${item.tier.model ? ` · ${item.tier.model}` : ""}` : "未配置"}
                  </div>
                  <select
                    value={item.pinVal}
                    onChange={(e) =>
                      void updateGov(
                        { [item.govField]: e.target.value },
                        e.target.value ? `已锁定 ${item.label} 模型` : `已恢复 ${item.label} 自动智能优选`,
                      )
                    }
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--fg-secondary)] outline-none focus:border-[var(--accent)]"
                  >
                    <option value="">自动智能优选</option>
                    {providerOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.model ? ` (${p.model})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px]">
              <span className="text-[var(--fg-muted)]">本机后备 CLI：</span>
              {routerSnap.readyClis.length === 0 ? (
                <span className="text-[var(--fg-muted)]">无外部已登录 CLI（当前由内置官方 OpenCode SDK 直接主力驱动）</span>
              ) : (
                routerSnap.readyClis.map((c) => (
                  <span
                    key={c.id}
                    title={c.lastError || `${c.label} (评分 ${c.rankScore})`}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] ${
                      c.healthy
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {c.healthy ? <Check className="h-2.5 w-2.5" /> : <RotateCcw className="h-2.5 w-2.5" />}
                    {c.id}
                    {!c.healthy ? ` (冷却 ${c.cooldownSecLeft}s)` : ""}
                  </span>
                ))
              )}
            </div>
          </div>
        )}

        {/* 防超支自动熔断阈值 */}
        <form
          id="sec-budget"
          onSubmit={async (e) => {
            e.preventDefault();
            const clampedIdle = Math.min(1800, Math.max(60, Number.parseInt(idleSecInput, 10) || 180));
            const clampedMaxMin = Math.min(480, Math.max(5, Number.parseInt(maxMinInput, 10) || 60));
            const clampedParallel = Math.min(8, Math.max(1, Number.parseInt(maxParallelInput, 10) || 4));
            setIdleSecInput(String(clampedIdle));
            setMaxMinInput(String(clampedMaxMin));
            setMaxParallelInput(String(clampedParallel));
            await updateGov(
              {
                maxDailyTokens: Math.max(0, Number.parseInt(dailyInput, 10) || 0),
                maxSessionTurns: Math.max(0, Number.parseInt(turnsInput, 10) || 0),
                maxToolRoundsPerTurn: Math.max(0, Number.parseInt(toolRoundsInput, 10) || 0),
                delegationIdleTimeoutSec: clampedIdle,
                delegationMaxTimeoutMin: clampedMaxMin,
                maxParallelSubagents: clampedParallel,
              },
              "已保存熔断上限、并行 Subagent 槽位与心跳超时策略",
            );
          }}
          className="scroll-mt-4 space-y-2.5 border-t border-[var(--border-subtle)] pt-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--fg-primary)]">防超支自动熔断（达上限自动暂停）</div>
              <div className="text-[11px] text-[var(--fg-muted)]">防止 AI 长时间无人值守或陷入死循环一直消耗 API 费用；填 0 表示不限制。</div>
            </div>
            <div className="flex items-center gap-1 text-[10.5px]">
              <span className="text-[var(--fg-muted)]">快捷预设：</span>
              {[
                { label: "不限", tokens: "0", turns: "0" },
                { label: "日限 50万", tokens: "500000", turns: "25" },
                { label: "日限 200万", tokens: "2000000", turns: "50" },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setDailyInput(p.tokens);
                    setTurnsInput(p.turns);
                    if (p.tokens === "0") setToolRoundsInput("0");
                  }}
                  className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-40 flex-1">
              <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                <label>每日最大 Token 消耗（0=不限）</label>
                {todayTokens !== null && (
                  <span className="font-mono text-[10px] tabular-nums">今日已用 {todayTokens.toLocaleString()}</span>
                )}
              </div>
              <input
                type="number"
                min={0}
                step={50000}
                value={dailyInput}
                onChange={(e) => setDailyInput(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="min-w-40 flex-1">
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">单会话最多问答回合（0=不限）</label>
              <input
                type="number"
                min={0}
                step={5}
                value={turnsInput}
                onChange={(e) => setTurnsInput(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="min-w-44 flex-1">
              <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">单轮连续工具步数（0=不限·死循环自熔断）</label>
              <input
                type="number"
                min={0}
                step={20}
                value={toolRoundsInput}
                onChange={(e) => setToolRoundsInput(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-[var(--border-subtle)]/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">多智能体协作委派 · 双时钟心跳超时（防误杀长任务）</div>
                <div className="text-[11px] text-[var(--fg-muted)]">
                  只要子智能体持续吐字、调用工具、等待人工审批、接管浏览器或级联委派下属，无输出心跳钟自动续命/暂停，仅真正僵死时才优雅中止并保留半成品。
                </div>
              </div>
              <div className="flex items-center gap-1 text-[10.5px]">
                <span className="text-[var(--fg-muted)]">推荐档位：</span>
                {[
                  { label: "标准 (3分 / 30分)", idle: "180", max: "30" },
                  { label: "深度研发 (5分 / 60分)", idle: "300", max: "60" },
                  { label: "严格巡检 (90秒 / 15分)", idle: "90", max: "15" },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setIdleSecInput(p.idle);
                      setMaxMinInput(p.max);
                    }}
                    className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div className="min-w-44 flex-1">
                <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
                  无心跳僵死阈值（秒，范围 60–900）
                </label>
                <input
                  type="number"
                  min={60}
                  max={900}
                  step={30}
                  value={idleSecInput}
                  onChange={(e) => setIdleSecInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="min-w-44 flex-1">
                <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
                  单次委派总时长硬上限（分钟，范围 5–120）
                </label>
                <input
                  type="number"
                  min={5}
                  max={120}
                  step={5}
                  value={maxMinInput}
                  onChange={(e) => setMaxMinInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="min-w-36 flex-1">
                <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">
                  并行 Subagent 槽位（1–8）
                </label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  step={1}
                  value={maxParallelInput}
                  onChange={(e) => setMaxParallelInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
              <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)]">
                保存策略
              </button>
              <button
                type="button"
                title="将当前的智能体、记忆、技能和设置立刻打包备份到本地备份目录"
                onClick={async () => {
                  const b = await getBridge()?.extreme.createBackup("manual");
                  if (b?.ok) {
                    pushToast({
                      tone: "success",
                      title: `已热备 ${b.files.length} 个核心数据文件`,
                      detail: b.backupDir,
                      action: { label: "打开备份目录", onClick: () => { void getBridge()?.system.openPath(b.backupDir); } },
                    });
                  }
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 hover:bg-[var(--bg-elevated)]"
              >
                <HardDrive className="h-3.5 w-3.5" /> 备份软件配置
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* 工作区时光机快照（改坏一键还原） */}
      <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
              <Camera className="h-4 w-4 text-emerald-500" />
              <span>工作区时光机快照（改坏一键还原）</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
              给你的项目或文档文件夹拍一份零额外空间占用的瞬间备份（利用 macOS APFS 技术）。哪怕 AI 跑错命令删了文件，点「恢复」也能立刻回到拍照前的状态。
            </p>
          </div>
          <button
            type="button"
            disabled={busySnap}
            onClick={async () => {
              const dir = await getBridge()?.coding.pickDir();
              if (!dir) return;
              setBusySnap(true);
              try {
                const r = await getBridge()?.extreme.snapshotCapture(dir, "手动快照");
                if (r?.ok) {
                  await load();
                  pushToast({ tone: "success", title: `快照已创建（${r.meta.cow ? "APFS 瞬间克隆" : "标准复制"} · ${r.meta.fileCount} 项）` });
                } else {
                  pushToast({ tone: "error", title: r?.error || "创建快照失败" });
                }
              } catch (err) {
                pushToast({ tone: "error", title: formatError(err) });
              } finally {
                setBusySnap(false);
              }
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Camera className="h-3.5 w-3.5" />
            {busySnap ? "快照中…" : "选文件夹拍快照"}
          </button>
        </div>

        {snaps.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-4 text-center text-[11px] text-[var(--fg-muted)]">
            还没有任何快照。开启上方「跑命令前自动留备份」，或点右上角「选文件夹拍快照」即可随时留底。
          </div>
        ) : (
          <div className="space-y-1.5">
            {snaps.slice(0, 5).map((s) => {
              const confirming = confirmRestoreId === s.id;
              const restoring = restoringId === s.id;
              return (
                <div
                  key={s.id}
                  onMouseLeave={() => { if (confirming) setConfirmRestoreId(null); }}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 font-mono font-medium">
                      <span className="truncate">{s.workspaceDir}</span>
                      {s.cow && <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-500">瞬间备份</span>}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[var(--fg-muted)]">
                      {s.label} · {s.fileCount} 顶层项 · {new Date(s.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={async () => {
                      if (!confirming) {
                        setConfirmRestoreId(s.id);
                        return;
                      }
                      setConfirmRestoreId(null);
                      setRestoringId(s.id);
                      try {
                        const r = await getBridge()?.extreme.snapshotRestore(s.id);
                        pushToast({
                          tone: r?.ok ? "success" : "error",
                          title: r?.ok ? "已从快照恢复目录" : r?.error || "恢复失败",
                          detail: r?.restoredDir,
                        });
                      } finally {
                        setRestoringId(null);
                      }
                    }}
                    title={confirming ? "警告：将直接覆盖当前工程目录，再次点击确认恢复" : "从该快照恢复工程目录"}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                      confirming
                        ? "bg-rose-600 text-white hover:bg-rose-700"
                        : "border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    <RotateCcw className="h-3 w-3" />
                    {restoring ? "恢复中…" : confirming ? "确认覆盖恢复?" : "恢复"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function LocalMcpServerCard() {
  const pushToast = useAppStore((s) => s.pushToast);
  const [st, setSt] = useState<{
    running: boolean;
    enabled: boolean;
    port: number;
    endpoint: string;
    token: string;
    clientSnippet: string;
    clientSnippets?: { cursor: string; claudeCode: string; antigravity: string; curl: string };
    tools?: Array<{ name: string; description: string }>;
    recentCalls?: Array<{ id: string; at: number; tool: string; ok: boolean; durationMs: number; summary: string; error?: string }>;
  } | null>(null);
  const [portInput, setPortInput] = useState("19742");
  const [clientTab, setClientTab] = useState<"cursor" | "claudeCode" | "antigravity" | "curl">("cursor");
  const [showCalls, setShowCalls] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const r = await getBridge()?.extreme.localMcpStatus().catch(() => null);
    if (r) {
      setSt(r);
      setPortInput(String(r.port || 19742));
    }
  };
  useEffect(() => {
    void load();
    const unsub = getBridge()?.onAppChanged?.((what) => {
      if (what === "localMcp") void load();
    });
    return () => { unsub?.(); };
  }, []);

  if (!st) return null;

  const activeSnippet =
    st.clientSnippets?.[clientTab] ?? st.clientSnippet;

  return (
    <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--fg-primary)]">
            <Plug className="h-4 w-4 text-[var(--accent)]" />
            <span>反向开放：Harness Bot 本地 MCP Server</span>
            <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${st.running ? "bg-emerald-500/15 text-emerald-400" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {st.running ? `运行中 · 127.0.0.1:${st.port}` : "未启动"}
            </span>
            {st.tools?.length ? (
              <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
                {st.tools.length} 个开放工具
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
            开启后，Cursor / Claude Code / Antigravity / Codex 可通过标准 MCP (2025-03-26) 直接查看板、改状态、检索长期记忆、触发流水线与向编队派工（仅本机回环 + Bearer Token）。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={portInput}
            onChange={(e) => setPortInput(e.target.value.replace(/[^\d]/g, "").slice(0, 5))}
            title="监听端口（1024-65535）"
            className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={async () => {
              const next = await getBridge()?.extreme.localMcpRotateToken();
              if (next) {
                setSt(next);
                pushToast({ tone: "info", title: "已轮换本地 MCP 访问令牌" });
              }
            }}
            title="轮换 Bearer Token"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
          >
            <RefreshCw className="h-3 w-3" /> 换令牌
          </button>
          <button
            type="button"
            onClick={async () => {
              const p = Number(portInput) || st.port || 19742;
              const next = await getBridge()?.extreme.localMcpSetEnabled(!st.running, p);
              if (next) {
                setSt(next);
                setPortInput(String(next.port));
                pushToast({
                  tone: "success",
                  title: next.running ? `本地 MCP Server 已启动（端口 ${next.port}）` : "本地 MCP Server 已停止",
                });
              }
            }}
            className={`cursor-pointer rounded-lg px-3 py-1 font-medium ${
              st.running ? "bg-rose-600/15 text-rose-400 hover:bg-rose-600/25" : "btn-apex-primary"
            }`}
          >
            {st.running ? "停止服务" : "启动 MCP Server"}
          </button>
        </div>
      </div>

      {/* 已开放工具一览 */}
      {st.tools && st.tools.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {st.tools.map((t) => (
            <span
              key={t.name}
              title={t.description}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-2 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]"
            >
              {t.name}
            </span>
          ))}
        </div>
      )}

      {st.running && (
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
              {([
                ["cursor", "Cursor"],
                ["claudeCode", "Claude Code CLI"],
                ["antigravity", "Antigravity"],
                ["curl", "cURL 实测"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setClientTab(id)}
                  className={`cursor-pointer rounded-md px-2 py-0.5 font-medium ${
                    clientTab === id ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                await getBridge()?.system.copy(activeSnippet);
                setCopied(true);
                pushToast({ tone: "success", title: "已复制接入配置" });
                setTimeout(() => setCopied(false), 1600);
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent)]"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              {copied ? "已复制" : "一键复制"}
            </button>
          </div>
          <pre className="max-h-36 overflow-auto font-mono text-[10.5px] text-[var(--fg-secondary)]">{activeSnippet}</pre>
        </div>
      )}

      {/* 最近外部 MCP 调用日志 */}
      {(st.recentCalls?.length ?? 0) > 0 && (
        <div className="border-t border-[var(--border-subtle)] pt-2">
          <button
            type="button"
            onClick={() => setShowCalls((v) => !v)}
            className="cursor-pointer text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--accent)]"
          >
            {showCalls ? "收起" : "查看"}最近外部调用日志（{st.recentCalls!.length} 条）
          </button>
          {showCalls && (
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
              {st.recentCalls!.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-2.5 py-1 text-[10.5px]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.ok ? "bg-emerald-400" : "bg-rose-400"}`} />
                    <span className="font-mono font-medium text-[var(--fg-primary)]">{c.tool}</span>
                    <span className="truncate text-[var(--fg-muted)]">{c.error || c.summary}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                    {c.durationMs}ms · {new Date(c.at).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
