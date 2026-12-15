/**
 * OpenHands 风格 0ms 触发式微专家胶囊（Microagents）
 * - 将各行业专业规范、审核红线、避坑清单做成轻量触发胶囊（Markdown + triggers）
 * - 运行时按当前任务文本 / 涉及路径在 < 1ms 内自动匹配并注入当前执行者上下文
 * - 彻底取代「为了 3 条规范起一个常驻聊天 Bot 传话空转 8 分钟」的低效模式
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface MicroagentSpec {
  id: string;
  name: string;
  domain: string;
  triggers: string[];
  rules: string;
  source: "builtin" | "home" | "project";
}

const BUILTIN_MICROAGENTS: MicroagentSpec[] = [
  {
    id: "research-rigor",
    name: "深度调研与事实核查专家",
    domain: "research",
    triggers: ["调研", "研报", "行业分析", "竞品", "市场分析", "投研", "量化", "选品", "benchmark", "research", "report"],
    rules:
      "1) 所有关键数据、份额、价格与结论必须标注真实来源链接或文件路径，严禁编造数据；2) 先广度并行检索再收敛深挖，原始抓取结果超过 6000 字落盘引用；3) 结论先行，必须区分「已验证事实 / 合理推演 / 仍缺口信息」。",
    source: "builtin",
  },
  {
    id: "legal-compliance",
    name: "法务合同与风控合规专家",
    domain: "audit",
    triggers: ["合同", "协议", "法务", "合规", "违约", "免责", "隐私政策", "GDPR", "PIPL", "发票", "财务", "审计", "风控"],
    rules:
      "1) 按「高危阻断 / 中危需改 / 低危建议」三级结构输出条款问题，逐条给出原文位置、风险点与可直接替换的改写建议；2) 涉及对外签署、金额承诺、数据出境或合规豁免必须暂停交由用户人工拍板。",
    source: "builtin",
  },
  {
    id: "commerce-content",
    name: "电商选品与内容增长专家",
    domain: "commerce",
    triggers: ["跨境", "选品", "亚马逊", "独立站", "小红书", "抖音", "公众号", "种草", "转化率", "SKU", "定价", "运营"],
    rules:
      "1) 选品与内容方案必须附量化维度（客单价/毛利/竞争度/痛点词/差异化卖点），禁止空洞形容词；2) 产出可直接发布的结构化物料（标题候选 + 正文 + 标签 + 合规违禁词自查），对外正式发布前必须经人工确认。",
    source: "builtin",
  },
  {
    id: "ios-appstore-privacy",
    name: "iOS 隐私权限与 App Store 审核专家",
    domain: "coding",
    triggers: ["ios", "swift", "swiftui", "xcode", "app store", "appstore", "camera", "microphone", "avfoundation", "相机", "相册", "麦克风", "隐私", "plist", "xcprivacy"],
    rules:
      "1) 仅声明业务真实调用的权限，并在 Info.plist 写明具体业务用途文案（严禁占位符），同时配套 PrivacyInfo.xcprivacy；2) 所有相机/相册/麦克风入口必须完整处理未授权、拒绝、受限（引导跳转系统设置）三态；3) 严禁硬编码密钥、空 AppIcon、纯 mock 伪持久化或未实现占位按钮。",
    source: "builtin",
  },
  {
    id: "coding-vertical-slice",
    name: "高产出工程垂直交付规范",
    domain: "coding",
    triggers: ["项目", "开发", "重构", "搭建", "app", "网站", "接口", "前端", "后端", "全栈", "bug", "修复", "swift", "typescript", "react", "python", "rust"],
    rules:
      "1) 多文件开发/新建工程必须直接由成熟编码引擎（cli.agent / opencode-sdk）单次深度完成垂直可用切片（完整业务流 + 真持久化 + 空态/错误态 + 真实资源 + 测试），严禁拆成 5 轮空骨架碎片派单；2) 禁止只靠嘴说「已完成」，必须跑通真实编译/单测/运行验证后才可提交交付。",
    source: "builtin",
  },
  {
    id: "ui-ux-craft",
    name: "UI/UX 视觉与交互完整度规范",
    domain: "content",
    triggers: ["ui", "ux", "界面", "页面", "设计", "排版", "空态", "暗黑模式", "响应式", "交互", "前端", "swiftui", "html"],
    rules:
      "1) 任何页面必须一次做齐「有数据态 / 空态（含主操作按钮）/ 加载态 / 异常态」四态；2) 顶栏与列表文字严格防截断溢出，按钮具备清晰视觉反馈与稳定可测标识；3) 小文案微调直接按产品语境一次定稿落地，禁止为了几句按钮文案单独拆单空转。",
    source: "builtin",
  },
];

function parseMicroagentMarkdown(raw: string, fallbackId: string, source: "home" | "project"): MicroagentSpec | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let name = fallbackId;
  let domain = "general";
  let triggers: string[] = [];
  let body = trimmed;

  const fm = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fm) {
    const header = fm[1]!;
    body = fm[2]!.trim();
    const nameMatch = header.match(/^name:\s*(.+)$/m);
    if (nameMatch) name = nameMatch[1]!.trim().replace(/^["']|["']$/g, "");
    const domMatch = header.match(/^domain:\s*(.+)$/m);
    if (domMatch) domain = domMatch[1]!.trim().replace(/^["']|["']$/g, "");
    const trigLine = header.match(/^triggers:\s*\[([^\]]*)\]/m);
    if (trigLine) {
      triggers = trigLine[1]!
        .split(/[,，]/)
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      const trigList = header.match(/^triggers:\s*\r?\n((?:\s*-\s*.+\r?\n?)+)/m);
      if (trigList) {
        triggers = trigList[1]!
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*-\s*/, "").trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
      }
    }
  }
  if (!body || triggers.length === 0) return null;
  return { id: fallbackId, name, domain, triggers, rules: body.slice(0, 1200), source };
}

function loadDirMicroagents(dir: string, source: "home" | "project"): MicroagentSpec[] {
  if (!existsSync(dir)) return [];
  const out: MicroagentSpec[] = [];
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".md")) continue;
      const id = f.replace(/\.md$/i, "");
      const parsed = parseMicroagentMarkdown(readFileSync(join(dir, f), "utf8"), id, source);
      if (parsed) out.push(parsed);
    }
  } catch { /* ignore */ }
  return out;
}

export function listAllMicroagents(opts?: { harnessHome?: string; projectDir?: string }): MicroagentSpec[] {
  const byId = new Map<string, MicroagentSpec>();
  for (const m of BUILTIN_MICROAGENTS) byId.set(m.id, m);
  if (opts?.harnessHome) {
    for (const m of loadDirMicroagents(join(opts.harnessHome, "microagents"), "home")) byId.set(m.id, m);
  }
  if (opts?.projectDir) {
    for (const m of loadDirMicroagents(join(opts.projectDir, ".harness", "microagents"), "project")) byId.set(m.id, m);
  }
  return [...byId.values()];
}

export function saveMicroagent(
  harnessHome: string,
  spec: { id: string; name: string; domain?: string; triggers: string[]; rules: string },
): string {
  const dir = join(harnessHome, "microagents");
  mkdirSync(dir, { recursive: true });
  const safe = spec.id.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 48) || `ma-${Date.now().toString(36)}`;
  const triggersYaml = spec.triggers.map((t) => `"${t.replace(/"/g, "")}"`).join(", ");
  const content = `---\nname: ${spec.name}\ndomain: ${spec.domain || "general"}\ntriggers: [${triggersYaml}]\n---\n${spec.rules.trim()}\n`;
  const filePath = join(dir, `${safe}.md`);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

/** 0ms 关键词匹配：仅注入命中当前任务的微专家规范（严控总字数，绝不膨胀提示词） */
export function matchMicroagents(input: {
  text: string;
  harnessHome?: string;
  projectDir?: string;
  maxCount?: number;
  maxChars?: number;
}): { matched: MicroagentSpec[]; promptBlock: string } {
  const hay = input.text.toLowerCase();
  if (!hay.trim()) return { matched: [], promptBlock: "" };
  const all = listAllMicroagents({ harnessHome: input.harnessHome, projectDir: input.projectDir });
  const scored = all
    .map((m) => {
      let score = 0;
      for (const trig of m.triggers) {
        const t = trig.toLowerCase().trim();
        if (t && hay.includes(t)) score += t.length >= 4 ? 2 : 1;
      }
      if (m.source === "project" && score > 0) score += 2;
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, input.maxCount ?? 3);

  if (!scored.length) return { matched: [], promptBlock: "" };
  const maxChars = input.maxChars ?? 1600;
  const lines: string[] = [];
  let used = 0;
  const matched: MicroagentSpec[] = [];
  for (const { m } of scored) {
    const line = `- 【${m.name}】${m.rules}`;
    if (used + line.length > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length;
    matched.push(m);
  }
  const promptBlock = lines.length
    ? `【触发式领域微专家规范（0ms 自动按需注入，直接遵循无需再额外派专员空转）】\n${lines.join("\n")}`
    : "";
  return { matched, promptBlock };
}
