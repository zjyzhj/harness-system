import React, { useEffect, useState } from "react";
import {
  Smartphone,
  Plus,
  Trash2,
  Copy,
  ShieldCheck,
  RefreshCw,
  Cloud,
  Upload,
  Download,
  ExternalLink,
  Wifi,
  Radio,
  QrCode,
} from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface PairDevice {
  id: string;
  label?: string;
  createdAt?: number;
  lastSeenAt?: number;
  revokedAt?: number | null;
  active?: boolean;
}

interface PairStatusInfo {
  listening: boolean;
  httpsListening?: boolean;
  port: number;
  httpsPort?: number;
  active: number;
  revoked?: number;
  lanBase?: string;
  httpsLanBase?: string | null;
  tailscaleBase?: string | null;
}

interface FreshPairInfo {
  id?: string;
  token?: string;
  url?: string;
  qrDataUrl?: string;
  httpsUrl?: string;
  httpsQrDataUrl?: string;
  tailscaleUrl?: string;
  tailscaleQrDataUrl?: string;
  port?: number;
  httpsPort?: number;
}

interface ImportReport {
  importedBots: number;
  importedMemories: number;
  importedSkills: number;
  importedGroups: number;
  importedTasks: number;
  secretsToReenter?: Array<{ name: string; label?: string; bot?: string }>;
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return "待首次扫码连接";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚活跃";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前活跃`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前活跃`;
  return `${Math.floor(diffSec / 86400)} 天前活跃`;
}

/** 手机伴侣扫码配对中心 + 多机脱敏同步（直连 preload.pair.* & migration.*） */
export function MobileCompanionPanel() {
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshBots = useAppStore((s) => s.refreshBots);

  const [devices, setDevices] = useState<PairDevice[]>([]);
  const [status, setStatus] = useState<PairStatusInfo | null>(null);
  const [label, setLabel] = useState("我的 iPhone");
  const [freshPair, setFreshPair] = useState<FreshPairInfo | null>(null);
  const [qrMode, setQrMode] = useState<"https" | "lan" | "tailscale">("https");
  const [busy, setBusy] = useState(false);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  const load = async () => {
    const api = getBridge();
    const [list, st] = await Promise.all([
      api?.pair?.list?.().catch(() => []) as Promise<PairDevice[]>,
      api?.pair?.status?.().catch(() => null) as Promise<PairStatusInfo | null>,
    ]);
    if (Array.isArray(list)) setDevices(list);
    if (st) setStatus(st);
  };

  useEffect(() => {
    void load();
  }, []);

  const activeDevices = devices.filter((d) => d.active !== false && !d.revokedAt);
  const revokedCount = devices.length - activeDevices.length;

  const handleEnsureServer = async () => {
    try {
      const st = (await getBridge()?.pair?.ensureServer?.()) as PairStatusInfo | undefined;
      if (st) setStatus(st);
      await load();
      pushToast({ tone: "success", title: `手机伴侣网关已在端口 :${st?.port || 58082} 启动` });
    } catch (err) {
      pushToast({ tone: "error", title: "启动伴侣网关失败", detail: formatError(err) });
    }
  };

  const handleCreatePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = (await getBridge()?.pair?.create?.(label.trim() || "手机伴侣")) as any;
      setFreshPair({
        id: res?.id,
        token: res?.token || res?.code,
        url: res?.url || res?.pairUrl,
        qrDataUrl: res?.qrDataUrl,
        httpsUrl: res?.httpsUrl,
        httpsQrDataUrl: res?.httpsQrDataUrl,
        tailscaleUrl: res?.tailscaleUrl,
        tailscaleQrDataUrl: res?.tailscaleQrDataUrl,
        port: res?.port,
        httpsPort: res?.httpsPort,
      });
      setQrMode(res?.httpsUrl ? "https" : "lan");
      await load();
      playSound("chime", soundEnabled);
      pushToast({ tone: "success", title: "已生成离线配对二维码与一次性令牌" });
    } catch (err) {
      pushToast({ tone: "error", title: "生成配对码失败", detail: formatError(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncExport = async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const picked = await api.system.pickFile({
        save: true,
        title: "导出脱敏同步包（可放进 iCloud Drive / AirDrop 同步到另一台 Mac）",
        defaultPath: "harness-os-sync-bundle.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!picked) return;
      await api.migration.export(picked, true);
      playSound("approve", soundEnabled);
      pushToast({ tone: "success", title: "已导出脱敏同步包", detail: "API Key 已自动脱敏，Secret 仅保留名称清单" });
    } catch (err) {
      pushToast({ tone: "error", title: "导出失败", detail: formatError(err) });
    }
  };

  const handleSyncImport = async () => {
    const api = getBridge();
    if (!api) return;
    try {
      const picked = await api.system.pickFile({
        title: "选择从另一台 Mac 导出的 Harness 同步包 (.json)",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!picked) return;
      const res = (await api.migration.import(picked)) as ImportReport;
      setImportReport(res);
      await refreshBots();
      playSound("approve", soundEnabled);
      pushToast({
        tone: "success",
        title: "同步包导入完成",
        detail: `已导入 ${res?.importedBots ?? 0} 个智能体、${res?.importedMemories ?? 0} 条记忆、${res?.importedSkills ?? 0} 项技能`,
      });
    } catch (err) {
      pushToast({ tone: "error", title: "导入同步包失败", detail: formatError(err) });
    }
  };

  const currentUrl =
    qrMode === "tailscale" && freshPair?.tailscaleUrl
      ? freshPair.tailscaleUrl
      : qrMode === "https" && freshPair?.httpsUrl
        ? freshPair.httpsUrl
        : freshPair?.url || freshPair?.token || "";
  const currentQr =
    qrMode === "tailscale" && freshPair?.tailscaleQrDataUrl
      ? freshPair.tailscaleQrDataUrl
      : qrMode === "https" && freshPair?.httpsQrDataUrl
        ? freshPair.httpsQrDataUrl
        : freshPair?.qrDataUrl;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--fg-primary)]">手机伴侣远程指挥 & 多机脱敏同步</h2>
          <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
            手机相机扫码即连（无需装 App）：远程批复高危审批、验收任务看板、新建对话与语音听写派活
          </p>
        </div>
        {status && (
          <div className="flex items-center gap-2 text-[11px]">
            {status.listening ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 font-medium text-emerald-400">
                <Radio className="h-3 w-3" />
                {status.httpsListening ? `HTTPS 语音通道 :${status.httpsPort} · HTTP :${status.port}` : `伴侣网关在线 :${status.port}`}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void handleEnsureServer()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 font-medium text-amber-300 hover:bg-amber-500/20"
              >
                <Wifi className="h-3 w-3" />
                网关待机（点击启动 :{status.port}）
              </button>
            )}
          </div>
        )}
      </div>

      {/* 发起新设备扫码配对 */}
      <form onSubmit={(e) => void handleCreatePair(e)} className="specular-card space-y-3.5 rounded-3xl p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Smartphone className="h-4 w-4" />
            </span>
            <div>
              <div className="font-semibold text-[var(--fg-primary)]">生成手机扫码配对凭证</div>
              <div className="text-[11px] text-[var(--fg-muted)]">
                本机局域网 Wi-Fi 直连{status?.tailscaleBase ? " · 已自动识别 Tailscale 异地组网 IP" : "（安装 Tailscale 后可跨网异地直连）"} · SHA-256 令牌落盘
              </div>
            </div>
          </div>
          {status?.lanBase && (
            <span className="rounded-lg bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[10.5px] text-[var(--fg-secondary)]">
              {status.lanBase}
            </span>
          )}
        </div>

        <div className="flex gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="设备备注（如：我的 iPhone 16 Pro）"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={busy}
            className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 font-medium disabled:opacity-45"
          >
            <QrCode className="h-3.5 w-3.5" />
            生成扫码凭证
          </button>
        </div>

        {freshPair && currentUrl && (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              {currentQr && (
                <div className="mx-auto shrink-0 rounded-2xl bg-white p-2.5 shadow-md sm:mx-0">
                  <img
                    src={currentQr}
                    alt="手机伴侣扫码配对二维码"
                    className="h-36 w-36 rounded-lg"
                  />
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-500 dark:text-emerald-400">
                    <ShieldCheck className="h-4 w-4" />
                    打开手机相机直接扫码（令牌仅展示此一次）
                  </span>
                  <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                    {freshPair.httpsUrl && (
                      <button
                        type="button"
                        onClick={() => setQrMode("https")}
                        className={`cursor-pointer rounded-md px-2 py-0.5 ${qrMode === "https" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"}`}
                      >
                        HTTPS 语音直连
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setQrMode("lan")}
                      className={`cursor-pointer rounded-md px-2 py-0.5 ${qrMode === "lan" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"}`}
                    >
                      HTTP 免证书
                    </button>
                    {freshPair.tailscaleUrl && (
                      <button
                        type="button"
                        onClick={() => setQrMode("tailscale")}
                        className={`cursor-pointer rounded-md px-2 py-0.5 ${qrMode === "tailscale" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"}`}
                      >
                        Tailscale 异地
                      </button>
                    )}
                  </div>
                </div>

                <div className="break-all rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] text-[var(--fg-primary)]">
                  {currentUrl}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.system?.copy?.(currentUrl);
                      pushToast({ tone: "success", title: "已复制配对链接" });
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
                  >
                    <Copy className="h-3 w-3" />
                    复制链接
                  </button>
                  <button
                    type="button"
                    onClick={() => void getBridge()?.composio?.openUrl?.(currentUrl)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    在浏览器预览手机端
                  </button>
                  <span className="text-[10.5px] text-[var(--fg-muted)]">
                    {qrMode === "https"
                      ? "推荐 HTTPS 扫码以开启手机网页直接按麦录音（首次打开若 Safari 提示自签证书，点「显示详细信息 → 访问此网站」即可）。"
                      : "HTTP 免证书打开更快；如需网页内直接按麦录音，请切换到「HTTPS 语音直连」或直接使用手机键盘麦克风听写。"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </form>

      {/* 已授权伴侣设备列表（过滤已撤销项，实时展示最后活跃时间） */}
      <div className="specular-card rounded-2xl p-4 text-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="font-semibold text-[var(--fg-primary)]">
            已授权的伴侣设备（{activeDevices.length}）
          </span>
          <div className="flex items-center gap-3">
            {revokedCount > 0 && (
              <button
                type="button"
                onClick={async () => {
                  const removed = await getBridge()?.pair?.pruneRevoked?.();
                  await load();
                  pushToast({ tone: "info", title: `已清理 ${removed || revokedCount} 条已吊销记录` });
                }}
                className="cursor-pointer text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
              >
                清理 {revokedCount} 条已撤销记录
              </button>
            )}
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
            >
              <RefreshCw className="h-3 w-3" /> 刷新
            </button>
          </div>
        </div>
        {activeDevices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-[var(--fg-muted)]">
            当前没有有效授权的手机伴侣，点击上方「生成扫码凭证」即可用手机扫码接入
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {activeDevices.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--fg-primary)]">{d.label || d.id}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        d.lastSeenAt
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
                      }`}
                    >
                      {formatRelativeTime(d.lastSeenAt)}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                    ID: {d.id}
                    {d.createdAt ? ` · 授权于 ${new Date(d.createdAt).toLocaleString("zh-CN", { hour12: false })}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.pair?.revoke?.(d.id);
                    if (freshPair?.id === d.id) setFreshPair(null);
                    await load();
                    pushToast({ tone: "info", title: `已吊销「${d.label || d.id}」的远程访问令牌` });
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-rose-500 hover:bg-rose-500/12"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  撤销
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 多机脱敏同步包（导出 + 导入双向闭环） */}
      <div className="specular-card space-y-3 rounded-2xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
              <Cloud className="h-4 w-4" />
            </span>
            <div>
              <div className="font-semibold text-[var(--fg-primary)]">多机脱敏同步包（Sync Vault）</div>
              <div className="text-[11px] text-[var(--fg-muted)]">
                将智能体、部门、群组、技能、定时任务与记忆导出为 JSON 迁移到另一台 Mac（API Key 自动脱敏，钥匙串密文不落文件）
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSyncImport()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Upload className="h-3.5 w-3.5" />
              导入同步包
            </button>
            <button
              type="button"
              onClick={() => void handleSyncExport()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Download className="h-3.5 w-3.5" />
              导出脱敏同步包
            </button>
          </div>
        </div>

        {importReport && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-[11px] text-[var(--fg-primary)]">
            <div className="font-semibold text-sky-300">
              最近导入完成：{importReport.importedBots} 个智能体 · {importReport.importedMemories} 条记忆 ·{" "}
              {importReport.importedSkills} 项技能 · {importReport.importedGroups} 个群组 · {importReport.importedTasks} 个定时任务
            </div>
            {importReport.secretsToReenter && importReport.secretsToReenter.length > 0 && (
              <div className="mt-1 text-[var(--fg-muted)]">
                安全提示：以下密钥因脱敏未随包传输，请在本机「设置 → 模型 / 密钥保险库」按需补填：
                {importReport.secretsToReenter.map((s) => s.label || s.name).join("、")}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
