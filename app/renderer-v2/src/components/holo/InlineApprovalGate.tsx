import React, { useState } from "react";
import { ShieldAlert, Check, X, Hand, Loader2 } from "lucide-react";
import { useAppStore, type ConsentPrompt } from "../../store/appStore";
import { playSound } from "../../lib/soundscape";

interface InlineApprovalGateProps {
  consent?: ConsentPrompt;
  takeover?: boolean;
  takeoverReason?: string;
  botId: string;
}

/**
 * 画布原地琥珀审批 / 接管胶囊（Inline Intervention Gate）
 * 无需切离全局视野即可 1 秒放行、拒绝或接管浏览器屏幕。
 */
export function InlineApprovalGate({ consent, takeover, takeoverReason, botId }: InlineApprovalGateProps) {
  const respondConsent = useAppStore((s) => s.respondConsent);
  const selectBot = useAppStore((s) => s.selectBot);
  const openStage = useAppStore((s) => s.openStage);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const [busyDecision, setBusyDecision] = useState<string | null>(null);

  if (!consent && !takeover) return null;

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const handleDecision = async (e: React.MouseEvent, decision: "deny" | "allow-once") => {
    e.preventDefault();
    e.stopPropagation();
    if (!consent || busyDecision) return;
    setBusyDecision(decision);
    try {
      playSound(decision === "deny" ? "tick" : "approve", soundEnabled);
      await respondConsent(consent.id, decision);
    } finally {
      setBusyDecision(null);
    }
  };

  return (
    <div
      data-canvas-interactive="true"
      onClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
      className="anim-enter relative z-20 mt-2.5 cursor-default rounded-xl border border-amber-500/45 bg-amber-500/12 p-2.5 text-[11px] shadow-xs"
    >
      <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
        {takeover ? <Hand className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="break-words font-semibold">
            {takeover
              ? "浏览器等待人工接管"
              : `请求权限${consent?.botName ? ` · @${consent.botName}` : ""} · ${consent?.capLabel || consent?.cap}`}
          </div>
          <p className="mt-0.5 line-clamp-2 break-words text-[10.5px] opacity-90">
            {takeover ? takeoverReason || "需要完成登录或验证码校验" : consent?.description}
          </p>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
        {takeover ? (
          <button
            type="button"
            onClick={async (e) => {
              e.stopPropagation();
              playSound("dispatch", soundEnabled);
              await selectBot(botId);
              openStage("browser");
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500 px-2.5 py-1 text-[10.5px] font-semibold text-black hover:bg-amber-400"
          >
            <Hand className="h-3 w-3 shrink-0" />
            立即接管屏幕
          </button>
        ) : (
          consent && (
            <>
              <button
                type="button"
                disabled={busyDecision !== null}
                onClick={(e) => void handleDecision(e, "deny")}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/35 bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--fg-primary)] hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-50"
              >
                {busyDecision === "deny" ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> : <X className="h-3 w-3 shrink-0" />}
                拒绝
              </button>
              <button
                type="button"
                disabled={busyDecision !== null}
                onClick={(e) => void handleDecision(e, "allow-once")}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-amber-500 px-2.5 py-1 text-[10.5px] font-semibold text-black hover:bg-amber-400 disabled:opacity-50"
              >
                {busyDecision === "allow-once" ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> : <Check className="h-3 w-3 shrink-0" />}
                允许本次
              </button>
            </>
          )
        )}
      </div>
    </div>
  );
}
