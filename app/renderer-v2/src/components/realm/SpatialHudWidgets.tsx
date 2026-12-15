/**
 * 灵境 2.0 · 高可读性 WCAG AAA 全息空间卡片体系
 *
 * 严格遵循 VisionOS × G18 排版人因规范：
 * - 深曜石磨砂背板（rgba(10,16,28,0.84) + blur(24px)）确保任意逆光实拍背景下文字对比度 ≥ 7:1；
 * - 智能倾角展平：边缘仅微倾 ±3.5°，悬停/聚焦/进入「专注审阅」瞬间 0° 展平护眼；
 * - 右翼单焦点标签队列：无论 AI 投影多少内容，永远单卡呈现，杜绝叠罗汉遮挡；
 * - 100% 直连 Harness OS v5 真数据：智能体编队、实时 Diff 检查点、安全审批闸门、Live Canvas 与沙箱微应用。
 */
import React, { useMemo, useState } from "react";
import {
  Radio,
  Monitor,
  Maximize2,
  Minimize2,
  X,
  Check,
  Undo2,
  ShieldAlert,
  Sparkles,
  Eye,
  BookmarkPlus,
  Layers,
  Terminal,
  FileDiff,
  MessageSquareText,
  Volume2,
  Copy,
  Crosshair,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { useRealmStore } from "../../store/realmStore";
import { useLiveFleetScreens } from "../../lib/useLiveFleetScreens";
import { renderSafeMarkdown } from "../../lib/markdown";
import { toggleSpeechPlayback } from "../../lib/voiceRecorder";
import { getBridge, formatError } from "../../lib/bridge";
import { playSound } from "../../lib/soundscape";
import type { HudWidgetItem } from "@shared/realm-hud";

interface LeftFleetWingProps {
  compact?: boolean;
  flat?: boolean;
  onSelectBot?: (botId: string) => void;
  style?: React.CSSProperties;
  onDragStart?: (e: React.MouseEvent) => void;
}

export const FleetLiveWing: React.FC<LeftFleetWingProps> = ({
  compact,
  flat,
  onSelectBot,
  style,
  onDragStart,
}) => {
  const bots = useAppStore((s) => s.bots);
  const botStatuses = useAppStore((s) => s.botStatuses);
  const streaming = useAppStore((s) => s.streaming);
  const boundBotId = useRealmStore((s) => s.settings.boundBotId);
  const fps = useRealmStore((s) => s.fps);
  const thermalTier = useRealmStore((s) => s.thermalTier);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const liveScreens = useLiveFleetScreens(true);

  const visibleBots = useMemo(() => {
    const active = bots.filter((b) => !b.hidden);
    return active
      .sort((a, b) => {
        const aRun = botStatuses[a.id]?.state === "running" ? 2 : a.isMaster ? 1 : 0;
        const bRun = botStatuses[b.id]?.state === "running" ? 2 : b.isMaster ? 1 : 0;
        return bRun - aRun;
      })
      .slice(0, compact ? 4 : 6);
  }, [bots, botStatuses, compact]);

  const runningCount = visibleBots.filter((b) => botStatuses[b.id]?.state === "running").length;

  return (
    <aside
      aria-label="智能体实时编队"
      style={style}
      className={`realm-glass flex flex-col overflow-hidden rounded-2xl text-slate-100 ${
        flat ? "realm-wing-flat" : "realm-wing-left"
      }`}
    >
      <div
        onMouseDown={onDragStart}
        className="flex cursor-grab items-center justify-between border-b border-white/10 px-3.5 py-2.5 active:cursor-grabbing"
      >
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-sky-400" />
          <span className="text-[13.5px] font-semibold tracking-tight">智能体编队</span>
        </div>
        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-xs tabular-nums text-emerald-300">
          {runningCount > 0 ? `${runningCount} 运行` : `${visibleBots.length} 在线`}
        </span>
      </div>

      <div className="max-h-[300px] space-y-1.5 overflow-y-auto p-2.5 text-xs">
        {visibleBots.length === 0 ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-slate-300">
            尚未创建智能体，可先在对话区新建主控智能体。
          </div>
        ) : (
          visibleBots.map((bot) => {
            const st = botStatuses[bot.id];
            const isRunning = st?.state === "running";
            const isBound = boundBotId ? boundBotId === bot.id : Boolean(bot.isMaster);
            const screen = liveScreens[bot.id];
            const streamEntry = Object.values(streaming).find((e) => e.botId === bot.id);
            const streamText = streamEntry?.blocks
              ?.filter((b: any) => b?.type === "text" && typeof b?.text === "string")
              .map((b: any) => b.text)
              .join("")
              .slice(-64);
            const termTail = screen?.terminalLines?.slice(-3).join(" ").trim();
            const previewLine =
              streamText ||
              termTail?.slice(-64) ||
              st?.currentTask ||
              bot.role ||
              "随时待命";
            const isExpanded = expandedId === bot.id;

            return (
              <div
                key={bot.id}
                className={`rounded-xl border transition-colors ${
                  isBound
                    ? "border-sky-400/40 bg-sky-500/12"
                    : "border-white/10 bg-white/[0.04] hover:bg-white/[0.08]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setExpandedId(isExpanded ? null : bot.id);
                    onSelectBot?.(bot.id);
                  }}
                  className="w-full cursor-pointer p-2.5 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-slate-100">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          isRunning ? "animate-pulse bg-emerald-400" : isBound ? "bg-sky-400" : "bg-slate-400"
                        }`}
                      />
                      <span className="truncate">{bot.name}</span>
                    </span>
                    <span className={`shrink-0 font-mono text-xs ${isRunning ? "text-emerald-300" : "text-slate-400"}`}>
                      {isRunning ? "执行中" : isBound ? "主控" : "待命"}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-slate-300/85">{previewLine}</div>
                </button>

                {isExpanded && (
                  <div className="space-y-2 border-t border-white/10 px-2.5 pb-2.5 pt-2">
                    {screen?.screenshotUrl && (
                      <img
                        src={screen.screenshotUrl}
                        alt={bot.name}
                        className="h-24 w-full rounded-lg border border-white/10 object-cover"
                      />
                    )}
                    {termTail && (
                      <div className="flex items-start gap-1.5 rounded-lg bg-slate-950/80 p-2 font-mono text-xs text-sky-200">
                        <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                        <span className="line-clamp-3 break-all">{termTail}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-slate-400">
                      <span>已绑定为灵境对话目标</span>
                      <span className="font-mono text-sky-300">{bot.model || "默认模型"}</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-white/10 px-3.5 py-2 font-mono text-xs tabular-nums text-slate-400">
        <span>{fps} FPS · {thermalTier.toUpperCase()}</span>
        <span>本地安全运行</span>
      </div>
    </aside>
  );
};

interface ProjectionBayProps {
  reviewMode: boolean;
  flat?: boolean;
  style?: React.CSSProperties;
  onToggleReview: () => void;
  onDragStart?: (e: React.MouseEvent) => void;
  onCaptureVisionScan: () => void;
  onStartLaserRoi: () => void;
  onLaunchDemoWidget: () => void;
  onSaveMemory: (title: string, summary: string) => void;
}

export const ProjectionBay: React.FC<ProjectionBayProps> = ({
  reviewMode,
  flat,
  style,
  onToggleReview,
  onDragStart,
  onCaptureVisionScan,
  onStartLaserRoi,
  onLaunchDemoWidget,
  onSaveMemory,
}) => {
  const widgets = useRealmStore((s) => s.widgets);
  const activeWidgetId = useRealmStore((s) => s.activeWidgetId);
  const setActiveWidgetId = useRealmStore((s) => s.setActiveWidgetId);
  const dismissWidget = useRealmStore((s) => s.dismissWidget);
  const screenSource = useRealmStore((s) => s.screenSource);
  const lastCapturedFrame = useRealmStore((s) => s.lastCapturedFrame);
  const transcript = useRealmStore((s) => s.transcript);

  const checkpoints = useAppStore((s) => s.checkpoints);
  const consents = useAppStore((s) => s.consents);
  const respondConsent = useAppStore((s) => s.respondConsent);
  const undoCheckpoint = useAppStore((s) => s.undoCheckpoint);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  // 自动合成内置虚拟卡槽：若存在待审批安全单 / 最新 Diff 检查点 / 共享屏幕，直接与 AI 动态投影合并到同一单焦点标签列
  const mergedTabs = useMemo<Array<{ id: string; label: string; kind: string; alert?: boolean; widget?: HudWidgetItem }>>(() => {
    const list: Array<{ id: string; label: string; kind: string; alert?: boolean; widget?: HudWidgetItem }> = [];
    for (const w of widgets) {
      list.push({ id: w.id, label: w.title.slice(0, 12), kind: w.kind, widget: w });
    }
    if (consents.length > 0) {
      list.push({ id: "__sys_consents", label: `待审批 (${consents.length})`, kind: "approval-gate", alert: true });
    }
    if (checkpoints.length > 0) {
      list.push({ id: "__sys_diffs", label: `最新 Diff (${checkpoints.length})`, kind: "diff-review" });
    }
    if (screenSource?.dataUrl) {
      list.push({ id: "__sys_screen", label: "共享窗口", kind: "screen-pip" });
    }
    list.push({ id: "__sys_vision", label: "视觉与沙箱", kind: "vision-callout" });
    list.push({ id: "__sys_transcript", label: `记录 (${transcript.length})`, kind: "canvas-visual" });
    return list;
  }, [widgets, consents.length, checkpoints.length, screenSource?.dataUrl, transcript.length]);

  const currentId = mergedTabs.some((t) => t.id === activeWidgetId)
    ? activeWidgetId!
    : mergedTabs[0]?.id ?? "__sys_vision";
  const currentTab = mergedTabs.find((t) => t.id === currentId) ?? mergedTabs[0];

  const handleRollbackCheckpoint = async (cpId: string) => {
    try {
      const r = await undoCheckpoint(cpId);
      if (r?.ok) {
        playSound("approve", soundEnabled);
      } else if (r?.error) {
        pushToast({ tone: "error", title: "回滚失败", detail: r.error });
      }
    } catch (e) {
      pushToast({ tone: "error", title: "回滚失败", detail: formatError(e) });
    }
  };

  const renderWidgetBody = () => {
    if (!currentTab) return null;

    // 1. 系统实时安全审批单（直连 consent:request）
    if (currentTab.id === "__sys_consents") {
      return (
        <div className="space-y-3">
          {consents.map((c) => (
            <div key={c.id} className="space-y-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-amber-200">
                  <ShieldAlert className="h-4 w-4" />
                  {c.capLabel || c.cap}
                </span>
                <span className="font-mono text-amber-300/90">{c.botName || c.botId}</span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-slate-100">{c.description}</p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    playSound("approve", soundEnabled);
                    void respondConsent(c.id, "allow-once");
                  }}
                  className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/20 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30"
                >
                  <Check className="h-4 w-4" />
                  批准一次
                </button>
                <button
                  type="button"
                  onClick={() => void respondConsent(c.id, "deny")}
                  className="h-10 cursor-pointer rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  拒绝
                </button>
              </div>
            </div>
          ))}
        </div>
      );
    }

    // 2. 系统最新真实代码 Diff 检查点
    if (currentTab.id === "__sys_diffs") {
      const latest = checkpoints[0];
      if (!latest) return <p className="text-slate-400">当前暂无文件变更记录。</p>;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 font-mono text-sky-300">
              <FileDiff className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{latest.path}</span>
            </span>
            <span className="shrink-0 font-mono tabular-nums text-emerald-300">
              +{latest.added} / -{latest.removed}
            </span>
          </div>
          <div className="max-h-[300px] overflow-auto rounded-xl border border-white/10 bg-slate-950/90 p-3 font-mono text-[12.5px] leading-6">
            {(latest.diffLines || []).slice(0, 60).map((line, i) => (
              <div
                key={i}
                className={
                  line.startsWith("+")
                    ? "rounded bg-emerald-500/15 px-1 text-emerald-300"
                    : line.startsWith("-")
                      ? "rounded bg-rose-500/15 px-1 text-rose-300"
                      : "text-slate-300"
                }
              >
                {line || " "}
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRollbackCheckpoint(latest.id)}
              className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 text-xs font-medium text-slate-100 hover:bg-white/10"
            >
              <Undo2 className="h-4 w-4" />
              无损撤销本次改动
            </button>
          </div>
        </div>
      );
    }

    // 3. 挂载的桌面/IDE 共享窗口画面
    if (currentTab.id === "__sys_screen" && screenSource?.dataUrl) {
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span className="truncate font-medium">{screenSource.name}</span>
            <span className="font-mono text-emerald-300">双源视觉已挂载</span>
          </div>
          <img
            src={screenSource.dataUrl}
            alt={screenSource.name}
            className="w-full rounded-xl border border-white/15 bg-slate-950 object-contain"
          />
          <p className="text-[13px] text-slate-300">
            说话时提及“屏幕 / 报错 / 这个页面”，AI 将自动同时结合你的镜头与当前共享窗口高清关键帧进行诊断。
          </p>
        </div>
      );
    }

    // 4. 视觉关键帧与记忆纪要工作台
    if (currentTab.id === "__sys_vision") {
      const recentSummary = transcript
        .slice(-6)
        .map((t) => `${t.speaker}: ${t.text}`)
        .join("\n");
      return (
        <div className="space-y-3.5">
          {lastCapturedFrame ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span className="font-medium text-emerald-200">最近一次视觉采样关键帧</span>
                <span className="font-mono text-slate-400">按需省流</span>
              </div>
              <img
                src={lastCapturedFrame}
                alt="最新视觉采样帧"
                className="max-h-44 w-full rounded-xl border border-emerald-400/30 object-cover"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 text-[13.5px] leading-relaxed text-slate-300">
              默认启用「智能按需视觉采样」（省 ~92% Token）：当你说出“你看 / 手里 / 屏幕 / 报错”或主动点击下方扫描键时，才会抓拍 1 帧高清画面。
            </div>
          )}

          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onCaptureVisionScan}
                className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-sky-400/45 bg-sky-500/20 text-xs font-semibold text-sky-100 hover:bg-sky-500/30"
              >
                <Eye className="h-4 w-4" />
                全幅视觉分析
              </button>
              <button
                type="button"
                onClick={onStartLaserRoi}
                className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/18 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/28"
              >
                <Crosshair className="h-4 w-4" />
                激光局部圈选 (L)
              </button>
            </div>

            <button
              type="button"
              onClick={onLaunchDemoWidget}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-sky-400/30 bg-white/5 text-xs font-medium text-sky-200 hover:bg-sky-500/15"
            >
              <Sparkles className="h-4 w-4 text-sky-300" />
              试投影：可交互全息沙箱微应用（harness-canvas）
            </button>

            <button
              type="button"
              disabled={!recentSummary}
              onClick={() => onSaveMemory("灵境空间视觉纪要", recentSummary)}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 text-xs font-medium text-slate-100 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <BookmarkPlus className="h-4 w-4 text-emerald-300" />
              沉淀本次对话纪要至记忆星云与看板
            </button>
          </div>
        </div>
      );
    }

    // 4.5 完整对话记录回放与导出
    if (currentTab.id === "__sys_transcript") {
      if (transcript.length === 0) {
        return (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-center text-[13.5px] text-slate-400">
            暂无对话记录。开启麦克风直接说话，或按 <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-xs text-sky-200">/</kbd> 输入指令即可实时归档在这里。
          </div>
        );
      }
      return (
        <div className="space-y-2.5">
          {transcript
            .slice()
            .reverse()
            .map((entry) => (
              <div
                key={entry.id}
                className={`space-y-1.5 rounded-xl border p-3 text-[13px] ${
                  entry.role === "user"
                    ? "border-sky-400/25 bg-sky-500/10"
                    : "border-white/10 bg-white/[0.04]"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-sky-200">{entry.speaker}</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="语音重播该条内容"
                      onClick={() => void toggleSpeechPlayback(entry.id, entry.text, () => {}).catch(() => {})}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="复制文本"
                      onClick={() => {
                        void navigator.clipboard?.writeText(entry.text);
                        pushToast({ tone: "success", title: "已复制该条对话内容" });
                      }}
                      className="cursor-pointer rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono tabular-nums text-slate-400">
                      {new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                </div>
                <p className="whitespace-pre-wrap leading-relaxed text-slate-100">{entry.text}</p>
                {entry.frameDataUrl && (
                  <img
                    src={entry.frameDataUrl}
                    alt="视觉采样"
                    className="h-24 w-full rounded-lg border border-white/10 object-cover"
                  />
                )}
              </div>
            ))}
        </div>
      );
    }

    // 5. AI 主动通过 `hud.project` 投射的动态全息卡片
    const w = currentTab.widget;
    if (!w) return null;

    if (w.kind === "generative-widget" && (typeof w.payload.canvasUrl === "string" || typeof w.payload.html === "string")) {
      const canvasUrl = typeof w.payload.canvasUrl === "string" ? w.payload.canvasUrl : undefined;
      return (
        <div className="space-y-2.5">
          {w.subtitle && <div className="text-xs text-slate-400">{w.subtitle}</div>}
          <iframe
            title={w.title}
            sandbox="allow-scripts"
            src={canvasUrl}
            srcDoc={canvasUrl ? undefined : String(w.payload.html || "")}
            className="h-[340px] w-full rounded-xl border border-sky-400/25 bg-slate-950/80"
          />
        </div>
      );
    }

    if (w.kind === "diff-review") {
      const lines = Array.isArray(w.payload.diffLines) ? (w.payload.diffLines as string[]) : [];
      return (
        <div className="space-y-3">
          <div className="font-mono text-xs text-sky-300">{String(w.payload.path || w.subtitle || "")}</div>
          {lines.length > 0 && (
            <div className="max-h-[280px] overflow-auto rounded-xl border border-white/10 bg-slate-950/90 p-3 font-mono text-[12.5px] leading-6">
              {lines.map((line, idx) => (
                <div
                  key={idx}
                  className={
                    line.startsWith("+")
                      ? "rounded bg-emerald-500/15 px-1 text-emerald-300"
                      : line.startsWith("-")
                        ? "rounded bg-rose-500/15 px-1 text-rose-300"
                        : "text-slate-300"
                  }
                >
                  {line}
                </div>
              ))}
            </div>
          )}
          {typeof w.payload.summary === "string" && (
            <p className="text-[13.5px] leading-relaxed text-slate-200">{w.payload.summary}</p>
          )}
        </div>
      );
    }

    if (w.kind === "telemetry-ring" && Array.isArray(w.payload.metrics)) {
      const metrics = w.payload.metrics as Array<{ label: string; value: string; tone?: string }>;
      return (
        <div className="grid grid-cols-2 gap-2.5">
          {metrics.map((m, i) => (
            <div key={i} className="rounded-xl border border-white/10 bg-slate-950/75 p-3">
              <div className="text-xs text-slate-400">{m.label}</div>
              <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-sky-200">{m.value}</div>
            </div>
          ))}
        </div>
      );
    }

    // 默认 canvas-visual / vision-callout 富文本 Markdown 渲染
    const md = String(w.payload.markdown || w.payload.summary || w.payload.code || JSON.stringify(w.payload, null, 2));
    const html = renderSafeMarkdown(md);
    return (
      <div className="space-y-2.5">
        {w.subtitle && <div className="text-xs text-slate-400">{w.subtitle}</div>}
        <div
          className="prose prose-invert prose-sm max-w-none text-[13.5px] leading-[1.68] text-slate-100 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-slate-950/90 [&_pre]:p-3"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    );
  };

  return (
    <section
      aria-label="全息投影阅读舱"
      style={style}
      className={`realm-glass flex flex-col overflow-hidden rounded-2xl text-slate-100 ${
        flat || reviewMode ? "realm-wing-flat" : "realm-wing-right"
      }`}
    >
      <div
        onMouseDown={onDragStart}
        className="flex cursor-grab items-center justify-between border-b border-white/10 px-4 py-2.5 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Layers className="h-4 w-4 shrink-0 text-sky-400" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight">全息投影阅读舱</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleReview}
            title={reviewMode ? "退回协作双翼 (2)" : "展开为 0° 无倾角宽屏专注审阅 (3)"}
            className="flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs text-sky-300 hover:bg-white/10"
          >
            {reviewMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span>{reviewMode ? "退回双翼" : "宽屏审阅"}</span>
          </button>
          {currentTab?.widget && (
            <button
              type="button"
              onClick={() => dismissWidget(currentTab.id)}
              title="收起当前投影卡片"
              className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 单焦点卡片标签列：多张卡片整洁排队，永不叠罗汉 */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-white/10 bg-white/[0.02] px-3 py-2 text-xs">
        {mergedTabs.map((t) => {
          const active = t.id === currentTab?.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveWidgetId(t.id)}
              className={`flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 transition-colors ${
                active
                  ? "border-sky-400/45 bg-sky-500/20 font-medium text-sky-100"
                  : "border-transparent text-slate-300 hover:bg-white/10"
              }`}
            >
              {t.widget && <Sparkles className="h-3 w-3 text-sky-300" />}
              {t.id === "__sys_screen" && <Monitor className="h-3 w-3 text-emerald-300" />}
              {t.id === "__sys_transcript" && <MessageSquareText className="h-3 w-3 text-sky-300" />}
              <span>{t.label}</span>
              {t.alert && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
            </button>
          );
        })}
      </div>

      {/* 舒适 G18 正文阅读区 */}
      <div className="flex-1 overflow-y-auto p-4">{renderWidgetBody()}</div>
    </section>
  );
};
