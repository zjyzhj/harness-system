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
  Inbox,
  Network,
  Orbit,
  Building2,
  Monitor,
  Maximize2,
  Cpu,
  Shield,
  Brain,
  Terminal,
  Sparkles,
} from "lucide-react";
import { useAppStore } from "../store/appStore";
import { getBridge } from "../lib/bridge";

interface CmdItem {
  id: string;
  group: "recent" | "action" | "plugin" | "bot" | "issue" | "thread" | "fts";
  label: string;
  sub?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

const GROUP_LABEL: Record<CmdItem["group"], string> = {
  recent: "最近使用",
  action: "快捷操作与导航",
  plugin: "已启用插件指令 (Plugins)",
  bot: "智能体团队",
  issue: "任务看板单 (Issues)",
  thread: "当前会话线程",
  fts: "历史消息全文检索 (FTS5)",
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
  const setHoloViewMode = useAppStore((s) => s.setHoloViewMode);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const newThread = useAppStore((s) => s.newThread);
  const openStage = useAppStore((s) => s.openStage);
  const openOrgArchitect = useAppStore((s) => s.openOrgArchitect);
  const pushToast = useAppStore((s) => s.pushToast);

  const [q, setQ] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentIds());
  const [ftsHits, setFtsHits] = useState<Array<{ sessionId: string; botId: string; msgId: number; role: string; createdAt: number; snippet: string }>>([]);
  const [pluginCmds, setPluginCmds] = useState<Array<{ pluginId: string; pluginName: string; id: string; title: string; slash?: string }>>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    void getBridge()?.plugins?.snapshot?.()
      .then((snap) => {
        const list: Array<{ pluginId: string; pluginName: string; id: string; title: string; slash?: string }> = [];
        for (const p of snap?.installed ?? []) {
          if (!p.enabled) continue;
          const cmds = Array.isArray(p.registeredCommands) && p.registeredCommands.length
            ? p.registeredCommands
            : p.manifest?.contributes?.commands ?? [];
          for (const c of cmds) {
            list.push({
              pluginId: p.id,
              pluginName: p.manifest?.name || p.id,
              id: c.id,
              title: c.title,
              slash: c.slash,
            });
          }
        }
        setPluginCmds(list);
      })
      .catch(() => setPluginCmds([]));
  }, [open]);

  useEffect(() => {
    const kw = q.trim();
    if (!open || kw.length < 2) {
      setFtsHits([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void getBridge()?.extreme?.searchFts?.(kw, { limit: 8 })
        .then((rows) => { if (!cancelled) setFtsHits(Array.isArray(rows) ? rows : []); })
        .catch(() => { if (!cancelled) setFtsHits([]); });
    }, 140);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, open]);

  const allItems = useMemo<CmdItem[]>(() => {
    const actions: CmdItem[] = [
      {
        id: "org-architect",
        group: "action",
        label: "AI 场景组织架构师：描述场景智能生成部门、角色搭配与权限边界",
        sub: "生成轻量 / 标准制衡 / 全编制三套方案，支持逐岗确认红线与 AI 增量优化",
        icon: Sparkles,
        run: () => openOrgArchitect(q.trim().length >= 6 ? { scenario: q.trim(), autoGenerate: true } : undefined),
      },
      { id: "mission-org", group: "action", label: "团队地图：空间部门编排与 Finder 拖拽直派", shortcut: "⌘0", icon: Network, run: () => { setHoloViewMode("org"); setSpace("mission"); } },
      { id: "mission-constellation", group: "action", label: "神经星图：三环引力轨道与实时能量脉冲", icon: Orbit, run: () => { setHoloViewMode("constellation"); setSpace("mission"); } },
      { id: "mission-studio", group: "action", label: "2.5D 玻璃数字总部：实验室工位与算力机房", icon: Building2, run: () => { setHoloViewMode("studio"); setSpace("mission"); } },
      { id: "mission-fleet", group: "action", label: "多屏作战监控墙：实时浏览器与终端画面矩阵", icon: Monitor, run: () => { setHoloViewMode("fleet"); setSpace("mission"); } },
      { id: "war-room", group: "action", label: "全息作战室电影大屏（War Room Cinema）", shortcut: "⇧⌘F", icon: Maximize2, run: () => setWarRoomMode(true) },
      { id: "inbox", group: "action", label: "统一收件箱：极速审批、验收与简报分拣", shortcut: "⌘I", icon: Inbox, run: () => setSpace("inbox") },
      { id: "board", group: "action", label: "任务看板、使命河流与影子 A/B 竞技场", shortcut: "⌘B", icon: KanbanSquare, run: () => setSpace("board") },
      { id: "realm-holo", group: "action", label: "灵境 2.0：J.A.R.V.I.S. 全息空间指挥舱（摄像头/全双工/虚拟形象跟随）", shortcut: "⌘5", icon: Sparkles, run: () => setSpace("realm") },
      { id: "realm-detach", group: "action", label: "灵境 2.0：拆出副屏独立全息工作站", icon: Monitor, run: () => { void getBridge()?.extreme?.tearOffStage?.("realm"); } },
      { id: "realm-mini", group: "action", label: "灵境 2.0：唤出置顶迷你灵境悬浮舱", icon: Sparkles, run: () => { void getBridge()?.extreme?.tearOffStage?.("realm-mini"); } },
      { id: "new-thread", group: "action", label: "新建当前 Bot 对话线程", icon: MessageSquarePlus, run: () => { setSpace("chat"); void newThread(); } },
      { id: "stage-diff", group: "action", label: "打开右侧舞台：Diff 审阅与行内批注", shortcut: "⌘\\", icon: FileDiff, run: () => { setSpace("chat"); openStage("diffs"); } },
      { id: "stage-browser", group: "action", label: "打开右侧舞台：活体浏览器与人工接管", icon: Globe, run: () => { setSpace("chat"); openStage("browser"); } },
      { id: "stage-timeline", group: "action", label: "打开右侧舞台：时间旅行回放与检查点分叉", icon: Radar, run: () => { setSpace("chat"); openStage("timeline"); } },
      { id: "pet-studio", group: "action", label: "桌宠舞台与 5000+ 动态形象衣橱：Live2D、精灵表、多宠串门与心智控制", icon: Sparkles, run: () => setSpace("capabilities", "pets") },
      { id: "pet-show-all", group: "action", label: "桌面宠物：一键全部唤出上台", icon: Sparkles, run: () => { void getBridge()?.pets.show(); } },
      { id: "pet-hide-all", group: "action", label: "桌面宠物：暂时隐藏全部桌宠窗口", icon: Sparkles, run: () => { void getBridge()?.pets.hide(); } },
      { id: "plugins-hub", group: "action", label: "插件市场与创作者工坊：Cordis 可逆插件、零代码拼装与 AI 造插件", icon: Blocks, run: () => setSpace("capabilities", "plugins") },
      { id: "stage-plugins", group: "action", label: "打开右侧舞台：自定义插件交互面板", icon: Blocks, run: () => { setSpace("chat"); openStage("plugins"); } },
      { id: "integrations-hub", group: "action", label: "全域应用集成中心：macOS 原生套件、24+ 热门 MCP、电脑操控与入站网关", icon: Blocks, run: () => setSpace("capabilities", "integrations") },
      { id: "cli-hub", group: "action", label: "Coding CLI 引擎中心：15 大主流 CLI 探测、一键安装与模型挂载（设置中心）", icon: Terminal, run: () => setSpace("settings", "cli") },
      { id: "event-pipelines", group: "action", label: "事件驱动多智能体流水线：目录/Git/Webhook 自动触发接力", icon: Zap, run: () => setSpace("automation", "pipelines") },
      { id: "channels-hub", group: "action", label: "7 渠道双向远程遥控：飞书、钉钉、企微、Slack、Discord、Telegram", icon: Globe, run: () => setSpace("automation", "channels") },
      { id: "voice-vector", group: "action", label: "语音转写（STT/TTS）、语义向量 RAG 与多项目空间", icon: Settings, run: () => setSpace("settings", "voice") },
      { id: "playbooks", group: "action", label: "组织剧本画廊：一键拉起多部门 AI 团队", icon: Blocks, run: () => setSpace("capabilities", "playbooks") },
      { id: "mesh", group: "action", label: "多机算力机房：本机与远程工作站编排", icon: Cpu, run: () => setSpace("capabilities", "compute") },
      { id: "memory-graph", group: "action", label: "记忆星云图谱：可视神经记忆与冲突治理", icon: Brain, run: () => setSpace("assets", "memory") },
      { id: "space-auto", group: "action", label: "自动化：例行日历与远程消息桥接", shortcut: "⌘2", icon: Zap, run: () => setSpace("automation", "tasks") },
      { id: "space-kb", group: "action", label: "资产库：BM25 本地知识库与检索", shortcut: "⌘3", icon: FolderKanban, run: () => setSpace("assets", "kb") },
      { id: "space-cap", group: "action", label: "能力中心：技能与 MCP 生态", shortcut: "⌘4", icon: Blocks, run: () => setSpace("capabilities", "skills") },
      { id: "security-radar", group: "action", label: "六维安全雷达、钥匙串与权限治理", icon: Shield, run: () => setSpace("settings", "security") },
      { id: "space-set", group: "action", label: "设置中心：模型、外观主题世界与手机伴侣", shortcut: "⌘,", icon: Settings, run: () => setSpace("settings", "models") },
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

    const pluginItems: CmdItem[] = pluginCmds.map((c) => ({
      id: `plgcmd-${c.pluginId}-${c.id}`,
      group: "plugin",
      label: c.title,
      sub: `${c.pluginName}${c.slash ? ` · ${c.slash}` : ""}`,
      shortcut: c.slash,
      icon: Blocks,
      run: () => {
        void getBridge()
          ?.plugins?.executeCommand(c.pluginId, c.id)
          .then((r) => pushToast({ tone: "success", title: r?.output || `已执行 ${c.title}` }))
          .catch((e) => pushToast({ tone: "error", title: `插件命令执行失败: ${String(e)}` }));
      },
    }));

    return [...actions, ...pluginItems, ...botItems, ...issueItems, ...threadItems];
  }, [bots, issues, pluginCmds, pushToast, threads, newThread, openStage, selectBot, selectSession, setHoloViewMode, setShortcutsOpen, setSpace, setWarRoomMode]);

  const flatItems = useMemo<CmdItem[]>(() => {
    const kw = q.trim().toLowerCase();
    if (kw) {
      const matched = allItems.filter(
        (x) =>
          x.label.toLowerCase().includes(kw) ||
          (x.sub && x.sub.toLowerCase().includes(kw)) ||
          x.id.toLowerCase().includes(kw),
      );
      const botMap = new Map(bots.map((b) => [b.id, b.name]));
      const ftsItems: CmdItem[] = ftsHits.map((h) => ({
        id: `fts-${h.sessionId}-${h.msgId}`,
        group: "fts",
        label: h.snippet.replace(/\s+/g, " ").trim() || "(空片段)",
        sub: `${botMap.get(h.botId) || h.botId} · ${h.role === "user" ? "用户" : "助手"}`,
        icon: Search,
        run: () => {
          setSpace("chat");
          void (async () => {
            if (h.botId && botMap.has(h.botId)) await selectBot(h.botId);
            await selectSession(h.sessionId);
          })();
        },
      }));
      return [...matched, ...ftsItems];
    }
    const recentItems: CmdItem[] = recentIds
      .map((id) => allItems.find((x) => x.id === id))
      .filter((x): x is CmdItem => !!x)
      .map((x) => ({ ...x, group: "recent", icon: Clock }));
    const recentSet = new Set(recentItems.map((x) => x.id));
    return [...recentItems, ...allItems.filter((x) => !recentSet.has(x.id))];
  }, [allItems, q, recentIds, ftsHits, bots, selectBot, selectSession, setSpace]);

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
              if (e.nativeEvent.isComposing) return;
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
