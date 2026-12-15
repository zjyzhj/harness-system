import React, { Component, Suspense, useEffect, useRef, useState, useTransition } from "react";
import { RotateCw, X } from "lucide-react";
import { useAppStore, type SpaceId, type StageTab } from "./store/appStore";
import { getBridge, formatError } from "./lib/bridge";
import { lazyWithChunkRecovery } from "./lib/lazyWithChunkRecovery";
import { ActivityRail } from "./components/ActivityRail";
import { BotSidebar } from "./components/BotSidebar";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { KeepAlivePane } from "./components/KeepAlivePane";
import { LiveStage } from "./components/LiveStage";
import { ToastHost } from "./components/ToastHost";

type HubSpaceId = "automation" | "assets" | "capabilities" | "settings";
type KeepAliveSlot = "chat" | "mission" | "inbox" | "board" | "hub";

function isHubSpace(s: SpaceId): s is HubSpaceId {
  return s === "automation" || s === "assets" || s === "capabilities" || s === "settings";
}

function spaceToKeepAliveSlot(s: SpaceId): KeepAliveSlot | null {
  if (s === "realm") return null;
  if (isHubSpace(s)) return "hub";
  return s;
}

class AppErrorBoundary extends Component<
  { children: React.ReactNode; onReset?: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = this.state.error.message || String(this.state.error);
    const isChunkErr = /dynamically imported module|module script|ChunkLoadError|ERR_FILE_NOT_FOUND/i.test(msg);
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-[var(--bg-canvas)] p-8 text-center text-[var(--fg-primary)]">
        <div className="craft-card max-w-md space-y-3 rounded-2xl p-6">
          <div className="text-sm font-semibold">
            {isChunkErr ? "前端构建已更新，旧页面分包已过期" : "当前视图渲染异常"}
          </div>
          <p className="break-all font-mono text-[11px] text-[var(--fg-muted)]">{msg}</p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {this.props.onReset && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onReset?.();
                }}
                className="cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-elevated)]"
              >
                返回对话
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
            >
              <RotateCw className="h-3.5 w-3.5" />
              重新加载界面
            </button>
          </div>
        </div>
      </div>
    );
  }
}

// 路由与重面板代码拆分（压低首屏 JS 体积 + 分包过期自动恢复）
const MissionControl = lazyWithChunkRecovery(() => import("./components/MissionControl").then((m) => ({ default: m.MissionControl })));
const InboxTriageView = lazyWithChunkRecovery(() => import("./components/InboxTriageView").then((m) => ({ default: m.InboxTriageView })));
const IssueBoardView = lazyWithChunkRecovery(() => import("./components/IssueBoardView").then((m) => ({ default: m.IssueBoardView })));
const StudioHub = lazyWithChunkRecovery(() => import("./components/StudioHub").then((m) => ({ default: m.StudioHub })));
const RealmHoloDeck = lazyWithChunkRecovery(() => import("./components/realm/RealmHoloDeck").then((m) => ({ default: m.RealmHoloDeck })));
const CommandPalette = lazyWithChunkRecovery(() => import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })));
const ShortcutsModal = lazyWithChunkRecovery(() => import("./components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal })));
const BotConfigModal = lazyWithChunkRecovery(() => import("./components/BotConfigModal").then((m) => ({ default: m.BotConfigModal })));
const ScenarioOrgArchitectModal = lazyWithChunkRecovery(() => import("./components/ScenarioOrgArchitectModal").then((m) => ({ default: m.ScenarioOrgArchitectModal })));
const CinematicOnboardingModal = lazyWithChunkRecovery(() => import("./components/CinematicOnboardingModal").then((m) => ({ default: m.CinematicOnboardingModal })));

function PanelFallback() {
  return (
    <div className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] p-8">
      <div className="w-full max-w-md space-y-3">
        <div className="h-6 w-1/3 rounded-lg skeleton-shimmer" />
        <div className="h-24 w-full rounded-2xl skeleton-shimmer" />
        <div className="h-16 w-4/5 rounded-2xl skeleton-shimmer" />
      </div>
    </div>
  );
}

export function App() {
  const init = useAppStore((s) => s.init);
  const space = useAppStore((s) => s.space);
  const setSpace = useAppStore((s) => s.setSpace);
  const setCmdOpen = useAppStore((s) => s.setCmdOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const stageOpen = useAppStore((s) => s.stageOpen);
  const openStage = useAppStore((s) => s.openStage);
  const closeStage = useAppStore((s) => s.closeStage);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const errorBanner = useAppStore((s) => s.errorBanner);
  const clearError = useAppStore((s) => s.clearError);
  const selectBot = useAppStore((s) => s.selectBot);
  const selectSession = useAppStore((s) => s.selectSession);
  const cmdOpen = useAppStore((s) => s.cmdOpen);
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const editingBotId = useAppStore((s) => s.editingBotId);
  const orgArchitectOpen = useAppStore((s) => s.orgArchitectOpen);
  const warRoomMode = useAppStore((s) => s.warRoomMode);
  const setWarRoomMode = useAppStore((s) => s.setWarRoomMode);
  const zenMode = useAppStore((s) => s.zenMode);
  const pushToast = useAppStore((s) => s.pushToast);
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 920 : false));
  const prevNarrowRef = useRef(isNarrow);
  const [renderedSpace, setRenderedSpace] = useState<SpaceId>(space);
  const [isSpacePending, startSpaceTransition] = useTransition();
  const [visitedSpaces, setVisitedSpaces] = useState<Record<KeepAliveSlot, boolean>>(() => {
    const initialSlot = spaceToKeepAliveSlot(space);
    return {
      chat: initialSlot === "chat",
      mission: initialSlot === "mission",
      inbox: initialSlot === "inbox",
      board: initialSlot === "board",
      hub: initialSlot === "hub",
    };
  });

  useEffect(() => {
    if (space === renderedSpace) return;
    const slot = spaceToKeepAliveSlot(space);
    startSpaceTransition(() => {
      setRenderedSpace(space);
      if (slot) {
        setVisitedSpaces((prev) => (prev[slot] ? prev : { ...prev, [slot]: true }));
      }
    });
  }, [space, renderedSpace]);

  // 支持副屏独立拆窗模式（?detached=diffs|timeline|artifact|board&botId=...&sessionId=...）
  const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const detachedMode = urlParams?.get("detached") ?? null;
  const detachedBotId = urlParams?.get("botId") ?? null;
  const detachedSessionId = urlParams?.get("sessionId") ?? null;

  useEffect(() => {
    void init().then(async () => {
      if (detachedBotId) await selectBot(detachedBotId);
      if (detachedSessionId) await selectSession(detachedSessionId);
      if (detachedMode === "board") {
        setSpace("board");
      } else if (detachedMode === "realm" || detachedMode === "realm-mini") {
        setSpace("realm");
      } else if (detachedMode === "diffs" || detachedMode === "timeline" || detachedMode === "artifact" || detachedMode === "plugins") {
        setSpace("chat");
        openStage(detachedMode as StageTab);
      }
    });
  }, [init, detachedMode, detachedBotId, detachedSessionId, setSpace, openStage, selectBot, selectSession]);

  // 全局热键 ⌥⇧R 一键唤入灵境空间指挥舱
  useEffect(() => {
    const off = getBridge()?.onRealmSummon?.(() => {
      setSpace("realm");
    });
    return () => {
      off?.();
    };
  }, [setSpace]);

  // 窄屏响应式自适应：仅在跨越 920px 断点时切换，避免宽屏下拖拽微调窗口强制弹回用户手动收起的侧边栏
  useEffect(() => {
    const onResize = () => {
      const narrow = window.innerWidth < 920;
      setIsNarrow(narrow);
      if (prevNarrowRef.current !== narrow) {
        prevNarrowRef.current = narrow;
        setSidebarOpen(!narrow);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [setSidebarOpen]);

  // G21：支持从 Finder 直接把 .hplugin.tgz / .hplugin 离线插件包拖进窗口任意位置一键安装
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      const items = Array.from(e.dataTransfer?.items ?? []);
      if (items.some((it) => it.kind === "file")) {
        e.preventDefault();
      }
    };
    const onDrop = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []) as Array<File & { path?: string }>;
      const pkg = files.find(
        (f) => f.name.endsWith(".hplugin.tgz") || f.name.endsWith(".hplugin"),
      );
      if (!pkg?.path) return;
      e.preventDefault();
      e.stopPropagation();
      const api = getBridge();
      if (!api?.plugins) return;
      void api.plugins
        .install(pkg.path)
        .then((res) => {
          if (res?.ok) {
            pushToast({
              tone: "success",
              title: `已拖拽安装插件「${res.plugin?.manifest?.name || pkg.name}」`,
            });
            setSpace("capabilities", "plugins");
          } else {
            pushToast({ tone: "error", title: "拖拽安装插件失败", detail: res?.error });
          }
        })
        .catch((err) => {
          pushToast({ tone: "error", title: "拖拽安装异常", detail: formatError(err) });
        });
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [pushToast, setSpace]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setWarRoomMode(!warRoomMode);
      } else if (e.key === "Escape" && warRoomMode) {
        e.preventDefault();
        setWarRoomMode(false);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
        if (isEditable) return;
        e.preventDefault();
        setSpace("inbox");
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        if (isEditable) return;
        e.preventDefault();
        setSpace("board");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        if (stageOpen) closeStage();
        else openStage("diffs");
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSpace("settings", "models");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "0") {
        e.preventDefault();
        setSpace("mission");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "1") {
        e.preventDefault();
        setSpace("chat");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "2") {
        e.preventDefault();
        setSpace("automation");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "3") {
        e.preventDefault();
        setSpace("assets");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "4") {
        e.preventDefault();
        setSpace("capabilities");
      } else if ((e.metaKey || e.ctrlKey) && e.key === "5") {
        e.preventDefault();
        setSpace("realm");
      } else if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !isEditable &&
        !cmdOpen &&
        !shortcutsOpen &&
        !editingBotId &&
        !orgArchitectOpen &&
        space !== "chat" &&
        space !== "mission" &&
        space !== "board" &&
        space !== "realm"
      ) {
        setSpace("chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [space, setSpace, setCmdOpen, setShortcutsOpen, stageOpen, openStage, closeStage, cmdOpen, shortcutsOpen, editingBotId, orgArchitectOpen, warRoomMode, setWarRoomMode]);

  // 副屏拆窗模式：全窗专注显示 Diff/时间轴/画布 或 任务看板
  if (detachedMode === "board") {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
        <Suspense fallback={<PanelFallback />}>
          <IssueBoardView />
        </Suspense>
        <ToastHost />
      </div>
    );
  }
  if (detachedMode === "realm" || detachedMode === "realm-mini") {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#050912] text-slate-100">
        <AppErrorBoundary>
          <Suspense fallback={<PanelFallback />}>
            <RealmHoloDeck standalone mini={detachedMode === "realm-mini"} />
          </Suspense>
        </AppErrorBoundary>
        <ToastHost />
      </div>
    );
  }
  if (detachedMode === "diffs" || detachedMode === "timeline" || detachedMode === "artifact" || detachedMode === "plugins") {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
        <LiveStage standalone />
        <ToastHost />
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
      {errorBanner && (
        <div className="flex items-center justify-between bg-rose-600 px-4 py-1.5 text-xs text-white">
          <span className="truncate">{errorBanner}</span>
          <button type="button" onClick={clearError} className="ml-3 cursor-pointer rounded p-0.5 hover:bg-white/20">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        {!warRoomMode && <ActivityRail />}
        <div className="relative flex min-h-0 min-w-0 flex-1">
          {isSpacePending && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-40 h-0.5 overflow-hidden bg-transparent"
            >
              <div className="h-full w-1/2 animate-pulse bg-gradient-to-r from-transparent via-[var(--accent)] to-transparent" />
            </div>
          )}
          <AppErrorBoundary onReset={() => setSpace("chat")}>
            <Suspense fallback={<PanelFallback />}>
              {/* 核心视图保活：首次访问后保留 DOM 与状态，切走使用 hidden 释放 GPU 合成层，切回 0ms 瞬开 */}
              <KeepAlivePane mounted={visitedSpaces.chat} active={renderedSpace === "chat"}>
                {!zenMode &&
                  (isNarrow ? (
                    sidebarOpen && (
                      <div className="fixed inset-y-0 left-[68px] z-30 flex shadow-2xl">
                        <BotSidebar />
                        <div className="fixed inset-0 -z-10 bg-black/30" onClick={() => setSidebarOpen(false)} />
                      </div>
                    )
                  ) : (
                    sidebarOpen && <BotSidebar />
                  ))}
                <ChatWorkspace />
                {!zenMode && <LiveStage />}
              </KeepAlivePane>

              <KeepAlivePane mounted={visitedSpaces.mission} active={renderedSpace === "mission"}>
                <MissionControl />
              </KeepAlivePane>

              <KeepAlivePane mounted={visitedSpaces.inbox} active={renderedSpace === "inbox"}>
                <InboxTriageView />
              </KeepAlivePane>

              <KeepAlivePane mounted={visitedSpaces.board} active={renderedSpace === "board"}>
                <IssueBoardView />
              </KeepAlivePane>

              <KeepAlivePane mounted={visitedSpaces.hub} active={isHubSpace(renderedSpace)}>
                <StudioHub />
              </KeepAlivePane>

              {/* 灵境空间含摄像头/麦克风/MediaPipe GPU 硬件轨，离开时必须卸载以彻底释放硬件资源 */}
              {renderedSpace === "realm" && <RealmHoloDeck />}
            </Suspense>
          </AppErrorBoundary>
        </div>
      </div>
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <CommandPalette />
          <ShortcutsModal />
          <BotConfigModal />
          <ScenarioOrgArchitectModal />
          <CinematicOnboardingModal />
        </Suspense>
      </AppErrorBoundary>
      <ToastHost />
    </div>
  );
}
