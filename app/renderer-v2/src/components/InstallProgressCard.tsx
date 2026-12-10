import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Loader2,
  X,
  Zap,
  PanelRightOpen,
  Wrench,
  Copy,
  Ban,
} from "lucide-react";

export interface InstallProgressState {
  jobId: string;
  targetName: string;
  kind: "plugin" | "mcp" | "skill" | "dsh";
  step: number;
  totalSteps: number;
  percent: number;
  label: string;
  detail?: string;
  status: "running" | "done" | "error" | "canceled";
  canSkipAi?: boolean;
  startedAt: number;
  installCmd?: string;
  result?: any;
}

interface InstallProgressCardProps {
  job: InstallProgressState | null;
  onDismiss: () => void;
  onSkipAi?: (jobId: string) => void;
  onCancel?: (jobId: string) => void;
  onOpenPanel?: (pluginId: string, panelId: string) => void;
  onManage?: () => void;
  onCopyCmd?: (cmd: string) => void;
}

export function InstallProgressCard({
  job,
  onDismiss,
  onSkipAi,
  onCancel,
  onOpenPanel,
  onManage,
  onCopyCmd,
}: InstallProgressCardProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    setElapsedSec(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)));
    }, 500);
    return () => clearInterval(timer);
  }, [job?.jobId, job?.status, job?.startedAt]);

  if (!job) return null;

  const isRunning = job.status === "running";
  const isDone = job.status === "done";
  const isError = job.status === "error";
  const isCanceled = job.status === "canceled";

  const firstPanel = job.result?.plugin?.manifest?.contributes?.panels?.[0];
  const pluginId = job.result?.plugin?.id;
  const toolNames: string[] = Array.isArray(job.result?.toolNames)
    ? job.result.toolNames
    : (job.result?.plugin?.registeredTools ?? []).map((t: any) => t.name);

  return (
    <div className="fixed right-5 bottom-5 z-50 w-[380px] max-w-[calc(100vw-2.5rem)] animate-in fade-in slide-in-from-bottom-3 duration-200">
      <div
        className={`craft-float rounded-2xl border p-4 text-xs shadow-2xl backdrop-blur-xl ${
          isDone
            ? "border-emerald-500/40"
            : isError
              ? "border-amber-500/45"
              : "border-[var(--border-strong)]"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
            ) : isDone ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
            ) : isCanceled ? (
              <Ban className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
            )}
            <div className="min-w-0">
              <div className="truncate font-semibold text-[var(--fg-primary)]">
                {isRunning
                  ? `正在安装 · ${job.targetName}`
                  : isDone
                    ? `🎉 已就绪 · ${job.targetName}`
                    : isCanceled
                      ? `已取消 · ${job.targetName}`
                      : `需要处理 · ${job.targetName}`}
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--fg-muted)]">
                {isRunning
                  ? `步骤 ${job.step}/${job.totalSteps} · 已用时 ${elapsedSec}s`
                  : isDone
                    ? "已安全挂载，可立即使用"
                    : job.label}
              </div>
            </div>
          </div>

          {!isRunning && (
            <button
              type="button"
              onClick={onDismiss}
              className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
              title="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* 丝滑进度条 */}
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isDone
                ? "bg-emerald-500"
                : isError
                  ? "bg-amber-500"
                  : isCanceled
                    ? "bg-slate-500"
                    : "bg-[var(--accent)]"
            }`}
            style={{ width: `${Math.min(100, Math.max(8, job.percent))}%` }}
          />
        </div>

        {/* 当前阶段说明 */}
        <div className="mt-2.5 text-[11.5px] font-medium text-[var(--fg-primary)]">
          {job.label}
        </div>
        {job.detail && (
          <div className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--fg-muted)]">
            {job.detail}
          </div>
        )}

        {/* 装完即展示发现的工具徽标 */}
        {isDone && toolNames.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {toolNames.slice(0, 5).map((tn) => (
              <span
                key={tn}
                className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-500"
              >
                {tn}
              </span>
            ))}
            {toolNames.length > 5 && (
              <span className="rounded-md bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                +{toolNames.length - 5}
              </span>
            )}
          </div>
        )}

        {/* 操作区：运行中可随时“跳过 AI 秒装”或“取消”；完成后可“一键打开面板/前往管理” */}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
          {isRunning && job.canSkipAi && onSkipAi && (
            <button
              type="button"
              onClick={() => onSkipAi(job.jobId)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
            >
              <Zap className="h-3 w-3" />
              跳过 AI · 立刻秒装
            </button>
          )}
          {isRunning && onCancel && (
            <button
              type="button"
              onClick={() => onCancel(job.jobId)}
              className="cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--fg-secondary)] hover:border-rose-500/50 hover:text-rose-400"
            >
              取消
            </button>
          )}

          {isDone && firstPanel && pluginId && onOpenPanel && (
            <button
              type="button"
              onClick={() => {
                onOpenPanel(pluginId, firstPanel.id);
                onDismiss();
              }}
              className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-semibold"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              打开右侧舞台面板
            </button>
          )}
          {isDone && onManage && (
            <button
              type="button"
              onClick={() => {
                onManage();
                onDismiss();
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)]"
            >
              <Wrench className="h-3 w-3" />
              立即管理 / 试调
            </button>
          )}

          {isError && job.installCmd && onCopyCmd && (
            <button
              type="button"
              onClick={() => onCopyCmd(job.installCmd!)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/30"
            >
              <Copy className="h-3 w-3" />
              复制安装命令：{job.installCmd}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
