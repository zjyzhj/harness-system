import {
  capLabel,
  type Cap,
  type ConsentCenter,
  type PermissionMode,
} from "./consent-center";
import type { Bot } from "./types";

export type BotPermissionProfileId =
  | "engineering"
  | "architect_lead"
  | "data_quant"
  | "browser_research"
  | "reviewer"
  | "creative_chat";

export interface PermissionEnvContext {
  pluginIds?: string[];
  mcpServers?: Array<{ id: string; name?: string }>;
  sharedSkills?: Array<{
    key: string;
    name?: string;
    description?: string;
    requires?: string[];
  }>;
}

export interface BotPermissionInput {
  id?: string;
  name: string;
  role: string;
  persona?: string;
  systemPrompt?: string;
  section?: string;
  isMaster?: boolean;
  chiefOfStaff?: boolean;
  computer?: Bot["computer"];
  agentCwd?: string;
  agentDirs?: string[];
  untrustedTemplate?: boolean;
  disabledPlugins?: string[];
  disabledMcpServers?: string[];
  disabledSkills?: string[];
}

export interface BotPermissionRecommendation {
  profileId: BotPermissionProfileId;
  label: string;
  summary: string;
  permissionMode: PermissionMode;
  grants: Cap[];
  allowCommands: string[];
  trustedDirs: string[];
  recommendedComputer?: "host" | "off";
  disabledPlugins: string[];
  disabledMcpServers: string[];
  disabledSkills: string[];
  untrustedLocked?: boolean;
}

export interface BotPermissionDiagnosis {
  aligned: boolean;
  severity: "ok" | "under" | "over" | "mixed";
  recommendation: BotPermissionRecommendation;
  issues: string[];
}

const READONLY_REPO_COMMANDS = [
  "git",
  "rg",
  "grep",
  "ls",
  "cat",
  "head",
  "tail",
  "find",
  "wc",
  "jq",
];

const READONLY_DOC_COMMANDS = [
  "ls",
  "cat",
  "head",
  "tail",
  "find",
  "wc",
  "rg",
  "grep",
];

const PROFILE_META: Record<
  BotPermissionProfileId,
  { label: string; summary: string; mode: PermissionMode }
> = {
  engineering: {
    label: "研发与自动化执行",
    summary: "工作区内代码读写、终端、Coding CLI 与本地调试自动放行；高危破坏命令仍强确认",
    mode: "auto",
  },
  architect_lead: {
    label: "主控统筹与架构规划",
    summary: "预授读仓巡检、网页检索、系统观测与通知，专注拆单调度；直接改写代码或执行外部命令先确认",
    mode: "ask",
  },
  data_quant: {
    label: "数据建模与量化分析",
    summary: "支持回测脚本、统计计算、数据库查询与网页抓取顺畅运行，自动隔离无关桌面键鼠操控",
    mode: "auto",
  },
  browser_research: {
    label: "网页代办与情报检索",
    summary: "预授独立浏览器、本地资料只读检索与通知/剪贴板权限；终端写命令与改外部文件仍需确认",
    mode: "ask",
  },
  reviewer: {
    label: "只读审阅与独立核查",
    summary: "免弹窗放行 Git Diff、代码搜索与只读巡检命令；严格拦截改文件、任意脚本与外部副作用",
    mode: "ask",
  },
  creative_chat: {
    label: "内容创作与纯净对话",
    summary: "最小权限沙箱：保留创作、图表与参考检索能力，自动屏蔽高危终端与无关研发/运维工具，省 Token 防越权",
    mode: "ask",
  },
};

const REVIEWER_RE =
  /审阅|审查|审计|质检|证伪|风控|合规|红队|漏洞排查|diff\s*审阅|popper|hume|\breview(?:er)?\b|\baudit(?:or)?\b|\bcritic\b|\bverifier\b/i;

const ENGINEERING_RE =
  /全栈|编程|代码|开发|工程师|程序员|前端|后端|客户端|移动端|\bios\b|\bandroid\b|\bswift\b|\brust\b|\bgolang\b|\bpython\b|\breact\b|\bnode\b|自动化测试|qa\s*验收|测试工程|仿真|算力|数值优化|\bgpu\b|运维|\bdevops\b|\bsre\b|部署|容器|\bdocker\b|\bk8s\b|\bkubernetes\b|\bcoder\b|\bdeveloper\b|\bengineer\b|turing/i;

const DATA_QUANT_RE =
  /量化|回测|因子|策略主理|统计与建模|统计建模|数据分析|数据科学|数据工程|财务分析|金融|精算|计量|\bquant\b|data\s*scien|\bstatistic|kairos|gauss/i;

const ARCHITECT_LEAD_RE =
  /架构|主控|总控|技术负责人|首席指挥|总监|\bceo\b|\bcto\b|tech\s*lead|\barchitect\b|幕僚长|事务总协调|统筹|产品负责人|产品经理|项目经理|hilbert/i;

const BROWSER_RESEARCH_RE =
  /网页代办|浏览器|操作手|情报|信源|检索|调研|深度研究|科研|学术|论文|文献|爬虫|采集|社区|客服|运营|工单|分诊|行政|管家|秘书|日程|档案整理|票据|归档|\bbrowser\b|\bresearch(?:er)?\b|\bsupport\b|\bcommunity\b/i;

const DESKTOP_GUI_RE =
  /桌面操控|电脑操控|看屏幕|点击屏幕|点击按钮|键鼠|\bgui\s*自动化|操控本机应用|computer[\s-]*use/i;

const DEVOPS_HEAVY_PLUGINS = new Set([
  "@harness/git-radar",
  "@harness/sqlite-studio",
  "@harness/http-workbench",
  "@harness/webhook-inspector",
]);

const ENG_ONLY_PLUGINS = new Set([
  "@harness/git-radar",
  "@harness/webhook-inspector",
]);

const DEVOPS_MCP_ID_RE =
  /^(git|github|gitlab|postgres|postgresql|mysql|sqlite|redis|docker|k8s|kubernetes|shell|terminal|bash|xcode|sim-broker|filesystem|puppeteer-local)/i;

const DEVOPS_SKILL_REQ_RE =
  /^(docker|kubectl|helm|terraform|xcodebuild|xcrun|cargo|go|rustc|psql|mysql|redis-cli)$/i;

function collectTrustedDirs(bot: BotPermissionInput): string[] {
  const raw = [
    ...(bot.agentCwd ? [bot.agentCwd] : []),
    ...(Array.isArray(bot.agentDirs) ? bot.agentDirs : []),
  ]
    .map((d) => String(d || "").trim())
    .filter(Boolean);
  return [...new Set(raw)];
}

/**
 * 优先使用「名称 + 岗位角色 + 部门」精确分类，避免主控/协同系统提示词中提及队友名字造成串味；
 * 仅当头衔较泛（如“助手”或纯英文代号）时才回退结合 persona 与 systemPrompt 推断。
 */
export function classifyBotRoleProfile(bot: BotPermissionInput): BotPermissionProfileId {
  const identity = `${bot.name || ""} ${bot.role || ""}`.trim();
  const identityWithSection = `${identity} ${bot.section || ""}`.trim();
  const detail = `${identityWithSection} ${bot.persona || ""} ${bot.systemPrompt || ""}`.trim();

  const matchOn = (text: string): BotPermissionProfileId | null => {
    // 1. 明确只读审阅/证伪/风控（除非明确写“自动化测试工程师 / QA 验收”）
    if (REVIEWER_RE.test(text) && !/自动化测试|qa\s*验收|编写并执行/i.test(text)) {
      return "reviewer";
    }
    // 2. 明确主控（isMaster 优先归为统筹主控，除非角色本身直指一线全栈编码）
    if (bot.isMaster && !/全栈工程师|代码执行|开发工程师|自动化测试|运维工程师/i.test(identity)) {
      return "architect_lead";
    }
    // 3. 明确一线研发 / 自动化测试 / 仿真 / 算力 / 运维
    if (ENGINEERING_RE.test(text)) {
      return "engineering";
    }
    // 4. 量化策略 / 统计建模 / 数据科学
    if (DATA_QUANT_RE.test(text)) {
      return "data_quant";
    }
    // 5. 架构师 / 技术负责人 / 幕僚统筹 / 产品经理
    if (ARCHITECT_LEAD_RE.test(text)) {
      return "architect_lead";
    }
    // 6. 网页代办 / 情报检索 / 科研调研 / 社区客服 / 档案行政
    if (BROWSER_RESEARCH_RE.test(text)) {
      return "browser_research";
    }
    return null;
  };

  const fromIdentity = matchOn(identity);
  if (fromIdentity) return fromIdentity;

  const fromSection = matchOn(identityWithSection);
  if (fromSection) return fromSection;

  const fromDetail = matchOn(detail);
  if (fromDetail) return fromDetail;

  if (bot.chiefOfStaff) return "architect_lead";
  if (bot.computer && bot.computer !== "off") return "engineering";
  if (bot.agentCwd?.trim()) return "engineering";

  return "creative_chat";
}

function computeScopedDisables(
  profileId: BotPermissionProfileId,
  bot: BotPermissionInput,
  env?: PermissionEnvContext,
): {
  disabledPlugins: string[];
  disabledMcpServers: string[];
  disabledSkills: string[];
} {
  const pluginIds = env?.pluginIds ?? [];
  const mcpServers = env?.mcpServers ?? [];
  const sharedSkills = env?.sharedSkills ?? [];

  const needsComputerMcp =
    Boolean(bot.computer && bot.computer !== "off") ||
    DESKTOP_GUI_RE.test(`${bot.role || ""} ${bot.persona || ""} ${bot.systemPrompt || ""}`);

  const disabledPlugins: string[] = [];
  for (const pid of pluginIds) {
    if (profileId === "creative_chat" && DEVOPS_HEAVY_PLUGINS.has(pid)) {
      disabledPlugins.push(pid);
    } else if (profileId === "browser_research" && ENG_ONLY_PLUGINS.has(pid)) {
      disabledPlugins.push(pid);
    } else if (profileId === "reviewer" && pid === "@harness/webhook-inspector") {
      disabledPlugins.push(pid);
    } else if (profileId === "data_quant" && pid === "@harness/webhook-inspector") {
      disabledPlugins.push(pid);
    }
  }

  const disabledMcpServers: string[] = [];
  for (const srv of mcpServers) {
    const id = srv.id;
    if (id === "computer") {
      // 仅当未挂载桌面且非研发/GUI 操控角色时自动屏蔽内置电脑操控 MCP，避免越权点鼠标和浪费上下文
      if (!needsComputerMcp && profileId !== "engineering") {
        disabledMcpServers.push(id);
      }
      continue;
    }
    if (profileId === "creative_chat" && DEVOPS_MCP_ID_RE.test(`${id} ${srv.name || ""}`)) {
      disabledMcpServers.push(id);
    }
  }

  const disabledSkills: string[] = [];
  if (profileId === "creative_chat") {
    for (const sk of sharedSkills) {
      if ((sk.requires ?? []).some((req) => DEVOPS_SKILL_REQ_RE.test(req))) {
        disabledSkills.push(sk.key);
      }
    }
  }

  return {
    disabledPlugins: [...new Set(disabledPlugins)],
    disabledMcpServers: [...new Set(disabledMcpServers)],
    disabledSkills: [...new Set(disabledSkills)],
  };
}

/**
 * 根据智能体的角色、职责与工作目录，自动推导最契合其工作的权限套装。
 */
export function inferBotPermissionProfile(
  bot: BotPermissionInput,
  env?: PermissionEnvContext,
): BotPermissionRecommendation {
  const profileId = classifyBotRoleProfile(bot);
  const meta = PROFILE_META[profileId];

  if (bot.untrustedTemplate) {
    const computerDisabled = (env?.mcpServers ?? []).some((s) => s.id === "computer")
      ? ["computer"]
      : [];
    return {
      profileId,
      label: meta.label,
      summary: "外部导入的未信任模板默认锁定为「每次询问」，确认安全后可一键按岗位配齐权限",
      permissionMode: "ask",
      grants: [],
      allowCommands: [],
      trustedDirs: [],
      recommendedComputer: "off",
      disabledPlugins: [],
      disabledMcpServers: computerDisabled,
      disabledSkills: [],
      untrustedLocked: true,
    };
  }

  const trustedDirs = collectTrustedDirs(bot);
  const detailText = `${bot.name || ""} ${bot.role || ""} ${bot.persona || ""} ${bot.systemPrompt || ""}`;
  const scoped = computeScopedDisables(profileId, bot, env);

  let grants: Cap[] = [];
  let allowCommands: string[] = [];
  let recommendedComputer: "host" | "off" =
    bot.computer === "host" || DESKTOP_GUI_RE.test(detailText) ? "host" : "off";

  switch (profileId) {
    case "engineering": {
      grants = ["browser:open", "system:observe", "notify", "net:local"];
      break;
    }
    case "data_quant": {
      grants = ["browser:open", "system:observe", "notify"];
      break;
    }
    case "architect_lead": {
      grants = ["browser:open", "system:observe", "notify"];
      allowCommands = [...READONLY_REPO_COMMANDS];
      break;
    }
    case "reviewer": {
      grants = ["system:observe", "notify"];
      allowCommands = [...READONLY_REPO_COMMANDS];
      break;
    }
    case "browser_research": {
      grants = ["browser:open", "notify", "clipboard"];
      allowCommands = [...READONLY_DOC_COMMANDS];
      break;
    }
    case "creative_chat": {
      const needsWebRef = /视觉|设计|ui|ux|信息图|主编|选题|内容|文档|编辑|策划/i.test(detailText);
      grants = needsWebRef ? ["browser:open", "notify"] : ["notify"];
      break;
    }
  }

  return {
    profileId,
    label: meta.label,
    summary: meta.summary,
    permissionMode: meta.mode,
    grants,
    allowCommands,
    trustedDirs,
    recommendedComputer,
    ...scoped,
  };
}

export const SMART_PROFILE_NOTE_PREFIX = "smart-profile:";

/**
 * 将推导出的岗位权限套装一键应用到 ConsentCenter，并返回需要同步写回 Bot 实体的字段补丁。
 */
export function applyBotPermissionProfile(opts: {
  bot: BotPermissionInput & { id: string };
  consent: ConsentCenter;
  env?: PermissionEnvContext;
  /** 显式覆盖模式（如剧本显式指定 permissionMode） */
  modeOverride?: PermissionMode;
  /** 换岗重配时清理上一套自动预授但新岗位不再需要的能力与白名单命令 */
  resetAutoGrants?: boolean;
}): {
  recommendation: BotPermissionRecommendation;
  botPatch: Pick<Bot, "disabledPlugins" | "disabledMcpServers" | "disabledSkills" | "computer">;
} {
  const { bot, consent, env, modeOverride, resetAutoGrants } = opts;
  const rec = inferBotPermissionProfile(bot, env);

  if (rec.untrustedLocked && !modeOverride) {
    return {
      recommendation: rec,
      botPatch: {
        ...(rec.disabledMcpServers.length ? { disabledMcpServers: rec.disabledMcpServers } : {}),
      },
    };
  }

  const targetMode = modeOverride ?? rec.permissionMode;
  consent.setPermissionMode(bot.id, targetMode);

  if (resetAutoGrants) {
    for (const existing of consent.list(bot.id)) {
      if (existing.note?.startsWith(SMART_PROFILE_NOTE_PREFIX) && !rec.grants.includes(existing.cap)) {
        consent.revoke(bot.id, existing.cap);
      }
    }
    const targetCmds = new Set(rec.allowCommands);
    for (const rule of consent.listCommandRules(bot.id)) {
      if (rule.botId === bot.id && rule.decision === "allow" && !targetCmds.has(rule.command)) {
        consent.removeCommandRule(bot.id, rule.command);
      }
    }
  }

  for (const cap of rec.grants) {
    if (!consent.has(bot.id, cap)) {
      consent.grant(bot.id, cap, { note: `${SMART_PROFILE_NOTE_PREFIX}${rec.profileId}` });
    }
  }

  for (const cmd of rec.allowCommands) {
    // 绝不覆盖用户已设的禁止（deny）规则
    if (consent.commandRule(bot.id, cmd) === null) {
      consent.setCommandRule(bot.id, cmd, "allow");
    }
  }

  for (const dir of rec.trustedDirs) {
    consent.grantCliAgentPath(bot.id, dir);
    consent.grantTermOpenPath(bot.id, dir);
  }

  const nextComputer: Bot["computer"] =
    bot.computer && bot.computer !== "off"
      ? bot.computer
      : rec.recommendedComputer === "host"
        ? "host"
        : undefined;

  // 若该角色启用了桌面挂载，则确保内置 computer MCP 不被误屏蔽
  const finalDisabledMcps = nextComputer
    ? rec.disabledMcpServers.filter((id) => id !== "computer")
    : rec.disabledMcpServers;

  return {
    recommendation: {
      ...rec,
      permissionMode: targetMode,
      disabledMcpServers: finalDisabledMcps,
    },
    botPatch: {
      disabledPlugins: rec.disabledPlugins,
      disabledMcpServers: finalDisabledMcps,
      disabledSkills: rec.disabledSkills,
      ...(nextComputer ? { computer: nextComputer } : {}),
    },
  };
}

/**
 * 诊断当前 Bot 实际权限与岗位职责是否存在错配（权限不足卡工作 / 权限过宽有隐患）。
 */
export function diagnoseBotPermissionMismatch(opts: {
  bot: BotPermissionInput & { id: string };
  consent: ConsentCenter;
  env?: PermissionEnvContext;
  /** 前端弹窗内正在编辑但尚未保存的权限档预览 */
  currentModeOverride?: PermissionMode;
}): BotPermissionDiagnosis {
  const { bot, consent, env, currentModeOverride } = opts;
  const rec = inferBotPermissionProfile(bot, env);
  if (rec.untrustedLocked) {
    return { aligned: true, severity: "ok", recommendation: rec, issues: [] };
  }

  const currentMode = currentModeOverride ?? consent.botPermissionMode(bot.id);
  const isTrustedMode = currentMode === "auto" || currentMode === "always";

  const underIssues: string[] = [];
  const overIssues: string[] = [];

  // 1. 执行模式错配检查
  if (rec.permissionMode === "auto" && currentMode === "ask") {
    underIssues.push(
      `岗位属于「${rec.label}」，但当前权限仍为默认「每次询问」，执行命令、终端与 Coding CLI 会频繁弹窗打断工作`,
    );
  }

  if (
    (rec.profileId === "reviewer" || rec.profileId === "creative_chat") &&
    currentMode === "always"
  ) {
    overIssues.push(
      `「${rec.label}」不应开启「全自动信任 (Always)」，建议收紧为「每次询问」以防误改代码或执行高危命令`,
    );
  } else if (rec.profileId === "reviewer" && currentMode === "auto") {
    overIssues.push(
      `只读审阅岗建议保持「每次询问」并搭配只读命令白名单，避免审阅时直接改写工程文件`,
    );
  }

  // 2. 专属工程目录信任检查
  const untrustedDirs = rec.trustedDirs.filter((d) => !consent.hasCodingDir(bot.id, d));
  if (untrustedDirs.length > 0 && currentMode !== "always") {
    underIssues.push(
      `已绑定专属代码目录，但尚未授予定向目录免问信任，写文件或派 Coding CLI 仍需二次确认`,
    );
  }

  // 3. 核心能力预授检查（注意：browser:open 在 Auto/Always 下已免问；Always 下全部免问）
  if (currentMode !== "always") {
    const missingCaps = rec.grants.filter((cap) => {
      if (cap === "browser:open" && isTrustedMode) return false;
      return !consent.has(bot.id, cap);
    });
    if (missingCaps.length > 0) {
      underIssues.push(
        `缺少岗位常用能力授权：${missingCaps.map((c) => capLabel(c)).join("、")}`,
      );
    }
  }

  // 4. Ask 模式下只读巡检命令白名单检查（审阅 / 主控 / 调研岗）
  if (!isTrustedMode && rec.allowCommands.length > 0) {
    const missingCmds = rec.allowCommands.filter(
      (cmd) => consent.commandRule(bot.id, cmd) === null,
    );
    if (missingCmds.length >= 3) {
      underIssues.push(
        `未预置只读巡检命令白名单（如 ${missingCmds.slice(0, 4).join(" / ")}），查看代码或检索本地资料会逐条弹窗`,
      );
    }
  }

  // 5. 无关高权限插件 / MCP 暴露检查（仅当传入了环境列表且确实装有这些工具时提示）
  const curDisabledPlugins = new Set(bot.disabledPlugins ?? []);
  const curDisabledMcps = new Set(bot.disabledMcpServers ?? []);
  const leakedMcps = rec.disabledMcpServers.filter((id) => !curDisabledMcps.has(id));
  const leakedPlugins = rec.disabledPlugins.filter((id) => !curDisabledPlugins.has(id));

  if (leakedMcps.includes("computer") && (!bot.computer || bot.computer === "off")) {
    overIssues.push(
      `当前岗位无需操控屏幕键鼠，建议隔离内置「电脑操控 (computer)」MCP，省 Token 且防误点界面`,
    );
  }
  const extraCount =
    leakedPlugins.length + leakedMcps.filter((id) => id !== "computer").length;
  if (extraCount > 0) {
    overIssues.push(
      `挂载了 ${extraCount} 项与「${rec.label}」职责无关的研发/运维插件或 MCP 服务，可一键按岗精简`,
    );
  }

  const issues = [...underIssues, ...overIssues];
  const severity: BotPermissionDiagnosis["severity"] =
    underIssues.length > 0 && overIssues.length > 0
      ? "mixed"
      : underIssues.length > 0
        ? "under"
        : overIssues.length > 0
          ? "over"
          : "ok";

  return {
    aligned: issues.length === 0,
    severity,
    recommendation: rec,
    issues,
  };
}

/**
 * 判断某个存量 Bot 是否仍处于“从未配置过任何权限的出厂空白默认态”。
 * 仅对完全空白的存量 Bot 可安全执行首次智能权限迁移，绝不覆盖用户手动调过的配置。
 */
export function isBotPermissionFactoryBlank(
  bot: BotPermissionInput & { id: string },
  consent: ConsentCenter,
): boolean {
  if (bot.untrustedTemplate) return false;
  if (consent.permissionModes()[bot.id]) return false;
  if (consent.list(bot.id).length > 0) return false;
  if (consent.listCommandRules(bot.id).some((r) => r.botId === bot.id)) return false;
  if (consent.listCliAgentPaths(bot.id).length > 0) return false;
  if (consent.listTermOpenPaths(bot.id).length > 0) return false;
  if ((bot.disabledPlugins?.length ?? 0) > 0) return false;
  if ((bot.disabledMcpServers?.length ?? 0) > 0) return false;
  return true;
}
