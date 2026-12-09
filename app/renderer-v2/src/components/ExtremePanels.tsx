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
  airGapMode: boolean;
  dryRunMode: boolean;
  requireTouchIdHighRisk: boolean;
  autoRouteFastModel: boolean;
  seatbeltSandbox: boolean;
  autoSnapshotBeforeShell: boolean;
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
  const [todayTokens, setTodayTokens] = useState<number | null>(null);
  const [busySnap, setBusySnap] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [g, tid, sb, fts, sl, usg] = await Promise.all([
      api.extreme.governorGet().catch(() => null),
      api.extreme.touchIdStatus().catch(() => ({ available: false })),
      api.extreme.seatbeltStatus?.().catch(() => ({ available: false })) ?? Promise.resolve({ available: false }),
      api.extreme.searchStats().catch(() => null),
      api.extreme.snapshotList().catch(() => []),
      api.usage?.summary?.().catch(() => null),
    ]);
    if (g) {
      setGov(g as GovernorState);
      setDailyInput(String(g.maxDailyTokens || 0));
      setTurnsInput(String(g.maxSessionTurns || 0));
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
      {/* 预算熔断 + 安全与路由模式 */}
      <div className="craft-card space-y-4 rounded-2xl p-4 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
            <Shield className="h-4 w-4 text-[var(--accent)]" />
            <span>极限治理：预算熔断、物理沙箱与生物审批</span>
          </div>
          {ftsStats && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-elevated)] px-2.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
              <Database className="h-3 w-3 text-emerald-500" />
              {ftsStats.backend} · {ftsStats.indexedDocs} 条索引
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => void updateGov({ airGapMode: !gov.airGapMode }, !gov.airGapMode ? "已开启隐私飞行模式（仅限本机模型 + 断网沙箱）" : "已关闭隐私飞行模式")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.airGapMode ? "border-emerald-500/45 bg-[var(--emerald-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Plane className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">隐私飞行模式 (Air-Gap)</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">仅本机模型 + 拦截外网/云端工具 + 强制断网 Seatbelt 沙箱</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.airGapMode ? "bg-emerald-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.airGapMode ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ dryRunMode: !gov.dryRunMode }, !gov.dryRunMode ? "已开启影子演练模式" : "已关闭影子演练模式")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.dryRunMode ? "border-amber-500/45 bg-[var(--amber-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">影子演练模式 (Dry-Run)</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">高风险改动先演练出预览，批准后再落盘</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.dryRunMode ? "bg-amber-500 text-black" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.dryRunMode ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ autoRouteFastModel: !gov.autoRouteFastModel }, "已更新分层模型路由策略")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.autoRouteFastModel ? "border-[var(--accent)]/45 bg-[var(--accent-soft)]/50" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">多模型分层路由</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">摘要/标题/自检优先走本机或快速低价模型</div>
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
                  pushToast({ tone: "warn", title: "当前硬件不支持 Touch ID，无法开启生物审批" });
                  return;
                }
                const ok = await getBridge()?.extreme.touchIdAuth("验证指纹以启用高危操作 Touch ID 审批");
                if (!ok?.ok) {
                  pushToast({ tone: "warn", title: ok?.error || "Touch ID 验证取消" });
                  return;
                }
              }
              await updateGov({ requireTouchIdHighRisk: !gov.requireTouchIdHighRisk }, "已更新 Touch ID 高危审批策略");
            }}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              gov.requireTouchIdHighRisk ? "border-violet-500/45 bg-violet-500/10" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Fingerprint className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">macOS Touch ID 高危审批</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  {touchIdAvail ? "高危权限/删文件前指纹确认" : "当前硬件不支持 Touch ID"}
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
            onClick={() => void updateGov({ seatbeltSandbox: !gov.seatbeltSandbox }, !gov.seatbeltSandbox ? "已开启 Seatbelt 物理沙箱（bash.run 将通过 sandbox-exec 执行）" : "已关闭 Seatbelt 物理沙箱")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              gov.seatbeltSandbox || gov.airGapMode ? "border-emerald-500/45 bg-[var(--emerald-soft)]" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Shield className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">Seatbelt 物理沙箱 (sandbox-exec)</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  {seatbeltAvail
                    ? gov.airGapMode ? "飞行模式已强制启用（含断网隔离）" : "限制 Shell 仅可写工作区，禁读 ~/.ssh / ~/.aws 等凭证"
                    : "当前系统不支持 /usr/bin/sandbox-exec"}
                </div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.seatbeltSandbox || gov.airGapMode ? "bg-emerald-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.airGapMode ? "强制开启" : gov.seatbeltSandbox ? "已开启" : "关闭"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void updateGov({ autoSnapshotBeforeShell: !gov.autoSnapshotBeforeShell }, !gov.autoSnapshotBeforeShell ? "已开启 Shell/CLI 前自动 APFS 快照" : "已关闭自动 APFS 快照")}
            className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              gov.autoSnapshotBeforeShell ? "border-sky-500/45 bg-sky-500/10" : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-start gap-2">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
              <div>
                <div className="font-semibold text-[var(--fg-primary)]">Shell 前自动 APFS 快照</div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">每轮执行 bash.run / cli.agent 前自动拍工作区 CoW 快照</div>
              </div>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${gov.autoSnapshotBeforeShell ? "bg-sky-600 text-white" : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"}`}>
              {gov.autoSnapshotBeforeShell ? "已开启" : "关闭"}
            </span>
          </button>
        </div>

        {/* 预算熔断阈值 */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await updateGov(
              {
                maxDailyTokens: Math.max(0, Number.parseInt(dailyInput, 10) || 0),
                maxSessionTurns: Math.max(0, Number.parseInt(turnsInput, 10) || 0),
              },
              "已保存预算熔断上限",
            );
          }}
          className="flex flex-wrap items-end gap-2.5 border-t border-[var(--border-subtle)] pt-3"
        >
          <div className="min-w-36 flex-1">
            <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
              <label>每日 Token 硬上限（0=不限）</label>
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
          <div className="min-w-36 flex-1">
            <label className="mb-1 block text-[11px] text-[var(--fg-muted)]">单会话最大轮次（0=不限）</label>
            <input
              type="number"
              min={0}
              step={5}
              value={turnsInput}
              onChange={(e) => setTurnsInput(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button type="submit" className="cursor-pointer rounded-lg bg-[var(--accent)] px-3.5 py-1.5 font-medium text-white">
            保存熔断阈值
          </button>
          <button
            type="button"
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
            <HardDrive className="h-3.5 w-3.5" /> 数据热备
          </button>
        </form>
      </div>

      {/* APFS 瞬间工作区快照（Shell 级全量回滚） */}
      <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
              <Camera className="h-4 w-4 text-emerald-500" />
              <span>APFS 写时复制瞬间工作区快照（全命令事务回滚）</span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
              对工程目录执行 macOS APFS clonefile 零开销快照，连破坏性 Shell 命令都可一键恢复。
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
                  pushToast({ tone: "success", title: `快照已创建（${r.meta.cow ? "APFS 写时复制" : "标准复制"} · ${r.meta.fileCount} 项）` });
                } else {
                  pushToast({ tone: "error", title: r?.error || "创建快照失败" });
                }
              } catch (err) {
                pushToast({ tone: "error", title: formatError(err) });
              } finally {
                setBusySnap(false);
              }
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Camera className="h-3.5 w-3.5" />
            {busySnap ? "快照中…" : "选目录拍快照"}
          </button>
        </div>

        {snaps.length > 0 && (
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
                      {s.cow && <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-500">APFS CoW</span>}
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
