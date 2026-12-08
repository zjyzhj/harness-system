/**
 * Harness OS v5 M7 — 组织剧本包（.harness-team.json）标准格式、内置 6 套实战样板间与脱敏导出/导入校验引擎
 */

export interface PlaybookMemberSpec {
  name: string;
  role: string;
  persona: string;
  section: string;
  isMaster?: boolean;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  modelHint?: string;
}

export interface TeamPlaybookPackage {
  schema: "harness-team/v1";
  id: string;
  name: string;
  tagline: string;
  description: string;
  accent: string;
  members: PlaybookMemberSpec[];
  groups: Array<{ name: string; goal: string; memberNames: string[] }>;
  exportedAt?: string;
}

export const BUILTIN_TEAM_PLAYBOOKS: TeamPlaybookPackage[] = [
  {
    schema: "harness-team/v1",
    id: "fullstack-engineering",
    name: "全栈研发工程部",
    tagline: "主控拆单 · 并行改仓 · 独立 Diff 审阅",
    description: "覆盖需求架构拆解、Worktree 并行编码、安全漏洞与回归 Diff 审阅的完整研发部门。",
    accent: "#2563eb",
    members: [
      { name: "架构主控", role: "技术负责人", persona: "冷静务实，先看仓再拆解，严控接口契约", section: "领导办公室", isMaster: true, managedSections: ["工程部"] },
      { name: "代码执行手", role: "全栈工程师", persona: "小步快跑、每改必测、严守类型安全", section: "工程部", chiefOfStaff: true },
      { name: "Diff 审阅员", role: "质量审阅专家", persona: "挑剔敏锐，专查边界条件、并发隐患与回归", section: "工程部" },
      { name: "QA 验收官", role: "自动化测试工程师", persona: "专注端到端验收与异常路径覆盖", section: "工程部" },
    ],
    groups: [{ name: "全栈研发作战群", goal: "协同完成架构设计、编码实现、测试验证与 Diff 验收", memberNames: ["架构主控", "代码执行手", "Diff 审阅员", "QA 验收官"] }],
  },
  {
    schema: "harness-team/v1",
    id: "deep-research-council",
    name: "深度科研攻关组",
    tagline: "立论推导 · 红蓝反驳 · 独立交叉验证",
    description: "复刻顶级科研团队的对抗式验证闭环，杜绝模型单边幻觉，输出带溯源的可信研究结论。",
    accent: "#7c3aed",
    members: [
      { name: "Hilbert", role: "科研首席指挥", persona: "严谨公理化思维，统筹命题拆解与最终裁决", section: "数学与模型研究部", chiefOfStaff: true },
      { name: "Popper", role: "独立证伪验证官", persona: "以证伪为核心，强行寻找反例、数据漏洞与逻辑断层", section: "数学与模型研究部" },
      { name: "Gauss", role: "统计与建模专家", persona: "精通概率统计、数值计算与实验设计", section: "数学与模型研究部" },
      { name: "Turing", role: "算法与仿真工程师", persona: "将理论转化为可运行仿真代码并验证结果", section: "数学与模型研究部" },
    ],
    groups: [{ name: "科研红蓝攻关会", goal: "提出假设 → 代码/文献反驳验证 → 输出高可信研究报告", memberNames: ["Hilbert", "Popper", "Gauss", "Turing"] }],
  },
  {
    schema: "harness-team/v1",
    id: "quant-strategy-desk",
    name: "投研与量化策略部",
    tagline: "因子挖掘 · 策略回测 · 风控独立复核",
    description: "面向投研、宏观情报与量化策略研究，拆分为策略主理、算法加速与独立风控验证。",
    accent: "#0891b2",
    members: [
      { name: "Kairos", role: "策略主理人", persona: "纪律严明，坚持样本外验证与风险收益比优先", section: "策略研究部", chiefOfStaff: true },
      { name: "Hume", role: "独立风控验证官", persona: "专查过拟合、未来函数与极端行情回撤", section: "策略研究部" },
      { name: "算力工程师", role: "GPU/数值优化专家", persona: "负责并行回测加速与数据管线清洗", section: "策略研究部" },
    ],
    groups: [{ name: "策略研究例会", goal: "因子研究、样本外回测与独立风控验收", memberNames: ["Kairos", "Hume", "算力工程师"] }],
  },
  {
    schema: "harness-team/v1",
    id: "discord-community-ops",
    name: "Discord 开源社区运营部",
    tagline: "多语客服 · Bug 自动收集 · 工程部转派",
    description: "模拟开源项目 24/7 社区运营：自动识别并安抚用户 Bug 反馈、整理复现步骤并后台转派研发。",
    accent: "#4f46e5",
    members: [
      { name: "Community Manager", role: "社区客服总管", persona: "礼貌专业、中英双语秒回、精准提炼 Bug 复现要点", section: "社区运营部", chiefOfStaff: true },
      { name: "Issue 分诊员", role: "工单归类与查重专家", persona: "自动识别重复 Issue 并生成结构化研发任务单", section: "社区运营部" },
      { name: "文档维护官", role: "FAQ 与 Release Notes 编辑", persona: "持续将高频社区问题沉淀为清晰文档", section: "社区运营部" },
    ],
    groups: [{ name: "社区反馈分诊台", goal: "实时响应社区反馈并闭环同步至研发团队", memberNames: ["Community Manager", "Issue 分诊员", "文档维护官"] }],
  },
  {
    schema: "harness-team/v1",
    id: "growth-content-studio",
    name: "内容与增长工作室",
    tagline: "热点情报 · 深度长文 · 视觉包装",
    description: "从一手信源抓取、选题策划到深度文章与多平台宣发文案的一体化内容部门。",
    accent: "#db2777",
    members: [
      { name: "内容主编", role: "选题与成稿把关", persona: "观点犀利、结构清晰、拒绝水文与套话", section: "内容增长部", chiefOfStaff: true },
      { name: "情报研究员", role: "一手信源检索员", persona: "只采信官方发布与一手论文数据，附来源链接", section: "内容增长部" },
      { name: "视觉创意师", role: "HTML/SVG 信息图设计", persona: "擅长将复杂概念转化为高质感交互图表与海报", section: "内容增长部" },
    ],
    groups: [{ name: "内容选题会", goal: "每日挖掘一手情报并产出高质感深度内容与配图", memberNames: ["内容主编", "情报研究员", "视觉创意师"] }],
  },
  {
    schema: "harness-team/v1",
    id: "executive-personal-office",
    name: "个人行政与生活管家",
    tagline: "日程简报 · 网页代办 · 文档归档",
    description: "帮你处理日常邮件摘要、网页后台填表、本地文档整理与每日晨间简报的贴身秘书处。",
    accent: "#059669",
    members: [
      { name: "私人幕僚长", role: "个人事务总协调", persona: "体贴高效、结论先行、主动提醒重要截止日期", section: "个人秘书处", chiefOfStaff: true },
      { name: "网页代办员", role: "活体浏览器操作手", persona: "遇登录验证码立即呼出人工接管，绝不盲点", section: "个人秘书处" },
      { name: "档案整理员", role: "本地知识与票据归档", persona: "条理分明，擅长批量解析 PDF 与表格汇总", section: "个人秘书处" },
    ],
    groups: [{ name: "日常事务协同", goal: "高效完成日常信息汇总、网页代办与文件整理", memberNames: ["私人幕僚长", "网页代办员", "档案整理员"] }],
  },
];

/** 将当前组织脱敏导出为标准 .harness-team.json（绝不含密钥/Token/本机路径） */
export function exportTeamPlaybook(
  name: string,
  bots: Array<{
    name: string;
    role: string;
    persona: string;
    section?: string;
    isMaster?: boolean;
    chiefOfStaff?: boolean;
    managedSections?: string[];
    model?: string;
  }>,
  groups: Array<{ name: string; members: string[]; settings?: { goal?: string } }>,
  botIdToName: Map<string, string>,
): TeamPlaybookPackage {
  return {
    schema: "harness-team/v1",
    id: `custom-${Date.now()}`,
    name: name.trim() || "我的自定义 AI 组织",
    tagline: `${bots.length} 位智能体 · 脱敏可移植组织剧本`,
    description: "由 Harness OS 导出的脱敏团队架构包（不含任何 API Key 或本机私密数据）。",
    accent: "#2563eb",
    members: bots.map((b) => ({
      name: b.name,
      role: b.role,
      persona: b.persona,
      section: (b.section || "").trim() || (b.isMaster ? "领导办公室" : "协作部"),
      ...(b.isMaster ? { isMaster: true } : {}),
      ...(b.chiefOfStaff ? { chiefOfStaff: true } : {}),
      ...(b.managedSections?.length ? { managedSections: b.managedSections } : {}),
      ...(b.model ? { modelHint: b.model } : {}),
    })),
    groups: groups
      .map((g) => ({
        name: g.name,
        goal: g.settings?.goal || "多智能体协同",
        memberNames: g.members.map((id) => botIdToName.get(id)).filter((x): x is string => !!x),
      }))
      .filter((g) => g.memberNames.length >= 2),
    exportedAt: new Date().toISOString(),
  };
}

/** 校验并解析导入的 .harness-team.json 字符串 */
export function parseTeamPlaybookJson(raw: string): { ok: true; pkg: TeamPlaybookPackage } | { ok: false; error: string } {
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") return { ok: false, error: "JSON 根对象无效" };
    if (!Array.isArray(obj.members) || obj.members.length === 0) {
      return { ok: false, error: "剧本包至少需要包含 1 位 members 成员" };
    }
    const members: PlaybookMemberSpec[] = obj.members
      .filter((m: any) => m && typeof m.name === "string" && m.name.trim())
      .map((m: any) => ({
        name: String(m.name).trim(),
        role: String(m.role || "协作智能体").trim(),
        persona: String(m.persona || "专业高效").trim(),
        section: String(m.section || "协作部").trim(),
        isMaster: Boolean(m.isMaster),
        chiefOfStaff: Boolean(m.chiefOfStaff),
        managedSections: Array.isArray(m.managedSections) ? m.managedSections.map(String) : undefined,
        modelHint: typeof m.modelHint === "string" ? m.modelHint : undefined,
      }));
    if (members.length === 0) return { ok: false, error: "未解析到有效的成员定义" };
    return {
      ok: true,
      pkg: {
        schema: "harness-team/v1",
        id: String(obj.id || `import-${Date.now()}`),
        name: String(obj.name || "导入的组织剧本"),
        tagline: String(obj.tagline || `${members.length} 位智能体`),
        description: String(obj.description || "外部导入的团队组织剧本"),
        accent: typeof obj.accent === "string" ? obj.accent : "#2563eb",
        members,
        groups: Array.isArray(obj.groups) ? obj.groups : [],
      },
    };
  } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e instanceof Error ? e.message : String(e)}` };
  }
}
