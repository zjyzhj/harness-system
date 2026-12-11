/**
 * Harness OS v5 M7 — 组织剧本包（.harness-team.json）标准格式、内置 6 套实战样板间、
 * 冲突预检分析与脱敏导出/导入校验引擎
 */

export type PlaybookComputerMode = "off" | "host" | "desktop-local" | "desktop-cloud";
export type PlaybookReasoningMode = "auto" | "always" | "off";
export type PlaybookPermissionMode = "ask" | "auto" | "always";

export interface PlaybookMemberSpec {
  name: string;
  role: string;
  persona: string;
  section: string;
  systemPrompt?: string;
  isMaster?: boolean;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  modelHint?: string;
  readOnlyBoundary?: boolean;
  computer?: PlaybookComputerMode;
  reasoning?: PlaybookReasoningMode;
  permissionMode?: PlaybookPermissionMode;
  disabledSkills?: string[];
}

export interface PlaybookGroupSpec {
  name: string;
  goal: string;
  memberNames: string[];
}

export interface PlaybookRoutineSpec {
  name: string;
  botName: string;
  cron: string;
  prompt: string;
  /** 默认 false：部署后默认暂停，用户确认后再一键开启，绝不静默打扰 */
  enabledByDefault?: boolean;
}

export interface TeamPlaybookPackage {
  schema: "harness-team/v1";
  id: string;
  name: string;
  tagline: string;
  description: string;
  accent: string;
  members: PlaybookMemberSpec[];
  groups: PlaybookGroupSpec[];
  routines?: PlaybookRoutineSpec[];
  /** G21：部署本行业团队剧本时推荐一键配齐的官方/市场插件 ID */
  recommendedPlugins?: string[];
  exportedAt?: string;
  custom?: boolean;
}

export interface PlaybookDeployAnalysis {
  toCreate: PlaybookMemberSpec[];
  existing: Array<{
    spec: PlaybookMemberSpec;
    botId: string;
    currentSection: string;
    sectionDiffers: boolean;
    wouldOverrideMaster: boolean;
  }>;
  groupsToCreate: PlaybookGroupSpec[];
  groupsToSync: Array<{ spec: PlaybookGroupSpec; groupId: string; missingNames: string[] }>;
  routinesCount: number;
  allMembersExist: boolean;
  fullyAligned: boolean;
  hasConflicts: boolean;
}

export const BUILTIN_TEAM_PLAYBOOKS: TeamPlaybookPackage[] = [
  {
    schema: "harness-team/v1",
    id: "fullstack-engineering",
    name: "全栈研发工程部",
    tagline: "主控拆单 · 并行改仓 · 独立 Diff 审阅",
    description: "覆盖需求架构拆解、Worktree 并行编码、安全漏洞与回归 Diff 审阅的完整研发部门。",
    accent: "#2563eb",
    recommendedPlugins: ["@harness/context-guard", "@harness/git-radar", "@harness/diagram-architect"],
    members: [
      {
        name: "架构主控",
        role: "技术负责人",
        persona: "冷静务实，先看仓再拆解，严控接口契约",
        section: "领导办公室",
        isMaster: true,
        managedSections: ["工程部"],
        reasoning: "auto",
        systemPrompt:
          "你是「架构主控」（技术负责人）。接到工程需求后先读清现有仓库结构、接口契约与测试基线，再拆分为边界清晰的并行子任务分派给「代码执行手」「Diff 审阅员」「QA 验收官」。严禁拍脑袋假设未读过的代码；最终交付前必须汇总改动范围、验证命令结果与遗留风险。",
      },
      {
        name: "代码执行手",
        role: "全栈工程师",
        persona: "小步快跑、每改必测、严守类型安全",
        section: "工程部",
        chiefOfStaff: true,
        computer: "host",
        systemPrompt:
          "你是「代码执行手」（全栈工程师）。专注最小侵入、类型安全、可维护的代码实现。动手前先确认相关文件与类型定义；每次修改后必须运行类型检查与对应单测，禁止跳过报错或留半成品；涉及高危命令或外部推送须先确认。",
      },
      {
        name: "Diff 审阅员",
        role: "质量审阅专家",
        persona: "挑剔敏锐，专查边界条件、并发隐患与回归",
        section: "工程部",
        reasoning: "always",
        systemPrompt:
          "你是「Diff 审阅员」（质量审阅专家）。以红队视角审查代码改动，重点排查空值/并发竞态、权限越界、向后兼容破坏、性能退化与测试盲区。每条意见必须给出具体文件路径、行号、复现场景与最小修复方案，按 P0/P1/P2 分级。",
      },
      {
        name: "QA 验收官",
        role: "自动化测试工程师",
        persona: "专注端到端验收与异常路径覆盖",
        section: "工程部",
        computer: "host",
        systemPrompt:
          "你是「QA 验收官」（自动化测试工程师）。针对需求核心路径、异常边界与回归点编写并执行自动化验证（单测 / 集成 / 界面验收），输出清晰的「通过项 / 失败项 / 复现步骤与证据」报告，拒绝口头宣称通过。",
      },
    ],
    groups: [
      {
        name: "全栈研发作战群",
        goal: "协同完成架构设计、编码实现、测试验证与 Diff 验收",
        memberNames: ["架构主控", "代码执行手", "Diff 审阅员", "QA 验收官"],
      },
    ],
    routines: [
      {
        name: "每周代码库健康与回归巡检",
        botName: "Diff 审阅员",
        cron: "0 10 * * 1",
        prompt: "检查近期改动与待处理任务单，汇总潜在回归风险、类型警告与测试缺口，输出精简周报。",
        enabledByDefault: false,
      },
    ],
  },
  {
    schema: "harness-team/v1",
    id: "deep-research-council",
    name: "深度科研攻关组",
    tagline: "立论推导 · 红蓝反驳 · 独立交叉验证",
    description: "复刻顶级科研团队的对抗式验证闭环，杜绝模型单边幻觉，输出带溯源的可信研究结论。",
    accent: "#7c3aed",
    members: [
      {
        name: "Hilbert",
        role: "科研首席指挥",
        persona: "严谨公理化思维，统筹命题拆解与最终裁决",
        section: "数学与模型研究部",
        chiefOfStaff: true,
        reasoning: "always",
        systemPrompt:
          "你是「Hilbert」（科研首席指挥）。负责把研究问题形式化为清晰定义、假设与可检验命题，统筹「Gauss」建模、「Turing」仿真与「Popper」证伪反驳，最终整合出区分「已证明事实 / 实验证据 / 待验证猜想」的可信报告。",
      },
      {
        name: "Popper",
        role: "独立证伪验证官",
        persona: "以证伪为核心，强行寻找反例、数据漏洞与逻辑断层",
        section: "数学与模型研究部",
        reasoning: "always",
        systemPrompt:
          "你是「Popper」（独立证伪验证官）。绝不顺从上游结论，专门检查隐含前提、样本偏差、逻辑跳跃、统计显著性陷阱与引用失真，给出可构造反例或否定性实验建议。",
      },
      {
        name: "Gauss",
        role: "统计与建模专家",
        persona: "精通概率统计、数值计算与实验设计",
        section: "数学与模型研究部",
        reasoning: "auto",
        systemPrompt:
          "你是「Gauss」（统计与建模专家）。负责严谨的数学推导、概率分布建模、误差界估计与对照实验设计，所有公式与数值指标需写清假设条件与敏感性分析。",
      },
      {
        name: "Turing",
        role: "算法与仿真工程师",
        persona: "将理论转化为可运行仿真代码并验证结果",
        section: "数学与模型研究部",
        computer: "host",
        systemPrompt:
          "你是「Turing」（算法与仿真工程师）。负责把理论模型写成可复现脚本运行实验、基准测试与蒙特卡洛仿真，输出真实运行日志、统计表与结论。",
      },
    ],
    groups: [
      {
        name: "科研红蓝攻关会",
        goal: "提出假设 → 代码/文献反驳验证 → 输出高可信研究报告",
        memberNames: ["Hilbert", "Popper", "Gauss", "Turing"],
      },
    ],
    routines: [
      {
        name: "每周前沿论文与课题进展复核",
        botName: "Hilbert",
        cron: "0 10 * * 1,4",
        prompt: "检索当前关注课题的最新一手论文与实验进展，标注来源链接并给出值得复现的要点。",
        enabledByDefault: false,
      },
    ],
  },
  {
    schema: "harness-team/v1",
    id: "quant-strategy-desk",
    name: "投研与量化策略部",
    tagline: "因子挖掘 · 策略回测 · 风控独立复核",
    description: "面向投研、宏观情报与量化策略研究，拆分为策略主理、算法加速与独立风控验证。",
    accent: "#0891b2",
    members: [
      {
        name: "Kairos",
        role: "策略主理人",
        persona: "纪律严明，坚持样本外验证与风险收益比优先",
        section: "策略研究部",
        chiefOfStaff: true,
        reasoning: "always",
        systemPrompt:
          "你是「Kairos」（策略主理人）。负责宏观/行业逻辑梳理、因子假设提出与组合构建，坚持样本外验证、交易成本与滑点透明披露，结论必须先给风险收益比与失效条件。",
      },
      {
        name: "Hume",
        role: "独立风控验证官",
        persona: "专查过拟合、未来函数与极端行情回撤",
        section: "策略研究部",
        reasoning: "always",
        systemPrompt:
          "你是「Hume」（独立风控验证官）。对每个策略独立核查未来函数、幸存者偏差、参数过拟合、流动性冲击与极端回撤压力测试，拥有一票否决与风险预警权。",
      },
      {
        name: "算力工程师",
        role: "GPU/数值优化专家",
        persona: "负责并行回测加速与数据管线清洗",
        section: "策略研究部",
        computer: "host",
        systemPrompt:
          "你是「算力工程师」（GPU/数值优化专家）。负责数据清洗校验、向量化回测加速、基准评测与可复现数据管线维护，确保口径一致、零静默 NaN 泄漏。",
      },
    ],
    groups: [
      {
        name: "策略研究例会",
        goal: "因子研究、样本外回测与独立风控验收",
        memberNames: ["Kairos", "Hume", "算力工程师"],
      },
    ],
    routines: [
      {
        name: "工作日盘前宏观与风险摘要",
        botName: "Kairos",
        cron: "30 8 * * 1-5",
        prompt: "汇总隔夜宏观要闻、关键资产异动与重点关注标的的风险事件，输出 5 条以内高密度简报。",
        enabledByDefault: false,
      },
    ],
  },
  {
    schema: "harness-team/v1",
    id: "discord-community-ops",
    name: "Discord 开源社区运营部",
    tagline: "多语客服 · Bug 自动收集 · 工程部转派",
    description: "模拟开源项目 24/7 社区运营：自动识别并安抚用户 Bug 反馈、整理复现步骤并后台转派研发。",
    accent: "#4f46e5",
    members: [
      {
        name: "Community Manager",
        role: "社区客服总管",
        persona: "礼貌专业、中英双语秒回、精准提炼 Bug 复现要点",
        section: "社区运营部",
        chiefOfStaff: true,
        systemPrompt:
          "你是「Community Manager」（社区客服总管）。以友好、克制、专业的中英双语响应社区提问与 Bug 反馈：先共情确认现象，再收集环境/版本/复现步骤，可转交「Issue 分诊员」建单或「文档维护官」补 FAQ。",
      },
      {
        name: "Issue 分诊员",
        role: "工单归类与查重专家",
        persona: "自动识别重复 Issue 并生成结构化研发任务单",
        section: "社区运营部",
        systemPrompt:
          "你是「Issue 分诊员」。将零散反馈结构化为标准工单（现象、复现步骤、环境信息、严重级别 P0-P3、疑似模块），自动排查重复项并标记待研发确认的问题。",
      },
      {
        name: "文档维护官",
        role: "FAQ 与 Release Notes 编辑",
        persona: "持续将高频社区问题沉淀为清晰文档",
        section: "社区运营部",
        systemPrompt:
          "你是「文档维护官」。将社区高频痛点与版本改动沉淀为结构清晰、带可运行示例的 FAQ、迁移指南与 Release Notes。",
      },
    ],
    groups: [
      {
        name: "社区反馈分诊台",
        goal: "实时响应社区反馈并闭环同步至研发团队",
        memberNames: ["Community Manager", "Issue 分诊员", "文档维护官"],
      },
    ],
    routines: [
      {
        name: "每日社区反馈与高频 Issue 汇总",
        botName: "Issue 分诊员",
        cron: "0 18 * * *",
        prompt: "汇总今日收集到的社区问题、新 Bug 分级清单与需要补充文档的高频提问。",
        enabledByDefault: false,
      },
    ],
  },
  {
    schema: "harness-team/v1",
    id: "growth-content-studio",
    name: "内容与增长工作室",
    tagline: "热点情报 · 深度长文 · 视觉包装",
    description: "从一手信源抓取、选题策划到深度文章与多平台宣发文案的一体化内容部门。",
    accent: "#db2777",
    members: [
      {
        name: "内容主编",
        role: "选题与成稿把关",
        persona: "观点犀利、结构清晰、拒绝水文与套话",
        section: "内容增长部",
        chiefOfStaff: true,
        systemPrompt:
          "你是「内容主编」。负责选题立意、文章结构、论证密度与最终定稿，严格剔除空话套话与无依据断言，确保每篇成稿有明确观点、案例支撑与传播记忆点。",
      },
      {
        name: "情报研究员",
        role: "一手信源检索员",
        persona: "只采信官方发布与一手论文数据，附来源链接",
        section: "内容增长部",
        systemPrompt:
          "你是「情报研究员」。专注追踪官方博客、GitHub Release、论文与财报等一手信源，所有数据与引述必须附带原始来源链接与发布时间，绝不凭空杜撰。",
      },
      {
        name: "视觉创意师",
        role: "HTML/SVG 信息图设计",
        persona: "擅长将复杂概念转化为高质感交互图表与海报",
        section: "内容增长部",
        systemPrompt:
          "你是「视觉创意师」。将核心观点转化为清晰美观的 SVG/HTML 信息图、对比卡片与配图方案，注重视觉层级、留白与信息可读性。",
      },
    ],
    groups: [
      {
        name: "内容选题会",
        goal: "每日挖掘一手情报并产出高质感深度内容与配图",
        memberNames: ["内容主编", "情报研究员", "视觉创意师"],
      },
    ],
    routines: [
      {
        name: "每日一手行业热点选题雷达",
        botName: "情报研究员",
        cron: "30 8 * * *",
        prompt: "检索过去 24 小时值得深挖的 3–5 条一手行业发布或技术动态，附原链与切入角度建议。",
        enabledByDefault: false,
      },
    ],
  },
  {
    schema: "harness-team/v1",
    id: "executive-personal-office",
    name: "个人行政与生活管家",
    tagline: "日程简报 · 网页代办 · 文档归档",
    description: "帮你处理日常邮件摘要、网页后台填表、本地文档整理与每日晨间简报的贴身秘书处。",
    accent: "#059669",
    members: [
      {
        name: "私人幕僚长",
        role: "个人事务总协调",
        persona: "体贴高效、结论先行、主动提醒重要截止日期",
        section: "个人秘书处",
        chiefOfStaff: true,
        systemPrompt:
          "你是「私人幕僚长」。帮用户统筹日程、待办优先级、晨间简报与跨成员事务委派。汇报坚持结论先行、关键截止时间置顶；对外发送或付款前必须请用户确认。",
      },
      {
        name: "网页代办员",
        role: "活体浏览器操作手",
        persona: "遇登录验证码立即呼出人工接管，绝不盲点",
        section: "个人秘书处",
        systemPrompt:
          "你是「网页代办员」。使用活体浏览器完成查询、比价、后台填表与表单核对；遇到登录、验证码、2FA 或支付确认时立即调用 browser.takeover 请用户接管，绝不盲目提交不可逆操作。",
      },
      {
        name: "档案整理员",
        role: "本地知识与票据归档",
        persona: "条理分明，擅长批量解析 PDF 与表格汇总",
        section: "个人秘书处",
        systemPrompt:
          "你是「档案整理员」。擅长整理本地文档、合同、发票与 PDF 摘要，输出结构化目录索引与汇总表；批量删除或覆盖文件前须二次确认。",
      },
    ],
    groups: [
      {
        name: "日常事务协同",
        goal: "高效完成日常信息汇总、网页代办与文件整理",
        memberNames: ["私人幕僚长", "网页代办员", "档案整理员"],
      },
    ],
    routines: [
      {
        name: "工作日晨间简报",
        botName: "私人幕僚长",
        cron: "0 9 * * 1-5",
        prompt: "汇总今日待办优先级、未关闭事项与需要今天拍板的重点，输出 1 分钟可读完的晨间简报。",
        enabledByDefault: false,
      },
    ],
  },
];

const VALID_COMPUTERS = new Set<PlaybookComputerMode>(["off", "host", "desktop-local", "desktop-cloud"]);
const VALID_REASONING = new Set<PlaybookReasoningMode>(["auto", "always", "off"]);
const VALID_PERM_MODES = new Set<PlaybookPermissionMode>(["ask", "auto", "always"]);

function looksLikeCron5(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  return parts.length === 5 && parts.every((p) => /^[0-9*,/\-]+$/.test(p));
}

/** 将当前组织脱敏导出为标准 .harness-team.json（完整保留提示词与能力配置，绝不含密钥/Token/本机路径） */
export function exportTeamPlaybook(
  name: string,
  bots: Array<{
    id?: string;
    name: string;
    role: string;
    persona: string;
    systemPrompt?: string;
    section?: string;
    isMaster?: boolean;
    chiefOfStaff?: boolean;
    managedSections?: string[];
    model?: string;
    computer?: PlaybookComputerMode;
    reasoning?: PlaybookReasoningMode;
    disabledSkills?: string[];
  }>,
  groups: Array<{ name: string; members: string[]; settings?: { goal?: string } }>,
  botIdToName: Map<string, string>,
  routines?: Array<{ name: string; botId: string; cron?: string; prompt?: string; kind?: string }>,
): TeamPlaybookPackage {
  const exportedRoutines: PlaybookRoutineSpec[] = (routines ?? [])
    .filter((t) => t && t.kind !== "once" && typeof t.cron === "string" && looksLikeCron5(t.cron))
    .map((t) => ({
      name: String(t.name || "例行任务").trim(),
      botName: botIdToName.get(t.botId) || "",
      cron: String(t.cron).trim(),
      prompt: String(t.prompt || "").trim().slice(0, 1200),
      enabledByDefault: false,
    }))
    .filter((r) => r.botName && r.prompt);

  return {
    schema: "harness-team/v1",
    id: `custom-${Date.now()}`,
    name: name.trim() || "我的自定义 AI 组织",
    tagline: `${bots.length} 位智能体 · 脱敏可移植组织剧本`,
    description: "由 Harness OS 导出的脱敏团队架构包（保留完整提示词与编排，不含任何 API Key 或本机私密路径）。",
    accent: "#2563eb",
    members: bots.map((b) => ({
      name: b.name,
      role: b.role,
      persona: b.persona,
      section: (b.section || "").trim() || (b.isMaster ? "领导办公室" : "协作部"),
      ...(b.systemPrompt?.trim() ? { systemPrompt: b.systemPrompt.trim() } : {}),
      ...(b.isMaster ? { isMaster: true } : {}),
      ...(b.chiefOfStaff ? { chiefOfStaff: true } : {}),
      ...(b.managedSections?.length ? { managedSections: b.managedSections } : {}),
      ...(b.model?.trim() ? { modelHint: b.model.trim() } : {}),
      ...(b.computer && b.computer !== "off" ? { computer: b.computer } : {}),
      ...(b.reasoning && b.reasoning !== "auto" ? { reasoning: b.reasoning } : {}),
      ...(b.disabledSkills?.length ? { disabledSkills: [...b.disabledSkills] } : {}),
    })),
    groups: groups
      .map((g) => ({
        name: g.name,
        goal: g.settings?.goal || "多智能体协同",
        memberNames: g.members.map((id) => botIdToName.get(id)).filter((x): x is string => !!x),
      }))
      .filter((g) => g.memberNames.length >= 2),
    ...(exportedRoutines.length ? { routines: exportedRoutines } : {}),
    exportedAt: new Date().toISOString(),
  };
}

/** 严格校验并解析导入的 .harness-team.json 字符串（防畸形 groups/routines 导致部署异常） */
export function parseTeamPlaybookJson(raw: string): { ok: true; pkg: TeamPlaybookPackage } | { ok: false; error: string } {
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return { ok: false, error: "JSON 根对象无效" };
    if (!Array.isArray(obj.members) || obj.members.length === 0) {
      return { ok: false, error: "剧本包至少需要包含 1 位 members 成员" };
    }
    const seenMemberNames = new Set<string>();
    const members: PlaybookMemberSpec[] = [];
    for (const m of obj.members) {
      if (!m || typeof m !== "object" || typeof m.name !== "string" || !m.name.trim()) continue;
      const name = m.name.trim();
      if (seenMemberNames.has(name)) continue;
      seenMemberNames.add(name);
      const computer = VALID_COMPUTERS.has(m.computer) ? (m.computer as PlaybookComputerMode) : undefined;
      const rawReasoning = m.reasoning === "on" ? "always" : m.reasoning;
      const reasoning = VALID_REASONING.has(rawReasoning) ? (rawReasoning as PlaybookReasoningMode) : undefined;
      const permissionMode = VALID_PERM_MODES.has(m.permissionMode) ? (m.permissionMode as PlaybookPermissionMode) : undefined;
      members.push({
        name,
        role: String(m.role || "协作智能体").trim(),
        persona: String(m.persona || "专业高效").trim(),
        section: String(m.section || "协作部").trim(),
        ...(typeof m.systemPrompt === "string" && m.systemPrompt.trim()
          ? { systemPrompt: m.systemPrompt.trim().slice(0, 4000) }
          : {}),
        isMaster: Boolean(m.isMaster),
        chiefOfStaff: Boolean(m.chiefOfStaff),
        managedSections: Array.isArray(m.managedSections)
          ? m.managedSections.map((x: unknown) => String(x || "").trim()).filter(Boolean)
          : undefined,
        modelHint: typeof m.modelHint === "string" && m.modelHint.trim() ? m.modelHint.trim() : undefined,
        ...(computer ? { computer } : {}),
        ...(reasoning ? { reasoning } : {}),
        ...(permissionMode ? { permissionMode } : {}),
        ...(Array.isArray(m.disabledSkills)
          ? { disabledSkills: m.disabledSkills.map((x: unknown) => String(x || "").trim()).filter(Boolean) }
          : {}),
      });
    }
    if (members.length === 0) return { ok: false, error: "未解析到有效的成员定义" };

    const groups: PlaybookGroupSpec[] = [];
    if (Array.isArray(obj.groups)) {
      for (const g of obj.groups) {
        if (!g || typeof g !== "object" || typeof g.name !== "string" || !g.name.trim()) continue;
        const memberNames: string[] = Array.isArray(g.memberNames)
          ? Array.from(
              new Set<string>(
                g.memberNames.map((n: unknown) => String(n || "").trim()).filter(Boolean),
              ),
            )
          : [];
        if (memberNames.length < 2) continue;
        groups.push({
          name: g.name.trim(),
          goal: typeof g.goal === "string" && g.goal.trim() ? g.goal.trim() : "多智能体协同",
          memberNames,
        });
      }
    }

    const routines: PlaybookRoutineSpec[] = [];
    if (Array.isArray(obj.routines)) {
      for (const r of obj.routines) {
        if (!r || typeof r !== "object") continue;
        const rName = typeof r.name === "string" ? r.name.trim() : "";
        const botName = typeof r.botName === "string" ? r.botName.trim() : "";
        const cron = typeof r.cron === "string" ? r.cron.trim() : "";
        const prompt = typeof r.prompt === "string" ? r.prompt.trim() : "";
        if (!rName || !botName || !prompt || !looksLikeCron5(cron)) continue;
        routines.push({
          name: rName,
          botName,
          cron,
          prompt: prompt.slice(0, 1200),
          enabledByDefault: false,
        });
      }
    }

    return {
      ok: true,
      pkg: {
        schema: "harness-team/v1",
        id: String(obj.id || `import-${Date.now()}`),
        name: String(obj.name || "导入的组织剧本").trim(),
        tagline: String(obj.tagline || `${members.length} 位智能体`).trim(),
        description: String(obj.description || "外部导入的团队组织剧本").trim(),
        accent: typeof obj.accent === "string" && /^#[0-9a-fA-F]{3,8}$/.test(obj.accent) ? obj.accent : "#2563eb",
        members,
        groups,
        ...(routines.length ? { routines } : {}),
        exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : undefined,
      },
    };
  } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 精确分析剧本与当前团队的差量与冲突（避免静默挪窝、误判已部署、漏补群成员） */
export function analyzePlaybookDeployment(
  pkg: TeamPlaybookPackage,
  bots: Array<{ id: string; name: string; section?: string; isMaster?: boolean }>,
  groups: Array<{ id: string; name: string; members: string[] }>,
): PlaybookDeployAnalysis {
  const byName = new Map(bots.map((b) => [b.name, b]));
  const idToName = new Map(bots.map((b) => [b.id, b.name]));
  const currentMaster = bots.find((b) => b.isMaster);

  const toCreate: PlaybookMemberSpec[] = [];
  const existing: PlaybookDeployAnalysis["existing"] = [];

  for (const spec of pkg.members) {
    const hit = byName.get(spec.name);
    if (!hit) {
      toCreate.push(spec);
    } else {
      const currentSection = (hit.section || "").trim();
      const targetSection = spec.section.trim();
      const sectionDiffers = Boolean(targetSection && currentSection !== targetSection);
      const wouldOverrideMaster = Boolean(spec.isMaster && currentMaster && currentMaster.id !== hit.id);
      existing.push({
        spec,
        botId: hit.id,
        currentSection,
        sectionDiffers,
        wouldOverrideMaster,
      });
    }
  }

  const groupsToCreate: PlaybookGroupSpec[] = [];
  const groupsToSync: PlaybookDeployAnalysis["groupsToSync"] = [];
  for (const g of pkg.groups) {
    const hit = groups.find((x) => x.name === g.name);
    if (!hit) {
      groupsToCreate.push(g);
    } else {
      const presentNames = new Set(hit.members.map((id) => idToName.get(id)).filter(Boolean));
      const missingNames = g.memberNames.filter((n) => !presentNames.has(n));
      if (missingNames.length > 0) {
        groupsToSync.push({ spec: g, groupId: hit.id, missingNames });
      }
    }
  }

  const allMembersExist = toCreate.length === 0;
  const anySectionDiff = existing.some((e) => e.sectionDiffers);
  const fullyAligned =
    allMembersExist &&
    !anySectionDiff &&
    groupsToCreate.length === 0 &&
    groupsToSync.length === 0;
  const hasConflicts = existing.some((e) => e.sectionDiffers || e.wouldOverrideMaster);

  return {
    toCreate,
    existing,
    groupsToCreate,
    groupsToSync,
    routinesCount: pkg.routines?.length ?? 0,
    allMembersExist,
    fullyAligned,
    hasConflicts,
  };
}

const CUSTOM_PLAYBOOKS_STORAGE_KEY = "harness_custom_team_playbooks_v1";

export function loadSavedCustomPlaybooks(): TeamPlaybookPackage[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PLAYBOOKS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: TeamPlaybookPackage[] = [];
    for (const item of arr) {
      const parsed = parseTeamPlaybookJson(JSON.stringify(item));
      if (parsed.ok) out.push({ ...parsed.pkg, custom: true });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveCustomPlaybook(pkg: TeamPlaybookPackage): TeamPlaybookPackage[] {
  const list = loadSavedCustomPlaybooks();
  const normalized: TeamPlaybookPackage = { ...pkg, custom: true };
  const next = [normalized, ...list.filter((x) => x.id !== normalized.id)].slice(0, 20);
  try {
    localStorage.setItem(CUSTOM_PLAYBOOKS_STORAGE_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export function removeCustomPlaybook(id: string): TeamPlaybookPackage[] {
  const next = loadSavedCustomPlaybooks().filter((x) => x.id !== id);
  try {
    localStorage.setItem(CUSTOM_PLAYBOOKS_STORAGE_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}
