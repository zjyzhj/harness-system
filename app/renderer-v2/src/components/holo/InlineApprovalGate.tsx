import React from "react";
import { ShieldAlert, Check, X, Hand } from "lucide-react";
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

  if (!consent && !takeover) return null;

  return (
    <div
      data-canvas-interactive="true"
      onClick={(e) => e.stopPropagation()}
      className="anim-enter mt-2.5 rounded-xl border border-amber-500/45 bg-amber-500/12 p-2.5 text-[11px] shadow-xs"
    >
      <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
        {takeover ? <Hand className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">
            {takeover ? "浏览器等待人工接管" : `请求权限 · ${consent?.cap}`}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[10.5px] opacity-90">
            {takeover ? takeoverReason || "需要完成登录或验证码校验" : consent?.description}
          </p>
        </div>
      </div>

      <div className="mt-2 flex items-center justify-end gap-1.5">
        {takeover ? (
          <button
            type="button"
            onClick={async () => {
              playSound("dispatch", soundEnabled);
              await selectBot(botId);
              openStage("browser");
            }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[10.5px] font-semibold text-black hover:bg-amber-400"
          >
            <Hand className="h-3 w-3" />
            立即接管屏幕
          </button>
        ) : (
          consent && (
            <>
              <button
                type="button"
                onClick={async () => {
                  playSound("tick", soundEnabled);
                  await respondConsent(consent.id, "deny");
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-500/35 bg-[var(--bg-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--fg-primary)] hover:bg-rose-500/10 hover:text-rose-500"
              >
                <X className="h-3 w-3" />
                拒绝
              </button>
              <button
                type="button"
                onClick={async () => {
                  playSound("approve", soundEnabled);
                  await respondConsent(consent.id, "allow-once");
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[10.5px] font-semibold text-black hover:bg-amber-400"
              >
                <Check className="h-3 w-3" />
                允许本次
              </button>
            </>
          )
        )}
      </div>
    </div>
  );
}
