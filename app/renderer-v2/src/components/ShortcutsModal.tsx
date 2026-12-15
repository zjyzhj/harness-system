import React from "react";
import { Keyboard, X } from "lucide-react";
import { useAppStore } from "../store/appStore";

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ["⌘", "0"], label: "前往 Mission Control 作战总览" },
  { keys: ["⌘", "I"], label: "前往收件箱统一分诊台（待办 / 审批 / 验收）" },
  { keys: ["⌘", "B"], label: "前往 Agent Board 任务看板 / DAG 依赖图" },
  { keys: ["⌘", "1"], label: "前往智能体对话与群聊工作台" },
  { keys: ["⌘", "5"], label: "进入灵境 2.0 全息空间指挥舱（1/2/3 排版 · A 虚拟形象 · / 打字）" },
  { keys: ["⌥", "⇧", "R"], label: "全局呼出灵境全息空间指挥舱" },
  { keys: ["⇧", "⌘", "F"], label: "切换全息电影作战室模式" },
  { keys: ["⌘", "\\"], label: "展开 / 收起右侧 Live Stage 实时舞台" },
  { keys: ["⌘", "K"], label: "打开全能命令面板" },
  { keys: ["⌘", ","], label: "打开设置中心（模型、主题与安全）" },
  { keys: ["⌘", "/"], label: "打开快捷键速查表" },
  { keys: ["⌥", "Space"], label: "全局呼出悬浮快问条（任意 App 内直派）" },
  { keys: ["Enter"], label: "发送消息 / 执行中安全入队（零打断顺序执行）" },
  { keys: ["⌘", "Enter"], label: "执行中向主控实时插话纠偏（Steer）" },
  { keys: ["Shift", "Enter"], label: "输入框换行" },
  { keys: ["Esc"], label: "关闭浮层或返回对话工作台" },
];

export function ShortcutsModal() {
  const open = useAppStore((s) => s.shortcutsOpen);
  const setOpen = useAppStore((s) => s.setShortcutsOpen);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[3px]"
      onClick={() => setOpen(false)}
    >
      <div
        className="craft-float anim-enter w-full max-w-md overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard className="h-4 w-4 text-[var(--accent)]" />
            <span>键盘快捷键</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="关闭"
            className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="divide-y divide-[var(--border-subtle)] px-5 py-2">
          {SHORTCUTS.map((s, i) => (
            <div key={i} className="flex items-center justify-between py-2.5 text-xs">
              <span className="text-[var(--fg-secondary)]">{s.label}</span>
              <div className="flex items-center gap-1">
                {s.keys.map((k, ki) => (
                  <kbd
                    key={ki}
                    className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--fg-primary)]"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
