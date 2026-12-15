import React, { useCallback, useEffect, useRef, useState } from "react";
import { FolderOpen, Play, Square, Terminal, RefreshCw, CornerDownLeft } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { getBridge, formatError } from "../../lib/bridge";

interface CodingPresenceState {
  phase?: string;
  cwd?: string;
  program?: string | { kind?: string; cli?: string };
  screen?: string;
  screenTail?: string;
}

function stripAnsi(raw: string): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

function formatProgramLabel(program: CodingPresenceState["program"]): string {
  if (!program) return "Shell PTY";
  if (typeof program === "string") return program;
  return program.cli || program.kind || "Shell PTY";
}

function formatPhaseLabel(phase?: string): string {
  switch (phase) {
    case "busy":
    case "running":
      return "运行中";
    case "starting":
      return "启动中";
    case "idle":
      return "就绪待命";
    case "exited":
    case "closed":
      return "已结束";
    default:
      return phase || "未启动";
  }
}

/**
 * Live Stage 实时 Coding CLI / Shell PTY 终端接管标签页
 * 订阅 coding:screen 推送并支持直接向终端写入命令或发送 Ctrl+C。
 */
export function TerminalStageTab() {
  const activeBotId = useAppStore((s) => s.activeBotId);
  const bots = useAppStore((s) => s.bots);
  const pushToast = useAppStore((s) => s.pushToast);

  const activeBot = bots.find((b) => b.id === activeBotId);
  const [presence, setPresence] = useState<CodingPresenceState | null>(null);
  const [screenText, setScreenText] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [busy, setBusy] = useState(false);
  const preRef = useRef<HTMLPreElement | null>(null);

  const isAlive = Boolean(presence?.phase && presence.phase !== "closed" && presence.phase !== "exited");

  const loadPresence = useCallback(async () => {
    const api = getBridge();
    if (!api?.coding || !activeBotId) return;
    try {
      const pres = (await api.coding.presence(activeBotId).catch(() => null)) as CodingPresenceState | null;
      setPresence(pres);
      const liveText = pres?.screenTail || pres?.screen;
      if (liveText) {
        setScreenText(stripAnsi(liveText));
      } else if (pres?.phase && pres.phase !== "closed" && pres.phase !== "exited") {
        const rep = (await api.coding.replay(activeBotId, pres.cwd).catch(() => null)) as { text?: string; bytes?: string } | string | null;
        const raw = typeof rep === "string" ? rep : rep?.text || rep?.bytes || "";
        if (raw) setScreenText(stripAnsi(raw));
      }
    } catch { /* ignore */ }
  }, [activeBotId]);

  useEffect(() => {
    void loadPresence();
    const api = getBridge();
    if (!api || !activeBotId) return;
    const unsubScreen = api.onCodingScreen?.((ev: any) => {
      if (!ev || (ev.botId && ev.botId !== activeBotId)) return;
      setPresence((prev) => ({
        ...(prev || {}),
        phase: ev.phase ?? prev?.phase ?? "running",
        cwd: ev.cwd ?? prev?.cwd,
        program: ev.program ?? prev?.program,
      }));
      const txt = ev.screenTail ?? ev.screen ?? ev.text;
      if (typeof txt === "string") setScreenText(stripAnsi(txt));
    });
    const timer = setInterval(() => void loadPresence(), 3000);
    return () => {
      unsubScreen?.();
      clearInterval(timer);
    };
  }, [activeBotId, loadPresence]);

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [screenText]);

  const handleOpen = async (pickNewDir = false) => {
    const api = getBridge();
    if (!api?.coding || !activeBotId || busy) return;
    setBusy(true);
    try {
      let cwd = presence?.cwd || activeBot?.agentCwd || "";
      if (pickNewDir || !cwd) {
        const picked = (await api.coding.pickDir()) as string | { path?: string } | null;
        cwd = typeof picked === "string" ? picked : picked?.path || "";
      }
      if (!cwd) return;
      await api.coding.open(activeBotId, cwd);
      await loadPresence();
      pushToast({ tone: "success", title: "已打开交互终端", detail: cwd });
    } catch (e) {
      pushToast({ tone: "error", title: "打开终端失败", detail: formatError(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    const api = getBridge();
    if (!api?.coding || !activeBotId || busy) return;
    setBusy(true);
    try {
      await api.coding.stop(activeBotId, presence?.cwd);
      await loadPresence();
      pushToast({ tone: "info", title: "已停止终端会话" });
    } catch (e) {
      pushToast({ tone: "error", title: "停止失败", detail: formatError(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleSendInput = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = getBridge();
    if (!api?.coding || !activeBotId || !isAlive) return;
    const data = `${cmdInput}\r`;
    setCmdInput("");
    try {
      await api.coding.write(activeBotId, data, presence?.cwd);
    } catch (err) {
      pushToast({ tone: "error", title: "发送终端输入失败", detail: formatError(err) });
    }
  };

  const handleCtrlC = async () => {
    const api = getBridge();
    if (!api?.coding || !activeBotId || !isAlive) return;
    try {
      await api.coding.write(activeBotId, "\x03", presence?.cwd);
    } catch { /* ignore */ }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#080a10] text-emerald-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0d111a] px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="truncate font-mono font-semibold text-white">
            {formatProgramLabel(presence?.program)}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
              isAlive ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-slate-400"
            }`}
          >
            {formatPhaseLabel(presence?.phase)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadPresence()}
            title="刷新终端屏幕"
            className="cursor-pointer rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleOpen(true)}
            title="选择目录启动终端"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 hover:border-emerald-400/50 hover:text-white disabled:opacity-45"
          >
            <FolderOpen className="h-3 w-3" />
            选目录
          </button>
          {isAlive ? (
            <>
              <button
                type="button"
                onClick={() => void handleCtrlC()}
                title="发送 Ctrl+C 中断当前进程"
                className="cursor-pointer rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-1 font-mono text-[11px] text-amber-300 hover:bg-amber-500/25"
              >
                ^C
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStop()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rose-400/35 bg-rose-500/15 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/25 disabled:opacity-45"
              >
                <Square className="h-3 w-3" />
                停止
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleOpen(false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-emerald-400 disabled:opacity-45"
            >
              <Play className="h-3 w-3 fill-current" />
              启动终端
            </button>
          )}
        </div>
      </div>

      {presence?.cwd && (
        <div className="truncate border-b border-white/5 bg-[#0a0d14] px-3 py-1 font-mono text-[10.5px] text-slate-400">
          cwd: {presence.cwd}
        </div>
      )}

      {isAlive || screenText ? (
        <pre
          ref={preRef}
          className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3.5 font-mono text-[11.5px] leading-relaxed text-emerald-200/95"
        >
          {screenText || "$ 终端已就绪，等待输出…"}
        </pre>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-slate-400">
          <Terminal className="h-9 w-9 text-emerald-400/60" />
          <p className="mt-3 text-xs font-semibold text-slate-200">Coding CLI / PTY 实时终端</p>
          <p className="mt-1 max-w-xs text-[11px] leading-relaxed">
            智能体调用 Claude Code / Codex / Shell PTY 时在此实时直播终端画面，你也可以随时接管输入或发送 Ctrl+C。
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleOpen(false)}
            className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-black hover:bg-emerald-400 disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            在工程目录启动终端
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => void handleSendInput(e)}
        className="flex items-center gap-2 border-t border-white/10 bg-[#0d111a] px-3 py-2"
      >
        <span className="font-mono text-xs text-emerald-400">$</span>
        <input
          value={cmdInput}
          onChange={(e) => setCmdInput(e.target.value)}
          disabled={!isAlive}
          placeholder={isAlive ? "输入终端命令或交互按键后按回车发送…" : "先启动终端后即可直接接管输入"}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-white outline-none placeholder:text-slate-500 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={!isAlive}
          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-35"
        >
          <CornerDownLeft className="h-3 w-3" />
          发送
        </button>
      </form>
    </div>
  );
}
