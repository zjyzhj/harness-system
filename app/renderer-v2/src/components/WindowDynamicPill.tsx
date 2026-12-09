import React, { useEffect, useRef, useState } from "react";
import { Monitor, Volume2, VolumeX, Palette, Sparkles, Maximize2, Check, Sun, Moon } from "lucide-react";
import { useAppStore, type PaletteId } from "../store/appStore";
import { getBridge } from "../lib/bridge";
import { playSound } from "../lib/soundscape";

interface PlaceEntry {
  id: string;
  name: string;
  color: string;
  kind: string;
  pending: number;
  active?: boolean;
}

const THEME_WORLDS: Array<{ id: PaletteId; name: string; swatch: string; desc: string }> = [
  { id: "default", name: "温润象牙 / 曜石星穹", swatch: "from-sky-400 to-blue-600", desc: "默认殿堂级双色" },
  { id: "titanium", name: "钛金精密", swatch: "from-orange-500 to-amber-600", desc: "工业精密国际橙" },
  { id: "aurora", name: "深海极光", swatch: "from-teal-400 to-emerald-600", desc: "护眼青绿极光感" },
  { id: "forest", name: "翡翠林海", swatch: "from-emerald-400 to-green-600", desc: "自然翠绿沉浸感" },
  { id: "midnight", name: "午夜星云", swatch: "from-violet-500 to-indigo-600", desc: "深邃紫晶指挥台" },
];

export function WindowDynamicPill() {
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const inboxNeeds = useAppStore((s) => s.inbox.needs.filter((n: any) => n?.kind !== "consent").length);
  const palette = useAppStore((s) => s.palette);
  const setPalette = useAppStore((s) => s.setPalette);
  const dark = useAppStore((s) => s.dark);
  const setTheme = useAppStore((s) => s.setTheme);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const setSoundEnabled = useAppStore((s) => s.setSoundEnabled);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const setSpace = useAppStore((s) => s.setSpace);
  const pushToast = useAppStore((s) => s.pushToast);

  const [places, setPlaces] = useState<PlaceEntry[]>([]);
  const [activePlaceName, setActivePlaceName] = useState("这台电脑");
  const [openMenu, setOpenMenu] = useState<"env" | "theme" | null>(null);
  const pillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (pillRef.current && !pillRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    const api = getBridge();
    if (!api?.places?.list) return;
    const loadPlaces = () => {
      void api.places
        .list()
        .then((res) => {
          if (res?.places?.length) {
            setPlaces(res.places);
            const cur = res.places.find((p) => p.active || p.id === res.activeId);
            if (cur?.name) setActivePlaceName(cur.name);
          }
        })
        .catch(() => {});
    };
    loadPlaces();
    const unsub = api.onPlacesChanged?.(() => loadPlaces());
    return () => {
      unsub?.();
    };
  }, []);

  const activeCount = bots.filter((b) => botStatuses[b.id]?.state === "running").length;
  const waitingCount = consents.length + inboxNeeds;
  const isAlive = activeCount > 0 || waitingCount > 0;

  return (
    <div ref={pillRef} className="relative flex items-center gap-1.5 titlebar-no-drag">
      {/* 居中灵动岛态势与实时神经心电胶囊 */}
      <button
        type="button"
        onClick={() => {
          playSound("tick", soundEnabled);
          setOpenMenu((cur) => (cur === "env" ? null : "env"));
        }}
        className={`specular-card dynamic-pill-active inline-flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-[11.5px] transition-all ${
          isAlive ? "border-[var(--border-strong)]" : ""
        }`}
      >
        <Monitor className="h-3.5 w-3.5 text-[var(--holo-cyan)]" />
        <span className="font-semibold text-[var(--fg-primary)]">{activePlaceName}</span>
        {/* 实时微缩神经心电脉冲波形 */}
        <svg width="26" height="12" viewBox="0 0 26 12" className="overflow-visible">
          <path
            d="M 1 6 L 6 6 L 9 2 L 13 10 L 16 4 L 19 6 L 25 6"
            fill="none"
            stroke="var(--holo-cyan)"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="holo-flow-stroke"
          />
        </svg>
        <span className="h-3 w-px bg-[var(--border-subtle)]" />
        {activeCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
            {activeCount} 运行中
          </span>
        ) : (
          <span className="font-mono text-[11px] text-[var(--fg-secondary)]">{bots.length} 智能体在线</span>
        )}
        {waitingCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-amber-400">
            {waitingCount} 待拍板
          </span>
        )}
      </button>

      {/* 一键曜石深空 / 液态铂金浅色切换 */}
      <button
        type="button"
        onClick={() => {
          playSound("tick", soundEnabled);
          setTheme(dark ? "light" : "dark");
        }}
        title={dark ? "当前：曜石空间黑（点击切换液态铂金浅色）" : "当前：液态铂金浅色（点击切换曜石空间黑）"}
        aria-label="切换深浅空间材质"
        className="specular-card flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[var(--fg-secondary)] hover:text-[var(--holo-cyan)]"
      >
        {dark ? <Moon className="h-3.5 w-3.5 text-sky-400" /> : <Sun className="h-3.5 w-3.5 text-amber-500" />}
      </button>

      {/* 快速切换主题世界 */}
      <button
        type="button"
        onClick={() => {
          playSound("tick", soundEnabled);
          setOpenMenu((cur) => (cur === "theme" ? null : "theme"));
        }}
        title="切换殿堂主题世界"
        aria-label="切换主题世界"
        className="glass-panel flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
      >
        <Palette className="h-3.5 w-3.5" />
      </button>

      {/* 微声效开关 */}
      <button
        type="button"
        onClick={() => {
          const next = !soundEnabled;
          setSoundEnabled(next);
          if (next) playSound("chime", true);
        }}
        title={soundEnabled ? "已开启轻柔交互声景（点击静音）" : "交互声景已静音（点击开启）"}
        aria-label="切换交互声景"
        className="glass-panel flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--border-subtle)] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
      >
        {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-[var(--accent)]" /> : <VolumeX className="h-3.5 w-3.5" />}
      </button>

      {/* 一键作战室电影大屏 */}
      <button
        type="button"
        onClick={() => {
          playSound("dispatch", soundEnabled);
          setWarRoomMode(true);
        }}
        title="进入全息作战室大屏（⇧⌘F）"
        aria-label="进入全息作战室"
        className="glass-panel inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-2.5 text-[11px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
      >
        <Maximize2 className="h-3 w-3" />
        <span className="hidden xl:inline">作战室</span>
      </button>

      {/* 环境切换下拉 */}
      {openMenu === "env" && (
        <div className="craft-float anim-enter absolute left-0 top-10 z-40 w-64 rounded-2xl p-2 text-xs">
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--fg-muted)]">计算与执行环境</div>
          <div className="space-y-1">
            {(places.length
              ? places
              : [{ id: "local", name: "这台电脑（本机 macOS）", color: "#0ea5e9", kind: "local", pending: 0, active: true }]
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={async () => {
                  setOpenMenu(null);
                  if (p.active) return;
                  const api = getBridge();
                  const res = (await api?.places?.switch?.(p.id)) as
                    | { ok?: boolean; message?: string; needsRelaunch?: boolean; openUrl?: string }
                    | undefined;
                  if (res?.openUrl) {
                    await api?.places?.openUrl?.(res.openUrl);
                  } else if (res?.needsRelaunch) {
                    await api?.places?.relaunch?.(p.id);
                    return;
                  }
                  if (res?.message) pushToast({ tone: "info", title: res.message });
                  const latest = await api?.places?.list?.().catch(() => null);
                  if (latest?.places?.length) {
                    setPlaces(latest.places);
                    const cur = latest.places.find((x) => x.active || x.id === latest.activeId);
                    if (cur?.name) setActivePlaceName(cur.name);
                  }
                }}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-[var(--bg-elevated)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color || "#0ea5e9" }} />
                  <span className="truncate font-medium text-[var(--fg-primary)]">{p.name}</span>
                </div>
                {p.active && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
              </button>
            ))}
          </div>
          <div className="mt-1.5 border-t border-[var(--border-subtle)] pt-1.5">
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                setSpace("settings", "security");
              }}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)]"
            >
              <span>管理权限、沙箱与远程节点</span>
              <Sparkles className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* 主题世界下拉 */}
      {openMenu === "theme" && (
        <div className="craft-float anim-enter absolute right-0 top-10 z-40 w-64 rounded-2xl p-2 text-xs">
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[var(--fg-muted)]">殿堂主题世界</div>
          <div className="space-y-1">
            {THEME_WORLDS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  playSound("tick", soundEnabled);
                  setPalette(w.id);
                  setOpenMenu(null);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  palette === w.id ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className={`h-5 w-5 rounded-full bg-gradient-to-br ${w.swatch} shadow-xs ring-1 ring-white/25`} />
                  <div>
                    <div className="font-medium text-[var(--fg-primary)]">{w.name}</div>
                    <div className="text-[10.5px] text-[var(--fg-muted)]">{w.desc}</div>
                  </div>
                </div>
                {palette === w.id && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
