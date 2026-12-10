/**
 * 桌面宠物原生感知辅助（纯逻辑，零 Electron/DOM 依赖，便于单测与前后端复用）：
 * - 剪贴板内容智能分类（报错堆栈 / 代码 / 链接 / 英文段落 / 普通文本）
 * - 当前活跃桌面 App 场景画像（IDE / 终端 / 浏览器 / 沟通 / 文档 / 设计）→ 动态问候与快捷芯片
 * - 桌宠气泡 `/` 斜杠命令解析与过滤
 */

export type ClipboardKind = "empty" | "image" | "error" | "code" | "url" | "english" | "text";

export interface ClipboardSummary {
  kind: ClipboardKind;
  label: string;
  preview: string;
  suggestedPrompt: string;
  charCount: number;
}

export type ActiveAppCategory = "ide" | "terminal" | "browser" | "chat" | "docs" | "design" | "general";

export interface PetQuickChip {
  id: string;
  label: string;
  icon: string;
  action?: "screen" | "clip" | "focus" | "gallery";
  prompt?: string;
}

export interface ActiveAppProfile {
  appName: string | null;
  category: ActiveAppCategory;
  badge: string;
  greeting: string;
  contextChip: PetQuickChip;
}

export interface PetSlashItem {
  cmd: string;
  label: string;
  desc: string;
  kind: "builtin" | "skill";
  skillKey?: string;
}

const ERROR_RE = /(?:Traceback \(most recent call last\)|TypeError:|ReferenceError:|SyntaxError:|RangeError:|Error:|Exception:|ENOENT|EACCES|ECONNREFUSED|SEGFAULT|panic:|fatal:|FAILED|\bat\s+\S+\.(?:ts|tsx|js|jsx|py|go|rs|java):\d+)/m;
const URL_RE = /^https?:\/\/[^\s]{4,}$/i;
const CODE_HINT_RE = /(?:^|\n)\s*(?:import\s+.+\s+from\s+|export\s+(?:default\s+)?(?:function|const|class|interface|type)\s+|function\s+\w+\s*\(|const\s+\w+\s*=|class\s+\w+|def\s+\w+\s*\(|func\s+\w+\s*\(|SELECT\s+.+\s+FROM\s+|<\w+[\s>])|\{[ \t]*\n[\s\S]*\n[ \t]*\}/m;

export function classifyClipboardText(rawText: string, hasImage = false): ClipboardSummary {
  const text = String(rawText || "").trim();
  if (hasImage && !text) {
    return {
      kind: "image",
      label: "剪贴板图片",
      preview: "已读取剪贴板中的图片",
      suggestedPrompt: "请帮我分析这张剪贴板图片里的内容、关键信息或问题。",
      charCount: 0,
    };
  }
  if (!text) {
    return {
      kind: "empty",
      label: "剪贴板为空",
      preview: "",
      suggestedPrompt: "",
      charCount: 0,
    };
  }
  const preview = text.replace(/\s+/g, " ").slice(0, 96);
  const charCount = text.length;

  if (URL_RE.test(text)) {
    return {
      kind: "url",
      label: "网页链接",
      preview,
      suggestedPrompt: `请帮我总结或分析这个链接的内容：\n${text}`,
      charCount,
    };
  }
  if (ERROR_RE.test(text)) {
    return {
      kind: "error",
      label: "报错日志",
      preview,
      suggestedPrompt: `请帮我定位这段报错的根因，并给出可直接执行的修复方案：\n\`\`\`\n${text.slice(0, 3200)}\n\`\`\``,
      charCount,
    };
  }
  if (CODE_HINT_RE.test(text) && (text.includes("\n") || text.length >= 24)) {
    return {
      kind: "code",
      label: "代码片段",
      preview,
      suggestedPrompt: `请帮我快速解释这段代码的作用，并指出潜在 bug 或改进点：\n\`\`\`\n${text.slice(0, 3200)}\n\`\`\``,
      charCount,
    };
  }
  const asciiLetters = (text.match(/[A-Za-z]/g) || []).length;
  const cjkChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  if (asciiLetters >= 24 && asciiLetters > cjkChars * 3) {
    return {
      kind: "english",
      label: "英文内容",
      preview,
      suggestedPrompt: `请把下面这段内容翻译成自然流畅的中文，并提炼核心要点：\n${text.slice(0, 3200)}`,
      charCount,
    };
  }
  return {
    kind: "text",
    label: "剪贴板文本",
    preview,
    suggestedPrompt: `请帮我提炼下面这段内容的重点并给出行动建议：\n${text.slice(0, 3200)}`,
    charCount,
  };
}

const APP_RULES: Array<{ category: ActiveAppCategory; re: RegExp }> = [
  { category: "ide", re: /\b(?:code|visual studio code|cursor|windsurf|zed|xcode|webstorm|intellij|pycharm|goland|android studio|sublime|antigravity)\b/i },
  { category: "terminal", re: /\b(?:terminal|iterm|warp|alacritty|kitty|ghostty|hyper|wezterm)\b|终端/i },
  { category: "browser", re: /\b(?:chrome|safari|firefox|arc|edge|brave|opera|dia|comet)\b/i },
  { category: "chat", re: /\b(?:slack|discord|wechat|weixin|feishu|lark|dingtalk|telegram|mail|outlook|messages|qq)\b|微信|飞书|钉钉|邮件|信息/i },
  { category: "docs", re: /\b(?:notion|obsidian|craft|bear|notes|pages|word|excel|keynote|wps|typora|preview)\b|备忘录|预览/i },
  { category: "design", re: /\b(?:figma|sketch|photoshop|illustrator|blender|canva|framer)\b/i },
];

export function isSelfAppName(name: string | null | undefined): boolean {
  if (!name) return true;
  const n = name.trim().toLowerCase();
  if (!n) return true;
  return n === "electron" || n.includes("harness") || n === "agent-harness";
}

export function profileActiveApp(appName: string | null | undefined): ActiveAppProfile {
  const clean = appName && !isSelfAppName(appName) ? appName.trim() : null;
  let category: ActiveAppCategory = "general";
  if (clean) {
    for (const rule of APP_RULES) {
      if (rule.re.test(clean)) {
        category = rule.category;
        break;
      }
    }
  }

  switch (category) {
    case "ide":
      return {
        appName: clean,
        category,
        badge: `写代码 · ${clean}`,
        greeting: `看到你在用 ${clean}，截屏或贴报错给我，马上一起排。`,
        contextChip: { id: "ctx-ide", icon: "🛠️", label: "排查当前报错", prompt: "请结合我刚复制或接下来发你的报错/代码，帮我定位根因并给出最小修改方案。" },
      };
    case "terminal":
      return {
        appName: clean,
        category,
        badge: `终端 · ${clean}`,
        greeting: `正在 ${clean} 跑命令？遇到报错直接点「看我屏幕」或「读剪贴板」。`,
        contextChip: { id: "ctx-term", icon: "⚡", label: "解释命令/报错", prompt: "帮我解释刚才终端里的报错或输出，并给出下一步修复命令。" },
      };
    case "browser":
      return {
        appName: clean,
        category,
        badge: `浏览 · ${clean}`,
        greeting: `在 ${clean} 看资料？截屏给我总结重点，或复制英文一键翻译。`,
        contextChip: { id: "ctx-browser", icon: "📝", label: "总结当前页面", action: "screen" },
      };
    case "chat":
      return {
        appName: clean,
        category,
        badge: `沟通 · ${clean}`,
        greeting: `在 ${clean} 回消息？复制对方的话给我，帮你润色一版高情商回复。`,
        contextChip: { id: "ctx-chat", icon: "✍️", label: "帮我起草回复", prompt: "帮我针对刚收到的消息起草一版简洁、礼貌、有条理的回复。" },
      };
    case "docs":
      return {
        appName: clean,
        category,
        badge: `文档 · ${clean}`,
        greeting: `在 ${clean} 整理文档？我可以帮你提炼大纲、润色或总结重点。`,
        contextChip: { id: "ctx-docs", icon: "✨", label: "润色与提纲", prompt: "请帮我把下面这段文字整理成结构清晰的要点大纲并润色表达。" },
      };
    case "design":
      return {
        appName: clean,
        category,
        badge: `设计 · ${clean}`,
        greeting: `在 ${clean} 做设计？点「看我屏幕」让我帮你做一轮视觉走查。`,
        contextChip: { id: "ctx-design", icon: "🎨", label: "走查当前界面", action: "screen" },
      };
    default:
      return {
        appName: clean,
        category: "general",
        badge: clean ? `桌面 · ${clean}` : "桌面伴侣",
        greeting: "你好，我在 👋 直接说任务、点截屏看桌面，或拖文件给我。",
        contextChip: { id: "ctx-general", icon: "✨", label: "总结今日重点", prompt: "帮我总结一下今天的重点事项与待办。" },
      };
  }
}

export const PET_BUILTIN_SLASH_COMMANDS: PetSlashItem[] = [
  { cmd: "/region", label: "框选截屏", desc: "拖动框选屏幕局部区域发给桌宠", kind: "builtin" },
  { cmd: "/screen", label: "看我全屏", desc: "截取当前完整桌面发给桌宠", kind: "builtin" },
  { cmd: "/clip", label: "读剪贴板", desc: "智能读取剪贴板文字/报错/代码/图片", kind: "builtin" },
  { cmd: "/roam", label: "自由漫游", desc: "开启或关闭桌宠桌面自主巡逻走动", kind: "builtin" },
  { cmd: "/follow", label: "追我鼠标", desc: "让桌宠追着你的鼠标玩 12 秒", kind: "builtin" },
  { cmd: "/focus", label: "番茄专注 25m", desc: "开启或结束 25 分钟专注倒计时", kind: "builtin" },
  { cmd: "/portrait", label: "半身 / 全身", desc: "切换 Live2D 半身特写与全身站姿", kind: "builtin" },
  { cmd: "/speak", label: "语音朗读", desc: "用自然语音朗读上一条回复（带真口型）", kind: "builtin" },
  { cmd: "/fx", label: "放个大招", desc: "触发桌宠炫酷粒子特效", kind: "builtin" },
  { cmd: "/skin", label: "5000+ 形象库", desc: "打开社区形象库一键换装", kind: "builtin" },
  { cmd: "/snooze", label: "演示隐身 10m", desc: "暂时藏起桌宠 10 分钟后自动回来", kind: "builtin" },
  { cmd: "/clear", label: "清空气泡记录", desc: "重置当前桌宠气泡的多轮对话", kind: "builtin" },
];

export function filterPetSlashCommands(
  input: string,
  skills: Array<{ key: string; name?: string; description?: string; enabled?: boolean }> = [],
): PetSlashItem[] {
  const trimmed = String(input || "").trimStart();
  if (!trimmed.startsWith("/")) return [];
  const token = trimmed.slice(1).split(/\s+/)[0].toLowerCase();
  const skillItems: PetSlashItem[] = skills
    .filter((s) => s && s.key && s.enabled !== false)
    .slice(0, 12)
    .map((s) => ({
      cmd: `/${s.key}`,
      label: s.name || s.key,
      desc: (s.description || "调用 Bot 技能").slice(0, 42),
      kind: "skill" as const,
      skillKey: s.key,
    }));
  const all = [...PET_BUILTIN_SLASH_COMMANDS, ...skillItems];
  if (!token) return all.slice(0, 8);
  return all
    .filter((item) =>
      item.cmd.toLowerCase().includes(token)
      || item.label.toLowerCase().includes(token)
      || item.desc.toLowerCase().includes(token),
    )
    .slice(0, 8);
}
