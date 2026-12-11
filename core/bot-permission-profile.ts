import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, normalize, resolve as pathResolve } from "node:path";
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
  readOnlyBoundary?: boolean;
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
  recommendedReadOnlyBoundary?: boolean;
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

/**
 * 判断某个岗位是否处于「物理只读审阅/合规边界」：
 * - 未显式开启本机/容器可写挂载（computer 为 undefined 或 "off"），且：
 *   1) 岗位角色画像为独立审阅/风控/合规（reviewer，不含需跑测试脚本的 QA 工程岗）；或
 *   2) 显式开启了 computer="off" 且护栏红线声明严禁改写源码/原件。
 * 命中该边界的岗位：
 * - 绝不通过主控 bot.ask 委派链继承上游 Always/Auto 写权限；
 * - 运行时硬拦截 cli.agent、交互终端与外部工程目录写删操作（仅允许在自身私有草稿箱输出审计报告）。
 */
export function isStrictReadOnlyBot(bot: BotPermissionInput): boolean {
  if (bot.readOnlyBoundary === true) return true;
  if (bot.readOnlyBoundary === false) return false;
  if (bot.computer && bot.computer !== "off") return false;
  if (classifyBotRoleProfile(bot) === "reviewer") return true;
  if (
    bot.computer === "off" &&
    typeof bot.systemPrompt === "string" &&
    /【严禁越界红线】[\s\S]{0,400}严禁[^。\n]{0,20}(?:修改|改写|覆写|删除)[^。\n]{0,20}(?:源码|代码|原件|业务文件)/.test(
      bot.systemPrompt,
    )
  ) {
    return true;
  }
  return false;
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
      recommendedReadOnlyBoundary: false,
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

  const recommendedReadOnlyBoundary =
    bot.readOnlyBoundary !== undefined ? bot.readOnlyBoundary : profileId === "reviewer";

  return {
    profileId,
    label: meta.label,
    summary: meta.summary,
    permissionMode: meta.mode,
    grants,
    allowCommands,
    trustedDirs,
    recommendedComputer,
    recommendedReadOnlyBoundary,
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
  botPatch: Pick<Bot, "disabledPlugins" | "disabledMcpServers" | "disabledSkills" | "computer" | "readOnlyBoundary">;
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

  const nextReadOnly =
    bot.readOnlyBoundary !== undefined
      ? bot.readOnlyBoundary
      : rec.recommendedReadOnlyBoundary
        ? true
        : undefined;

  const nextComputer: Bot["computer"] =
    nextReadOnly
      ? undefined
      : bot.computer && bot.computer !== "off"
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
      ...(nextReadOnly !== undefined ? { readOnlyBoundary: nextReadOnly } : {}),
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

const MODE_RANK: Record<PermissionMode, number> = {
  ask: 0,
  auto: 1,
  always: 2,
};

/**
 * 解析当前执行线程下的有效权限档（解决「主控已设全自动信任 Always，委派子成员却仍弹窗」的问题）：
 * 1. 外部未信任模板（untrustedTemplate）永不通过委派或会话继承提权；
 * 2. 若当前会话显式设置了线程级 permissionMode 覆盖，优先采用；
 * 3. 若当前子 Bot 正处于上游主控 / 调用方的 bot.ask 委派链中（支持多跳追溯），
 *    或挂载在另一位宿主 Bot 的 1v1 会话中执行任务，则自动继承上游更高的信任级别（如 Always）。
 */
export function resolveDelegatedThreadMode(opts: {
  botId: string;
  isUntrustedTemplate?: boolean;
  /** 物理只读审阅/风控边界岗位：禁止通过委派链或宿主会话继承 Always/Auto 提权 */
  isReadOnlyBoundary?: boolean;
  sessionPermissionMode?: PermissionMode | null;
  sessionOwnerBotId?: string | null;
  isGroupSession?: boolean;
  /** 群聊主持人/总主控 ID：当群主持人处于 Always 信任档时，群内受信任成员协同可自动继承免弹窗信任 */
  groupModeratorBotId?: string | null;
  delegatedBy?: ReadonlyMap<string, string>;
  getBotMode: (id: string) => PermissionMode;
}): PermissionMode | null {
  if (opts.isUntrustedTemplate || opts.isReadOnlyBoundary) return null;
  if (opts.sessionPermissionMode) return opts.sessionPermissionMode;

  const ownMode = opts.getBotMode(opts.botId);
  let bestMode: PermissionMode = ownMode;

  if (opts.delegatedBy) {
    const seen = new Set<string>([opts.botId]);
    let cur = opts.delegatedBy.get(opts.botId);
    for (let depth = 0; cur && depth < 8 && !seen.has(cur); depth++) {
      seen.add(cur);
      const callerMode = opts.getBotMode(cur);
      if (MODE_RANK[callerMode] > MODE_RANK[bestMode]) {
        bestMode = callerMode;
      }
      cur = opts.delegatedBy.get(cur);
    }
  }

  if (
    opts.isGroupSession &&
    opts.groupModeratorBotId &&
    opts.groupModeratorBotId !== opts.botId
  ) {
    const modMode = opts.getBotMode(opts.groupModeratorBotId);
    if (modMode === "always" && MODE_RANK[modMode] > MODE_RANK[bestMode]) {
      bestMode = modMode;
    }
  }

  if (
    !opts.isGroupSession &&
    opts.sessionOwnerBotId &&
    opts.sessionOwnerBotId !== opts.botId
  ) {
    const hostMode = opts.getBotMode(opts.sessionOwnerBotId);
    if (MODE_RANK[hostMode] > MODE_RANK[bestMode]) {
      bestMode = hostMode;
    }
  }

  return MODE_RANK[bestMode] > MODE_RANK[ownMode] ? bestMode : null;
}

const MULTI_PROJECT_HUB_NAMES = new Set([
  "projects",
  "project",
  "repos",
  "repositories",
  "workspaces",
  "workspace",
  "code",
  "developer",
  "dev",
  "src-repos",
]);

const TOP_REPO_MARKERS = [
  ".git",
  ".xcworkspace",
  "project.yml",
  "pnpm-workspace.yaml",
  "turbo.json",
  "nx.json",
  "Cargo.toml",
  "go.mod",
  "pyproject.toml",
  "package.json",
];

function realpathOrNorm(p: string): string {
  const norm = normalize(pathResolve(p));
  try {
    return existsSync(norm) ? realpathSync(norm) : norm;
  } catch {
    return norm;
  }
}

function isMountOrHomeRoot(dir: string): boolean {
  const home = realpathOrNorm(homedir());
  const tmp = realpathOrNorm(tmpdir());
  if (
    dir === "/" ||
    dir === "/Users" ||
    dir === "/Volumes" ||
    dir === "/private" ||
    dir === "/var" ||
    dir === "/tmp" ||
    dir === "/private/tmp" ||
    dir === "/System" ||
    dir === "/Library" ||
    dir === home ||
    dir === tmp
  ) {
    return true;
  }
  if (/^\/Volumes\/[^/]+$/.test(dir)) return true;
  return false;
}

function isMultiProjectHubDir(dir: string): boolean {
  if (isMountOrHomeRoot(dir)) return false;
  const base = basename(dir).toLowerCase();
  if (!MULTI_PROJECT_HUB_NAMES.has(base)) return false;
  const parent = dirname(dir);
  return isMountOrHomeRoot(parent);
}

function isBroadContainerDir(dir: string): boolean {
  return isMountOrHomeRoot(dir) || isMultiProjectHubDir(dir);
}

function hasTopRepoMarker(dir: string): boolean {
  try {
    if (!existsSync(dir)) return false;
    for (const m of TOP_REPO_MARKERS) {
      if (existsSync(join(dir, m))) return true;
    }
    const entries = readdirSync(dir);
    return entries.some((e) => e.endsWith(".xcodeproj") || e.endsWith(".xcworkspace"));
  } catch {
    return false;
  }
}

/**
 * 智能推导外部写文件 / 新建多级目录时的「工程根」（避免创建 A/Packages/Core/Sources 与 Tests 时拆成多个碎片子目录连弹多次审批）：
 * 1. 已落在候选工程目录 / 已信任前缀内 → 直接命中该根；
 * 2. 位于 ~/projects/<Project> 或 /Volumes/<Disk>/projects/<Project> 等多项目总目录下 → 锁定 <Project> 顶层工程根；
 * 3. 祖先目录存在 .git / project.yml / .xcodeproj / package.json 等顶层仓库标记 → 取最外层仓库根；
 * 4. 一次性新建多级不存在的目录（如 ~/MyApp/Packages/Core/Sources）→ 取已存在父目录下的首层新工程目录（~/MyApp）。
 */
export function inferSmartProjectWriteRoot(absInput: string, candidates: string[] = []): string {
  const abs = normalize(pathResolve(absInput));
  let real = abs;
  try {
    if (existsSync(abs)) real = realpathSync(abs);
  } catch {
    /* 新路径按规范化处理 */
  }

  const normCandidates = candidates
    .map((d) => String(d || "").trim())
    .filter(Boolean)
    .map((d) => realpathOrNorm(d.startsWith("~/") ? join(homedir(), d.slice(2)) : d));

  for (const root of normCandidates) {
    if (real === root || real.startsWith(root.endsWith("/") ? root : `${root}/`)) return root;
    if (abs === root || abs.startsWith(root.endsWith("/") ? root : `${root}/`)) return root;
  }

  // 构建从根到目标父目录的祖先链（不含文件/叶节点本身，若是新建目录则从 dirname(abs) 往上）
  const targetParent = existsSync(abs) ? dirname(real) : dirname(abs);
  const chain: string[] = [];
  let cur = targetParent;
  while (true) {
    chain.unshift(cur);
    const up = dirname(cur);
    if (up === cur) break;
    cur = up;
  }

  // 规则 A：若某层祖先是 ~/projects 或 /Volumes/<Disk>/projects 等多项目容器，其直接子目录即为该工程根
  for (let i = 0; i < chain.length - 1; i++) {
    if (isMultiProjectHubDir(chain[i]!)) {
      const projectDir = chain[i + 1]!;
      if (!isBroadContainerDir(projectDir)) {
        return realpathOrNorm(projectDir);
      }
    }
  }

  // 规则 B：从外向内查找最外层仓库标记（防止落入 Monorepo/Swift Package 子包目录）
  for (const anc of chain) {
    if (isBroadContainerDir(anc)) continue;
    if (hasTopRepoMarker(anc)) return realpathOrNorm(anc);
  }

  // 规则 C：新建多级目录时（targetParent 尚不存在），取最深已存在祖先下的第一层新建工程目录
  if (!existsSync(targetParent)) {
    let existingIdx = -1;
    for (let i = chain.length - 1; i >= 0; i--) {
      if (existsSync(chain[i]!)) {
        existingIdx = i;
        break;
      }
    }
    if (existingIdx >= 0 && existingIdx + 1 < chain.length) {
      const firstNewDir = chain[existingIdx + 1]!;
      if (!isBroadContainerDir(firstNewDir)) {
        return firstNewDir;
      }
    }
  }

  return targetParent;
}
