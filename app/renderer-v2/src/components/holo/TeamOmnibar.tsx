import React, { useMemo, useRef, useState } from "react";
import { ArrowUp, Users, Sparkles, AtSign, Zap, ShieldCheck, Maximize2 } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { BotEmblem } from "../BotEmblem";
import { buildDepartmentClusters } from "../../lib/orgTopology";
import { playSound } from "../../lib/soundscape";

interface MentionCandidate {
  id: string;
  kind: "everyone" | "dept" | "bot";
  token: string;
  label: string;
  sub: string;
  botId?: string;
  deptName?: string;
}

export function TeamOmnibar() {
  const bots = useAppStore((s) => s.bots);
  const groups = useAppStore((s) => s.groups);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const consents = useAppStore((s) => s.consents);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectGroup = useAppStore((s) => s.selectGroup);
  const createGroup = useAppStore((s) => s.createGroup);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const pushToast = useAppStore((s) => s.pushToast);

  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [menuIdx, setMenuIdx] = useState(0);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const clusters = useMemo(
    () => buildDepartmentClusters(bots, botStatuses, consents),
    [bots, botStatuses, consents],
  );

  // 检测光标/末尾是否正在输入 @xxx（支持智能体名或部门名包含空格，如 @Diff 审阅员）
  const mentionQuery = useMemo(() => {
    const atIdx = value.lastIndexOf("@");
    if (atIdx < 0) return null;
    if (atIdx > 0 && !/\s/.test(value[atIdx - 1]!)) return null;
    const after = value.slice(atIdx + 1);
    // 若已经匹配上某个完整成员/部门名且后面跟了空格进入正文输入，收起候选框
    const allTokens = [
      "everyone",
      ...clusters.filter((c) => !c.isDefaultUnassigned && c.bots.length > 0).map((c) => c.name),
      ...bots.map((b) => b.name),
    ].sort((a, b) => b.length - a.length);
    for (const tok of allTokens) {
      if (after.toLowerCase().startsWith(`${tok.toLowerCase()} `)) return null;
    }
    if (after.length > 24) return null;
    const q = after.toLowerCase();
    return dismissedQuery === q ? null : q;
  }, [value, dismissedQuery, clusters, bots]);

  const candidates = useMemo<MentionCandidate[]>(() => {
    if (mentionQuery === null) return [];
    const list: MentionCandidate[] = [
      { id: "everyone", kind: "everyone", token: "@everyone", label: "@everyone", sub: "广播给全局主控统筹调度" },
      ...clusters
        .filter((c) => !c.isDefaultUnassigned && c.bots.length > 0)
        .map((c) => ({
          id: `dept-${c.id}`,
          kind: "dept" as const,
          token: `@${c.name}`,
          label: `@${c.name}`,
          sub: `部门协同 · ${c.bots.length} 名成员`,
          deptName: c.name,
        })),
      ...bots.map((b) => ({
        id: `bot-${b.id}`,
        kind: "bot" as const,
        token: `@${b.name}`,
        label: `@${b.name}`,
        sub: b.role || "智能体",
        botId: b.id,
      })),
    ];
    return list.filter((c) => !mentionQuery || c.label.toLowerCase().includes(mentionQuery) || c.sub.toLowerCase().includes(mentionQuery)).slice(0, 7);
  }, [mentionQuery, clusters, bots]);

  const applyCandidate = (cand: MentionCandidate) => {
    setValue((prev) => {
      const atIdx = prev.lastIndexOf("@");
      if (atIdx < 0) return `${cand.token} `;
      return `${prev.slice(0, atIdx)}${cand.token} `;
    });
    setMenuIdx(0);
    inputRef.current?.focus();
  };

  const handleDispatch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = value.trim();
    if (!raw || sending) return;
    if (bots.length === 0) {
      pushToast({ tone: "info", title: "请先创建至少一个智能体" });
      return;
    }

    setSending(true);
    try {
      // 最长前缀匹配 @智能体名 / @部门名（完美支持带空格的名称，如 "@Diff 审阅员 审查代码"）
      if (raw.startsWith("@")) {
        const afterAt = raw.slice(1);
        const sortedBots = [...bots].sort((a, b) => b.name.length - a.name.length);
        const hitBot = sortedBots.find((b) => {
          const lower = afterAt.toLowerCase();
          const bLower = b.name.toLowerCase();
          return lower === bLower || lower.startsWith(`${bLower} `);
        });
        if (hitBot) {
          const body = afterAt.slice(hitBot.name.length).trim();
          setValue("");
          playSound("dispatch", soundEnabled);
          await selectBot(hitBot.id);
          if (body) await sendMessage(body);
          return;
        }

        const sortedDepts = [...clusters]
          .filter((c) => !c.isDefaultUnassigned && c.bots.length > 0)
          .sort((a, b) => b.name.length - a.name.length);
        const hitDept = sortedDepts.find((c) => {
          const lower = afterAt.toLowerCase();
          const cLower = c.name.toLowerCase();
          return lower === cLower || lower.startsWith(`${cLower} `);
        });
        if (hitDept) {
          const body = afterAt.slice(hitDept.name.length).trim();
          setValue("");
          playSound("dispatch", soundEnabled);
          if (hitDept.bots.length === 1) {
            await selectBot(hitDept.bots[0]!.id);
            if (body) await sendMessage(body);
            return;
          }
          const existingGroup = groups.find((g) => g.name === hitDept.name);
          if (existingGroup) {
            await selectGroup(existingGroup.id);
          } else {
            await createGroup(
              hitDept.name,
              hitDept.bots.map((b) => b.id),
              `${hitDept.name} 协同工作与跨角色接力`,
            );
          }
          if (body) await sendMessage(body);
          return;
        }
      }

      // 3. @everyone 或无前缀 → 默认派发给全局主控
      const cleanBody = raw.replace(/^@everyone\s*/i, "").trim() || raw;
      const master = bots.find((b) => b.isMaster) || bots[0]!;
      setValue("");
      playSound("dispatch", soundEnabled);
      await selectBot(master.id);
      await sendMessage(cleanBody);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      data-canvas-interactive="true"
      className="pointer-events-auto absolute bottom-5 left-1/2 z-20 w-[min(640px,calc(100%-320px))] min-w-[300px] -translate-x-1/2"
    >
      {/* @ 自动补全浮层 */}
      {candidates.length > 0 && (
        <div className="craft-float anim-enter mb-2 overflow-hidden rounded-2xl p-1.5">
          <div className="px-2.5 py-1 text-[10.5px] font-medium text-[var(--fg-muted)]">选择目标智能体或部门</div>
          {candidates.map((c, idx) => {
            const botObj = c.botId ? bots.find((b) => b.id === c.botId) : undefined;
            return (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyCandidate(c);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                  idx === menuIdx ? "bg-[var(--accent-soft)] text-[var(--fg-primary)]" : "hover:bg-[var(--bg-elevated)]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {botObj ? (
                    <BotEmblem bot={botObj} size="xs" showCrown={false} />
                  ) : c.kind === "dept" ? (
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
      <div className="omnibar-aura-shell">
        <form
          onSubmit={(e) => void handleDispatch(e)}
          className="flex items-center gap-2 rounded-full bg-[var(--bg-popover)] px-3.5 py-2 backdrop-blur-2xl"
        >
          <button
            type="button"
            onClick={() => {
              setValue((v) => (v.endsWith("@") ? v : `${v ? `${v} ` : ""}@`));
              inputRef.current?.focus();
            }}
            title="点名智能体或部门"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-transform hover:scale-105"
          >
            <AtSign className="h-3.5 w-3.5" />
          </button>

          <input
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setDismissedQuery(null);
              setMenuIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (candidates.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMenuIdx((i) => (i + 1) % candidates.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMenuIdx((i) => (i - 1 + candidates.length) % candidates.length);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setDismissedQuery(mentionQuery);
                } else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  applyCandidate(candidates[menuIdx]!);
                }
              }
            }}
            placeholder="全息指挥舱：@智能体、@部门 或 @everyone 一键派发跨角色协同任务…"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--fg-primary)] outline-none placeholder:text-[var(--fg-muted)]"
          />

          {/* 空输入时展示高阶快捷战术芯片 */}
          {!value.trim() && (
            <div className="hidden shrink-0 items-center gap-1 md:flex">
              <button
                type="button"
                onClick={() => {
                  setValue("@everyone 汇总当前各智能体工作进展与阻塞风险");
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
                  setValue("@Diff 审阅员 审查最近改动的边界条件与回归风险");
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
            disabled={!value.trim() || sending}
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
