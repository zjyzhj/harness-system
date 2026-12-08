import React, { useEffect, useState } from "react";
import { Cpu, Plus, Trash2, Check, Globe, Monitor, Server, Sparkles } from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";
import { playSound } from "../lib/soundscape";

interface PlaceRow {
  id: string;
  name: string;
  color: string;
  kind: string;
  pending: number;
  active?: boolean;
}

/** 多机与 GPU 算力机房（直连 preload.places.* + Bot.computer） */
export function ComputeMeshPanel() {
  const bots = useAppStore((s) => s.bots);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const pushToast = useAppStore((s) => s.pushToast);

  const [places, setPlaces] = useState<PlaceRow[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [adding, setAdding] = useState(false);

  const load = async () => {
    const res = await getBridge()?.places?.list?.().catch(() => null);
    if (res?.places) setPlaces(res.places);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAddRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim() || adding) return;
    setAdding(true);
    try {
      await getBridge()?.places?.add?.({
        name: name.trim(),
        kind: "remote",
        url: url.trim(),
        token: token.trim() || undefined,
        color: "#8b5cf6",
      });
      setName("");
      setUrl("");
      setToken("");
      await load();
      playSound("chime", soundEnabled);
      pushToast({ tone: "success", title: "已接入远程算力节点", detail: "现可在顶部环境药丸与神经星图外环一键调度" });
    } catch (err) {
      pushToast({ tone: "error", title: "添加远程节点失败", detail: formatError(err) });
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--fg-primary)]">多机与 GPU 算力机房（Compute Mesh）</h2>
        <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
          统一编排本机 macOS、本地隔离 Linux 容器与远程 Windows / Linux GPU 工作站，支持按 Bot 绑定执行环境
        </p>
      </div>

      {/* 已挂载算力节点列表 */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(places.length
          ? places
          : [{ id: "local", name: "这台电脑（本机 macOS）", color: "#0ea5e9", kind: "local", pending: 0, active: true }]
        ).map((p) => (
          <div key={p.id} className="specular-card flex items-center justify-between gap-3 rounded-2xl p-4">
            <div className="flex min-w-0 items-center gap-3">
              <span
                style={{ backgroundColor: p.color || "#0ea5e9" }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs"
              >
                {p.kind === "remote" ? <Server className="h-5 w-5" /> : <Monitor className="h-5 w-5" />}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">{p.name}</span>
                  {p.active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                      <Check className="h-2.5 w-2.5" /> 当前主节点
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                  {p.kind === "remote" ? "远程算力 / GPU 节点" : "本地 Apple Silicon 环境"}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {!p.active && p.id !== "local" && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await getBridge()?.places?.switch?.(p.id);
                    if (res?.message) pushToast({ tone: "info", title: res.message });
                    await load();
                  }}
                  className="cursor-pointer rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)]"
                >
                  切换
                </button>
              )}
              {p.kind === "remote" && (
                <button
                  type="button"
                  onClick={async () => {
                    await getBridge()?.places?.remove?.(p.id);
                    await load();
                  }}
                  aria-label={`移除节点 ${p.name}`}
                  className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 接入远程 Windows / Linux GPU 主机 */}
      <form onSubmit={(e) => void handleAddRemote(e)} className="specular-card space-y-3 rounded-2xl p-4 text-xs">
        <div className="flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
          <Globe className="h-4 w-4 text-violet-500" />
          接入远程算力主机（如 Windows GPU 机器 / Linux 训练节点 / 云桌面网关）
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="节点名（如：RTX 4090 GPU 机）"
            required
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--accent)] sm:col-span-4"
          />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="网关地址（如 https://gpu.tailnet.ts.net）"
            required
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)] sm:col-span-5"
          />
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="访问令牌（可选）"
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono outline-none focus:border-[var(--accent)] sm:col-span-3"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={adding}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 font-medium text-white disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            注册远程算力节点
          </button>
        </div>
      </form>

      {/* 按 Bot 分配电脑后端 */}
      {bots.length > 0 && (
        <div className="specular-card rounded-2xl p-4 text-xs">
          <div className="mb-3 flex items-center gap-2 font-semibold text-[var(--fg-primary)]">
            <Cpu className="h-4 w-4 text-sky-500" />
            智能体执行环境绑定（Bot Computer Backend）
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {bots.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 py-2">
                <div>
                  <span className="font-semibold text-[var(--fg-primary)]">{b.name}</span>
                  <span className="ml-2 text-[11px] text-[var(--fg-muted)]">{b.section || b.role}</span>
                </div>
                <select
                  value={b.computer || "host"}
                  onChange={async (e) => {
                    const val = e.target.value as "off" | "host" | "desktop-local" | "desktop-cloud";
                    await getBridge()?.bots?.update?.(b.id, { computer: val });
                    await refreshBots();
                    playSound("tick", soundEnabled);
                    pushToast({ tone: "success", title: `已更新 ${b.name} 的执行环境` });
                  }}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] outline-none"
                >
                  <option value="host">本机 macOS（host）</option>
                  <option value="desktop-local">本地隔离容器（desktop-local）</option>
                  <option value="desktop-cloud">远程 / 云端桌面（desktop-cloud）</option>
                  <option value="off">纯对话不挂载电脑（off）</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[11.5px] text-[var(--fg-muted)]">
        <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent)]" />
        <span>提示：所有已接入的算力节点会自动出现在「神经星图」外环与「2.5D 玻璃总部」右侧算力机房中。</span>
      </div>
    </div>
  );
}
