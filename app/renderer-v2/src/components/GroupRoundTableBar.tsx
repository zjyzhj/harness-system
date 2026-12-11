import React, { useEffect, useMemo, useState } from "react";
import {
  ClipboardList,
  Crown,
  KanbanSquare,
  Loader2,
  MessagesSquare,
  Plus,
  Scale,
  Settings2,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { useAppStore, type BotItem, type GroupItem, type GroupProgressState } from "../store/appStore";
import { getBridge, formatError } from "../lib/bridge";
import { BotEmblem } from "./BotEmblem";

type GroupMode = "relay" | "parallel" | "debate";

const MODE_OPTIONS: Array<{
  id: GroupMode;
  label: string;
  shortDesc: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "relay", label: "自由接力", shortDesc: "按点名与 @交接接力协作", Icon: MessagesSquare },
  { id: "parallel", label: "并发脑暴", shortDesc: "全员并发独立作答 + 主持综合", Icon: Zap },
  { id: "debate", label: "评审辩论", shortDesc: "多轮观点交锋 + 主持人裁决", Icon: Scale },
];

interface GroupRoundTableBarProps {
  group: GroupItem;
  sessionId: string | null;
  progress?: GroupProgressState;
  onMention: (botName: string) => void;
}

/**
 * 全息圆桌议事台（Group Round-Table Dock）
 * 1) 实时 3D 成员席位条（发言中光环 / 排队接力点 / 主持人皇冠 / 一键静音旁听 / 点击 @点名）
 * 2) 三模式一键切换（自由接力 Relay / 并发脑暴 Parallel / 评审辩论 Debate）
 * 3) 可折叠「群共识白板」（直连 groups.board / groups.boardUpdate，支持增删与一键转看板任务）
 * 4) 可视化「群设置弹窗」（改群名、群目标、主持人、最大轮次、增删成员）
 */
export function GroupRoundTableBar({ group, sessionId, progress, onMention }: GroupRoundTableBarProps) {
  const bots = useAppStore((s) => s.bots);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const refreshIssues = useAppStore((s) => s.refreshIssues);
  const pushToast = useAppStore((s) => s.pushToast);

  const botMap = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const currentMode: GroupMode = group.settings?.mode || "relay";
  const moderatorId = group.settings?.moderator || "";
  const heldSet = useMemo(() => new Set(group.settings?.heldBotIds ?? []), [group.settings?.heldBotIds]);

  const [boardItems, setBoardItems] = useState<string[]>([]);
  const [boardOpen, setBoardOpen] = useState(false);
  const [newBoardText, setNewBoardText] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Settings form state
  const [editName, setEditName] = useState(group.name);
  const [editGoal, setEditGoal] = useState(group.settings?.goal || "");
  const [editMode, setEditMode] = useState<GroupMode>(currentMode);
  const [editMod, setEditMod] = useState(moderatorId);
  const [editMaxTurns, setEditMaxTurns] = useState(group.settings?.maxTurns ?? 8);
  const [editMembers, setEditMembers] = useState<string[]>(group.members);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEditName(group.name);
    setEditGoal(group.settings?.goal || "");
    setEditMode(group.settings?.mode || "relay");
    setEditMod(group.settings?.moderator || "");
    setEditMaxTurns(group.settings?.maxTurns ?? 8);
    setEditMembers(group.members);
  }, [group]);

  // 同步当前会话的群共识白板
  useEffect(() => {
    if (!sessionId) { setBoardItems([]); return; }
    let cancelled = false;
    void getBridge()?.groups?.board?.(sessionId)
      .then((rows) => { if (!cancelled && Array.isArray(rows)) setBoardItems(rows as string[]); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [sessionId, progress?.turn, progress?.state]);

  const switchMode = async (mode: GroupMode) => {
    if (mode === currentMode) return;
    try {
      await getBridge()?.groups?.update(group.id, {
        settings: {
          ...group.settings,
          mode,
          relay: mode === "relay" ? true : group.settings?.relay ?? true,
        },
      });
      await refreshGroups();
      const label = MODE_OPTIONS.find((m) => m.id === mode)?.label || mode;
      pushToast({ tone: "success", title: `群协作模式已切换为「${label}」` });
    } catch (e) {
      pushToast({ tone: "error", title: "切换模式失败", detail: formatError(e) });
    }
  };

  const toggleHoldMember = async (botId: string, botName: string) => {
    const next = new Set(heldSet);
    const holding = !next.has(botId);
    if (holding) next.add(botId);
    else next.delete(botId);
    try {
      await getBridge()?.groups?.update(group.id, {
        settings: { ...group.settings, heldBotIds: [...next] },
      });
      await refreshGroups();
      pushToast({ tone: "info", title: holding ? `@${botName} 已设为旁听（跳过接力）` : `@${botName} 已恢复参与发言` });
    } catch (e) {
      pushToast({ tone: "error", title: "更新成员状态失败", detail: formatError(e) });
    }
  };

  const handleAddBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = newBoardText.trim();
    if (!t || !sessionId) return;
    const next = (await getBridge()?.groups?.boardUpdate(sessionId, { add: t })) ?? [];
    setBoardItems(next);
    setNewBoardText("");
    pushToast({ tone: "success", title: "已写入群共识白板（将自动注入后续每轮发言）" });
  };

  const handleRemoveBoard = async (item: string) => {
    if (!sessionId) return;
    const next = (await getBridge()?.groups?.boardUpdate(sessionId, { remove: item })) ?? [];
    setBoardItems(next);
  };

  const handleBoardToIssue = async (item: string) => {
    try {
      await getBridge()?.issues?.create({
        title: item.slice(0, 60),
        description: `来自群聊 #${group.name} 共识白板：\n${item}`,
        priority: "medium",
        assigneeBotId: moderatorId || group.members[0],
      });
      await refreshIssues();
      pushToast({ tone: "success", title: "已将共识转化为任务看板单" });
    } catch (e) {
      pushToast({ tone: "error", title: "转任务单失败", detail: formatError(e) });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim() || editMembers.length < 2) {
      pushToast({ tone: "warn", title: "群名称不能为空，且至少保留 2 位成员" });
      return;
    }
    setSaving(true);
    try {
      await getBridge()?.groups?.update(group.id, {
        name: editName.trim(),
        members: editMembers,
        settings: {
          ...group.settings,
          goal: editGoal.trim() || undefined,
          mode: editMode,
          moderator: editMod || undefined,
          maxTurns: Math.max(2, Math.min(24, Number(editMaxTurns) || 8)),
          relay: editMode === "relay" ? true : group.settings?.relay ?? true,
        },
      });
      await refreshGroups();
      setSettingsOpen(false);
      pushToast({ tone: "success", title: `群「${editName.trim()}」协作设置已保存` });
    } catch (err) {
      pushToast({ tone: "error", title: "保存群设置失败", detail: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  const memberBots = group.members.map((id) => botMap.get(id)).filter((b): b is BotItem => !!b);

  return (
    <>
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-gradient-to-r from-[var(--bg-surface)]/95 via-[var(--bg-elevated)]/40 to-[var(--bg-surface)]/95 px-5 py-2.5 backdrop-blur-md">
        <div className="mx-auto max-w-4xl space-y-2">
          {/* 第一行：全息成员席位条 + 模式切换舱 + 白板/设置 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 成员席位胶囊 */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {memberBots.map((m) => {
                const isSpeaking = progress?.speaker === m.id;
                const isNext = (progress?.next ?? []).includes(m.id);
                const isMod = moderatorId === m.id;
                const isHeld = heldSet.has(m.id);
                return (
                  <div
                    key={m.id}
                    className={`group/seat inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-1 pr-2 text-[11px] transition-all ${
                      isSpeaking
                        ? "border-sky-400/70 bg-sky-500/20 text-sky-200 shadow-[0_0_16px_-2px_rgba(56,189,248,0.55)] ring-1 ring-sky-300/40"
                        : isNext
                          ? "border-amber-400/45 bg-amber-500/12 text-amber-200"
                          : isHeld
                            ? "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 text-[var(--fg-muted)] opacity-55"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onMention(m.name)}
                      title={`点击 @${m.name} 点名发言（${m.role || "成员"}）`}
                      className="inline-flex cursor-pointer items-center gap-1.5"
                    >
                      <BotEmblem bot={m} size="xs" pulse={isSpeaking ? "working" : "idle"} showCrown={false} />
                      <span className="max-w-20 truncate font-medium">{m.name}</span>
                      {isMod && <Crown className="h-3 w-3 shrink-0 text-amber-400" />}
                      {isSpeaking && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-300" />}
                      {isNext && !isSpeaking && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-400" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleHoldMember(m.id, m.name)}
                      title={isHeld ? "恢复发言" : "设为旁听（跳过接力）"}
                      className="cursor-pointer rounded-full p-0.5 text-[var(--fg-muted)] opacity-65 transition-opacity hover:bg-black/20 hover:text-[var(--fg-primary)] hover:opacity-100"
                    >
                      {isHeld ? <VolumeX className="h-2.5 w-2.5 text-rose-400" /> : <Volume2 className="h-2.5 w-2.5" />}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* 模式切换 + 共识白板 + 群设置 */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 p-0.5 text-[11px]">
                {MODE_OPTIONS.map(({ id, label, shortDesc, Icon }) => {
                  const active = currentMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={shortDesc}
                      onClick={() => void switchMode(id)}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-medium transition-all ${
                        active
                          ? "btn-apex-primary"
                          : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setBoardOpen((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-all ${
                  boardOpen || boardItems.length > 0
                    ? "border-emerald-400/40 bg-emerald-500/12 text-emerald-300"
                    : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-[var(--fg-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5" />
                <span>共识白板</span>
                {boardItems.length > 0 && (
                  <span className="rounded-full bg-emerald-500/25 px-1.5 font-mono text-[10px]">{boardItems.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="配置群目标、成员、主持人与接力上限"
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]"
              >
                <Settings2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>群配置</span>
              </button>
            </div>
          </div>

          {/* 群目标提示行（若已配置） */}
          {group.settings?.goal && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
              <Sparkles className="h-3 w-3 shrink-0 text-[var(--accent)]" />
              <span className="truncate">群目标：{group.settings.goal}</span>
            </div>
          )}

          {/* 实时接力能量遥测条（区分活跃运行态与满额暂停态，暂停态提供一键续聊按钮） */}
          {progress && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] ${
                progress.state === "paused"
                  ? "border-amber-400/40 bg-amber-500/12"
                  : "border-sky-400/35 bg-sky-500/12"
              }`}
            >
              <div className={`flex items-center gap-2 font-medium ${progress.state === "paused" ? "text-amber-300" : "text-sky-300"}`}>
                {progress.state === "paused" ? (
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {progress.state === "paused"
                    ? "本段讨论轮次已满额暂停（待续聊）"
                    : currentMode === "parallel"
                      ? "并发脑暴中"
                      : currentMode === "debate"
                        ? "评审辩论交锋中"
                        : "圆桌接力中"}
                  {progress.speaker && progress.state !== "paused"
                    ? ` · 当前发言：@${botMap.get(progress.speaker)?.name || progress.speaker}`
                    : ""}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono text-[10.5px] text-sky-200/80">
                {typeof progress.turn === "number" && typeof progress.max === "number" && (
                  <span className="rounded bg-black/25 px-1.5 py-0.5">第 {progress.turn}/{progress.max} 轮</span>
                )}
                {progress.next && progress.next.length > 0 && (
                  <span>待接棒：{progress.next.map((id) => `@${botMap.get(id)?.name || id}`).join(" → ")}</span>
                )}
                {progress.state === "paused" ? (
                  <button
                    type="button"
                    onClick={() => void sendMessage("请大家按刚才的交接顺序继续下一轮讨论并收敛结论。")}
                    className="cursor-pointer rounded-lg bg-amber-500 px-2.5 py-0.5 font-sans text-[10.5px] font-semibold text-black hover:bg-amber-400"
                  >
                    ▶ 继续下一轮讨论
                  </button>
                ) : (
                  <span className="text-sky-300">· 输入框发消息可实时插话</span>
                )}
              </div>
            </div>
          )}

          {/* 折叠式「群共识白板」抽屉 */}
          {boardOpen && (
            <div className="rounded-2xl border border-emerald-400/35 bg-[var(--bg-canvas)]/90 p-3 space-y-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <ClipboardList className="h-3.5 w-3.5" />
                  群共识白板（自动提炼团队结论，并实时注入所有成员上下文）
                </span>
                {boardItems.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!sessionId) return;
                      await getBridge()?.groups?.boardUpdate(sessionId, { clear: true });
                      setBoardItems([]);
                    }}
                    className="cursor-pointer text-[10.5px] text-[var(--fg-muted)] hover:text-rose-400"
                  >
                    清空
                  </button>
                )}
              </div>

              {boardItems.length === 0 ? (
                <div className="text-[11px] text-[var(--fg-muted)]">暂无沉淀共识——成员讨论达成结论会自动入板，你也可以在下方手动钉住核心结论。</div>
              ) : (
                <div className="space-y-1.5">
                  {boardItems.map((item) => (
                    <div
                      key={item}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2.5 py-1.5 text-xs"
                    >
                      <span className="min-w-0 flex-1 text-[var(--fg-primary)]">{item}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleBoardToIssue(item)}
                          title="将此共识转为任务看板单"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] text-[var(--accent)] hover:border-[var(--accent)]"
                        >
                          <KanbanSquare className="h-3 w-3" />
                          转看板
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveBoard(item)}
                          className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddBoard} className="flex gap-1.5">
                <input
                  value={newBoardText}
                  onChange={(e) => setNewBoardText(e.target.value)}
                  placeholder="手动钉住一条群共识（如：后端统一采用 REST + Zod 校验）..."
                  className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 ring-1 ring-emerald-400/40 hover:bg-emerald-500/30"
                >
                  <Plus className="h-3.5 w-3.5" />
                  钉入白板
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* 可视化「群聊协作配置弹窗」 */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setSettingsOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveSettings}
            className="craft-float anim-enter w-full max-w-lg overflow-hidden rounded-3xl border border-[var(--border-strong)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-sm font-semibold text-[var(--fg-primary)]">群聊圆桌协作配置</h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">群名称</label>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">主持人（负责小结与辩论裁决）</label>
                  <select
                    value={editMod}
                    onChange={(e) => setEditMod(e.target.value)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[var(--fg-primary)] outline-none"
                  >
                    <option value="">不指定主持人</option>
                    {editMembers.map((id) => {
                      const b = botMap.get(id);
                      return b ? <option key={id} value={id}>{b.name}（{b.role}）</option> : null;
                    })}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--fg-secondary)]">群协作目标 / 角色分工约束（实时注入每位成员）</label>
                <textarea
                  rows={2}
                  value={editGoal}
                  onChange={(e) => setEditGoal(e.target.value)}
                  placeholder="例如：架构师控方案、代码手给实现、审阅员挑风险，禁止重复队友已说观点..."
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">默认协作模式</label>
                  <select
                    value={editMode}
                    onChange={(e) => setEditMode(e.target.value as GroupMode)}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[var(--fg-primary)] outline-none"
                  >
                    {MODE_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label} · {m.shortDesc}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--fg-secondary)]">单轮发言上限（2–24，防死循环）</label>
                  <input
                    type="number"
                    min={2}
                    max={24}
                    value={editMaxTurns}
                    onChange={(e) => setEditMaxTurns(Number(e.target.value))}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 font-mono text-[var(--fg-primary)] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block font-medium text-[var(--fg-secondary)]">
                  群成员管理（已选 {editMembers.length} / 6）
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {bots.map((b) => {
                    const picked = editMembers.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setEditMembers((prev) =>
                            prev.includes(b.id)
                              ? prev.filter((x) => x !== b.id)
                              : prev.length < 6
                                ? [...prev, b.id]
                                : prev,
                          );
                        }}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 transition-all ${
                          picked
                            ? "border-sky-400/60 bg-sky-500/18 text-[var(--fg-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 text-[var(--fg-muted)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        <BotEmblem bot={b} size="xs" showCrown={false} />
                        <span>{b.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-5 py-3">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="cursor-pointer rounded-xl px-3.5 py-1.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-apex-primary cursor-pointer rounded-xl px-4 py-1.5 text-xs font-semibold"
              >
                {saving ? "保存中..." : "保存群协作配置"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
