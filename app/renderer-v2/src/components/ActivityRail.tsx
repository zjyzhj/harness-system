import React from "react";
import {
  Radar,
  Inbox,
  KanbanSquare,
  MessageSquare,
  Zap,
  FolderKanban,
  Blocks,
  Settings,
  Search,
  Sun,
  Moon,
  Monitor,
  Keyboard,
  Focus,
  Cat,
  Aperture,
} from "lucide-react";
import { useAppStore, type SpaceId, type ThemeMode } from "../store/appStore";
import { playSound } from "../lib/soundscape";

const NAV_ITEMS: Array<{ id: SpaceId; label: string; shortcut: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: "mission", label: "总控", shortcut: "⌘0", Icon: Radar },
  { id: "inbox", label: "收件箱", shortcut: "⌘I", Icon: Inbox },
  { id: "board", label: "任务板", shortcut: "⌘B", Icon: KanbanSquare },
  { id: "chat", label: "对话", shortcut: "⌘1", Icon: MessageSquare },
  { id: "realm", label: "灵境", shortcut: "⌘5", Icon: Aperture },
  { id: "automation", label: "自动化", shortcut: "⌘2", Icon: Zap },
  { id: "assets", label: "资产", shortcut: "⌘3", Icon: FolderKanban },
  { id: "capabilities", label: "能力", shortcut: "⌘4", Icon: Blocks },
];

const THEME_CYCLE: ThemeMode[] = ["auto", "dark", "light"];

export function ActivityRail() {
  const space = useAppStore((s) => s.space);
  const setSpace = useAppStore((s) => s.setSpace);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const setCmdOpen = useAppStore((s) => s.setCmdOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const zenMode = useAppStore((s) => s.zenMode);
  const setZenMode = useAppStore((s) => s.setZenMode);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const needsCount = useAppStore(
    (s) => s.consents.length + s.inbox.needs.filter((n: any) => n?.kind !== "consent").length,
  );
  const reviewIssuesCount = useAppStore((s) => s.issues.filter((i) => i.status === "in_review").length);
  const chatUnreadCount = useAppStore((s) =>
    Object.values(s.unreadSessions).reduce((sum, entry) => sum + (entry?.count ?? 0), 0),
  );
  const hubSection = useAppStore((s) => s.hubSection);
  const activePetsCount = useAppStore((s) => s.bots.filter((b) => b.petEnabled).length);

  const nextTheme = () => {
    const idx = THEME_CYCLE.indexOf(theme);
    setTheme(THEME_CYCLE[(idx + 1) % THEME_CYCLE.length]!);
  };

  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  return (
    <nav
      aria-label="主导航"
      className="flex h-full w-[68px] shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-rail)] pb-3.5 pt-11 backdrop-blur-xl titlebar-drag"
    >
      <div className="flex flex-col items-center gap-1.5 titlebar-no-drag">
        {NAV_ITEMS.map(({ id, label, shortcut, Icon }) => {
          const active = space === id;
          const badge =
            id === "chat"
              ? !active
                ? chatUnreadCount
                : 0
              : id === "inbox"
                ? needsCount + reviewIssuesCount
                : id === "board"
                  ? reviewIssuesCount
                  : 0;
          const isUnreadBadge = id === "chat";
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSpace(id)}
              title={
                isUnreadBadge && badge > 0
                  ? `${label}（${shortcut} · ${badge} 条未读新消息）`
                  : `${label}（${shortcut}）`
              }
              aria-label={label}
              aria-pressed={active}
              className={`relative flex h-12 w-12 cursor-pointer flex-col items-center justify-center rounded-xl transition-all duration-200 ${
                active
                  ? "bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-[var(--shadow-card)] ring-1 ring-[var(--border-strong)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]/75 hover:text-[var(--fg-primary)]"
              }`}
            >
              {active && (
                <span className="pointer-events-none absolute -left-2.5 h-5 w-1 rounded-r-full bg-[var(--holo-cyan)] shadow-[0_0_10px_var(--holo-cyan)]" />
              )}
              <Icon className={`h-[18px] w-[18px] ${active ? "text-[var(--holo-cyan)] drop-shadow-[0_0_8px_var(--accent-glow)]" : ""}`} />
              <span className="mt-1 text-[10px] font-medium leading-none">{label}</span>
              {badge > 0 && (
                <span
                  className={`absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[9px] font-bold ${
                    isUnreadBadge ? "bg-rose-500 text-white" : "bg-amber-500 text-black"
                  }`}
                >
                  {badge > 99 ? "99+" : badge > 9 && !isUnreadBadge ? "9+" : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-1.5 titlebar-no-drag">
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            setSpace("capabilities", "pets");
          }}
          title={`桌面宠物舞台与 5000+ 动态衣橱（当前上台：${activePetsCount}）`}
          aria-label="桌面宠物舞台"
          aria-pressed={(space === "capabilities" || space === "settings") && hubSection === "pets"}
          className={`relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            (space === "capabilities" || space === "settings") && hubSection === "pets"
              ? "bg-emerald-500/15 text-emerald-500 ring-1 ring-emerald-500/40"
              : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          }`}
        >
          <Cat className="h-[17px] w-[17px]" />
          {activePetsCount > 0 && (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            playSound("tick", soundEnabled);
            if (space !== "chat") {
              setZenMode(true);
            } else {
              setZenMode(!zenMode);
            }
          }}
          title={zenMode && space === "chat" ? "当前：纯净禅意对话模式（点击恢复双栏）" : "进入纯净禅意对话模式"}
          aria-label="切换纯净禅意模式"
          aria-pressed={zenMode && space === "chat"}
          className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            zenMode && space === "chat"
              ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40"
              : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          }`}
        >
          <Focus className="h-[17px] w-[17px]" />
        </button>
        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          title="全能命令面板（⌘K）"
          aria-label="命令面板"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
        >
          <Search className="h-[17px] w-[17px]" />
        </button>
        <button
          type="button"
          onClick={nextTheme}
          title={`外观主题（当前：${theme}）`}
          aria-label="切换外观主题"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
        >
          <ThemeIcon className="h-[17px] w-[17px]" />
        </button>
        <button
          type="button"
          onClick={() => setShortcutsOpen(true)}
          title="快捷键速查（⌘/）"
          aria-label="快捷键速查"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
        >
          <Keyboard className="h-[17px] w-[17px]" />
        </button>
        <button
          type="button"
          onClick={() => setSpace("settings")}
          title="设置中心（⌘,）"
          aria-label="设置中心"
          aria-pressed={space === "settings"}
          className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl transition-colors ${
            space === "settings"
              ? "bg-[var(--bg-surface)] text-[var(--accent)] ring-1 ring-[var(--border-strong)]"
              : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
          }`}
        >
          <Settings className="h-[17px] w-[17px]" />
        </button>
      </div>
    </nav>
  );
}
