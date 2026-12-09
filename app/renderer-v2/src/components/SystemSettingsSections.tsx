import React, { useEffect, useMemo, useState } from "react";
import {
  Palette,
  Sun,
  Moon,
  Monitor,
  Bell,
  BellOff,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  FolderOpen,
  KeyRound,
  Plus,
  Trash2,
  Download,
  Upload,
  HardDrive,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Lock,
  Terminal,
  FileJson,
} from "lucide-react";
import { useAppStore, type DensityMode, type PaletteId, type ThemeMode } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { ExtremeGovernancePanel } from "./ExtremePanels";
import { SecurityRadarCockpit } from "./SecurityRadarCockpit";
import { WebsiteLoginVaultCard } from "./WebsiteLoginVaultCard";

interface TccSnapshot {
  accessibility?: boolean;
  screen?: boolean;
  electronAppPath?: string;
  hint?: string;
}

interface NotifySnapshot {
  state?: string;
  muted?: boolean;
  appLabel?: string;
}

interface SecretRow {
  name: string;
  label?: string;
  note?: string;
  botName?: string;
  savedAt?: number;
}

interface ConsentGrantRow {
  botId: string;
  cap: string;
  expiresAt?: number;
}

interface CommandRuleRow {
  botId: string;
  command: string;
  decision: string;
}

interface AuditRow {
  at?: number;
  botId?: string;
  action?: string;
  cap?: string;
  args?: string;
  detail?: string;
  granted?: boolean;
}

interface AppInfoMeta {
  version: string;
  channel: string;
  schema: number;
  home?: string;
  update?: { available: boolean; message: string };
}

interface UpdateResultState {
  available: boolean;
  currentVersion?: string;
  latestVersion?: string;
  releaseUrl?: string;
  notes?: string;
  message: string;
}

/** 设置中心 → 外观与通用（主题 / 配色 / 密度 / macOS 通知自检） */
export function SectionGeneral() {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const palette = useAppStore((s) => s.palette);
  const setPalette = useAppStore((s) => s.setPalette);
  const density = useAppStore((s) => s.density);
  const setDensity = useAppStore((s) => s.setDensity);
  const pushToast = useAppStore((s) => s.pushToast);

  const notifyInfo = useAppStore((s) => s.notifyStatus);
  const refreshNotifyStatus = useAppStore((s) => s.refreshNotifyStatus);
  const [checkingNotify, setCheckingNotify] = useState(false);

  useEffect(() => {
    void refreshNotifyStatus();
  }, [refreshNotifyStatus]);

  const handleRecheckNotify = async () => {
    setCheckingNotify(true);
    try {
      const res = (await getBridge()?.system.notifyRecheck()) as NotifySnapshot | undefined;
      await refreshNotifyStatus();
      if (res?.state === "ok") {
        pushToast({ tone: "success", title: "测试通知已送达" });
      } else {
        pushToast({
          tone: "warn",
          title: "系统通知仍被拦截",
          detail: `请到「系统设置 → 通知」开启「${res?.appLabel || notifyInfo?.appLabel || "harness-bot"}」的允许通知`,
        });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "通知检测失败", detail: formatError(err) });
    } finally {
      setCheckingNotify(false);
    }
  };

  const isBlockedMuted = notifyInfo?.state === "blocked" && !!notifyInfo?.muted;

  const notifyTone =
    isBlockedMuted
      ? "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
      : notifyInfo?.state === "ok"
      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
      : notifyInfo?.state === "blocked"
      ? "bg-rose-500/15 text-rose-500"
      : "bg-amber-500/15 text-amber-600 dark:text-amber-400";

  const notifyLabel = isBlockedMuted
    ? "被拦截（已忽略提示）"
    : notifyInfo?.state === "ok"
    ? "正常送达"
    : notifyInfo?.state === "blocked"
    ? "被系统拦截"
    : "待检测";

  return (
    <div className="space-y-5 text-xs">
      <div>
        <h2 className="text-base font-semibold">外观、排版与系统通知</h2>
        <p className="mt-0.5 text-[var(--fg-muted)]">统一管理界面主题模式、配色预设、空间密度与 macOS 系统通知送达状态。</p>
      </div>

      {/* 主题外观与密度 */}
      <div className="craft-card space-y-3.5 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-[var(--accent)]" />
            <div>
              <div className="font-semibold text-[var(--fg-primary)]">明暗模式</div>
              <div className="text-[11px] text-[var(--fg-muted)]">支持跟随 macOS 系统自动切换</div>
            </div>
          </div>
          <div className="flex gap-1.5">
            {([
              { id: "auto", label: "跟随系统", Icon: Monitor },
              { id: "light", label: "浅色", Icon: Sun },
              { id: "dark", label: "深色", Icon: Moon },
            ] as Array<{ id: ThemeMode; label: string; Icon: React.ComponentType<{ className?: string }> }>).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTheme(id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  theme === id
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--accent)]" />
            <div>
              <div className="font-semibold text-[var(--fg-primary)]">主题配色预设</div>
              <div className="text-[11px] text-[var(--fg-muted)]">自定义强调色与深色画布基调</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              { id: "default", label: "温润象牙 / 曜石星穹" },
              { id: "titanium", label: "钛金精密" },
              { id: "aurora", label: "深海极光" },
              { id: "forest", label: "苍松" },
              { id: "midnight", label: "午夜靛" },
            ] as Array<{ id: PaletteId; label: string }>).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPalette(p.id)}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  palette === p.id
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5">
          <div>
            <div className="font-semibold text-[var(--fg-primary)]">界面空间密度</div>
            <div className="text-[11px] text-[var(--fg-muted)]">调整全局基准字号与信息密度</div>
          </div>
          <div className="flex gap-1.5">
            {([
              { id: "compact", label: "高密" },
              { id: "standard", label: "均衡" },
              { id: "comfortable", label: "舒展" },
            ] as Array<{ id: DensityMode; label: string }>).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDensity(d.id)}
                className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  density === d.id
                    ? "bg-[var(--accent)] text-white"
                    : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* macOS 系统通知诊断 */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isBlockedMuted ? (
              <BellOff className="h-4 w-4 text-[var(--fg-muted)]" />
            ) : (
              <Bell className="h-4 w-4 text-[var(--accent)]" />
            )}
            <div>
              <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
                <span>macOS 系统通知</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${notifyTone}`}>
                  {notifyLabel}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                窗口在后台时接收定时任务、智能体汇报与审批提醒{notifyInfo?.appLabel ? `（应用标识：${notifyInfo.appLabel}）` : ""}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={checkingNotify}
              onClick={() => void handleRecheckNotify()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${checkingNotify ? "animate-spin" : ""}`} />
              发送测试通知
            </button>
            <button
              type="button"
              onClick={() => void getBridge()?.system.openPrefs("notifications")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px] hover:border-[var(--accent)]"
            >
              <ExternalLink className="h-3 w-3" />
              打开通知设置
            </button>
            {notifyInfo?.state === "blocked" && !notifyInfo?.muted && (
              <button
                type="button"
                onClick={async () => {
                  await getBridge()?.system.notifyMute();
                  await refreshNotifyStatus();
                  pushToast({ tone: "info", title: "已忽略通知权限拦截提示" });
                }}
                className="cursor-pointer rounded-lg px-2 py-1.5 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              >
                不再提醒
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 设置中心 → 系统权限、密钥库、治理与审计 */
export function SectionSecurity() {
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tcc, setTcc] = useState<TccSnapshot | null>(null);
  const [secrets, setSecrets] = useState<SecretRow[]>([]);
  const [grants, setGrants] = useState<ConsentGrantRow[]>([]);
  const [cmdRules, setCmdRules] = useState<CommandRuleRow[]>([]);
  const [capLabels, setCapLabels] = useState<Record<string, string>>({});
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [auditFilter, setAuditFilter] = useState<"all" | "allow" | "deny">("all");

  // 手动新增密钥表单
  const [secName, setSecName] = useState("");
  const [secVal, setSecVal] = useState("");
  const [secLabel, setSecLabel] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);
  const [confirmDelSecret, setConfirmDelSecret] = useState<string | null>(null);

  const botNameOf = useMemo(() => {
    const map = new Map(bots.map((b) => [b.id, b.name]));
    return (id?: string) => (id === "user" ? "用户" : id ? map.get(id) || id : "系统");
  }, [bots]);

  const load = async () => {
    const api = getBridge();
    if (!api) return;
    const [tccRes, secRes, grantRes, ruleRes, capRes, auditRes] = await Promise.all([
      api.system.tcc().catch(() => null),
      api.secrets.list().catch(() => []),
      api.consent.list().catch(() => []),
      api.consent.rules().catch(() => ({ rules: [] })),
      api.consent.caps().catch(() => []),
      api.audit.list({ limit: 80 }).catch(() => []),
    ]);
    if (tccRes) setTcc(tccRes as TccSnapshot);
    setSecrets((secRes as SecretRow[]) ?? []);
    setGrants((grantRes as ConsentGrantRow[]) ?? []);
    setCmdRules(((ruleRes as any)?.rules as CommandRuleRow[]) ?? []);
    const cMap: Record<string, string> = {};
    for (const c of (capRes as Array<{ id: string; label: string }>) ?? []) cMap[c.id] = c.label;
    setCapLabels(cMap);
    setAudits((auditRes as AuditRow[]) ?? []);
  };

  useEffect(() => {
    void load();
  }, []);

  const filteredAudits = useMemo(() => {
    if (auditFilter === "allow") return audits.filter((a) => a.granted);
    if (auditFilter === "deny") return audits.filter((a) => !a.granted);
    return audits;
  }, [audits, auditFilter]);

  const handleAddSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secName.trim() || !secVal.trim() || savingSecret) return;
    setSavingSecret(true);
    try {
      await getBridge()?.secrets.set({
        name: secName.trim(),
        value: secVal.trim(),
        label: secLabel.trim() || undefined,
      });
      setSecName("");
      setSecVal("");
      setSecLabel("");
      await load();
      pushToast({ tone: "success", title: "密钥已加密保存至 macOS 钥匙串" });
    } catch (err) {
      pushToast({ tone: "error", title: "保存密钥失败", detail: formatError(err) });
    } finally {
      setSavingSecret(false);
    }
  };

  const handleExportAudit = async () => {
    const api = getBridge();
    if (!api) return;
    const filePath = await api.system.pickFile({
      save: true,
      defaultPath: `harness-audit-${new Date().toISOString().slice(0, 10)}.json`,
      title: "导出完整审计日志",
    });
    if (!filePath) return;
    try {
      const count = await api.audit.export(filePath);
      pushToast({
        tone: "success",
        title: `已导出 ${count ?? ""} 条审计日志`,
        detail: filePath,
        action: { label: "在 Finder 中显示", onClick: () => { void api.system.reveal(filePath); } },
      });
    } catch (err) {
      pushToast({ tone: "error", title: "导出审计日志失败", detail: formatError(err) });
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">系统权限、密钥库与安全治理</h2>
          <p className="mt-0.5 text-[var(--fg-muted)]">管理 macOS 系统授权、智能体永久权限撤销、加密密钥、实时预算/安全熔断与审计日志。</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </button>
      </div>

      {/* 0. 航空驾驶舱级六维安全护盾雷达 */}
      <SecurityRadarCockpit />

      {/* 1. macOS TCC 系统权限体检 */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
            {tcc?.accessibility && tcc?.screen ? (
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-500" />
            )}
            <span>macOS 系统权限体检（电脑操控与视觉截屏）</span>
          </div>
          {tcc?.electronAppPath && (
            <button
              type="button"
              onClick={() => void getBridge()?.system.revealElectronApp()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)]"
            >
              <FolderOpen className="h-3 w-3" /> 定位当前 App
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[
            {
              key: "accessibility",
              title: "辅助功能",
              desc: "操控窗口、键鼠输入",
              ok: tcc?.accessibility,
              pane: "accessibility",
            },
            {
              key: "screen",
              title: "屏幕录制",
              desc: "截屏理解当前界面",
              ok: tcc?.screen,
              pane: "screen",
            },
            {
              key: "automation",
              title: "自动化 (AppleEvents)",
              desc: "联动系统应用脚本",
              ok: undefined,
              pane: "automation",
            },
          ].map((item) => (
            <div
              key={item.key}
              className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-[var(--fg-primary)]">{item.title}</span>
                {item.ok === true ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" /> 已授权
                  </span>
                ) : item.ok === false ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                    <AlertCircle className="h-3 w-3" /> 未授权
                  </span>
                ) : (
                  <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--fg-muted)]">
                    按需授权
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--fg-muted)]">{item.desc}</div>
              <button
                type="button"
                onClick={() => void getBridge()?.system.openPrefs(item.pane)}
                className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ExternalLink className="h-3 w-3" /> 前往系统设置
              </button>
            </div>
          ))}
        </div>

        {tcc?.hint && (
          <div className="rounded-xl border border-amber-500/30 bg-[var(--amber-soft)]/50 px-3 py-2 text-[11px] leading-relaxed text-[var(--fg-primary)]">
            {tcc.hint}
          </div>
        )}
      </div>

      {/* 2. 加密密钥库（支持手动直接新增 + 二次确认删除） */}
      <div className="craft-card space-y-3 rounded-2xl p-4">
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
            <Lock className="h-4 w-4 text-[var(--accent)]" />
            <span>加密密钥库（macOS 钥匙串 · 账号级共享）</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            用于存放 API Token、密码与私有凭证（如 <code className="font-mono">GITHUB_TOKEN</code>）；明文绝不落盘，智能体仅通过 <code className="font-mono">{"{{secret:名称}}"}</code> 引用。
          </p>
        </div>

        <form onSubmit={handleAddSecret} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            value={secName}
            onChange={(e) => setSecName(e.target.value)}
            placeholder="密钥名（如 GITHUB_TOKEN）"
            required
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono outline-none focus:border-[var(--accent)] sm:col-span-4"
          />
          <input
            type="password"
            value={secVal}
            onChange={(e) => setSecVal(e.target.value)}
            placeholder="密钥值（加密写入钥匙串）"
            required
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-4"
          />
          <input
            value={secLabel}
            onChange={(e) => setSecLabel(e.target.value)}
            placeholder="备注名（可选）"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-2"
          />
          <button
            type="submit"
            disabled={savingSecret}
            className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50 sm:col-span-2"
          >
            <Plus className="h-3.5 w-3.5" />
            {savingSecret ? "保存中…" : "存入"}
          </button>
        </form>

        {secrets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-4 text-center text-[11px] text-[var(--fg-muted)]">
            尚未存入任何密钥，可在上方手动添加，或在对话中通过智能体密钥卡片加密录入。
          </div>
        ) : (
          <div className="space-y-1.5">
            {secrets.map((s) => {
              const confirming = confirmDelSecret === s.name;
              return (
                <div
                  key={s.name}
                  onMouseLeave={() => { if (confirming) setConfirmDelSecret(null); }}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      <span className="truncate font-mono font-semibold text-[var(--fg-primary)]">{s.name}</span>
                      {s.label && <span className="truncate text-[11px] text-[var(--fg-muted)]">· {s.label}</span>}
                    </div>
                    {(s.note || s.botName) && (
                      <div className="mt-0.5 truncate text-[10.5px] text-[var(--fg-muted)]">
                        {[s.note, s.botName ? `由 ${s.botName} 引导录入` : ""].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirming) {
                        setConfirmDelSecret(s.name);
                        return;
                      }
                      setConfirmDelSecret(null);
                      await getBridge()?.secrets.remove(s.name);
                      await load();
                      pushToast({ tone: "info", title: `已从钥匙串删除密钥 ${s.name}` });
                    }}
                    title={confirming ? "再次点击确认永久删除密钥" : "删除密钥"}
                    className={`shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[11px] transition-colors ${
                      confirming
                        ? "bg-rose-600 font-medium text-white"
                        : "text-rose-500 hover:bg-rose-500/10"
                    }`}
                  >
                    {confirming ? "确认删除?" : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 已授予智能体权限与命令白名单（支持随时撤销） */}
      {(grants.length > 0 || cmdRules.length > 0) && (
        <div className="craft-card space-y-3 rounded-2xl p-4">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
            <Terminal className="h-4 w-4 text-[var(--accent)]" />
            <span>已授予的永久权限与命令规则（{grants.length + cmdRules.length}）</span>
          </div>
          <div className="space-y-1.5">
            {grants.map((g, i) => (
              <div
                key={`g-${g.botId}-${g.cap}-${i}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-[var(--fg-primary)]">@{botNameOf(g.botId)}</span>
                  <span className="mx-1.5 text-[var(--fg-muted)]">·</span>
                  <span className="font-mono text-[11px] text-[var(--fg-secondary)]">{capLabels[g.cap] || g.cap}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.consent.revoke(g.botId, g.cap);
                    await load();
                    pushToast({ tone: "info", title: `已撤销 @${botNameOf(g.botId)} 的 ${capLabels[g.cap] || g.cap} 授权` });
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-rose-500 hover:border-rose-500/40"
                >
                  撤销授权
                </button>
              </div>
            ))}
            {cmdRules.map((r, i) => (
              <div
                key={`r-${r.botId}-${r.command}-${i}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <div className="min-w-0 flex-1 truncate">
                  <span className="font-semibold text-[var(--fg-primary)]">@{botNameOf(r.botId)}</span>
                  <span className="mx-1.5 text-[var(--fg-muted)]">·</span>
                  <code className="font-mono text-[11px] text-[var(--fg-secondary)]">{r.command}</code>
                  <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] ${r.decision === "allow" ? "bg-emerald-500/15 text-emerald-600" : "bg-rose-500/15 text-rose-500"}`}>
                    {r.decision === "allow" ? "总是允许" : "总是拒绝"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.consent.removeRule(r.botId, r.command);
                    await load();
                    pushToast({ tone: "info", title: `已移除命令规则：${r.command}` });
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-rose-500 hover:border-rose-500/40"
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3.5 网站登录保险库（供智能体浏览器自动免密填表） */}
      <WebsiteLoginVaultCard />

      {/* 4. 实时生效的极限治理面板 */}
      <ExtremeGovernancePanel />

      {/* 5. 可筛选、带时间与可导出的审计日志 */}
      <div className="craft-card space-y-2.5 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileJson className="h-4 w-4 text-[var(--accent)]" />
            <span className="font-semibold text-[var(--fg-primary)]">安全审计日志（{filteredAudits.length}）</span>
          </div>
          <div className="flex items-center gap-1.5">
            {(["all", "allow", "deny"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setAuditFilter(f)}
                className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] ${
                  auditFilter === f
                    ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                {f === "all" ? "全部" : f === "allow" ? "允许" : "拒绝"}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleExportAudit()}
              className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)]"
            >
              <Download className="h-3 w-3" /> 导出 JSON
            </button>
          </div>
        </div>

        {filteredAudits.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-5 text-center text-[11px] text-[var(--fg-muted)]">
            暂无符合条件的审计记录
          </div>
        ) : (
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px]">
            {filteredAudits.map((a, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-1.5 last:border-0 last:pb-0"
              >
                <div className="min-w-0 flex-1 truncate">
                  {a.at ? (
                    <span className="mr-2 text-[10px] text-[var(--fg-muted)] tabular-nums">
                      {new Date(a.at).toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  ) : null}
                  <span className="mr-1.5 font-sans font-medium text-[var(--fg-primary)]">{botNameOf(a.botId)}</span>
                  <span className="text-[var(--fg-secondary)]">
                    {a.action} · {a.cap}
                    {a.args || a.detail ? ` · ${a.args || a.detail}` : ""}
                  </span>
                </div>
                <span className={`shrink-0 font-sans text-[10.5px] font-medium ${a.granted ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                  {a.granted ? "允许" : "拒绝"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 设置中心 → 数据备份、迁移与关于 */
export function SectionAbout() {
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const [appInfo, setAppInfo] = useState<AppInfoMeta | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateResultState | null>(null);
  const [busyMigrate, setBusyMigrate] = useState(false);

  useEffect(() => {
    void getBridge()?.system.appInfo().then((r) => setAppInfo(r as AppInfoMeta)).catch(() => {});
  }, []);

  const handleCheckUpdate = async () => {
    const api = getBridge();
    if (!api || checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const res = await api.system.checkUpdate();
      setUpdateResult(res);
      pushToast({ tone: res.available ? "success" : "info", title: res.message });
    } catch (err) {
      pushToast({ tone: "error", title: "检查更新失败", detail: formatError(err) });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleExportMigration = async (maskSecrets: boolean) => {
    const api = getBridge();
    if (!api || busyMigrate) return;
    const filePath = await api.system.pickFile({
      save: true,
      defaultPath: `harness-backup-${new Date().toISOString().slice(0, 10)}.json`,
      title: maskSecrets ? "导出脱敏迁移包" : "导出全量配置迁移包",
    });
    if (!filePath) return;
    setBusyMigrate(true);
    try {
      await api.migration.export(filePath, maskSecrets);
      pushToast({
        tone: "success",
        title: maskSecrets ? "已导出脱敏迁移包" : "已导出全量迁移包",
        detail: filePath,
        action: { label: "在 Finder 中显示", onClick: () => { void api.system.reveal(filePath); } },
      });
    } catch (err) {
      pushToast({ tone: "error", title: "导出迁移包失败", detail: formatError(err) });
    } finally {
      setBusyMigrate(false);
    }
  };

  const handleImportMigration = async () => {
    const api = getBridge();
    if (!api || busyMigrate) return;
    const filePath = await api.system.pickFile({
      save: false,
      title: "选择 Harness 迁移包（.json）",
    });
    if (!filePath) return;
    setBusyMigrate(true);
    try {
      await api.migration.import(filePath);
      await Promise.all([refreshBots(), refreshGroups()]);
      pushToast({ tone: "success", title: "已导入迁移包并刷新智能体与配置" });
    } catch (err) {
      pushToast({ tone: "error", title: "导入迁移包失败", detail: formatError(err) });
    } finally {
      setBusyMigrate(false);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="craft-card space-y-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Harness Bot Studio</h2>
            <p className="mt-1 text-[var(--fg-secondary)]">
              macOS 本地优先 AI 智能体指挥中心 · React 19 + TypeScript + Tailwind v4 + Sandbox 安全架构
            </p>
          </div>
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={() => void handleCheckUpdate()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {checkingUpdate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {checkingUpdate ? "检查中…" : "检查更新"}
          </button>
        </div>

        {appInfo && (
          <dl className="grid grid-cols-2 gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 font-mono text-[11px] text-[var(--fg-secondary)]">
            <div>当前版本：v{appInfo.version || "0.1.0"}</div>
            <div>发布渠道：{appInfo.channel || "stable"}</div>
            <div>存储 Schema：v{appInfo.schema ?? 1}</div>
            <div>开源协议：MIT License</div>
          </dl>
        )}

        {updateResult ? (
          <div
            className={`space-y-2 rounded-xl border p-3.5 text-xs ${
              updateResult.available
                ? "border-emerald-500/35 bg-[var(--emerald-soft)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--fg-primary)]">{updateResult.message}</span>
              {updateResult.releaseUrl && (
                <button
                  type="button"
                  onClick={() => void getBridge()?.browser.openExternal(updateResult.releaseUrl!)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  查看 Release
                </button>
              )}
            </div>
            {updateResult.notes && (
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--bg-surface)] p-2.5 font-sans text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                {updateResult.notes}
              </pre>
            )}
          </div>
        ) : appInfo?.update?.message ? (
          <div className="text-[11px] text-[var(--fg-muted)]">
            自动更新源状态：{appInfo.update.message}（可点击右上角「检查更新」实时查询 GitHub Releases）
          </div>
        ) : null}
      </div>

      {/* 本地数据备份与跨机迁移 */}
      <div className="craft-card space-y-3 rounded-2xl p-5">
        <div>
          <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
            <span>本地数据热备与跨机迁移</span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            随时将智能体配置、记忆、技能、例行任务与环境配置打包备份，或直接打开本地数据存储目录。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 py-1.5 font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            <HardDrive className="h-3.5 w-3.5" /> 一键本地热备
          </button>

          <button
            type="button"
            disabled={busyMigrate}
            onClick={() => void handleExportMigration(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-medium hover:border-[var(--accent)] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> 导出脱敏迁移包
          </button>

          <button
            type="button"
            disabled={busyMigrate}
            onClick={() => void handleImportMigration()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-medium hover:border-[var(--accent)] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" /> 导入迁移包
          </button>

          {appInfo?.home && (
            <button
              type="button"
              onClick={() => void getBridge()?.system.openPath(appInfo.home!)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
            >
              <FolderOpen className="h-3.5 w-3.5" /> 打开数据目录
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
