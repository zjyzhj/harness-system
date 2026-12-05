import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Bot,
  Settings,
  Zap,
  FolderKanban,
  Blocks,
  MessageSquarePlus,
  Radar,
  FileDiff,
  Globe,
  KanbanSquare,
  MessageSquare,
  Keyboard,
  Clock,
} from "lucide-react";
import { useAppStore } from "../store/appStore";

interface CmdItem {
  id: string;
  group: "recent" | "action" | "bot" | "issue" | "thread";
  label: string;
  sub?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

const GROUP_LABEL: Record<CmdItem["group"], string> = {
  recent: "最近使用",
  action: "快捷操作与导航",
  bot: "智能体团队",
  issue: "任务看板单 (Issues)",
  thread: "当前会话线程",
};

function loadRecentIds(): string[] {
  try {
    const raw = localStorage.getItem("harness_cmd_recent");
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 4) : [];
  } catch {
    return [];
  }
}

function pushRecentId(id: string): string[] {
  const next = [id, ...loadRecentIds().filter((x) => x !== id)].slice(0, 4);
  try {
    localStorage.setItem("harness_cmd_recent", JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export function CommandPalette() {
  const open = useAppStore((s) => s.cmdOpen);
  const setOpen = useAppStore((s) => s.setCmdOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const bots = useAppStore((s) => s.bots);
  const issues = useAppStore((s) => s.issues);
  const threads = useAppStore((s) => s.threads);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const setSpace = useAppStore((s) => s.setSpace);
  const newThread = useAppStore((s) => s.newThread);
  const openStage = useAppStore((s) => s.openStage);

  const [q, setQ] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentIds());
  const listRef = useRef<HTMLDivElement | null>(null);

  const allItems = useMemo<CmdItem[]>(() => {
    const actions: CmdItem[] = [
      { id: "mission", group: "action", label: "Mission Control 作战总览", shortcut: "⌘0", icon: Radar, run: () => setSpace("mission") },
      { id: "board", group: "action", label: "任务看板与 DAG 依赖图", shortcut: "⌘B", icon: KanbanSquare, run: () => setSpace("board") },
      { id: "new-thread", group: "action", label: "新建当前 Bot 对话线程", icon: MessageSquarePlus, run: () => { setSpace("chat"); void newThread(); } },
      { id: "stage-diff", group: "action", label: "打开右侧舞台：Diff 审阅与行内批注", shortcut: "⌘\\", icon: FileDiff, run: () => { setSpace("chat"); openStage("diffs"); } },
      { id: "stage-browser", group: "action", label: "打开右侧舞台：活体浏览器与接管", icon: Globe, run: () => { setSpace("chat"); openStage("browser"); } },
      { id: "space-auto", group: "action", label: "自动化：例行日历与远程消息桥接", shortcut: "⌘2", icon: Zap, run: () => setSpace("automation", "tasks") },
      { id: "space-kb", group: "action", label: "资产库：BM25 本地知识库与记忆中心", shortcut: "⌘3", icon: FolderKanban, run: () => setSpace("assets", "kb") },
      { id: "space-cap", group: "action", label: "能力中心：技能与 MCP 商店", shortcut: "⌘4", icon: Blocks, run: () => setSpace("capabilities", "skills") },
      { id: "space-set", group: "action", label: "设置中心：模型、零配置探测与安全", shortcut: "⌘,", icon: Settings, run: () => setSpace("settings", "models") },
      { id: "shortcuts", group: "action", label: "查看全部键盘快捷键", shortcut: "⌘/", icon: Keyboard, run: () => setShortcutsOpen(true) },
    ];

    const botItems: CmdItem[] = bots.map((b) => ({
      id: `bot-${b.id}`,
      group: "bot",
      label: b.name,
      sub: b.role || "智能体助手",
      icon: Bot,
      run: () => void selectBot(b.id),
    }));

    const issueItems: CmdItem[] = issues.slice(0, 20).map((it) => ({
      id: `issue-${it.id}`,
      group: "issue",
      label: `${it.id} · ${it.title}`,
      sub: `${it.status} · ${it.priority}`,
      icon: KanbanSquare,
      run: () => {
        if (it.sessionId) {
          setSpace("chat");
          void selectSession(it.sessionId);
        } else {
          setSpace("board");
        }
      },
    }));

    const threadItems: CmdItem[] = threads.slice(0, 15).map((t) => ({
      id: `thread-${t.id}`,
      group: "thread",
      label: t.title || "新会话",
      sub: t.live ? "运行中" : "历史对话",
      icon: MessageSquare,
      run: () => {
        setSpace("chat");
        void selectSession(t.id);
      },
    }));

    return [...actions, ...botItems, ...issueItems, ...threadItems];
  }, [bots, issues, threads, newThread, openStage, selectBot, selectSession, setShortcutsOpen, setSpace]);

  const flatItems = useMemo<CmdItem[]>(() => {
    const kw = q.trim().toLowerCase();
    if (kw) {
      return allItems.filter(
        (x) =>
          x.label.toLowerCase().includes(kw) ||
          (x.sub && x.sub.toLowerCase().includes(kw)) ||
          x.id.toLowerCase().includes(kw),
      );
    }
    const recentItems: CmdItem[] = recentIds
      .map((id) => allItems.find((x) => x.id === id))
      .filter((x): x is CmdItem => !!x)
      .map((x) => ({ ...x, group: "recent", icon: Clock }));
    const recentSet = new Set(recentItems.map((x) => x.id));
    return [...recentItems, ...allItems.filter((x) => !recentSet.has(x.id))];
  }, [allItems, q, recentIds]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [q, open]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector(`[data-cmd-idx="${selectedIdx}"]`) as HTMLElement | null;
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx, open]);

  const execute = (item: CmdItem) => {
    setRecentIds(pushRecentId(item.id));
    item.run();
    setQ("");
    setOpen(false);
  };

  if (!open) return null;

  // 按组渲染并保留扁平索引以支持键盘 ↑/↓ 导航
  const sections: Array<{ group: CmdItem["group"]; entries: Array<{ item: CmdItem; flatIndex: number }> }> = [];
  flatItems.forEach((item, flatIndex) => {
    const last = sections[sections.length - 1];
    if (last && last.group === item.group) last.entries.push({ item, flatIndex });
    else sections.push({ group: item.group, entries: [{ item, flatIndex }] });
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-20 backdrop-blur-[3px]"
      onClick={() => setOpen(false)}
    >
      <div
        className="craft-float anim-enter w-full max-w-xl overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--fg-muted)]" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (flatItems.length) setSelectedIdx((i) => (i + 1) % flatItems.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (flatItems.length) setSelectedIdx((i) => (i - 1 + flatItems.length) % flatItems.length);
              } else if (e.key === "Enter" && flatItems[selectedIdx]) {
                e.preventDefault();
                execute(flatItems[selectedIdx]!);
              }
            }}
            placeholder="搜索智能体、任务单（如 #1）、会话线程或快捷操作…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--fg-muted)]"
          />
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">↑↓</kbd>
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">↵</kbd>
          <kbd className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">Esc</kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto p-2">
          {flatItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--fg-muted)]">没有匹配的命令、智能体、任务单或会话</div>
          ) : (
            sections.map((sec) => (
              <div key={sec.group} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--fg-muted)]">
                  {GROUP_LABEL[sec.group]}
                </div>
                {sec.entries.map(({ item, flatIndex }) => {
                  const Icon = item.icon;
                  const active = flatIndex === selectedIdx;
                  return (
                    <button
                      key={`${sec.group}-${item.id}`}
                      data-cmd-idx={flatIndex}
                      type="button"
                      onMouseEnter={() => setSelectedIdx(flatIndex)}
                      onClick={() => execute(item)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                        active ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[var(--accent)]" : "text-[var(--fg-muted)]"}`} />
                        <span className="truncate font-medium">{item.label}</span>
                        {item.sub && <span className="truncate text-[11px] text-[var(--fg-muted)]">{item.sub}</span>}
                      </div>
                      {item.shortcut && (
                        <kbd className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                          {item.shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
