import React, { useEffect, useMemo, useState } from "react";
import { Play, Pause, SkipBack, SkipForward, GitBranch, FileDiff, Sparkles, Clock } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { buildTimeTravelFrames } from "../../lib/timeTravelReplay";
import { getBridge } from "../../lib/bridge";
import { playSound } from "../../lib/soundscape";

const KIND_COLOR: Record<string, string> = {
  user: "bg-sky-500",
  thinking: "bg-violet-500",
  tool: "bg-blue-500",
  diff: "bg-emerald-500",
  reply: "bg-teal-500",
  error: "bg-rose-500",
};

/**
 * 「黑匣子」视频级时光机回放台：单进度条同步定格思考、工具与文件变更，支持历史断点改上下文分叉重放。
 */
export function TimeTravelReplayPanel() {
  const messages = useAppStore((s) => s.messages);
  const checkpoints = useAppStore((s) => s.checkpoints);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const selectSession = useAppStore((s) => s.selectSession);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const pushToast = useAppStore((s) => s.pushToast);

  const frames = useMemo(() => buildTimeTravelFrames(messages, checkpoints), [messages, checkpoints]);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [mutatePrompt, setMutatePrompt] = useState("");
  const [replayingFork, setReplayingFork] = useState(false);

  useEffect(() => {
    setCursor(Math.max(0, frames.length - 1));
    setPlaying(false);
  }, [activeSessionId, frames.length]);

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const timer = setInterval(() => {
      setCursor((c) => {
        if (c >= frames.length - 1) {
          setPlaying(false);
          return c;
        }
        return c + 1;
      });
    }, speed === 2 ? 550 : 1100);
    return () => clearInterval(timer);
  }, [playing, frames.length, speed]);

  const safeIdx = Math.min(cursor, Math.max(0, frames.length - 1));
  const frame = frames[safeIdx];

  const handleMutateAndReplay = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = mutatePrompt.trim();
    if (!prompt || !activeSessionId || !frame?.msgId || replayingFork) return;
    setReplayingFork(true);
    try {
      const forked = await getBridge()?.threads?.forkFrom?.(activeSessionId, frame.msgId);
      if (forked?.id) {
        playSound("dispatch", soundEnabled);
        setMutatePrompt("");
        await selectSession(forked.id);
        await sendMessage(prompt);
        pushToast({
          tone: "success",
          title: `已从第 #${safeIdx + 1} 帧开启平行宇宙重放`,
          detail: "原会话历史完好保留",
        });
      }
    } finally {
      setReplayingFork(false);
    }
  };

  if (frames.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <Clock className="h-8 w-8 text-[var(--fg-muted)]" />
        <p className="mt-2 text-xs font-medium text-[var(--fg-primary)]">暂无可回放的执行轨迹</p>
        <p className="mt-1 text-[11px] text-[var(--fg-muted)]">与智能体完成一轮对话或工具执行后，这里会自动录制同步录像带。</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden p-3.5 text-xs">
      {/* 顶部视频级控制条 */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCursor((c) => Math.max(0, c - 1));
              }}
              aria-label="上一帧"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (safeIdx >= frames.length - 1) setCursor(0);
                setPlaying((p) => !p);
              }}
              aria-label={playing ? "暂停回放" : "播放回放"}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-xs"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCursor((c) => Math.min(frames.length - 1, c + 1));
              }}
              aria-label="下一帧"
              className="cursor-pointer rounded-lg p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              className="cursor-pointer rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--fg-secondary)]"
            >
              {speed}x
            </button>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--fg-muted)]">
            帧 {safeIdx + 1} / {frames.length}
          </span>
        </div>

        {/* 彩色事件刻度条 + 可拖动滑块 */}
        <div className="mt-2.5 space-y-1.5">
          <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-[var(--bg-elevated)] p-0.5">
            {frames.map((f, i) => (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setCursor(i);
                }}
                title={`#${i + 1} ${f.title}`}
                className={`h-full flex-1 cursor-pointer rounded-full transition-opacity ${KIND_COLOR[f.kind] || "bg-slate-400"} ${
                  i === safeIdx ? "opacity-100 ring-1 ring-white" : i < safeIdx ? "opacity-65" : "opacity-25"
                }`}
              />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, frames.length - 1)}
            value={safeIdx}
            onChange={(e) => {
              setPlaying(false);
              setCursor(Number(e.target.value));
            }}
            className="w-full accent-[var(--accent)]"
          />
        </div>
      </div>

      {/* 同步定格内容区 */}
      {frame && (
        <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
          <div className="specular-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${KIND_COLOR[frame.kind] || "bg-slate-400"}`} />
                <span className="font-semibold text-[var(--fg-primary)]">{frame.title}</span>
              </div>
              {frame.durationMs != null && (
                <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                  {frame.durationMs < 1000 ? `${frame.durationMs}ms` : `${(frame.durationMs / 1000).toFixed(1)}s`}
                </span>
              )}
            </div>
            <pre className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--fg-secondary)]">
              {frame.detail}
            </pre>
          </div>

          {/* 截至该帧的累计文件变更快照 */}
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--fg-secondary)]">
                <FileDiff className="h-3.5 w-3.5 text-emerald-500" />
                截至此帧的文件净变更
              </span>
              <span className="font-mono text-[11px]">
                <span className="text-emerald-500">+{frame.totalAdded}</span>{" "}
                <span className="text-rose-500">-{frame.totalRemoved}</span>
              </span>
            </div>
            {frame.cumulativeFiles.length === 0 ? (
              <div className="text-[11px] text-[var(--fg-muted)]">此时间点尚未产生文件写入</div>
            ) : (
              <div className="space-y-1">
                {frame.cumulativeFiles.map((f) => (
                  <div key={f.path} className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
                    <span className="truncate text-[var(--fg-primary)]">{f.path}</span>
                    <span className="shrink-0">
                      <span className="text-emerald-500">+{f.added}</span>{" "}
                      <span className="text-rose-500">-{f.removed}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 历史断点修改上下文并分叉重放 */}
      <form
        onSubmit={(e) => void handleMutateAndReplay(e)}
        className="mt-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2.5"
      >
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)]">
          <GitBranch className="h-3.5 w-3.5" />
          从此断点分叉重放（平行宇宙对比）
        </div>
        <div className="flex items-center gap-1.5">
          <input
            value={mutatePrompt}
            onChange={(e) => setMutatePrompt(e.target.value)}
            placeholder="输入替代思路或纠偏指令，从第 #N 帧分叉重跑…"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={!mutatePrompt.trim() || !frame?.msgId || replayingFork}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-45"
          >
            <Sparkles className="h-3 w-3" />
            分叉重放
          </button>
        </div>
      </form>
    </div>
  );
}
