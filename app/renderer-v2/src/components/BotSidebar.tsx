import React, { useEffect, useMemo, useState } from "react";
import {
  Plus,
  MessageSquarePlus,
  Sparkles,
  ShieldAlert,
  Users,
  Settings2,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  Inbox,
  ChevronDown,
  ChevronRight,
  Monitor,
} from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge } from "../lib/bridge";
import { BotEmblem } from "./BotEmblem";
import { ConnectedAppsDock } from "./ConnectedAppsDock";
import { buildDepartmentClusters, resolveLivingPulse } from "../lib/orgTopology";
import { playSound } from "../lib/soundscape";

interface SearchHit {
  sessionId: string;
  botId: string;
  msgId: number;
  snippet: string;
  createdAt: number;
  role: string;
}

function loadCollapsedDepts(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem("harness_collapsed_depts");
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function BotSidebar() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const issues = useAppStore((s) => s.issues);
  const liveIssueRuns = useAppStore((s) => s.liveIssueRuns);
  const consents = useAppStore((s) => s.consents);
  const inbox = useAppStore((s) => s.inbox);
  const b2bRelays = useAppStore((s) => s.b2bRelays);
  const groupProgress = useAppStore((s) => s.groupProgress);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const threads = useAppStore((s) => s.threads);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const newThread = useAppStore((s) => s.newThread);
  const renameThread = useAppStore((s) => s.renameThread);
  const deleteThread = useAppStore((s) => s.deleteThread);
  const createBot = useAppStore((s) => s.createBot);
  const refreshBots = useAppStore((s) => s.refreshBots);
  const createGroup = useAppStore((s) => s.createGroup);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const pushToast = useAppStore((s) => s.pushToast);

  const [creating, setCreating] = useState(false);
  const [creatingSection, setCreatingSection] = useState("");
  const [groupsCollapsed, setGroupsCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("harness_groups_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [renamingDept, setRenamingDept] = useState<string | null>(null);
  const [renameDeptVal, setRenameDeptVal] = useState("");
  const [confirmDissolveDept, setConfirmDissolveDept] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState<string[]>([]);
  const [confirmDelGroupId, setConfirmDelGroupId] = useState<string | null>(null);
  const [botPrompt, setBotPrompt] = useState("");
  const [busyCreate, setBusyCreate] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [confirmDelThreadId, setConfirmDelThreadId] = useState<string | null>(null);
  const [collapsedDepts, setCollapsedDepts] = useState<Record<string, boolean>>(loadCollapsedDepts);

  const masterBot = useMemo(() => bots.find((b) => b.isMaster), [bots]);
  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const nonMasterBots = useMemo(
    () => (masterBot ? bots.filter((b) => b.id !== masterBot.id) : bots),
    [bots, masterBot],
  );
  const deptClusters = useMemo(
    () => buildDepartmentClusters(nonMasterBots, botStatuses, consents),
    [nonMasterBots, botStatuses, consents],
  );

  const inboxCount =
    consents.length +
    inbox.needs.filter((n: any) => n?.kind !== "consent").length +
    issues.filter((i) => i.status === "in_review" && !liveIssueRuns[i.id]).length;

  const toggleGroupsCollapsed = () => {
    setGroupsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("harness_groups_collapsed", next ? "1" : "0");
      } catch { /* ignore */ }
      return next;
    });
  };

  const toggleDept = (deptId: string) => {
    setCollapsedDepts((prev) => {
      const next = { ...prev, [deptId]: !prev[deptId] };
      try {
        localStorage.setItem("harness_collapsed_depts", JSON.stringify(next));
      } catch { /* ignore */ }
      return next;
    });
  };

  useEffect(() => {
    const q = searchQ.trim();
    if (!q || !activeBotId) {
      setSearchHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      const api = getBridge();
      if (!api) return;
      void (async () => {
        try {
          const fts = await api.extreme?.searchFts?.(q, { botId: activeBotId, limit: 14 }).catch(() => []);
          if (cancelled) return;
          if (Array.isArray(fts) && fts.length > 0) {
            setSearchHits(fts as SearchHit[]);
            return;
          }
          const res = await api.messages.search({ q, botId: activeBotId, limit: 12 }).catch(() => []);
          if (!cancelled) setSearchHits((res as SearchHit[]) ?? []);
        } catch {
          if (!cancelled) setSearchHits([]);
        }
      })();
    }, 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQ, activeBotId]);

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botPrompt.trim() || busyCreate) return;
    setBusyCreate(true);
    try {
      const created = await createBot(botPrompt);
      const targetSec = creatingSection.trim();
      if (created?.id && targetSec) {
        await getBridge()?.bots.update(created.id, { section: targetSec }).catch(() => {});
        await refreshBots();
      }
      setBotPrompt("");
      setCreatingSection("");
      setCreating(false);
      if (created?.id) await selectBot(created.id);
    } finally {
      setBusyCreate(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || groupMembers.length < 2) return;
    await createGroup(groupName.trim(), groupMembers);
    setGroupName("");
    setGroupMembers([]);
    setCreatingGroup(false);
  };

  return (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      {/* ① 顶部：统一收件箱入口 + 快速新建 */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] px-2.5 titlebar-drag">
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            setSpace("inbox");
          }}
          className="titlebar-no-drag flex flex-1 cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium text-[var(--fg-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
        >
          <span className="inline-flex items-center gap-2">
            <Inbox className="h-3.5 w-3.5 text-[var(--accent)]" />
            收件箱
          </span>
          {inboxCount > 0 && (
            <span className="rounded-full bg-amber-500 px-1.5 py-0.2 font-mono text-[10px] font-bold text-black">
              {inboxCount > 99 ? "99+" : inboxCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          title="一句话新建智能体"
          aria-label="新建智能体"
          className="titlebar-no-drag inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建
        </button>
      </div>

      {/* 一句话建 Bot 表单（支持指定直属部门） */}
      {creating && (
        <form onSubmit={handleCreateBot} className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
          {creatingSection && (
            <div className="mb-1.5 flex items-center justify-between text-[10.5px] text-[var(--accent)]">
              <span>将归入部门：{creatingSection}</span>
              <button type="button" onClick={() => setCreatingSection("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                清除
              </button>
            </div>
          )}
          <input
            autoFocus
            value={botPrompt}
            onChange={(e) => setBotPrompt(e.target.value)}
            placeholder="一句话描述角色，如：日报整理助手"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
          />
          <div className="mt-2 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-surface)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busyCreate || !botPrompt.trim()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-45"
            >
              <Sparkles className="h-3 w-3" />
              {busyCreate ? "创建中…" : "创建"}
            </button>
          </div>
        </form>
      )}

      {/* 主体可滚动区：② 主控展位 + ③ 聚簇群聊 + ④ 可折叠部门树 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        {/* ② 主控 Bot 置顶展位 */}
        {masterBot && (
          <div className="mb-3">
            <div
              onClick={() => void selectBot(masterBot.id)}
              className={`specular-card group flex cursor-pointer flex-col items-center rounded-2xl p-3 text-center transition-all ${
                masterBot.id === activeBotId && !activeGroupId
                  ? "ring-2 ring-[var(--accent)]/60"
                  : ""
              }`}
            >
              <div className="relative flex w-full justify-center">
                <BotEmblem
                  bot={masterBot}
                  size="lg"
                  pulse={resolveLivingPulse(masterBot.id, botStatuses, consents, b2bRelays)}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingBotId(masterBot.id);
                  }}
                  title={`配置 ${masterBot.name}`}
                  aria-label={`配置 ${masterBot.name}`}
                  className="absolute right-0 top-0 cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-elevated)] hover:text-[var(--accent)] group-hover:opacity-100"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-2 flex items-center gap-1 text-xs font-semibold text-[var(--fg-primary)]">
                <span>{masterBot.name}</span>
                {masterBot.petEnabled && (
                  <span title="桌面宠物在线" className="text-[11px]">🐾</span>
                )}
              </div>
              <div className="mt-0.5 line-clamp-1 text-[10.5px] text-[var(--fg-muted)]">
                {botStatuses[masterBot.id]?.currentTask || masterBot.role || "全局统筹主控"}
              </div>
            </div>
          </div>
        )}

        {/* ③ 聚簇头像群组聊天区（支持一键折叠，群多时不挤压下方部门与专员列表） */}
        <div className="mb-3">
          <div className="mb-1 flex items-center justify-between px-1.5">
            <button
              type="button"
              onClick={toggleGroupsCollapsed}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[var(--fg-muted)] transition-colors hover:text-[var(--fg-primary)]"
            >
              {groupsCollapsed ? <ChevronRight className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
              <Users className="h-3 w-3" />
              <span>群组聊天</span>
              {groups.length > 0 && <span className="font-mono text-[10px]">{groups.length}</span>}
            </button>
            <button
              type="button"
              disabled={bots.length < 2}
              onClick={() => {
                if (groupsCollapsed) toggleGroupsCollapsed();
                setCreatingGroup((v) => !v);
              }}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
            >
              + 建群
            </button>
          </div>

          {creatingGroup && (
            <form onSubmit={handleCreateGroup} className="mb-2 space-y-1.5 rounded-xl bg-[var(--bg-elevated)] p-2 text-xs">
              <input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="群名称（如：产品评审室）"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs outline-none"
              />
              <div className="flex flex-wrap gap-1">
                {bots.map((b) => {
                  const on = groupMembers.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setGroupMembers(on ? groupMembers.filter((x) => x !== b.id) : [...groupMembers, b.id])}
                      className={`cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] ${on ? "bg-[var(--accent)] text-white" : "bg-[var(--bg-surface)] text-[var(--fg-secondary)]"}`}
                    >
                      {b.name}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end gap-1">
                <button type="button" onClick={() => setCreatingGroup(false)} className="cursor-pointer px-2 py-0.5 text-[11px] text-[var(--fg-muted)]">取消</button>
                <button type="submit" disabled={!groupName.trim() || groupMembers.length < 2} className="cursor-pointer rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] text-white disabled:opacity-40">
                  创建
                </button>
              </div>
            </form>
          )}

          {!groupsCollapsed && (
          <div className="space-y-0.5">
            {groups.map((g) => {
              const active = g.id === activeGroupId;
              const confirming = confirmDelGroupId === g.id;
              const prog = Object.values(groupProgress).find((p) => p.groupId === g.id);
              const memberObjs = g.members.map((id) => botById.get(id)).filter((x): x is NonNullable<typeof x> => !!x);
              const liveSub = prog
                ? `${prog.speaker ? `${botById.get(prog.speaker)?.name || "成员"} 正在发言` : "群聊协作中"}${prog.next?.length ? ` · ${prog.next.length} 个排队中` : ""}`
                : `${g.members.length} 位成员协作`;

              return (
                <div
                  key={g.id}
                  onMouseLeave={() => { if (confirming) setConfirmDelGroupId(null); }}
                  className={`group flex w-full items-center gap-1.5 rounded-xl pr-1 transition-colors ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                      : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]/70"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void selectGroup(g.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2 py-1.5 text-left"
                  >
                    {/* 聚簇重叠微徽章 */}
                    <div className="flex shrink-0 items-center -space-x-2">
                      {memberObjs.slice(0, 2).map((m) => (
                        <BotEmblem key={m.id} bot={m} size="xs" showCrown={false} className="ring-2 ring-[var(--bg-surface)]" />
                      ))}
                      {g.members.length > 2 && (
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--bg-elevated)] font-mono text-[9.5px] font-semibold text-[var(--fg-muted)] ring-2 ring-[var(--bg-surface)]">
                          +{g.members.length - 2}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[var(--fg-primary)]">{g.name}</div>
                      <div className={`truncate text-[10.5px] ${prog ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--fg-muted)]"}`}>
                        {liveSub}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (!confirming) {
                        setConfirmDelGroupId(g.id);
                        return;
                      }
                      setConfirmDelGroupId(null);
                      const wasActive = activeGroupId === g.id;
                      await getBridge()?.groups?.remove(g.id);
                      await refreshGroups();
                      if (wasActive) {
                        const fallback = masterBot ?? bots[0];
                        if (fallback) await selectBot(fallback.id);
                      }
                      pushToast({ tone: "info", title: `已解散群聊「${g.name}」` });
                    }}
                    title={confirming ? "再次点击确认解散群聊" : "解散群聊"}
                    aria-label={confirming ? "确认解散群聊" : "解散群聊"}
                    className={`shrink-0 cursor-pointer rounded px-1 py-0.5 text-[10px] transition-opacity ${
                      confirming
                        ? "bg-rose-600 text-white opacity-100"
                        : "p-1 text-[var(--fg-muted)] opacity-0 hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                    }`}
                  >
                    {confirming ? "解散?" : <Trash2 className="h-3 w-3" />}
                  </button>
                </div>
              );
            })}
            {groups.length === 0 && (
              <div className="px-2 py-1 text-[11px] text-[var(--fg-muted)]">还没有群聊，点「+ 建群」拉起多 Bot 协作</div>
            )}
          </div>
          )}
        </div>

        {/* ④ 可折叠部门树（支持部门内快捷新建成员、部门重命名同步记忆与解散分组） */}
        {bots.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-[var(--fg-muted)]">还没有智能体，点右上角新建</div>
        ) : (
          <div className="space-y-2">
            {deptClusters.map((dept) => {
              const collapsed = !!collapsedDepts[dept.id];
              const isRenamingThis = !dept.isDefaultUnassigned && renamingDept === dept.name;
              const isConfirmDissolve = !dept.isDefaultUnassigned && confirmDissolveDept === dept.name;
              return (
                <div
                  key={dept.id}
                  onMouseLeave={() => {
                    if (isConfirmDissolve) setConfirmDissolveDept(null);
                  }}
                >
                  {isRenamingThis ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const next = renameDeptVal.trim();
                        if (next && next !== dept.name) {
                          await getBridge()?.sections?.rename(dept.name, next);
                          await refreshBots();
                          pushToast({ tone: "success", title: `已将部门重命名为「${next}」并同步部门记忆` });
                        }
                        setRenamingDept(null);
                      }}
                      className="flex items-center gap-1 px-1.5 py-1"
                    >
                      <input
                        autoFocus
                        value={renameDeptVal}
                        onChange={(e) => setRenameDeptVal(e.target.value)}
                        className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] outline-none"
                      />
                      <button type="submit" className="cursor-pointer rounded p-0.5 text-emerald-500 hover:bg-emerald-500/10">
                        <Check className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => setRenamingDept(null)} className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)]">
                        <X className="h-3 w-3" />
                      </button>
                    </form>
                  ) : (
                    <div className="group/dept flex w-full items-center justify-between rounded-lg px-1.5 py-1 text-[11px] font-semibold text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)]/60 hover:text-[var(--fg-primary)]">
                      <button
                        type="button"
                        onClick={() => toggleDept(dept.id)}
                        className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
                      >
                        {collapsed ? <ChevronRight className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
                        <span className="truncate">{dept.name}</span>
                      </button>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px]">
                        {!dept.isDefaultUnassigned && (
                          <span className="hidden items-center gap-0.5 group-hover/dept:inline-flex">
                            <button
                              type="button"
                              title={`在「${dept.name}」新建成员`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCreatingSection(dept.name);
                                setCreating(true);
                              }}
                              className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--accent)]"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title="重命名部门"
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenameDeptVal(dept.name);
                                setRenamingDept(dept.name);
                              }}
                              className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--fg-primary)]"
                            >
                              <Pencil className="h-2.5 w-2.5" />
                            </button>
                            <button
                              type="button"
                              title={isConfirmDissolve ? "再次点击解散该部门分组（成员保留）" : "解散部门分组（成员保留）"}
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!isConfirmDissolve) {
                                  setConfirmDissolveDept(dept.name);
                                  return;
                                }
                                setConfirmDissolveDept(null);
                                await getBridge()?.sections?.remove(dept.name);
                                await refreshBots();
                                pushToast({ tone: "info", title: `已解散部门分组「${dept.name}」（原成员均保留）` });
                              }}
                              className={`cursor-pointer rounded px-1 py-0.5 text-[9.5px] ${
                                isConfirmDissolve ? "bg-rose-600 font-sans text-white" : "text-[var(--fg-muted)] hover:text-rose-500"
                              }`}
                            >
                              {isConfirmDissolve ? "解散?" : <X className="h-2.5 w-2.5" />}
                            </button>
                          </span>
                        )}
                        {dept.activeCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-emerald-500">
                            {dept.activeCount}
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          </span>
                        )}
                        <span>{dept.bots.length}</span>
                      </span>
                    </div>
                  )}

                  {!collapsed && (
                    <div className="mt-0.5 space-y-0.5">
                      {dept.bots.map((b) => {
                        const selected = b.id === activeBotId && !activeGroupId;
                        const isStreamingLocal = Object.values(streaming).some((d) => d.botId === b.id);
                        const pulse = isStreamingLocal
                          ? "working"
                          : resolveLivingPulse(b.id, botStatuses, consents, b2bRelays);
                        return (
                          <div
                            key={b.id}
                            className={`group relative flex w-full items-center gap-1 rounded-xl border pr-1.5 transition-all ${
                              selected
                                ? "border-sky-400/45 bg-gradient-to-r from-sky-500/22 via-blue-500/12 to-transparent text-[var(--fg-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                                : "border-transparent text-[var(--fg-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]/85"
                            }`}
                          >
                            {selected && (
                              <span className="pointer-events-none absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--holo-cyan)] shadow-[0_0_10px_var(--holo-cyan)]" />
                            )}
                            <button
                              type="button"
                              onClick={() => void selectBot(b.id)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2 py-1.5 text-left"
                            >
                              <BotEmblem bot={b} size="sm" pulse={pulse} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1">
                                  <span className="truncate text-xs font-semibold text-[var(--fg-primary)]">{b.name}</span>
                                  {b.petEnabled && (
                                    <span title="已开启桌面宠物" className="shrink-0 text-[10.5px]">🐾</span>
                                  )}
                                  {b.computer && b.computer !== "off" && (
                                    <span title={`已挂载环境：${b.computer}`} className="shrink-0 text-[var(--fg-muted)]">
                                      <Monitor className="h-3 w-3" />
                                    </span>
                                  )}
                                  {b.untrustedTemplate && (
                                    <span title="外部模板导入：首次用密钥需确认">
                                      <ShieldAlert className="h-3 w-3 shrink-0 text-amber-500" />
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                                  {botStatuses[b.id]?.currentTask || b.role || "通用助手"}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingBotId(b.id);
                              }}
                              title={`配置 ${b.name}`}
                              aria-label={`配置 ${b.name}`}
                              className="shrink-0 cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-surface)] hover:text-[var(--accent)] group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Settings2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 会话线程列表（含 FTS5 全文检索） */}
      <div className="flex max-h-[34%] min-h-[132px] flex-col border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between px-3 py-1.5">
          <span className="text-[11px] font-semibold text-[var(--fg-muted)]">{activeGroupId ? "群聊议题" : "会话线程"}</span>
          <button
            type="button"
            disabled={!activeBotId && !activeGroupId}
            onClick={() => void newThread()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            {activeGroupId ? "新议题" : "新对话"}
          </button>
        </div>

        {activeBotId && !activeGroupId && (
          <div className="px-2 pb-1.5">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-2 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/20">
              <Search className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
              <input
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="检索历史会话与消息…"
                className="min-w-0 flex-1 bg-transparent text-[11px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
              />
              {searchQ && (
                <button type="button" onClick={() => setSearchQ("")} className="cursor-pointer text-[var(--fg-muted)] hover:text-[var(--fg-primary)]">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {searchQ.trim() ? (
            <div className="space-y-1">
              {searchHits.length === 0 ? (
                <div className="px-2 py-4 text-center text-[11px] text-[var(--fg-muted)]">无匹配会话内容</div>
              ) : (
                searchHits.map((h, idx) => (
                  <button
                    key={`${h.sessionId}-${h.msgId}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSearchQ("");
                      void selectSession(h.sessionId);
                    }}
                    className="w-full cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-left text-[11px] hover:border-[var(--accent)]"
                  >
                    <div className="line-clamp-2 text-[var(--fg-primary)]">{h.snippet}</div>
                    <div className="mt-0.5 text-[10px] text-[var(--fg-muted)]">{h.role === "session" ? "会话标题" : h.role}</div>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-0.5">
              {threads.map((t) => {
                const active = t.id === activeSessionId;
                const isRenaming = renamingId === t.id;
                if (isRenaming) {
                  return (
                    <form
                      key={t.id}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (renameVal.trim()) {
                          await renameThread(t.id, renameVal.trim());
                          pushToast({ tone: "success", title: "已重命名会话" });
                        }
                        setRenamingId(null);
                      }}
                      className="flex items-center gap-1 rounded-lg bg-[var(--bg-elevated)] px-2 py-1"
                    >
                      <input
                        autoFocus
                        value={renameVal}
                        onChange={(e) => setRenameVal(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Escape") setRenamingId(null); }}
                        className="min-w-0 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs outline-none"
                      />
                      <button type="submit" className="cursor-pointer rounded p-0.5 text-emerald-500 hover:bg-[var(--bg-surface)]">
                        <Check className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => setRenamingId(null)} className="cursor-pointer rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-surface)]">
                        <X className="h-3 w-3" />
                      </button>
                    </form>
                  );
                }
                const confirmingDel = confirmDelThreadId === t.id;
                return (
                  <div
                    key={t.id}
                    onMouseLeave={() => { if (confirmingDel) setConfirmDelThreadId(null); }}
                    className={`group flex w-full items-center gap-1 rounded-lg pr-1 transition-all ${
                      active
                        ? "bg-[var(--bg-elevated)] font-medium text-[var(--fg-primary)] ring-1 ring-[var(--border-strong)]/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
                        : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]/60"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void selectSession(t.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center justify-between px-2.5 py-1.5 text-left text-xs"
                    >
                      <span className="truncate">{t.title || "新会话"}</span>
                      {(t.live || !!streaming[t.id]) && <span className="ml-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 animate-pulse" />}
                    </button>
                    <div
                      className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                        confirmingDel ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                      }`}
                    >
                      {!confirmingDel && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(t.id);
                            setRenameVal(t.title || "");
                          }}
                          title="重命名会话"
                          aria-label="重命名会话"
                          className="cursor-pointer rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--fg-primary)]"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (!confirmingDel) {
                            setConfirmDelThreadId(t.id);
                            return;
                          }
                          setConfirmDelThreadId(null);
                          await deleteThread(t.id);
                          pushToast({ tone: "info", title: "已删除会话" });
                        }}
                        title={confirmingDel ? "再次点击确认删除整个会话" : "删除会话"}
                        aria-label={confirmingDel ? "确认删除会话" : "删除会话"}
                        className={`cursor-pointer rounded px-1 py-0.5 text-[10px] ${
                          confirmingDel
                            ? "bg-rose-600 text-white"
                            : "p-1 text-[var(--fg-muted)] hover:bg-rose-500/10 hover:text-rose-500"
                        }`}
                      >
                        {confirmingDel ? "确认?" : <Trash2 className="h-3 w-3" />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ⑤ 底部：连接应用快捷坞 */}
      <ConnectedAppsDock />
    </aside>
  );
}
