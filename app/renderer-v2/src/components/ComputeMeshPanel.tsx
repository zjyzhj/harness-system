import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  Check,
  Cpu,
  FolderOpen,
  Globe,
  HardDrive,
  Loader2,
  Lock,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Unlock,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface PlaceRow {
  id: string;
  name: string;
  color: string;
  kind: "local" | "profile" | "remote" | "cloud" | string;
  pending: number;
  active?: boolean;
}

interface EngineStatus {
  containerEngine: { engine: "docker" | "podman" | "none"; version?: string; error?: string };
  hostLock: { kind: "bot" | "user"; botId?: string; label: string; since?: number } | null;
  localStatuses: Record<string, { phase: string; containerId?: string; reason?: string }>;
}

const PLACE_COLORS = ["#10b981", "#0ea5e9", "#8b5cf6", "#f59e0b", "#ec4899", "#64748b"];

/** 算力与多工作区控制台（直连 places.* + desktop.* + hostLock + TCC） */
export function ComputeMeshPanel() {
  const bots = useAppStore((s) => s.bots);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const pushToast = useAppStore((s) => s.pushToast);
  const setSpace = useAppStore((s) => s.setSpace);

  const [places, setPlaces] = useState<PlaceRow[]>([]);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [cuStatus, setCuStatus] = useState<{ enabled?: boolean } | null>(null);
  const [tcc, setTcc] = useState<{ accessibility?: boolean; screen?: boolean; screenRecording?: boolean } | null>(null);
  const [loading, setLoading] = useState(true);

  // Add Node tabs: isolated local Profile vs remote workstation
  const [addTab, setAddTab] = useState<"profile" | "remote">("profile");
  const [name, setName] = useState("");
  const [dirPath, setDirPath] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [color, setColor] = useState(PLACE_COLORS[1]!);
  const [adding, setAdding] = useState(false);

  // Probe & Container busy states
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeResults, setProbeResults] = useState<Record<string, { ok: boolean; latencyMs: number; detail?: string; error?: string }>>({});
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [botBusyId, setBotBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const api = getBridge();
      if (!api) return;
      const [plRes, engRes, cuRes, tccRes] = await Promise.all([
        api.places?.list?.().catch(() => null),
        api.desktop?.engineStatus?.().catch(() => null),
        api.computerUse?.status?.().catch(() => null),
        api.system?.tcc?.().catch(() => null),
      ]);
      if (plRes?.places) setPlaces(plRes.places);
      if (engRes) setEngine(engRes);
      setCuStatus(cuRes ?? null);
      setTcc(tccRes ?? null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const hostReady = Boolean(cuStatus?.enabled && tcc?.accessibility && (tcc?.screen ?? tcc?.screenRecording));
  const containerAvail = engine?.containerEngine?.engine && engine.containerEngine.engine !== "none";

  const handleAddPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || adding) return;
    if (addTab === "profile" && !dirPath.trim()) {
      pushToast({ tone: "warn", title: "请选择隔离工作区的数据目录" });
      return;
    }
    if (addTab === "remote" && !url.trim()) {
      pushToast({ tone: "warn", title: "请填写远程工作站访问地址" });
      return;
    }
    setAdding(true);
    try {
      await getBridge()?.places?.add?.(
        addTab === "profile"
          ? { name: name.trim(), kind: "profile", path: dirPath.trim(), color }
          : { name: name.trim(), kind: "remote", url: url.trim(), token: token.trim() || undefined, color },
      );
      setName("");
      setDirPath("");
      setUrl("");
      setToken("");
      await load();
      playSound("chime", soundEnabled);
      pushToast({
        tone: "success",
        title: addTab === "profile" ? "已新建本机隔离工作区" : "已登记远程入口节点",
        detail: addTab === "profile" ? "点击卡片「切换」即可以独立 HARNESS_HOME 重启进入" : "可点击卡片「测活」实时检测连通延迟",
      });
    } catch (err) {
      pushToast({ tone: "error", title: "添加节点失败", detail: formatError(err) });
    } finally {
      setAdding(false);
    }
  };

  const handleProbe = async (id: string) => {
    setProbingId(id);
    try {
      const r = await getBridge()?.places?.probe?.(id);
      if (r) {
        setProbeResults((prev) => ({ ...prev, [id]: r }));
        pushToast({
          tone: r.ok ? "success" : "warn",
          title: r.ok ? `节点连通正常 (${r.latencyMs}ms)` : "节点探活未通过",
          detail: r.detail || r.error,
        });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "探活异常", detail: formatError(e) });
    } finally {
      setProbingId(null);
    }
  };

  const handleBatchPlacement = async (mode: "all_off" | "eng_host") => {
    setBotBusyId("__batch__");
    try {
      for (const b of bots) {
        const isEng = /代码|工程|开发|运维|审阅|测试|dev|code|qa|architect/i.test(`${b.name} ${b.role} ${b.section || ""}`);
        const target = mode === "all_off" ? "off" : isEng ? "host" : "off";
        if ((b.computer ?? "off") !== target) {
          await getBridge()?.desktop?.setPlacement?.(b.id, target);
        }
      }
      await refreshBots();
      await load();
      playSound("tick", soundEnabled);
      pushToast({
        tone: "success",
        title: mode === "all_off" ? "已将全队切换为纯对话模式（off）" : "已为研发/运维类智能体批量挂载本机桌面",
      });
    } finally {
      setBotBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部算力与运行态遥测横幅 */}
      <div className="craft-card specular-card rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--fg-primary)]">算力机房、多工作区与桌面挂载</h2>
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-500 dark:text-emerald-400">
                  {places.length || 1} 工作区/节点
                </span>
                <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-secondary)]">
                  {bots.filter((b) => b.computer && b.computer !== "off").length}/{bots.length} 智能体已挂载桌面
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                实时监控本机 macOS 桌面操控权限、容器引擎与屏幕独占锁，管理隔离多工作区（Profile）与可探活远程工作站入口
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 px-3 py-1.5 text-xs font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新遥测
          </button>
        </div>

        {/* 3 格底层运行态实时遥测 */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[var(--border-subtle)] pt-3.5 md:grid-cols-3 text-xs">
          {/* 1. 本机 macOS 桌面引擎与 TCC */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-3 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                本机 macOS 桌面引擎
              </div>
              <div className="mt-1 flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <span className={`h-2 w-2 rounded-full ${hostReady ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" : "bg-amber-400"}`} />
                {hostReady ? "预览与键鼠均就绪" : cuStatus?.enabled ? "缺辅助功能/录屏权限" : "桌面操控引擎未开启"}
              </div>
            </div>
            {!hostReady && (
              <button
                type="button"
                onClick={() => setSpace("capabilities", "integrations")}
                className="shrink-0 cursor-pointer rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10.5px] font-medium text-amber-400 hover:bg-amber-500/20"
              >
                去体检
              </button>
            )}
          </div>

          {/* 2. 容器运行时（Docker / Podman） */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-3 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                <Box className="h-3.5 w-3.5 text-sky-400" />
                本地容器引擎 (desktop-local)
              </div>
              <div className="mt-1 flex items-center gap-1.5 truncate font-semibold text-[var(--fg-primary)]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${containerAvail ? "bg-emerald-400" : "bg-slate-500"}`} />
                <span className="truncate">
                  {containerAvail
                    ? `${engine!.containerEngine.engine} ${engine!.containerEngine.version || ""}`
                    : "未检测到 Docker / Podman"}
                </span>
              </div>
            </div>
          </div>

          {/* 3. 本机屏幕独占锁（HostLock） */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/75 px-3 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                {engine?.hostLock ? <Lock className="h-3.5 w-3.5 text-amber-400" /> : <Unlock className="h-3.5 w-3.5 text-emerald-400" />}
                本机屏幕独占锁 (HostLock)
              </div>
              <div className="mt-1 truncate font-semibold text-[var(--fg-primary)]">
                {engine?.hostLock ? `由 ${engine.hostLock.label} 持有` : "空闲（无智能体占用）"}
              </div>
            </div>
            {engine?.hostLock && (
              <button
                type="button"
                onClick={async () => {
                  await getBridge()?.host?.forceRelease?.();
                  await load();
                  pushToast({ tone: "info", title: "已强制释放本机屏幕独占锁" });
                }}
                className="shrink-0 cursor-pointer rounded-lg border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10.5px] font-medium text-rose-400 hover:bg-rose-500/20"
              >
                强制释放
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 已登记工作区与远程入口列表 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(places.length
          ? places
          : [{ id: "place-local", name: "这台电脑（本机 macOS）", color: "#10b981", kind: "local", pending: 0, active: true }]
        ).map((p) => {
          const probe = probeResults[p.id];
          const isProbing = probingId === p.id;
          return (
            <div
              key={p.id}
              className={`craft-card specular-card flex flex-col justify-between gap-2.5 rounded-2xl p-4 ${
                p.active ? "ring-1 ring-emerald-500/35" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    style={{ backgroundColor: p.color || "#0ea5e9" }}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs ring-1 ring-white/15"
                  >
                    {p.kind === "remote" ? (
                      <Server className="h-5 w-5" />
                    ) : p.kind === "profile" ? (
                      <HardDrive className="h-5 w-5" />
                    ) : (
                      <Monitor className="h-5 w-5" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">{p.name}</span>
                      {p.active && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500 dark:text-emerald-400">
                          <Check className="h-2.5 w-2.5" /> 当前活动
                        </span>
                      )}
                      {probe && (
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${
                            probe.ok ? "bg-emerald-500/15 text-emerald-400" : "bg-rose-500/15 text-rose-400"
                          }`}
                        >
                          {probe.ok ? `${probe.latencyMs}ms` : "不可达"}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                      {p.kind === "remote"
                        ? "远程工作站 / 控制台入口（支持探活测速与一键打开）"
                        : p.kind === "profile"
                          ? "本机隔离工作区（独立 HARNESS_HOME，切换重启生效）"
                          : "本机主工作区"}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {p.kind !== "local" && (
                    <button
                      type="button"
                      disabled={isProbing}
                      onClick={() => void handleProbe(p.id)}
                      title="实时探活与测速"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {isProbing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                      测活
                    </button>
                  )}
                  {!p.active && p.id !== "place-local" && p.id !== "local" && (
                    <button
                      type="button"
                      onClick={async () => {
                        const api = getBridge();
                        const res = (await api?.places?.switch?.(p.id)) as
                          | { ok?: boolean; message?: string; openUrl?: string; needsRelaunch?: boolean }
                          | undefined;
                        if (res?.openUrl) {
                          await api?.places?.openUrl?.(res.openUrl);
                        } else if (res?.needsRelaunch) {
                          await api?.places?.relaunch?.(p.id);
                          return;
                        }
                        if (res?.message) pushToast({ tone: "info", title: res.message });
                        await load();
                      }}
                      className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {p.kind === "remote" ? "打开" : "切换重启"}
                    </button>
                  )}
                  {p.kind !== "local" && (
                    <button
                      type="button"
                      onMouseLeave={() => { if (confirmDelId === p.id) setConfirmDelId(null); }}
                      onClick={async () => {
                        if (confirmDelId !== p.id) {
                          setConfirmDelId(p.id);
                          return;
                        }
                        setConfirmDelId(null);
                        await getBridge()?.places?.remove?.(p.id);
                        await load();
                        pushToast({ tone: "info", title: `已移除节点「${p.name}」` });
                      }}
                      aria-label={`移除节点 ${p.name}`}
                      className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                        confirmDelId === p.id
                          ? "bg-rose-600 text-white"
                          : "p-1.5 text-[var(--fg-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                      }`}
                    >
                      {confirmDelId === p.id ? "确认?" : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
              </div>

              {probe && (probe.detail || probe.error) && (
                <div
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[10.5px] ${
                    probe.ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {probe.detail || probe.error}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 新增隔离本机工作区 (Profile) / 远程工作站节点 */}
      <form onSubmit={(e) => void handleAddPlace(e)} className="craft-card specular-card space-y-3 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setAddTab("profile")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 font-medium ${
                addTab === "profile" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              新建隔离本机工作区 (Profile)
            </button>
            <button
              type="button"
              onClick={() => setAddTab("remote")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 font-medium ${
                addTab === "remote" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              登记远程工作站 / 入口
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] text-[var(--fg-muted)]">标识色</span>
            {PLACE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                style={{ backgroundColor: c }}
                className={`h-4 w-4 cursor-pointer rounded-full transition-transform ${
                  color === c ? "scale-115 ring-2 ring-white/80" : "opacity-65 hover:opacity-100"
                }`}
              />
            ))}
          </div>
        </div>

        {addTab === "profile" ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="工作区名（如：公司项目 / 个人实验）"
              required
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)] sm:col-span-4"
            />
            <div className="flex gap-1.5 sm:col-span-6">
              <input
                value={dirPath}
                onChange={(e) => setDirPath(e.target.value)}
                placeholder="独立数据目录（HARNESS_HOME，数据完全隔离）"
                required
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await getBridge()?.places?.pickDir?.();
                  if (picked) setDirPath(picked);
                }}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] text-[var(--fg-primary)] hover:border-[var(--accent)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                选目录
              </button>
            </div>
            <button
              type="submit"
              disabled={adding}
              className="btn-apex-primary inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 py-2 font-semibold disabled:opacity-45 sm:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" />
              创建工作区
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="节点名（如：GPU 实验室工作站）"
              required
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)] sm:col-span-3"
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="访问地址（如 https://gpu.tailnet.ts.net）"
              required
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)] sm:col-span-5"
            />
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="探测令牌（可选，仅存主进程）"
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)] sm:col-span-2"
            />
            <button
              type="submit"
              disabled={adding}
              className="btn-apex-primary inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 py-2 font-semibold disabled:opacity-45 sm:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" />
              添加入口
            </button>
          </div>
        )}
      </form>

      {/* 智能体桌面挂载策略与容器启停控制 */}
      {bots.length > 0 && (
        <div className="craft-card specular-card rounded-2xl p-4 text-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
              <Cpu className="h-4 w-4 text-sky-400" />
              <span>智能体桌面挂载策略（Bot Desktop Placement）</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={botBusyId === "__batch__"}
                onClick={() => void handleBatchPlacement("eng_host")}
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                工程类一键挂本机
              </button>
              <button
                type="button"
                disabled={botBusyId === "__batch__"}
                onClick={() => void handleBatchPlacement("all_off")}
                className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--fg-muted)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
              >
                全员设为纯对话
              </button>
            </div>
          </div>

          <div className="divide-y divide-[var(--border-subtle)]">
            {bots.map((b) => {
              const mode = b.computer ?? "off";
              const localSt = engine?.localStatuses?.[b.id];
              const isBusy = botBusyId === b.id;
              return (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        mode === "host"
                          ? hostReady
                            ? "bg-emerald-400"
                            : "bg-amber-400"
                          : mode === "desktop-local"
                            ? localSt?.phase === "ready"
                              ? "bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]"
                              : "bg-slate-400"
                            : "bg-slate-600/60"
                      }`}
                    />
                    <span className="font-semibold text-[var(--fg-primary)]">{b.name}</span>
                    <span className="text-[11px] text-[var(--fg-muted)]">{b.section || b.role}</span>

                    {mode === "host" && !hostReady && (
                      <button
                        type="button"
                        onClick={() => setSpace("capabilities", "integrations")}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400 hover:bg-amber-500/25"
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        需先开启本机操控/权限
                      </button>
                    )}

                    {mode === "desktop-local" && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                          localSt?.phase === "ready"
                            ? "bg-sky-500/15 text-sky-400"
                            : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                        }`}
                      >
                        {localSt?.phase === "ready"
                          ? `容器运行中 (${localSt.containerId?.slice(0, 10) || "active"})`
                          : containerAvail
                            ? "容器未启动"
                            : "缺少 Docker/Podman"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {mode === "desktop-local" && containerAvail && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBotBusyId(b.id);
                          try {
                            const running = localSt?.phase === "ready";
                            const res = running
                              ? await getBridge()?.desktop?.stop?.(b.id)
                              : await getBridge()?.desktop?.start?.(b.id);
                            await load();
                            pushToast({
                              tone: res?.phase === "error" ? "error" : "success",
                              title: running ? `已停止 ${b.name} 的本地容器` : `已启动 ${b.name} 的隔离 Linux 容器`,
                              detail: res?.reason,
                            });
                          } catch (e) {
                            pushToast({ tone: "error", title: "容器操作失败", detail: formatError(e) });
                          } finally {
                            setBotBusyId(null);
                          }
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : localSt?.phase === "ready" ? (
                          <Square className="h-3 w-3 text-rose-400" />
                        ) : (
                          <Play className="h-3 w-3 text-emerald-400" />
                        )}
                        {localSt?.phase === "ready" ? "停止容器" : "启动容器"}
                      </button>
                    )}

                    <select
                      value={mode}
                      onChange={async (e) => {
                        const val = e.target.value as "off" | "host" | "desktop-local";
                        setBotBusyId(b.id);
                        try {
                          await getBridge()?.desktop?.setPlacement?.(b.id, val);
                          await refreshBots();
                          await load();
                          playSound("tick", soundEnabled);
                          pushToast({ tone: "success", title: `已更新 ${b.name} 的桌面挂载策略` });
                        } finally {
                          setBotBusyId(null);
                        }
                      }}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] outline-none focus:border-[var(--accent)]"
                    >
                      <option value="off">纯对话不挂载桌面（off）</option>
                      <option value="host">本机 macOS 桌面（host）</option>
                      <option value="desktop-local">本地 Linux 隔离容器（无头工作区）</option>
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-start gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[11.5px] text-[var(--fg-muted)]">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
        <span>
          能力边界说明：本机隔离工作区（Profile）通过独立 <code className="font-mono">HARNESS_HOME</code> 完全隔离配置与记忆；远程节点支持连通探活与浏览器一键直达（不转发本机模型或本地文件）；本地 Linux 容器目前提供持久化 <code className="font-mono">workdir</code> 沙箱环境（图形键鼠会话仍为实验性）。
        </span>
      </div>
    </div>
  );
}
