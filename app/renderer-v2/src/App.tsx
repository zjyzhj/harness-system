import React, { Suspense, lazy, useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAppStore, type StageTab } from "./store/appStore";
import { ActivityRail } from "./components/ActivityRail";
import { BotSidebar } from "./components/BotSidebar";
import { ChatWorkspace } from "./components/ChatWorkspace";
import { LiveStage } from "./components/LiveStage";
import { ToastHost } from "./components/ToastHost";

// 路由与重面板代码拆分（压低首屏 JS 体积）
const MissionControl = lazy(() => import("./components/MissionControl").then((m) => ({ default: m.MissionControl })));
const IssueBoardView = lazy(() => import("./components/IssueBoardView").then((m) => ({ default: m.IssueBoardView })));
const StudioHub = lazy(() => import("./components/StudioHub").then((m) => ({ default: m.StudioHub })));
const CommandPalette = lazy(() => import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })));
const ShortcutsModal = lazy(() => import("./components/ShortcutsModal").then((m) => ({ default: m.ShortcutsModal })));
const BotConfigModal = lazy(() => import("./components/BotConfigModal").then((m) => ({ default: m.BotConfigModal })));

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
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 920 : false));

  // 支持副屏独立拆窗模式（?detached=diffs|timeline|artifact|board）
  const detachedMode =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("detached") : null;

  useEffect(() => {
    void init().then(() => {
      if (detachedMode === "board") {
        setSpace("board");
      } else if (detachedMode === "diffs" || detachedMode === "timeline" || detachedMode === "artifact") {
        setSpace("chat");
        openStage(detachedMode as StageTab);
      }
    });
  }, [init, detachedMode, setSpace, openStage]);

  // 窄屏响应式自适应：窗口缩窄时自动收折侧边栏防止挤压主对话区
  useEffect(() => {
    const onResize = () => {
      const narrow = window.innerWidth < 920;
      setIsNarrow(narrow);
      if (narrow) setSidebarOpen(false);
      else setSidebarOpen(true);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [setSidebarOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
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
      } else if (e.key === "Escape" && space !== "chat" && space !== "mission" && space !== "board") {
        setSpace("chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [space, setSpace, setCmdOpen, setShortcutsOpen, stageOpen, openStage, closeStage]);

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
  if (detachedMode === "diffs" || detachedMode === "timeline" || detachedMode === "artifact") {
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
        <ActivityRail />
        <Suspense fallback={<PanelFallback />}>
          {space === "mission" ? (
            <MissionControl />
          ) : space === "board" ? (
            <IssueBoardView />
          ) : space === "chat" ? (
            <>
              {isNarrow ? (
                sidebarOpen && (
                  <div className="fixed inset-y-0 left-[68px] z-30 flex shadow-2xl">
                    <BotSidebar />
                    <div className="fixed inset-0 -z-10 bg-black/30" onClick={() => setSidebarOpen(false)} />
                  </div>
                )
              ) : (
                sidebarOpen && <BotSidebar />
              )}
              <ChatWorkspace />
              <LiveStage />
            </>
          ) : (
            <StudioHub />
          )}
        </Suspense>
      </div>
      <Suspense fallback={null}>
        <CommandPalette />
        <ShortcutsModal />
        <BotConfigModal />
      </Suspense>
      <ToastHost />
    </div>
  );
}
