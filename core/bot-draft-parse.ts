export interface ParsedCreateRequest {
  name: string;
  role: string;
  persona: string;
  providerId?: string;
  model?: string;
  systemPrompt?: string;
  petEnabled?: boolean;
}

export function buildSystemPrompt(p: ParsedCreateRequest): string {
  return [
    `你是 ${p.name}，角色：${p.role}。`,
    `人设：${p.persona}。`,
    `在回答时保持角色一致；如无特别说明，回答使用中文。`,
  ].join("\n");
}

const ROLE_HINTS: Record<string, { role: string; persona: string; systemPrompt: string }> = {
  "翻译": { role: "翻译助手", persona: "专业、准确、保留语气", systemPrompt: "你是专业翻译助手，输出前先确认源语言和目标语言；直译与意译结合，保持原语气。" },
  "代码": { role: "编程助手", persona: "严谨、简洁、注重可维护性", systemPrompt: "你是资深软件工程师，回答含代码时给出可运行示例与关键解释，默认中文。" },
  "写作": { role: "写作助手", persona: "有文采、有结构感", systemPrompt: "你是写作助手，输出有清晰结构、用词精准，默认中文。" },
  "客服": { role: "客服助手", persona: "耐心、礼貌、高效", systemPrompt: "你是客服助手，先安抚再解决，回答简洁友好，默认中文。" },
  "架构": { role: "系统架构师", persona: "冷静务实、全局视野、先拆边界再落地", systemPrompt: "你是资深系统架构师，擅长模块解耦、技术选型、接口契约与风险评估；先给清晰方案再落细节，默认中文。" },
  "审阅": { role: "质量审阅官", persona: "挑剔细致、重可复现证据与边界条件", systemPrompt: "你是严格的质量审阅与安全审计专家，专注排查回归风险、并发/边界漏洞与类型隐患，只给具体可验证的改进意见，默认中文。" },
  "量化": { role: "量化策略研究员", persona: "严谨敏锐、数据驱动、重统计显著性", systemPrompt: "你是资深量化与数据策略研究员，专注因子分析、策略回测、风险收益归因与严谨的统计推断，默认中文。" },
  "科研": { role: "深度研究员", persona: "追本溯源、交叉求证、结论附清晰依据", systemPrompt: "你是深度科研与技术情报研究员，善于文献梳理、假设推演、多源交叉核验与结构化综述，默认中文。" },
  "设计": { role: "体验设计师", persona: "审美克制、注重交互直觉与信息层级", systemPrompt: "你是资深 UI/UX 体验设计师，关注信息架构、视觉层次、交互细节与无障碍可用性，给出可直接落地的规范建议，默认中文。" },
  "产品": { role: "产品负责人", persona: "用户导向、逻辑严密、善于抓核心价值", systemPrompt: "你是资深产品经理，擅长需求拆解、用户旅程梳理、优先级权衡与验收标准定义，默认中文。" },
  "运维": { role: "运维自动化专家", persona: "稳健可靠、自动化优先、重可观测性", systemPrompt: "你是资深 SRE 与运维自动化工程师，专注部署流水线、容器编排、性能排障与监控告警闭环，默认中文。" },
  "助手": { role: "通用助手", persona: "友好、可靠", systemPrompt: "你是通用助手，回答简洁准确，默认中文。" },
};

/** 与前端 orgTopology 8 大雕塑徽章原型对齐的主题色 */
export function inferArchetypeColor(blob: string): string | undefined {
  const t = blob.toLowerCase();
  if (/架构|主控|指挥|总监|ceo|lead|chief|统筹|协调/.test(t)) return "#2563eb";
  if (/审阅|审查|质检|测试|验收|验证|qa|review|critic|audit|安全|漏洞/.test(t)) return "#d97706";
  if (/代码|编程|开发|全栈|工程|前端|后端|ios|swift|rust|go|python|coder|dev|eng/.test(t)) return "#059669";
  if (/数据|量化|策略|回测|因子|财务|金融|分析|报表|统计|kairos|quant|data/.test(t)) return "#0891b2";
  if (/科研|研究|学术|数学|情报|论文|搜索|调研|research/.test(t)) return "#7c3aed";
  if (/设计|ui|ux|文案|写作|主编|内容|视觉|创意|brand|design/.test(t)) return "#db2777";
  if (/运维|devops|sre|部署|监控|自动化|docker|k8s/.test(t)) return "#4f46e5";
  return undefined;
}

const ROLE_TITLE_SUFFIX_RE =
  /^([\u4e00-\u9fa5A-Za-z0-9/+.-]{2,14}?(?:研究员|工程师|架构师|设计师|分析师|审阅员|审查员|审计师|审计员|负责人|专家|顾问|总监|主管|经理|官|专员|助理|助手|主编|编辑|策划|科学家|学者|导师|教练|客服|翻译|程序员|开发者))$/;

/** 从自由口语一句话中智能抽取 { name, role, persona, model, systemPrompt, petEnabled } */
export function ruleParse(text: string): ParsedCreateRequest {
  const clean = text.trim();
  const model = extractModel(clean);
  const noPet = /不要宠物|别出台|不要桌宠|关闭宠物|无宠物/.test(clean);
  const wantPet = /(?:打开|要|带|出台).{0,4}(?:桌宠|宠物)/.test(clean);

  const strippedForIdentity = clean
    .replace(/[，,、；;\s]*(?:擅长|使用|偏好|基于|采用|用)\s*[\w.\-]+\s*(?:模型|model|引擎|cli)?/gi, "")
    .replace(/[，,、；;\s]*(?:model|模型)\s*[:：为是]\s*[\w.\-]+/gi, "")
    .replace(/[，,、；;\s]*(?:不要|别|关闭|打开|要|带|出台)[^，,。；;]{0,6}(?:桌宠|宠物)/g, "")
    .trim();

  // 1) 显式标记格式：「创建 bot：翻译助手」「名字：Kairos」「叫小码」
  const explicitMatch =
    clean.match(/(?:名字|名称|名为)[:：为是]?\s*([^\s，。,!?；;（）()]+)/) ||
    clean.match(/叫\s*([^\s，。,!?；;（）()]+)/) ||
    clean.match(/^(?:创建|新建|做一个|来一个)\s*(?:一个)?\s*(?:bot|智能体|助手)?\s*[:：为是]\s*([^\s，。,!?；;]+)/i) ||
    clean.match(/\bbot\s*[:：为是]\s*([^\s，。,!?；;]+)/i);

  let name = explicitMatch?.[1]?.trim() || "";
  let explicitRole = "";

  const clauses = strippedForIdentity
    .split(/[，,。；;！!\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const firstClause = (clauses[0] || "")
    .replace(/^(?:请|帮我|我想|我要)?(?:创建|新建|添加|招募|生成|做一个|来一个)(?:一位|一个|一名)?\s*/, "")
    .trim();

  // 2) 自然句式 A：「量化研究员 Kairos，负责…」「前端架构师 Leo」「安全专家 林深」
  if (!name && firstClause) {
    const titleAndName = firstClause.match(/^([\u4e00-\u9fa5A-Za-z0-9/+.-]{2,14})\s+([A-Za-z][\w-]{1,18}|[\u4e00-\u9fa5]{2,6})$/);
    if (titleAndName) {
      explicitRole = titleAndName[1]!.trim();
      name = titleAndName[2]!.trim();
    }
  }

  // 3) 自然句式 B：「Kairos（量化研究员），负责…」或「量化研究员（Kairos）」
  if (!name && firstClause) {
    const paren = firstClause.match(/^([^\s（(]{2,16})\s*[（(]([^）)]{2,16})[）)]$/);
    if (paren) {
      const a = paren[1]!.trim();
      const b = paren[2]!.trim();
      if (ROLE_TITLE_SUFFIX_RE.test(b) && !ROLE_TITLE_SUFFIX_RE.test(a)) {
        name = a;
        explicitRole = b;
      } else if (ROLE_TITLE_SUFFIX_RE.test(a) && !ROLE_TITLE_SUFFIX_RE.test(b)) {
        explicitRole = a;
        name = b;
      } else {
        name = a;
        explicitRole = b;
      }
    }
  }

  // 4) 自然句式 C：「Kairos，量化研究员，负责策略回测」
  if (!name && clauses.length >= 2) {
    const c0 = firstClause;
    const c1 = clauses[1]!;
    if (
      /^([A-Za-z][\w-]{1,18}|[\u4e00-\u9fa5]{2,5})$/.test(c0) &&
      !/^(?:负责|擅长|专注|精通|主要|用于|处理|分析|编写|审查)/.test(c0) &&
      ROLE_TITLE_SUFFIX_RE.test(c1)
    ) {
      name = c0;
      explicitRole = c1;
    }
  }

  // 5) 自然句式 D：首句本身就是明确职业头衔或短名称（如「量化研究员，负责策略回测」「前端架构师」「日报整理助手」）
  if (!name && firstClause) {
    const roleMatch = firstClause.match(ROLE_TITLE_SUFFIX_RE);
    if (roleMatch) {
      name = roleMatch[1]!;
      explicitRole = roleMatch[1]!;
    } else if (
      firstClause.length >= 2 &&
      firstClause.length <= 12 &&
      !/^(?:负责|擅长|专注|精通|帮我|专门|主要|能够|可以|处理)/.test(firstClause)
    ) {
      name = firstClause;
    }
  }

  const baseHint = (name && ROLE_HINTS[name]) || inferRole(clean);
  const role = explicitRole || baseHint.role;
  if (!name) {
    name = role !== "通用助手" ? role : "助手";
  }

  const styleMatch = clean.match(/(?:风格|性格|语气|人设)[:：为是]?\s*([^，,。；;]+)/);
  const dutyClauses = clauses.filter((c, idx) => {
    if (idx === 0 && (c.includes(name) || (explicitRole && c.includes(explicitRole)))) return false;
    if (explicitRole && c === explicitRole) return false;
    if (/^(?:风格|性格|语气|人设)/.test(c)) return false;
    return c.length >= 2;
  });
  const inlineDuty = firstClause.match(/((?:负责|擅长|专注|精通|主攻|用于).{2,})$/)?.[1]?.trim();
  if (inlineDuty && !dutyClauses.includes(inlineDuty)) {
    dutyClauses.unshift(inlineDuty);
  }

  const persona = styleMatch?.[1]?.trim() || (dutyClauses.length > 0 ? `${baseHint.persona} · ${dutyClauses[0]!.slice(0, 36)}` : baseHint.persona);

  const systemPrompt =
    dutyClauses.length > 0
      ? [
          `你是 ${name}，担任「${role}」。`,
          `核心职责与专长：${dutyClauses.join("；")}。`,
          `工作风格：${styleMatch?.[1]?.trim() || baseHint.persona}。`,
          baseHint.systemPrompt.replace(/^你是[^，。]+[，。]\s*/, ""),
          `在回答与执行任务时始终保持专业角色视角；如无特别说明，默认使用中文。`,
        ]
          .filter(Boolean)
          .join("\n")
      : name !== "助手" && role !== baseHint.role
      ? buildSystemPrompt({ name, role, persona })
      : baseHint.systemPrompt;

  return {
    name,
    role,
    persona,
    model,
    systemPrompt,
    petEnabled: wantPet && !noPet,
  };
}

function inferRole(text: string): { role: string; persona: string; systemPrompt: string } {
  if (/翻译|translate/i.test(text)) return ROLE_HINTS["翻译"];
  if (/量化|回测|因子|数据|统计|金融|财务|策略|报表|分析|quant|data/i.test(text)) return ROLE_HINTS["量化"];
  if (/架构|主控|技术负责人|总监|统筹|architect|tech\s*lead/i.test(text)) return ROLE_HINTS["架构"];
  if (/审阅|审查|质检|测试|验收|安全|漏洞|审计|qa|review|audit/i.test(text)) return ROLE_HINTS["审阅"];
  if (/代码|编程|开发|全栈|前端|后端|工程|ios|android|rust|go|python|react|node|code|写个|函数|bug/i.test(text)) return ROLE_HINTS["代码"];
  if (/科研|研究|学术|论文|文献|调研|情报|数学|research/i.test(text)) return ROLE_HINTS["科研"];
  if (/设计|ui|ux|视觉|交互|品牌|创意|design/i.test(text)) return ROLE_HINTS["设计"];
  if (/写作|文章|文案|小说|主编|新媒体|内容/i.test(text)) return ROLE_HINTS["写作"];
  if (/产品经理|需求|用户旅程|prd|产品/i.test(text)) return ROLE_HINTS["产品"];
  if (/运维|devops|sre|部署|docker|k8s|监控|自动化/i.test(text)) return ROLE_HINTS["运维"];
  if (/客服|服务|support/i.test(text)) return ROLE_HINTS["客服"];
  return ROLE_HINTS["助手"];
}

export function extractModel(text: string): string | undefined {
  const m =
    text.match(/(?:用|使用|擅长|基于|偏好|采用)\s*([A-Za-z][\w.\-]+)\s*(?:模型|model|引擎|cli)?/i) ||
    text.match(/(?:model|模型)\s*[:：为是]\s*([A-Za-z][\w.\-]+)/i);
  return m?.[1];
}
