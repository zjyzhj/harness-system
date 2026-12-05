import React, { useEffect, useState } from "react";
import {
  Plus,
  MessageSquarePlus,
  Sparkles,
  Crown,
  ShieldAlert,
  Users,
  Settings2,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
} from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge } from "../lib/bridge";

interface SearchHit {
  sessionId: string;
  botId: string;
  msgId: number;
  snippet: string;
  createdAt: number;
  role: string;
}

export function BotSidebar() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const threads = useAppStore((s) => s.threads);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const selectSession = useAppStore((s) => s.selectSession);
  const newThread = useAppStore((s) => s.newThread);
  const renameThread = useAppStore((s) => s.renameThread);
  const deleteThread = useAppStore((s) => s.deleteThread);
  const createBot = useAppStore((s) => s.createBot);
  const createGroup = useAppStore((s) => s.createGroup);
  const refreshGroups = useAppStore((s) => s.refreshGroups);
  const setEditingBotId = useAppStore((s) => s.setEditingBotId);
  const pushToast = useAppStore((s) => s.pushToast);

  const [creating, setCreating] = useState(false);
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

  useEffect(() => {
    const q = searchQ.trim();
    if (!q || !activeBotId) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(() => {
      void getBridge()?.messages
        .search({ q, botId: activeBotId, limit: 12 })
        .then((res) => setSearchHits((res as SearchHit[]) ?? []))
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQ, activeBotId]);

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!botPrompt.trim() || busyCreate) return;
    setBusyCreate(true);
    try {
      const created = await createBot(botPrompt);
      setBotPrompt("");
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
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      {/* 顶部标题区 */}
      <div className="flex h-12 items-center justify-between border-b border-[var(--border-subtle)] px-3.5 titlebar-drag">
        <span className="text-xs font-semibold tracking-wide text-[var(--fg-muted)]">智能体团队</span>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="titlebar-no-drag inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建
        </button>
      </div>

      {/* 一句话建 Bot 表单 */}
      {creating && (
        <form onSubmit={handleCreateBot} className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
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
              className="rounded-md px-2 py-1 text-xs text-[var(--fg-muted)] hover:bg-[var(--bg-surface)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busyCreate || !botPrompt.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3" />
              {busyCreate ? "创建中…" : "创建"}
            </button>
          </div>
        </form>
      )}

      {/* Bot 列表 */}
      <div className="max-h-[46%] overflow-y-auto p-2">
        {bots.length === 0 ? (
          <div className="px-2 py-6 text-center text-xs text-[var(--fg-muted)]">暂无智能体，点击上方「新建」创建</div>
        ) : (
          <div className="space-y-0.5">
            {bots.map((b) => {
              const selected = b.id === activeBotId;
              const isStreamingLocal = Object.values(streaming).some((d) => d.botId === b.id);
              const st = isStreamingLocal ? "running" : (botStatuses[b.id]?.state ?? "idle");
              const dotClass =
                st === "running"
                  ? "bg-emerald-500 animate-pulse"
                  : st === "waiting"
                  ? "bg-amber-500"
                  : st === "error"
                  ? "bg-rose-500"
                  : "bg-slate-400/50";
              return (
                <div
                  key={b.id}
                  className={`group flex w-full items-center gap-1 rounded-xl pr-1.5 transition-colors ${
                    selected && !activeGroupId
                      ? "bg-[var(--accent-soft)] text-[var(--fg-primary)]"
                      : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void selectBot(b.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left"
                  >
                    <div
                      className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                      style={{ backgroundColor: b.avatar?.color || "#4f46e5" }}
                    >
                      {b.name.slice(0, 1)}
                      <span className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--bg-surface)] ${dotClass}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-xs font-semibold">{b.name}</span>
                        {b.isMaster && <Crown className="h-3 w-3 shrink-0 text-amber-500" />}
                        {b.untrustedTemplate && (
                          <span title="外部模板导入：首次用密钥需确认">
                            <ShieldAlert className="h-3 w-3 shrink-0 text-amber-500" />
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-[var(--fg-muted)]">{b.role || "通用助手"}</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setEditingBotId(b.id); }}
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

      {/* 协作群聊区 */}
      <div className="border-t border-[var(--border-subtle)] px-2 py-2">
        <div className="mb-1 flex items-center justify-between px-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--fg-muted)]">
            <Users className="h-3 w-3" /> 协作群聊
          </span>
          <button
            type="button"
            disabled={bots.length < 2}
            onClick={() => setCreatingGroup((v) => !v)}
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
        <div className="max-h-28 space-y-0.5 overflow-y-auto">
          {groups.map((g) => {
            const active = g.id === activeGroupId;
            const confirming = confirmDelGroupId === g.id;
            return (
              <div
                key={g.id}
                onMouseLeave={() => { if (confirming) setConfirmDelGroupId(null); }}
                className={`group flex w-full items-center gap-1 rounded-lg pr-1 transition-colors ${
                  active ? "bg-[var(--accent-soft)] font-medium text-[var(--accent)]" : "text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void selectGroup(g.id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center justify-between px-2.5 py-1.5 text-left text-xs"
                >
                  <span className="truncate"># {g.name}</span>
                  <span className="font-mono text-[10px] text-[var(--fg-muted)]">{g.members.length}人</span>
                </button>
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!confirming) {
                      setConfirmDelGroupId(g.id);
                      return;
                    }
                    await getBridge()?.groups.remove(g.id);
                    setConfirmDelGroupId(null);
                    await refreshGroups();
                    if (active && bots[0]) await selectBot(bots[0].id);
                    pushToast({ tone: "info", title: `已解散群聊「${g.name}」` });
                  }}
                  title={confirming ? "再次点击确认解散群聊" : "解散群聊"}
                  className={`shrink-0 cursor-pointer rounded px-1 py-0.5 text-[10px] transition-opacity ${
                    confirming
                      ? "bg-rose-600 text-white opacity-100"
                      : "text-[var(--fg-muted)] opacity-0 hover:bg-rose-500/10 hover:text-rose-500 group-hover:opacity-100"
                  }`}
                >
                  {confirming ? "确认?" : <Trash2 className="h-3 w-3" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* 当前 Bot 会话线程 */}
      <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between px-3.5 py-2">
          <span className="text-[11px] font-semibold text-[var(--fg-muted)]">会话线程</span>
          <button
            type="button"
            onClick={() => void newThread()}
            disabled={!activeBotId}
            title="新建对话"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            新对话
          </button>
        </div>
        {/* 历史会话全文检索 */}
        {activeBotId && !activeGroupId && (
          <div className="px-2 pb-1.5">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1">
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
                    className={`group flex w-full items-center gap-1 rounded-lg pr-1 transition-colors ${
                      active
                        ? "bg-[var(--bg-elevated)] font-medium text-[var(--fg-primary)]"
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
    </aside>
  );
}
