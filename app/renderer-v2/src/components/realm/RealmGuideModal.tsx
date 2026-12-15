/**
 * 灵境 2.0 · 30 秒交互式新手指南（零门槛上手：3 步速通 / 6 大隔空手势 / 虚拟形象与私密灵境 / 快捷键与隐私）
 *
 * 严格遵循人因原则：
 * - 永不强制弹窗打断用户，顶部 `? 新手指南`（或按 ? / H 键）与欢迎卡一键呼出；
 * - 卡片式高对比曜石玻璃排版，支持「即点即试」直接体验交互微应用或 Live2D 分身。
 */
import React, { useState } from "react";
import {
  X,
  Sparkles,
  Hand,
  UserRound,
  Keyboard,
  ShieldCheck,
  Video,
  Mic,
  Layers,
  Crosshair,
  Monitor,
  Play,
  CheckCircle2,
} from "lucide-react";

type GuideTab = "quickstart" | "gestures" | "avatar" | "shortcuts";

interface RealmGuideModalProps {
  open: boolean;
  onClose: () => void;
  neuralActiveCount: number;
  cameraOn: boolean;
  micOn: boolean;
  onTryDemoWidget: () => void;
  onTryVtuber: () => void;
  onStartMedia: () => void;
}

const GESTURE_CARDS: Array<{
  badge: string;
  title: string;
  how: string;
  effect: string;
  tone: string;
}> = [
  {
    badge: "捏合拖拽",
    title: "单手拇指 + 食指捏合",
    how: "手指靠近左/右浮空卡片做出捏合动作",
    effect: "磁吸锁定并隔空拖动卡片位置（翡翠光边提示），松手即放",
    tone: "border-emerald-400/35 bg-emerald-500/10 text-emerald-200",
  },
  {
    badge: "双手缩放",
    title: "双手同时捏合拉远/拉近",
    how: "左右手同时捏合，横向拉开或收拢",
    effect: "无级缩放右侧全息投影阅读舱宽度（85%–135%）",
    tone: "border-emerald-400/35 bg-emerald-500/10 text-emerald-200",
  },
  {
    badge: "蓄力 0.4s",
    title: "五指张开立掌稳停",
    how: "面向镜头张开五指保持约 0.4 秒直至光环蓄满",
    effect: "立刻打断 AI 当前播报与推理（Barge-in），马上听你新指令",
    tone: "border-rose-400/35 bg-rose-500/10 text-rose-200",
  },
  {
    badge: "蓄力 0.5s",
    title: "竖起大拇指稳停",
    how: "单手竖起大拇指保持约 0.5 秒直至光环蓄满",
    effect: "隔空批准当前待决的高危安全审批单（免摸鼠标）",
    tone: "border-amber-400/35 bg-amber-500/10 text-amber-200",
  },
  {
    badge: "轻挥切换",
    title: "手掌横向快速挥动",
    how: "张开手掌向左或向右轻挥一次",
    effect: "在「沉浸对谈 / 协作双翼 / 专注审阅」三大排版间无缝切换",
    tone: "border-sky-400/35 bg-sky-500/10 text-sky-200",
  },
  {
    badge: "空间准星",
    title: "仅伸出食指",
    how: "握拳仅伸出食指移动",
    effect: "在画面上唤出实时全息空间激光准星",
    tone: "border-sky-400/35 bg-sky-500/10 text-sky-200",
  },
];

const SHORTCUT_ITEMS: Array<{ key: string; desc: string }> = [
  { key: "1 / 2 / 3", desc: "切换排版：沉浸对谈 / 协作双翼 / 专注审阅（画中画）" },
  { key: "Space", desc: "开启语音倾听；AI 说话或思考时按空格立即打断" },
  { key: "M / V", desc: "一键开关麦克风 / 物理开关摄像头（熄灭绿灯）" },
  { key: "A", desc: "秒切虚拟形象：AI 全息伴侣 → 面捕皮套分身 → 纯真人" },
  { key: "G", desc: "一键开关 21 关节隔空手势追踪" },
  { key: "L", desc: "激光局部框选：在镜头画面画框让 AI 放大细看" },
  { key: "/", desc: "呼出无声文字指令条（办公室、深夜零打扰）" },
  { key: "? / H", desc: "随时呼出或关闭本新手指南" },
  { key: "⌥ ⇧ R", desc: "在任意桌面应用内全局一键召唤灵境" },
  { key: "Esc", desc: "收起所有浮层、退出激光框选或关闭指南" },
];

export const RealmGuideModal: React.FC<RealmGuideModalProps> = ({
  open,
  onClose,
  neuralActiveCount,
  cameraOn,
  micOn,
  onTryDemoWidget,
  onTryVtuber,
  onStartMedia,
}) => {
  const [tab, setTab] = useState<GuideTab>("quickstart");

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="灵境 2.0 新手指南"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="realm-glass flex max-h-[86vh] w-full max-w-[700px] flex-col overflow-hidden rounded-3xl border border-sky-400/30 text-slate-100 shadow-2xl"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-400/40 bg-sky-500/15 text-sky-300">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-white">灵境 2.0 · 30 秒新手指南</h2>
              <p className="text-xs text-slate-400">
                底层引擎已为你自动配齐，随时按需开启 · 随时按 <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[11px] text-sky-200">?</kbd> 查看
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭新手指南"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 4 个清晰分页标签 */}
        <div role="tablist" className="flex flex-wrap items-center gap-1.5 border-b border-white/10 bg-slate-950/40 px-5 py-2.5 text-xs">
          {(
            [
              { id: "quickstart", label: "3 步快速上手", icon: Sparkles },
              { id: "gestures", label: "6 大隔空手势", icon: Hand },
              { id: "avatar", label: "虚拟形象与私密灵境", icon: UserRound },
              { id: "shortcuts", label: "快捷键与隐私", icon: Keyboard },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition-colors ${
                  active
                    ? "border border-sky-400/45 bg-sky-500/20 text-white"
                    : "border border-transparent text-slate-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5 text-sky-300" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 正文内容区 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[13px] leading-relaxed">
          {tab === "quickstart" && (
            <>
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-100">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
                <span>
                  {neuralActiveCount === 3
                    ? "本机 52 维面捕、21 点手势、发丝抠像、耳机/外放防回声与语音识别已全部自动配齐，无需任何额外配置！"
                    : "离线光学分层、Live2D 伴侣、声纹防回声与语音识别已自动配齐，神经模型后台静默就绪中！"}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                  <div className="flex items-center gap-2 font-semibold text-sky-200">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-500/20 font-mono text-xs">1</span>
                    按需选开启方式
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    想全息同框就点<strong className="text-white">摄像头 + 语音</strong>；只想语音对话就点<strong className="text-white">仅开语音</strong>；办公室或深夜按 <kbd className="rounded bg-white/10 px-1 font-mono text-sky-200">/</kbd> 无声打字即可。
                  </p>
                </div>

                <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                  <div className="flex items-center gap-2 font-semibold text-emerald-200">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/20 font-mono text-xs">2</span>
                    自然说话或指给 AI 看
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    直接开口交谈，AI 回答到一半可随时插话或按空格打断。想让 AI 看清某个物体，按 <kbd className="rounded bg-white/10 px-1 font-mono text-emerald-200">L</kbd> 激光框选；想看代码/报错，点底部 <Monitor className="inline h-3.5 w-3.5 text-emerald-300" /> 挂载桌面窗口。
                  </p>
                </div>

                <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                  <div className="flex items-center gap-2 font-semibold text-purple-200">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-purple-500/20 font-mono text-xs">3</span>
                    右翼投影 · 悬停展平
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    AI 会主动把代码 Diff、架构图或交互工具投影到右侧 <Layers className="inline h-3.5 w-3.5 text-sky-300" /> 阅读舱，鼠标放上去自动 0° 展平不费眼；按 <kbd className="rounded bg-white/10 px-1 font-mono text-sky-200">3</kbd> 可秒切大屏审阅模式。
                  </p>
                </div>
              </div>

              {/* 即点即试体验栏 */}
              <div className="space-y-2 rounded-2xl border border-sky-400/20 bg-sky-500/[0.06] p-3.5">
                <div className="text-xs font-semibold text-sky-200">不想看字？点一下立刻现场体验（零 API 消耗）：</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onTryDemoWidget();
                      onClose();
                    }}
                    className="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/20 px-3.5 text-xs font-medium text-sky-100 hover:bg-sky-500/30"
                  >
                    <Play className="h-3.5 w-3.5" />
                    立即投射交互全息微应用试试
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTryVtuber();
                      onClose();
                    }}
                    className="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-purple-400/40 bg-purple-500/20 px-3.5 text-xs font-medium text-purple-100 hover:bg-purple-500/30"
                  >
                    <UserRound className="h-3.5 w-3.5" />
                    预览 Live2D 虚拟分身效果
                  </button>
                  {(!cameraOn || !micOn) && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onStartMedia();
                      }}
                      className="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                    >
                      <Video className="h-3.5 w-3.5" />
                      开启摄像头与语音
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {tab === "gestures" && (
            <>
              <p className="text-xs text-slate-300">
                开启摄像头后，本机 21 关节神经网络会自动识别你的双手骨架并绘制全息光束（默认已开启，按 <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-sky-200">G</kbd> 可随时暂停或恢复）：
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {GESTURE_CARDS.map((g) => (
                  <div key={g.title} className="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{g.title}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${g.tone}`}>{g.badge}</span>
                    </div>
                    <div className="text-xs text-slate-400">动作：{g.how}</div>
                    <div className="text-xs text-slate-200">效果：{g.effect}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-300">
                💡 贴心防误触：打断播报与批准安全单都内置了环形蓄力条，端杯子、挠头、日常比划绝不会误触发。
              </div>
            </>
          )}

          {tab === "avatar" && (
            <div className="space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1.5 rounded-2xl border border-sky-400/25 bg-sky-500/[0.06] p-3.5">
                  <div className="font-semibold text-sky-200">AI 全息伴侣（默认）</div>
                  <p className="text-xs text-slate-300">
                    真人出镜时，Live2D 伴侣漂浮在你空侧肩头转头盯着你说话与微笑；你往哪边偏它自动滑到另一侧，绝不挡脸，点击它还能互动。
                  </p>
                </div>
                <div className="space-y-1.5 rounded-2xl border border-purple-400/25 bg-purple-500/[0.06] p-3.5">
                  <div className="font-semibold text-purple-200">面捕皮套分身</div>
                  <p className="text-xs text-slate-300">
                    居家、深夜或录屏不想露真脸时，按 <kbd className="rounded bg-white/10 px-1 font-mono text-purple-200">A</kbd> 切到中央皮套，52 维 ARKit 实时映射你的转头、单眼眨眼、挑眉、微笑与张嘴。
                  </p>
                </div>
                <div className="space-y-1.5 rounded-2xl border border-white/15 bg-white/[0.03] p-3.5">
                  <div className="font-semibold text-slate-100">纯粹真人舞台</div>
                  <p className="text-xs text-slate-300">
                    隐藏虚拟形象，保留干净的实拍人像、人后全息星环与 48 频段真实声纹光柱。
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-xs text-slate-300">
                <div className="font-semibold text-white">如何换自己的 Live2D 皮套？</div>
                <p>
                  内置了日和 Hiyori、春 Haru、真央 Mao 三套形象；如果你电脑里有自己的 Cubism 4 模型，点击右上角
                  <strong className="text-sky-200">「光学与引擎」→「导入本地 Live2D 皮套（.model3.json）」</strong>
                  即可一键导入并同步到桌宠衣橱。
                </p>
              </div>

              <div className="space-y-2 rounded-2xl border border-purple-400/20 bg-purple-500/[0.06] p-3.5 text-xs text-slate-300">
                <div className="font-semibold text-purple-200">什么是左上角的「私密灵境（Presence）」模式？</div>
                <p>
                  点击左上角胶囊即可在<strong className="text-white">「空间指挥舱（指挥多智能体干活）」</strong>与
                  <strong className="text-purple-200">「私密灵境（专属情感/纪念角色，支持 8–10 秒现场录音克隆音色与独立记忆隔离）」</strong>
                  之间一键切换，两者互不串台。
                </p>
              </div>
            </div>
          )}

          {tab === "shortcuts" && (
            <div className="space-y-3.5">
              <div className="grid gap-2 sm:grid-cols-2">
                {SHORTCUT_ITEMS.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-start justify-between gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                  >
                    <span className="text-slate-200">{item.desc}</span>
                    <kbd className="shrink-0 rounded-md border border-sky-400/30 bg-slate-950/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200">
                      {item.key}
                    </kbd>
                  </div>
                ))}
              </div>

              <div className="space-y-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.07] p-3.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-200">
                  <ShieldCheck className="h-4 w-4" />
                  隐私与省费保障（默认已生效）
                </div>
                <ul className="space-y-1 text-slate-200">
                  <li>• <strong>100% 本机视觉推理</strong>：发丝抠像、52 维面捕与 21 关节手势全部在本机 GPU/WASM 计算，原始视频流绝不静默上传。</li>
                  <li>• <strong>0 秒物理熄灯</strong>：关闭摄像头或切换离开灵境，系统立刻销毁硬件采集轨，Mac 绿灯瞬间熄灭。</li>
                  <li>• <strong>智能省 Token（省 ~92%）</strong>：默认按需采帧，只有当你说「你看 / 看看 / 这个」或主动点 <Crosshair className="inline h-3 w-3 text-emerald-300" /> / <Mic className="inline h-3 w-3 text-emerald-300" /> 扫描时才发单张关键帧。</li>
                  <li>• <strong>Air-Gap 飞行模式护栏</strong>：开启后彻底禁止向云端发送任何视频帧与实时语音流。</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* 底栏 */}
        <div className="flex items-center justify-between border-t border-white/10 bg-slate-950/50 px-5 py-3 text-xs">
          <span className="text-slate-400">右上角「光学与引擎」可调光学色调、副屏拆窗或免填 Key 直连 Gemini/OpenAI 原生全双工</span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 cursor-pointer rounded-xl bg-sky-500 px-4 font-semibold text-slate-950 hover:bg-sky-400"
          >
            知道了，开始体验
          </button>
        </div>
      </div>
    </div>
  );
};
