import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Users,
  Sparkles,
  AtSign,
  Zap,
  ShieldCheck,
  ShieldAlert,
  Maximize2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ArrowUpRight,
  X,
  Check,
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { buildDepartmentClusters } from "../../lib/orgTopology";
import { playSound } from "../../lib/soundscape";
import {
  collectMentionedTokens,
  extractActiveMentionQuery,
  parseOmnibarCommand,
} from "../../lib/omnibarParse";
import { detectScenarioArchitectIntent } from "@core/org-architect";

interface MentionCandidate {
  id: string;
  kind: "everyone" | "group" | "dept" | "bot";
  token: string;
  nameKey: string;
  label: string;
  sub: string;
  botId?: string;
  deptName?: string;
  groupId?: string;
}

function DispatchReceiptGrid() {
  const bots = useAppStore((s) => s.bots);
  const consents = useAppStore((s) => s.consents);
  const streaming = useAppStore((s) => s.streaming);
  const missionDispatch = useAppStore((s) => s.missionDispatch);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);

  if (!missionDispatch) return null;

  return (
    <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
      {missionDispatch.items.map((it) => {
        const bot = bots.find((b) => b.id === it.botId);
        if (!bot) return null;
        const botConsent = consents.find((c) => c.botId === it.botId);
        const liveDraft = streaming[it.sessionId];
        const liveText = liveDraft?.blocks
          ?.filter((b) => b.type === "text")
          .map((b) => String((b as any).text || ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(-80);
        const snippet = botConsent
          ? `请求权限 · ${botConsent.cap}`
          : it.status === "running"
            ? liveText || "正在思考并执行…"
            : it.preview || "已完成响应";

        return (
          <div
            key={it.botId}
            onClick={() => {
              setWarRoomMode(false);
              setSpace("chat");
              if (it.sessionId.startsWith("pending-")) {
                void selectBot(it.botId);
              } else {
                void selectSession(it.sessionId);
              }
            }}
            className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
              botConsent
                ? "border-amber-500/45 bg-amber-500/10 hover:border-amber-400"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 hover:border-[var(--accent)]"
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <BotEmblem bot={bot} size="xs" showCrown={false} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-semibold text-[var(--fg-primary)]">{bot.name}</span>
                  {botConsent ? (
                    <ShieldAlert className="h-3 w-3 shrink-0 text-amber-400" />
                  ) : it.status === "running" ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-400" />
                  ) : it.status === "error" ? (
                    <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                  )}
                </div>
                <div
                  className={`truncate text-[10.5px] ${
                    botConsent ? "text-amber-300" : "text-[var(--fg-muted)]"
                  }`}
                  title={botConsent ? `${botConsent.cap}: ${botConsent.description}` : snippet}
                >
                  {snippet}
                </div>
              </div>
            </div>

            {botConsent ? (
              <div
                className="flex shrink-0 items-center gap-1"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => {
                    playSound("tick", soundEnabled);
                    void respondConsent(botConsent.id, "deny");
                  }}
                  title="拒绝本次授权"
                  className="inline-flex cursor-pointer items-center whitespace-nowrap rounded-md border border-amber-500/35 bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg-primary)] hover:bg-rose-500/15 hover:text-rose-400"
                >
                  拒绝
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playSound("approve", soundEnabled);
                    void respondConsent(botConsent.id, "allow-once");
                  }}
                  title={`允许本次：${botConsent.description}`}
                  className="inline-flex cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-md bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-black hover:bg-amber-400"
                >
                  <Check className="h-2.5 w-2.5" />
                  允许
                </button>
              </div>
            ) : (
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)] opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)] group-hover:opacity-100" />
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TeamOmnibar() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const activeBotId = useAppStore((s) => s.activeBotId);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const missionDispatch = useAppStore((s) => s.missionDispatch);
  const clearMissionDispatch = useAppStore((s) => s.clearMissionDispatch);
  const dispatchMissionCommand = useAppStore((s) => s.dispatchMissionCommand);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const createGroup = useAppStore((s) => s.createGroup);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const pushToast = useAppStore((s) => s.pushToast);

  const [value, setValue] = useState("");
  const [cursorPos, setCursorPos] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [menuIdx, setMenuIdx] = useState(0);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [receiptCollapsed, setReceiptCollapsed] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  // 允许星图 / 2.5D 总部等视图一键将 @目标 填入全息指挥舱
  useEffect(() => {
    const onMention = (ev: Event) => {
      const token = String((ev as CustomEvent<{ token?: string }>).detail?.token || "").trim();
      if (!token) return;
      const normalized = token.startsWith("@") ? token : `@${token}`;
      setValue((prev) => {
        const trimmed = prev.trim();
        if (!trimmed) return `${normalized} `;
        if (trimmed.includes(normalized)) return prev.endsWith(" ") ? prev : `${prev} `;
        return `${trimmed} ${normalized} `;
      });
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
          setCursorPos(len);
        }
      });
    };
    window.addEventListener("harness:omnibar-mention", onMention);
    return () => window.removeEventListener("harness:omnibar-mention", onMention);
  }, []);

  useEffect(() => {
    if (missionDispatch?.id) setReceiptCollapsed(true);
  }, [missionDispatch?.id]);

  const clusters = useMemo(
    () => buildDepartmentClusters(bots, botStatuses, consents),
    [bots, botStatuses, consents],
  );

  const departments = useMemo(
    () =>
      clusters
        .filter((c) => !c.isDefaultUnassigned && c.bots.length > 0)
        .map((c) => ({ name: c.name, bots: c.bots })),
    [clusters],
  );

  const knownNames = useMemo(
    () => [
      ...departments.map((d) => d.name),
      ...groups.map((g) => g.name),
      ...bots.map((b) => b.name),
    ],
    [departments, groups, bots],
  );

  const activeMention = useMemo(() => {
    const match = extractActiveMentionQuery(value, cursorPos, knownNames);
    if (!match) return null;
    if (dismissedQuery !== null && dismissedQuery === `${match.atStart}:${match.query}`) return null;
    return match;
  }, [value, cursorPos, knownNames, dismissedQuery]);

  const alreadyMentioned = useMemo(
    () => collectMentionedTokens(value, knownNames),
    [value, knownNames],
  );

  const candidates = useMemo<MentionCandidate[]>(() => {
    if (!activeMention) return [];
    const deptNameLower = new Set(departments.map((d) => d.name.toLowerCase()));
    const list: MentionCandidate[] = [
      {
        id: "everyone",
        kind: "everyone",
        token: "@everyone",
        nameKey: "everyone",
        label: "@everyone",
        sub: `全队并发广播 · ${bots.length} 名智能体同时响应`,
      },
      ...departments.map((d) => ({
        id: `dept-${d.name}`,
        kind: "dept" as const,
        token: `@${d.name}`,
        nameKey: d.name.toLowerCase(),
        label: `@${d.name}`,
        sub: `部门并发派发 · ${d.bots.length} 名成员`,
        deptName: d.name,
      })),
      ...groups
        .filter((g) => !deptNameLower.has(g.name.toLowerCase()))
        .map((g) => ({
          id: `grp-${g.id}`,
          kind: "group" as const,
          token: `@${g.name}`,
          nameKey: g.name.toLowerCase(),
          label: `@${g.name}`,
          sub: `群聊协同室 · ${g.members.length} 名成员`,
          groupId: g.id,
        })),
      ...bots.map((b) => ({
        id: `bot-${b.id}`,
        kind: "bot" as const,
        token: `@${b.name}`,
        nameKey: b.name.toLowerCase(),
        label: `@${b.name}`,
        sub: b.role || "智能体",
        botId: b.id,
      })),
    ];

    const q = activeMention.query;
    return list
      .filter((c) => {
        if (alreadyMentioned.has("everyone") && c.kind === "everyone") return false;
        if (alreadyMentioned.has(c.nameKey)) return false;
        return !q || c.label.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q);
      })
      .slice(0, 8);
  }, [activeMention, alreadyMentioned, departments, groups, bots]);

  const parsed = useMemo(
    () =>
      parseOmnibarCommand(value, {
        bots,
        departments,
        groups,
        activeBotId,
      }),
    [value, bots, departments, groups, activeBotId],
  );

  const canSend = parsed.body.length > 0 && !sending && bots.length > 0;

  const applyCandidate = (cand: MentionCandidate) => {
    const start = activeMention ? activeMention.atStart : value.lastIndexOf("@");
    const end = activeMention ? activeMention.atEnd : value.length;
    const prefix = start >= 0 ? value.slice(0, start) : value;
    const suffix = start >= 0 ? value.slice(end).replace(/^\s+/, "") : "";
    const inserted = `${prefix}${cand.token} `;
    const nextVal = `${inserted}${suffix}`;
    setValue(nextVal);
    setCursorPos(inserted.length);
    setMenuIdx(0);
    setDismissedQuery(null);
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(inserted.length, inserted.length);
      }
    });
  };

  const handleToggleAtMenu = () => {
    // 若当前末尾就是刚打的裸 `@`，再点一次收起
    if (value.endsWith("@") && activeMention) {
      const next = value.slice(0, -1);
      setValue(next);
      setCursorPos(next.length);
      inputRef.current?.focus();
      return;
    }
    const sep = value === "" || /\s$/.test(value) ? "" : " ";
    const next = `${value}${sep}@`;
    setValue(next);
    setCursorPos(next.length);
    setDismissedQuery(null);
    setMenuIdx(0);
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(next.length, next.length);
      }
    });
  };

  const handleDispatch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending) return;
    if (bots.length === 0) {
      pushToast({ tone: "info", title: "请先创建至少一个智能体" });
      return;
    }
    if (!parsed.body) {
      pushToast({ tone: "info", title: "请在 @目标 后面输入要发送的指令内容" });
      inputRef.current?.focus();
      return;
    }

    setSending(true);
    try {
      setValue("");
      setCursorPos(null);
      setDismissedQuery(null);
      playSound("dispatch", soundEnabled);

      // 显式 @现成群聊 → 进入该群聊并以 @everyone 唤醒全群成员讨论
      if (parsed.kind === "group" && parsed.groupId) {
        await selectGroup(parsed.groupId);
        const hasInnerMention = parsed.body.includes("@");
        await sendMessage(hasInnerMention ? parsed.body : `@everyone ${parsed.body}`);
        return;
      }

      // 其余场景（@everyone / @部门 / @多成员 / @单成员 / 默认）：
      // 留在总控作战墙原地并发派发，让所有目标监控屏实时亮起流式输出，并在上方回执条实时汇总
      const targets = await dispatchMissionCommand(parsed.targetBotIds, parsed.body);
      if (targets.length > 1) {
        pushToast({
          tone: "success",
          title:
            parsed.kind === "everyone"
              ? `已向全队 ${targets.length} 名智能体并发广播指令`
              : `已向 ${targets.length} 名智能体并发派发指令`,
          detail: "各监控屏幕正在实时同步输出，点击任意回执卡片可切入完整对话",
        });
      }
    } finally {
      setSending(false);
    }
  };

  const handlePullIntoGroup = async () => {
    if (!missionDispatch || missionDispatch.items.length < 2) return;
    const memberIds = missionDispatch.items.map((i) => i.botId).slice(0, 6);
    const matchedExact = groups.find(
      (g) => g.members.length === memberIds.length && memberIds.every((id) => g.members.includes(id)),
    );
    if (matchedExact) {
      await selectGroup(matchedExact.id);
      return;
    }
    const names = memberIds
      .slice(0, 3)
      .map((id) => bots.find((b) => b.id === id)?.name ?? id)
      .join("·");
    const groupTitle =
      memberIds.length === bots.length
        ? `全队协同室`
        : `${names}${memberIds.length > 3 ? "等" : ""}协同`;
    const existingByName = groups.find((g) => g.name === groupTitle);
    if (existingByName) {
      await selectGroup(existingByName.id);
    } else {
      await createGroup(groupTitle, memberIds, missionDispatch.prompt.slice(0, 80));
    }
  };

  return (
    <div
      data-canvas-interactive="true"
      className="pointer-events-auto absolute bottom-5 left-1/2 z-20 w-[min(680px,calc(100%-160px))] min-w-[320px] -translate-x-1/2"
    >
      {/* 实时并发派发回执舱（默认折叠为单行轻量状态条，零遮挡后方画布；按需点击展开完整回执与原地审批） */}
      {missionDispatch && candidates.length === 0 && (() => {
        const dispatchBotIds = new Set(missionDispatch.items.map((x) => x.botId));
        const pendingDispatchConsents = consents.filter((c) => dispatchBotIds.has(c.botId));
        return (
          <div className="craft-float anim-enter mb-2 overflow-hidden rounded-2xl px-2.5 py-2 text-xs">
            <div className={`flex items-center justify-between gap-2 px-0.5 ${receiptCollapsed ? "" : "mb-1.5"}`}>
              <button
                type="button"
                onClick={() => setReceiptCollapsed((v) => !v)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                title={receiptCollapsed ? "点击展开各智能体实时回执" : "点击折叠回执面板"}
              >
                <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
                  {missionDispatch.items.filter((x) => x.status !== "running").length}/{missionDispatch.items.length} 已响应
                </span>
                {pendingDispatchConsents.length > 0 && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/18 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-400">
                    <ShieldAlert className="h-3 w-3" />
                    {pendingDispatchConsents.length} 待授权
                  </span>
                )}
                <span className="truncate text-[11px] text-[var(--fg-muted)]">
                  指令：{missionDispatch.prompt}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                {missionDispatch.items.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => void handlePullIntoGroup()}
                    className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    进入群聊室
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setReceiptCollapsed((v) => !v)}
                  title={receiptCollapsed ? "展开回执面板" : "折叠回执面板"}
                  className="inline-flex cursor-pointer items-center gap-0.5 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--fg-primary)]"
                >
                  {receiptCollapsed ? (
                    <>
                      <ChevronUp className="h-3 w-3" />
                      展开
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3 w-3" />
                      收起
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={clearMissionDispatch}
                  title="关闭回执面板"
                  className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {!receiptCollapsed && <DispatchReceiptGrid />}
          </div>
        );
      })()}

      {/* @ 自动补全浮层 */}
      {candidates.length > 0 && (
        <div className="craft-float anim-enter mb-2 overflow-hidden rounded-2xl p-1.5">
          <div className="flex items-center justify-between px-2.5 py-1 text-[10.5px] font-medium text-[var(--fg-muted)]">
            <span>选择目标智能体、部门或群聊（可连续 @ 多选）</span>
            <span className="font-mono text-[10px]">Tab / Enter 确认 · Esc 关闭</span>
          </div>
          {candidates.map((c, idx) => {
            const botObj = c.botId ? bots.find((b) => b.id === c.botId) : undefined;
            const safeIdx = Math.min(menuIdx, candidates.length - 1);
            return (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyCandidate(c);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                  idx === safeIdx ? "bg-[var(--accent-soft)] text-[var(--fg-primary)]" : "hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {botObj ? (
                    <BotEmblem bot={botObj} size="xs" showCrown={false} />
                  ) : c.kind === "dept" || c.kind === "group" ? (
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                      <Users className="h-3.5 w-3.5" />
                    </span>
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
                      <Sparkles className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <span className="truncate font-medium text-[var(--fg-primary)]">{c.label}</span>
                </div>
                <span className="truncate text-[11px] text-[var(--fg-muted)]">{c.sub}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Apple Intelligence × Raycast 流光全息指挥舱 */}
      {detectScenarioArchitectIntent(value).matched && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-2xl border border-[var(--accent)]/40 bg-[var(--bg-popover)]/95 px-3.5 py-1.5 text-xs shadow-lg backdrop-blur-xl">
          <div className="flex min-w-0 items-center gap-1.5 text-[var(--fg-secondary)]">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span className="truncate">检测到部门/团队搭配需求，可先预览多套方案并确认职责与沙箱边界</span>
          </div>
          <button
            type="button"
            onClick={() => {
              const draftText = value.trim();
              setValue("");
              useAppStore.getState().openOrgArchitect({ scenario: draftText, autoGenerate: true });
            }}
            className="shrink-0 cursor-pointer rounded-lg bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
          >
            智能生成部门搭配
          </button>
        </div>
      )}
      <div className="omnibar-aura-shell">
        <form
          onSubmit={(e) => void handleDispatch(e)}
          className="flex items-center gap-2 rounded-full bg-[var(--bg-popover)] px-3.5 py-2 backdrop-blur-2xl"
        >
          <button
            type="button"
            onClick={handleToggleAtMenu}
            title="点名智能体、部门或 @everyone 全队广播"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-transform hover:scale-105"
          >
            <AtSign className="h-3.5 w-3.5" />
          </button>

          <input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setCursorPos(e.target.selectionStart);
              setDismissedQuery(null);
              setMenuIdx(0);
            }}
            onClick={(e) => setCursorPos((e.target as HTMLInputElement).selectionStart)}
            onKeyUp={(e) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                setCursorPos((e.target as HTMLInputElement).selectionStart);
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (candidates.length > 0 && activeMention) {
                const safeIdx = Math.min(menuIdx, candidates.length - 1);
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMenuIdx((i) => (i + 1) % candidates.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMenuIdx((i) => (i - 1 + candidates.length) % candidates.length);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setDismissedQuery(`${activeMention.atStart}:${activeMention.query}`);
                } else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  applyCandidate(candidates[safeIdx]!);
                }
              }
            }}
            placeholder="输入指令，或 @成员 / @部门 / @everyone 派发…"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />

          {/* 实时显示当前解析出的目标范围徽标，彻底消除「到底发给谁」的歧义 */}
          {value.trim() && bots.length > 0 && (
            <span
              className={`hidden shrink-0 items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-medium sm:inline-flex ${
                parsed.kind === "everyone"
                  ? "bg-amber-500/15 text-amber-500"
                  : parsed.explicitMention
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "bg-[var(--bg-elevated)] text-[var(--fg-muted)]"
              }`}
            >
              {parsed.targetLabel}
            </span>
          )}

          {/* 空输入时展示高阶快捷战术芯片 */}
          {!value.trim() && (
            <div className="hidden shrink-0 items-center gap-1 md:flex">
              <button
                type="button"
                onClick={() => {
                  playSound("tick", soundEnabled);
                  useAppStore.getState().openOrgArchitect();
                }}
                title="描述场景智能生成部门、角色搭配与权限边界"
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)]/80 px-2.5 py-1 text-[10.5px] font-semibold text-[var(--accent)] transition-colors hover:border-[var(--accent)]"
              >
                <Sparkles className="h-2.5 w-2.5" />
                场景编组
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = "@everyone 汇总当前各智能体工作进展与阻塞风险";
                  setValue(next);
                  setCursorPos(next.length);
                  inputRef.current?.focus();
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[10.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Zap className="h-2.5 w-2.5 text-sky-400" />
                全队巡检
              </button>
              <button
                type="button"
                onClick={() => {
                  const reviewer = bots.find((b) => /审阅|review|qa/i.test(`${b.name} ${b.role}`)) ?? bots[0];
                  const next = reviewer
                    ? `@${reviewer.name} 审查最近改动的边界条件与回归风险`
                    : "审查最近改动的边界条件与回归风险";
                  setValue(next);
                  setCursorPos(next.length);
                  inputRef.current?.focus();
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[10.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ShieldCheck className="h-2.5 w-2.5 text-emerald-400" />
                代码审阅
              </button>
              <button
                type="button"
                onClick={() => {
                  playSound("dispatch", soundEnabled);
                  setWarRoomMode(true);
                }}
                title="进入全息电影作战室（⇧⌘F）"
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[10.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Maximize2 className="h-2.5 w-2.5 text-violet-400" />
                作战室
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={!canSend}
            title={
              !value.trim()
                ? "输入指令后发送"
                : !parsed.body
                ? "请在 @目标 后输入要发送的内容"
                : `发送给 ${parsed.targetLabel}`
            }
            aria-label="发送指令"
            className="btn-apex-primary flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
