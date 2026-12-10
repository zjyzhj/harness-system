import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Sparkles,
  Eye,
  EyeOff,
  Heart,
  Wand2,
  Download,
  Check,
  Search,
  Brain,
  History,
  Sliders,
  Play,
  RefreshCw,
  Send,
  Users,
  Zap,
} from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";

interface PetStateRow {
  botId: string;
  x: number;
  y: number;
  visible: boolean;
  xp?: number;
  displayId?: number;
}

interface SkinRow {
  id: string;
  name: string;
  color?: string;
  desc?: string;
  fps?: number;
  live2d?: { model: string; scale?: number };
  sprite?: { url: string; path: string; rows: number; cols: number };
  shape?: boolean;
}

interface PetdexCatalogItem {
  slug: string;
  id: string;
  name: string;
  group?: string;
  installed: boolean;
  thumb?: string | null;
}

interface PetPrefsShape {
  companionChat: boolean;
  proactiveFollowup: boolean;
  idleWork: boolean;
  autoAppearance: boolean;
  agentMaySpawn: boolean;
  selfEvolve: boolean;
  autoEvolve: boolean;
  petVisit: boolean;
  idleMinutes: number;
  maxChatPerDay: number;
  maxWorkPerDay: number;
  maxAppearPerWeek: number;
}

function levelFromXp(xp = 0): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
}

function xpForLevel(lv: number): number {
  const safe = Math.max(1, Math.trunc(lv));
  return 100 * (safe - 1) * (safe - 1);
}

function stageBadgeOf(level: number): string {
  if (level >= 10) return "👑 传说";
  if (level >= 7) return "🔥 资深";
  if (level >= 4) return "✨ 成长";
  return "🌱 幼年";
}

/** 悬停动态播放 8 列 spritesheet 首行待机序列帧 */
function AnimatedSpriteThumb({ thumb, name }: { thumb?: string | null; name: string }) {
  const [frame, setFrame] = useState(0);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!hovered || !thumb) {
      setFrame(0);
      return;
    }
    const timer = window.setInterval(() => {
      setFrame((f) => (f + 1) % 6);
    }, 150);
    return () => window.clearInterval(timer);
  }, [hovered, thumb]);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
    >
      {thumb ? (
        <div
          aria-label={name}
          className="h-11 w-11"
          style={{
            backgroundImage: `url("${thumb}")`,
            backgroundSize: "800% 900%",
            backgroundPosition: `${(frame / 7) * 100}% 0%`,
            backgroundRepeat: "no-repeat",
            imageRendering: "pixelated",
          }}
        />
      ) : (
        <Sparkles className="h-4 w-4 text-[var(--fg-muted)]" />
      )}
    </div>
  );
}

const PREF_TOGGLES: Array<{ key: keyof PetPrefsShape; title: string; desc: string }> = [
  { key: "companionChat", title: "空闲主动搭话", desc: "用户空闲时结合长期记忆与时段自然问候一句（受每日配额限制）" },
  { key: "proactiveFollowup", title: "未竟事项跟进", desc: "检测到悬而未决的任务或例行异常时冒泡提醒" },
  { key: "idleWork", title: "空闲只读巡检", desc: "空闲时自动做一次零风险只读观察并给出下一步建议" },
  { key: "autoAppearance", title: "心境自动换装", desc: "低频根据近期聊天主题换一套应景形象（可随时说「换回去」）" },
  { key: "petVisit", title: "多宠串门互访", desc: "两只以上桌宠在桌面时自动小跑串门、回合制对话并升温亲密度" },
  { key: "selfEvolve", title: "自进化观察提议", desc: "从相处纠正中提炼习惯/口吻/技能提议，经你确认后生效" },
  { key: "autoEvolve", title: "自动接受进化", desc: "无需每次点「好」，直接采纳低风险进化提议" },
  { key: "agentMaySpawn", title: "允许召唤/创建伙伴", desc: "允许智能体在对话中通过工具唤出其他桌宠或创建新桌宠" },
];

export function PetStudioPanel() {
  const bots = useAppStore((s) => s.bots);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<"fleet" | "wardrobe" | "mind">("fleet");
  const [selectedBotId, setSelectedBotId] = useState<string>("");
  const [petStates, setPetStates] = useState<PetStateRow[]>([]);
  const [localSkins, setLocalSkins] = useState<SkinRow[]>([]);
  const [recommended, setRecommended] = useState<PetdexCatalogItem[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<PetdexCatalogItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [groupFilter, setGroupFilter] = useState<string>("全部");
  const [installingId, setInstallingId] = useState<string | null>(null);

  const [directorText, setDirectorText] = useState("");
  const [directing, setDirecting] = useState(false);

  const [prefScope, setPrefScope] = useState<"global" | "bot">("global");
  const [prefs, setPrefs] = useState<PetPrefsShape | null>(null);
  const [mindDump, setMindDump] = useState<string>("");
  const [activities, setActivities] = useState<Array<{ at: number; botId: string; kind: string; via: string; note: string; blocked?: boolean }>>([]);
  const [visits, setVisits] = useState<Array<{ fromId: string; toId: string; fromName: string; toName: string; lineFrom: string; lineTo: string; at: number }>>([]);
  const [evolves, setEvolves] = useState<Array<{ id: string; botId: string; kind: string; title: string; detail: string; status: string; createdAt: number }>>([]);
  const [customUrl, setCustomUrl] = useState("");
  const [customName, setCustomName] = useState("");

  useEffect(() => {
    if (!selectedBotId && bots.length > 0) {
      const pick = bots.find((b) => b.id === activeBotId) ?? bots.find((b) => b.petEnabled) ?? bots.find((b) => b.isMaster) ?? bots[0];
      if (pick) setSelectedBotId(pick.id);
    }
  }, [bots, activeBotId, selectedBotId]);

  const targetBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) ?? bots[0] ?? null,
    [bots, selectedBotId],
  );

  const loadAll = useCallback(async () => {
    const api = getBridge();
    if (!api) return;
    const scopeBot = prefScope === "bot" ? targetBot?.id : undefined;
    const [pRows, sRows, recRows, prefObj, actRows, visitRows, evoRows, mindObj] = await Promise.all([
      api.pets.list().catch(() => []),
      api.skins.list().catch(() => []),
      api.skins.recommended().catch(() => []),
      api.pet.prefs(scopeBot).catch(() => null),
      api.pet.activity(targetBot?.id, 20).catch(() => []),
      api.pets.visitHistory(targetBot?.id).catch(() => []),
      api.pet.evolveHistory(targetBot?.id).catch(() => []),
      targetBot ? api.pet.mind(targetBot.id).catch(() => null) : Promise.resolve(null),
    ]);
    setPetStates(Array.isArray(pRows) ? (pRows as PetStateRow[]) : []);
    setLocalSkins(Array.isArray(sRows) ? (sRows as SkinRow[]) : []);
    setRecommended(
      Array.isArray(recRows)
        ? recRows.map((r: any) => ({
            slug: r.slug,
            id: r.id,
            name: r.name,
            group: r.group,
            installed: !!r.installed,
            thumb: r.thumb,
          }))
        : [],
    );
    if (prefObj) setPrefs(prefObj as PetPrefsShape);
    setActivities(Array.isArray(actRows) ? actRows : []);
    setVisits(Array.isArray(visitRows) ? visitRows : []);
    setEvolves(Array.isArray(evoRows) ? evoRows : []);
    setMindDump(mindObj && typeof mindObj === "object" && "prompt" in mindObj ? String((mindObj as any).prompt || "") : "");
  }, [prefScope, targetBot]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const api = getBridge();
    if (!api?.onAppChanged) return;
    const off = api.onAppChanged((what) => {
      if (what === "bots" || what === "skins" || what === "pet-prefs") {
        void refreshBots();
        void loadAll();
      }
    });
    return () => { off?.(); };
  }, [loadAll, refreshBots]);

  // 搜索 Petdex 5000+ 社区库
  useEffect(() => {
    const q = searchQ.trim();
    if (!q) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const rs = await getBridge()?.skins.catalog(q);
        setSearchResults(
          Array.isArray(rs)
            ? rs.map((r: any) => ({
                slug: r.slug,
                id: r.id,
                name: r.displayName || r.name || r.slug,
                group: r.kind || "社区搜索",
                installed: !!r.installed,
                thumb: r.thumb,
              }))
            : [],
        );
      } catch (err) {
        pushToast({ tone: "error", title: "搜索 petdex 社区库失败", detail: formatError(err) });
      } finally {
        setSearching(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchQ, pushToast]);

  const groups = useMemo(() => {
    const set = new Set<string>(["全部"]);
    for (const r of recommended) if (r.group) set.add(r.group);
    return [...set];
  }, [recommended]);

  const displayedCatalog = useMemo(() => {
    if (searchResults !== null) return searchResults;
    if (groupFilter === "全部") return recommended;
    return recommended.filter((r) => r.group === groupFilter);
  }, [searchResults, recommended, groupFilter]);

  const petStateByBot = useMemo(() => new Map(petStates.map((p) => [p.botId, p])), [petStates]);
  const skinNameById = useMemo(() => new Map(localSkins.map((s) => [s.id, s.name])), [localSkins]);

  const handleTogglePet = async (botId: string, nextOn: boolean) => {
    try {
      await getBridge()?.bots.setPet(botId, nextOn);
      await refreshBots();
      await loadAll();
      pushToast({
        tone: "success",
        title: nextOn ? "已唤出桌面宠物悬浮窗" : "已关闭该智能体的桌面宠物",
      });
    } catch (err) {
      pushToast({ tone: "error", title: "操作桌宠失败", detail: formatError(err) });
    }
  };

  const handleWearLocalSkin = async (skinId: string, label: string) => {
    if (!targetBot) return;
    try {
      if (!targetBot.petEnabled) await getBridge()?.bots.setPet(targetBot.id, true);
      await getBridge()?.bots.setSkin(targetBot.id, skinId);
      await refreshBots();
      await loadAll();
      pushToast({ tone: "success", title: `已为「${targetBot.name}」换上「${label}」` });
    } catch (err) {
      pushToast({ tone: "error", title: "切换皮肤失败", detail: formatError(err) });
    }
  };

  const handleInstallAndWear = async (item: PetdexCatalogItem) => {
    if (!targetBot) return;
    setInstallingId(item.id);
    try {
      const api = getBridge();
      if (!api) return;
      if (!localSkins.some((s) => s.id === item.id)) {
        await api.skins.installPetdex(item.slug, item.name);
      }
      if (!targetBot.petEnabled) await api.bots.setPet(targetBot.id, true);
      await api.bots.setSkin(targetBot.id, item.id);
      await refreshBots();
      await loadAll();
      pushToast({ tone: "success", title: `「${targetBot.name}」已换上社区形象「${item.name}」` });
    } catch (err) {
      pushToast({ tone: "error", title: "下载社区形象失败", detail: formatError(err) });
    } finally {
      setInstallingId(null);
    }
  };

  const handleDirectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBot || !directorText.trim() || directing) return;
    setDirecting(true);
    try {
      const api = getBridge();
      if (!targetBot.petEnabled) {
        await api?.bots.setPet(targetBot.id, true);
        await refreshBots();
      }
      const res = await api?.pet.direct(targetBot.id, directorText.trim());
      if (res?.handled) {
        pushToast({ tone: "success", title: `${targetBot.name}：${res.message || "已执行"}` });
        setDirectorText("");
        await refreshBots();
        await loadAll();
      } else {
        pushToast({
          tone: "info",
          title: "这句话属于普通聊天而非桌宠指令",
          detail: "试试：「换成咕嘎，话少一点」「放出银河螺旋炮」「半小时后提醒我喝水」",
        });
      }
    } catch (err) {
      pushToast({ tone: "error", title: "指令执行失败", detail: formatError(err) });
    } finally {
      setDirecting(false);
    }
  };

  const handlePatchPrefs = async (patch: Partial<PetPrefsShape>) => {
    try {
      const scopeBot = prefScope === "bot" ? targetBot?.id : undefined;
      const updated = await getBridge()?.pet.setPrefs(patch as Record<string, unknown>, scopeBot);
      if (updated) setPrefs(updated as PetPrefsShape);
      await loadAll();
    } catch (err) {
      pushToast({ tone: "error", title: "更新桌宠智能偏好失败", detail: formatError(err) });
    }
  };

  const enabledCount = bots.filter((b) => b.petEnabled).length;

  return (
    <div className="space-y-6">
      {/* 顶部旗舰控制台横幅 */}
      <div className="craft-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-base">🐾</span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
                桌面宠物舞台与 5000+ 动态形象中心
              </h2>
              <p className="text-xs text-[var(--fg-muted)]">
                Live2D 骨骼表情物理 · 双层 Canvas 粒子特效 · 多宠串门与任务协同跑腿 · 气泡内一键审批
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-[var(--fg-secondary)]">
            已上台 {enabledCount} / {bots.length}
          </span>
          <button
            type="button"
            onClick={async () => {
              await getBridge()?.pets.show();
              await refreshBots();
              await loadAll();
              pushToast({ tone: "success", title: "已唤出桌面宠物到屏幕前端" });
            }}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            <Eye className="h-3.5 w-3.5" />
            全部显示上台
          </button>
          <button
            type="button"
            onClick={async () => {
              await getBridge()?.pets.hide();
              await loadAll();
              pushToast({ tone: "info", title: "已暂时隐藏全部桌宠窗口（未关闭开关）" });
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <EyeOff className="h-3.5 w-3.5" />
            暂时藏起
          </button>
        </div>
      </div>

      {/* 三大工作台分页切换 + 目标智能体选择 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-xs">
          {[
            { id: "fleet" as const, label: "桌宠舰队与导演台", Icon: Sparkles },
            { id: "wardrobe" as const, label: "5000+ 动态形象衣橱", Icon: Wand2 },
            { id: "mind" as const, label: "自主智能、心智与进化", Icon: Brain },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                tab === id
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {bots.length > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[var(--fg-muted)]">当前操控桌宠：</span>
            <select
              value={targetBot?.id || ""}
              onChange={(e) => setSelectedBotId(e.target.value)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium outline-none focus:border-[var(--accent)]"
            >
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} {b.petEnabled ? "（已上台）" : "（未上台）"}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* TAB 1：桌宠舰队与一句话导演台 */}
      {tab === "fleet" && (
        <div className="space-y-4">
          {targetBot && (
            <form onSubmit={handleDirectSubmit} className="craft-card space-y-2.5 rounded-2xl p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                  <Wand2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  一句话导演「{targetBot.name}」（支持复合多意图编排）
                </span>
                <span className="text-[11px] text-[var(--fg-muted)]">如：换成咕嘎，话少一点 / 放出银河螺旋炮 / 跳个舞</span>
              </div>
              <div className="flex gap-2">
                <input
                  value={directorText}
                  onChange={(e) => setDirectorText(e.target.value)}
                  placeholder="输入自然语言导演口令：换皮、发明粒子特效、调整搭话节奏、设气泡闹钟…"
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  disabled={directing || !directorText.trim()}
                  className="btn-apex-primary inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {directing ? "执行中…" : "立即导演"}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {bots.map((b) => {
              const st = petStateByBot.get(b.id);
              const xp = Math.max(0, st?.xp ?? 0);
              const lv = levelFromXp(xp);
              const curMin = xpForLevel(lv);
              const nextMin = xpForLevel(lv + 1);
              const pct = Math.min(100, Math.max(5, ((xp - curMin) / Math.max(1, nextMin - curMin)) * 100));
              const skinLabel = (b.skinId && skinNameById.get(b.skinId)) || (b.skinId ? b.skinId : "日和 Hiyori (Live2D)");
              const isVisible = !!b.petEnabled && st?.visible !== false;

              return (
                <div
                  key={b.id}
                  onClick={() => setSelectedBotId(b.id)}
                  className={`craft-card cursor-pointer space-y-3 rounded-2xl p-4 transition-all ${
                    targetBot?.id === b.id ? "ring-1 ring-[var(--accent)]/60" : ""
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white shadow-sm"
                        style={{ backgroundColor: b.avatar?.color || "#2f8f4e" }}
                      >
                        {b.name.slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-primary)]">
                          <span>{b.name}</span>
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-500">
                            Lv.{lv} · {stageBadgeOf(lv)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                          形象：{skinLabel}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTogglePet(b.id, !b.petEnabled);
                      }}
                      className={`cursor-pointer rounded-xl px-3 py-1 text-[11px] font-semibold transition-colors ${
                        b.petEnabled
                          ? "bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
                          : "border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      }`}
                    >
                      {b.petEnabled ? (isVisible ? "● 桌面在线" : "◐ 已藏起") : "+ 开启桌宠"}
                    </button>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between font-mono text-[10.5px] text-[var(--fg-muted)]">
                      <span>成长经验</span>
                      <span>{xp} / {nextMin} XP</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {b.petEnabled && !isVisible && (
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          await getBridge()?.pets.show(b.id);
                          await loadAll();
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)]"
                      >
                        重新亮出
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!b.petEnabled) await handleTogglePet(b.id, true);
                        await getBridge()?.pets.act?.(b.id, "celebrate", 3);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Heart className="h-3 w-3" />
                      庆祝互动
                    </button>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!b.petEnabled) await handleTogglePet(b.id, true);
                        await getBridge()?.pets.fx?.(b.id, "龟派气功");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Zap className="h-3 w-3" />
                      放个大招
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedBotId(b.id);
                        setTab("wardrobe");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Wand2 className="h-3 w-3" />
                      换形象
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2：5000+ 动态形象衣橱 */}
      {tab === "wardrobe" && (
        <div className="space-y-5">
          {/* 本地已安装（含 3 套内置 Live2D + 代码几何皮 + 已下载精灵皮） */}
          <div className="craft-card space-y-3 rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[var(--fg-primary)]">
                本地已装形象（Live2D 骨骼模型 · 几何形状 · 已下载精灵表）
              </h3>
              <span className="text-[11px] text-[var(--fg-muted)]">点击立即为「{targetBot?.name || "当前智能体"}」换上</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {localSkins.map((sk) => {
                const active = (targetBot?.skinId || "live2d-hiyori") === sk.id;
                const badge = sk.live2d ? "Live2D" : sk.shape ? "几何代码" : "像素精灵";
                return (
                  <button
                    key={sk.id}
                    type="button"
                    onClick={() => void handleWearLocalSkin(sk.id, sk.name)}
                    className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border p-3 text-left text-xs transition-all ${
                      active
                        ? "border-emerald-500/60 bg-emerald-500/10"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--accent)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: sk.color || "#2f8f4e" }} />
                        <span className="truncate">{sk.name}</span>
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--fg-muted)]">
                          {badge}
                        </span>
                      </div>
                      {sk.desc && <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{sk.desc}</div>}
                    </div>
                    {active ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-500">
                        <Check className="h-3 w-3" />
                        穿着中
                      </span>
                    ) : (
                      <span className="shrink-0 text-[11px] text-[var(--accent)]">换上</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Petdex 5000+ 社区动态画廊 */}
          <div className="craft-card space-y-3.5 rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[var(--fg-primary)]">
                  Petdex 社区 5000+ 角色画廊（鼠标悬停缩略图可预览动态序列帧）
                </h3>
                <p className="text-[11px] text-[var(--fg-muted)]">
                  涵盖 Doro、咕嘎、DeepSeek 大肥鱼、Claude Clawd、奶龙与 AI 娘化系列，一键下载原子落盘
                </p>
              </div>
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="搜全库 5000+：doro / miku / cat…"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-1.5 pl-8 pr-3 text-xs outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            {searchResults === null && (
              <div className="flex flex-wrap gap-1.5">
                {groups.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupFilter(g)}
                    className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      groupFilter === g
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            {searching ? (
              <div className="py-8 text-center text-xs text-[var(--fg-muted)]">正在检索 Petdex 社区形象库…</div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {displayedCatalog.map((item) => {
                  const worn = targetBot?.skinId === item.id;
                  const installed = item.installed || localSkins.some((s) => s.id === item.id);
                  const busy = installingId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <AnimatedSpriteThumb thumb={item.thumb} name={item.name} />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-[var(--fg-primary)]">{item.name}</div>
                          <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                            {item.group ? `${item.group} · ` : ""}{item.slug}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy || worn}
                        onClick={() => void handleInstallAndWear(item)}
                        className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          worn
                            ? "bg-emerald-500/15 text-emerald-500"
                            : installed
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--fg-primary)] hover:border-[var(--accent)]"
                        }`}
                      >
                        {busy ? (
                          "下载中…"
                        ) : worn ? (
                          "穿着中"
                        ) : installed ? (
                          "换上"
                        ) : (
                          <>
                            <Download className="h-3 w-3" />
                            安装
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 自定义 Spritesheet URL 导入 */}
          <div className="craft-card space-y-2.5 rounded-2xl p-4 text-xs">
            <div className="font-semibold text-[var(--fg-primary)]">从 URL 导入自定义 OpenPets / Codex 精灵表（9×8 帧）</div>
            <div className="flex flex-wrap gap-2">
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="自定义名称（如：赛博小猫）"
                className="w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 outline-none focus:border-[var(--accent)]"
              />
              <input
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://.../spritesheet.webp 或 .png"
                className="min-w-0 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                disabled={!customUrl.trim()}
                onClick={async () => {
                  try {
                    const id = `c-${Date.now().toString(36)}`;
                    await getBridge()?.skins.download({
                      id,
                      name: customName.trim() || "自定义桌宠",
                      url: customUrl.trim(),
                      rows: 9,
                      cols: 8,
                    });
                    if (targetBot) await getBridge()?.bots.setSkin(targetBot.id, id);
                    setCustomUrl("");
                    setCustomName("");
                    await refreshBots();
                    await loadAll();
                    pushToast({ tone: "success", title: "自定义精灵表导入并换装成功" });
                  } catch (err) {
                    pushToast({ tone: "error", title: "导入失败", detail: formatError(err) });
                  }
                }}
                className="btn-apex-primary cursor-pointer rounded-xl px-3.5 py-1.5 font-semibold disabled:opacity-50"
              >
                下载入库
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3：自主智能开关、PetMind 心智投影与进化历史 */}
      {tab === "mind" && (
        <div className="space-y-5">
          <div className="craft-card space-y-4 rounded-2xl p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-[var(--accent)]" />
                <span className="font-semibold text-[var(--fg-primary)]">
                  桌面宠物自主智能闸门（娱乐侧车 · 绝不打断真实工作回合）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPrefScope("global")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] ${prefScope === "global" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"}`}
                  >
                    全局默认
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrefScope("bot")}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] ${prefScope === "bot" ? "bg-[var(--accent)] text-white" : "text-[var(--fg-secondary)]"}`}
                  >
                    仅「{targetBot?.name || "当前宠"}」覆盖
                  </button>
                </div>
                {prefScope === "bot" && targetBot && (
                  <button
                    type="button"
                    onClick={async () => {
                      await getBridge()?.pet.clearBotPrefs(targetBot.id);
                      await loadAll();
                      pushToast({ tone: "info", title: `已清除「${targetBot.name}」的独立覆盖，恢复继承全局设置` });
                    }}
                    className="cursor-pointer rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  >
                    重置继承
                  </button>
                )}
              </div>
            </div>

            {prefs && (
              <>
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {PREF_TOGGLES.map(({ key, title, desc }) => {
                    const checked = Boolean(prefs[key]);
                    return (
                      <label
                        key={key}
                        className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                      >
                        <div>
                          <div className="font-semibold text-[var(--fg-primary)]">{title}</div>
                          <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{desc}</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => void handlePatchPrefs({ [key]: e.target.checked })}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500"
                        />
                      </label>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-4">
                  {[
                    { key: "idleMinutes" as const, label: "空闲开口阈值（分钟）", min: 5, max: 480 },
                    { key: "maxChatPerDay" as const, label: "每日最多搭话（次）", min: 0, max: 48 },
                    { key: "maxWorkPerDay" as const, label: "每日最多巡检（次）", min: 0, max: 24 },
                    { key: "maxAppearPerWeek" as const, label: "每周自动换装（次）", min: 0, max: 7 },
                  ].map(({ key, label, min, max }) => (
                    <div key={key} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <label className="block text-[11px] text-[var(--fg-muted)]">{label}</label>
                      <input
                        type="number"
                        min={min}
                        max={max}
                        value={prefs[key]}
                        onChange={(e) => void handlePatchPrefs({ [key]: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-xs outline-none"
                      />
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <span className="text-[11px] text-[var(--fg-muted)]">忽略空闲等待，立即试跑一轮：</span>
                  {[
                    { kind: "companion", label: "试跑陪伴/巡检" },
                    { kind: "visit", label: "试跑多宠串门" },
                    { kind: "evolve", label: "试跑自进化观察" },
                  ].map(({ kind, label }) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={async () => {
                        const r = await getBridge()?.pet.trial(kind);
                        pushToast({
                          tone: r?.ok ? "success" : "info",
                          title: r?.message || "已触发试跑",
                        });
                        await loadAll();
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      <Play className="h-3 w-3" />
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新心智
                  </button>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* PetMind 实时心智总线透视 */}
            <div className="craft-card space-y-2 rounded-2xl p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <Brain className="h-3.5 w-3.5 text-emerald-500" />
                PetMind 心智总线实时投影（{targetBot?.name || "未选"}）
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl bg-[var(--bg-canvas)] p-3 font-mono text-[11px] leading-relaxed text-[var(--fg-secondary)]">
                {mindDump || "暂无心智数据"}
              </pre>
            </div>

            {/* 最近自主决策时间线 */}
            <div className="craft-card space-y-2 rounded-2xl p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <History className="h-3.5 w-3.5 text-sky-400" />
                自主行动可解释日志（via model / rule）
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto">
                {activities.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-[var(--fg-muted)]">开启上方自主开关或执行导演口令后将在此记录决策依据</div>
                ) : (
                  activities.map((a, idx) => (
                    <div key={`${a.at}-${idx}`} className="rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[11px]">
                      <div className="flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
                        <span className="font-mono">{a.kind} · via {a.via}{a.blocked ? "（已拦截）" : ""}</span>
                        <span>{new Date(a.at).toLocaleTimeString()}</span>
                      </div>
                      <div className="mt-0.5 text-[var(--fg-primary)]">{a.note}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 串门记录与进化历史 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="craft-card space-y-2 rounded-2xl p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <Users className="h-3.5 w-3.5 text-pink-400" />
                多宠串门对白记录
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {visits.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-[var(--fg-muted)]">暂无串门记录（两只桌宠同时上台并开启互访即可触发）</div>
                ) : (
                  visits.slice(0, 12).map((v, idx) => (
                    <div key={`${v.at}-${idx}`} className="rounded-lg bg-[var(--bg-canvas)] p-2 text-[11px]">
                      <div className="font-semibold text-[var(--fg-primary)]">{v.fromName} → {v.toName}</div>
                      <div className="mt-0.5 text-[var(--fg-secondary)]">「{v.lineFrom}」 / 「{v.lineTo}」</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="craft-card space-y-2 rounded-2xl p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                自进化提议记录
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {evolves.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-[var(--fg-muted)]">暂无进化提议</div>
                ) : (
                  evolves.slice(0, 12).map((ev) => (
                    <div key={ev.id} className="rounded-lg bg-[var(--bg-canvas)] p-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--fg-primary)]">{ev.title}</span>
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          {ev.status === "accepted" ? "已采纳" : ev.status === "rejected" ? "已拒绝" : "待确认"}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[var(--fg-muted)]">{ev.detail}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
