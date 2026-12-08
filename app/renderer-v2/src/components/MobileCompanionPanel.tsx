import React, { useEffect, useState } from "react";
import { Smartphone, Plus, Trash2, Copy, ShieldCheck, RefreshCw, Cloud } from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface PairDevice {
  id: string;
  label?: string;
  createdAt?: number;
  lastSeenAt?: number;
}

/** 手机伴侣扫码配对中心 + E2E 加密多机同步（直连 preload.pair.* & migration.*） */
export function MobileCompanionPanel() {
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const [devices, setDevices] = useState<PairDevice[]>([]);
  const [label, setLabel] = useState("我的 iPhone");
  const [freshPair, setFreshPair] = useState<{ token?: string; url?: string; qrSvg?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const list = (await getBridge()?.pair?.list?.().catch(() => [])) as PairDevice[];
    if (Array.isArray(list)) setDevices(list);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreatePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const res = (await getBridge()?.pair?.create?.(label.trim() || "手机伴侣")) as any;
      setFreshPair({
        token: res?.token || res?.code,
        url: res?.url || res?.pairUrl,
        qrSvg: res?.qrSvg,
      });
      await load();
      playSound("chime", soundEnabled);
      pushToast({ tone: "success", title: "已生成手机伴侣加密配对凭证" });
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
        title: "导出 E2E 脱敏同步包（可放进 iCloud Drive / 私有 Git 同步到另一台 Mac）",
        defaultPath: "harness-os-sync-bundle.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!picked) return;
      await api.migration.export(picked, true);
      playSound("approve", soundEnabled);
      pushToast({ tone: "success", title: "已导出脱敏同步包", detail: "密钥已自动脱敏，可安全跨机同步" });
    } catch (err) {
      pushToast({ tone: "error", title: "导出失败", detail: formatError(err) });
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--fg-primary)]">手机伴侣远程指挥 & 多机加密同步</h2>
        <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
          扫码配对手机端，出门在外随时查看团队进度、批复高危审批、语音派活；支持脱敏跨机同步
        </p>
      </div>

      {/* 发起新设备配对 */}
      <form onSubmit={(e) => void handleCreatePair(e)} className="specular-card space-y-3.5 rounded-3xl p-5 text-xs">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Smartphone className="h-4 w-4" />
          </span>
          <div>
            <div className="font-semibold text-[var(--fg-primary)]">生成新的手机伴侣配对凭证</div>
            <div className="text-[11px] text-[var(--fg-muted)]">基于本机局域网 / Tailscale / Share Bridge 端到端加密通道</div>
          </div>
        </div>

        <div className="flex gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="设备备注（如：我的 iPhone 16 Pro）"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 font-medium text-white disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            生成配对凭证
          </button>
        </div>

        {freshPair && (freshPair.url || freshPair.token) && (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/8 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="h-4 w-4" />
                一次性加密配对通道已就绪
              </span>
              <button
                type="button"
                onClick={async () => {
                  await getBridge()?.system?.copy?.(freshPair.url || freshPair.token || "");
                  pushToast({ tone: "success", title: "已复制配对链接" });
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium"
              >
                <Copy className="h-3 w-3" />
                复制链接
              </button>
            </div>
            <div className="mt-2 break-all rounded-xl bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] text-[var(--fg-primary)]">
              {freshPair.url || freshPair.token}
            </div>
          </div>
        )}
      </form>

      {/* 已配对设备列表 */}
      <div className="specular-card rounded-2xl p-4 text-xs">
        <div className="mb-3 flex items-center justify-between">
          <span className="font-semibold text-[var(--fg-primary)]">已授权的伴侣设备（{devices.length}）</span>
          <button type="button" onClick={() => void load()} className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
            <RefreshCw className="h-3 w-3" /> 刷新
          </button>
        </div>
        {devices.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-6 text-center text-[var(--fg-muted)]">
            尚未配对任何移动设备
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="font-semibold text-[var(--fg-primary)]">{d.label || d.id}</div>
                  <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">ID: {d.id}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.pair?.revoke?.(d.id);
                    await load();
                    pushToast({ tone: "info", title: "已撤销该设备访问权限" });
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-rose-500 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  撤销
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 多机 E2E 同步保险库 */}
      <div className="specular-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-xs">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-500">
            <Cloud className="h-4 w-4" />
          </span>
          <div>
            <div className="font-semibold text-[var(--fg-primary)]">多机脱敏同步包（Sync Vault）</div>
            <div className="text-[11px] text-[var(--fg-muted)]">将团队、部门、技能与记忆安全同步到另一台 Mac（密钥永不出本机钥匙串）</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSyncExport()}
          className="cursor-pointer rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          导出脱敏同步包
        </button>
      </div>
    </div>
  );
}
