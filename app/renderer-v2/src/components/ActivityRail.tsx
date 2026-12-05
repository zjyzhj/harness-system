import React from "react";
import {
  Radar,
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
} from "lucide-react";
import { useAppStore, type SpaceId, type ThemeMode } from "../store/appStore";

const NAV_ITEMS: Array<{ id: SpaceId; label: string; shortcut: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: "mission", label: "总控", shortcut: "⌘0", Icon: Radar },
  { id: "board", label: "任务板", shortcut: "⌘B", Icon: KanbanSquare },
  { id: "chat", label: "对话", shortcut: "⌘1", Icon: MessageSquare },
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
  const needsCount = useAppStore((s) => s.inbox.needs.length + s.consents.length);
  const reviewIssuesCount = useAppStore((s) => s.issues.filter((i) => i.status === "in_review").length);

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
            id === "mission" ? needsCount : id === "board" ? reviewIssuesCount : 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setSpace(id)}
              title={`${label}（${shortcut}）`}
              aria-label={label}
              aria-pressed={active}
              className={`relative flex h-12 w-12 cursor-pointer flex-col items-center justify-center rounded-xl transition-all duration-150 ${
                active
                  ? "bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs ring-1 ring-[var(--border-strong)]"
                  : "text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--fg-primary)]"
              }`}
            >
              <Icon className={`h-[18px] w-[18px] ${active ? "text-[var(--accent)]" : ""}`} />
              <span className="mt-1 text-[10px] font-medium leading-none">{label}</span>
              {badge > 0 && (
                <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold text-black">
                  {badge > 9 ? "9+" : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col items-center gap-1.5 titlebar-no-drag">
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
