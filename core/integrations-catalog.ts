/**
 * 全域应用集成目录（Integrations & MCP Store）
 * 统一纳管：
 * 1) macOS 原生套件（零 OAuth 秒连：Notes / Reminders / Calendar / Shortcuts / Mail / Spotlight）
 * 2) 国内办公与知识库（飞书、钉钉、Obsidian、Notion、语雀）
 * 3) 研发与云原生（GitHub、GitLab、Linear、Jira、Figma、Sentry、Vercel、Cloudflare、Docker、Context7）
 * 4) 浏览器与深研采集（Playwright、Puppeteer、Fetch、Brave Search、Firecrawl）
 * 5) 数据库与文件资产（PostgreSQL、SQLite、MySQL、Filesystem、Knowledge Graph）
 */
import type { McpServerConfig } from "./mcp-client";
import type { MacosNativeModuleId } from "./macos-native-tools";

export type IntegrationCategory =
  | "macos_native"
  | "office_cn"
  | "engineering"
  | "browser_research"
  | "database_files";

export type IntegrationKind = "macos_native" | "mcp";

export interface IntegrationSecretField {
  /** 存入 SecretStore 的键名（如 GITHUB_TOKEN） */
  secretKey: string;
  /** MCP 进程环境变量名（如 GITHUB_PERSONAL_ACCESS_TOKEN），若无则与 secretKey 相同 */
  envName?: string;
  label: string;
  placeholder: string;
  required?: boolean;
  helpUrl?: string;
}

export interface IntegrationSpec {
  id: string;
  name: string;
  vendor: string;
  category: IntegrationCategory;
  kind: IntegrationKind;
  badgeText: string;
  badgeColor: string;
  tagline: string;
  capabilities: string[];
  popular?: boolean;
  docsUrl?: string;
  /** macOS 原生模块 ID */
  macosModule?: MacosNativeModuleId;
  /** MCP 服务端模板 */
  mcp?: {
    serverId: string;
    name: string;
    command: string;
    args: string[];
    /** 非密钥参数提示（如 Obsidian 路径或数据库路径） */
    pathArgIndex?: number;
    pathArgKind?: "dir" | "file";
    pathArgLabel?: string;
    pathArgPlaceholder?: string;
  };
  /** 所需密钥字段（自动读写加密 SecretStore） */
  secrets?: IntegrationSecretField[];
}

export interface IntegrationStatusItem extends IntegrationSpec {
  installed: boolean;
  enabled: boolean;
  ready: boolean;
  status: "ready" | "needs_secret" | "error" | "disabled" | "not_installed" | "unsupported";
  missingSecrets: string[];
  configuredSecrets: string[];
  mcpServerId?: string;
  mcpConnected?: boolean;
  mcpToolCount?: number;
  mcpError?: string;
  currentPathArg?: string;
}

export const INTEGRATION_CATALOG: IntegrationSpec[] = [
  // ==================== 1. macOS 原生零门槛套件 ====================
  {
    id: "macos-notes",
    name: "Apple 备忘录",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "Notes",
    badgeColor: "#f59e0b",
    tagline: "免 OAuth 直连本机备忘录，智能体可检索灵感笔记、自动沉淀会议与项目备忘",
    capabilities: ["检索与读正文", "自动写笔记", "零密钥即开即用"],
    popular: true,
    macosModule: "macos_notes",
  },
  {
    id: "macos-reminders",
    name: "Apple 提醒事项",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "Rem",
    badgeColor: "#ef4444",
    tagline: "读写 iCloud 同步提醒事项，对话中一句话把待办写入手机与 Mac 提醒列表",
    capabilities: ["查未完成待办", "带截止建提醒", "一键勾选完成"],
    popular: true,
    macosModule: "macos_reminders",
  },
  {
    id: "macos-calendar",
    name: "Apple 日历",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "Cal",
    badgeColor: "#ec4899",
    tagline: "读取本机日历源并一键创建会议与里程碑排期，自动同步系统日程",
    capabilities: ["查未来日程", "指定时间建日程", "零配置直连"],
    popular: true,
    macosModule: "macos_calendar",
  },
  {
    id: "macos-shortcuts",
    name: "Apple 快捷指令",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "SC",
    badgeColor: "#6366f1",
    tagline: "列出并直接调用你 Mac 上的任意快捷指令，瞬间打通 HomeKit 与百款本地 App",
    capabilities: ["发现全部快捷指令", "CLI 触发执行", "联动系统自动化"],
    popular: true,
    macosModule: "macos_shortcuts",
  },
  {
    id: "macos-mail",
    name: "Apple 邮件",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "Mail",
    badgeColor: "#0ea5e9",
    tagline: "读写本机 Apple Mail 收件箱：查未读动态、检索历史邮件并一键草拟待发邮件（绝不擅自发出）",
    capabilities: ["未读与收件箱摘要", "邮件关键词检索", "一键建草稿"],
    macosModule: "macos_mail",
  },
  {
    id: "macos-spotlight",
    name: "Spotlight 全盘检索",
    vendor: "macOS Native",
    category: "macos_native",
    kind: "macos_native",
    badgeText: "Spot",
    badgeColor: "#38bdf8",
    tagline: "直接调用 macOS mdfind 系统索引，毫秒级全盘定位合同、代码与文档",
    capabilities: ["毫秒级系统索引", "按目录限定检索", "零资源开销"],
    popular: true,
    macosModule: "macos_spotlight",
  },

  // ==================== 2. 国内办公与知识库 ====================
  {
    id: "mcp-feishu",
    name: "飞书 OpenAPI MCP",
    vendor: "Lark / Feishu",
    category: "office_cn",
    kind: "mcp",
    badgeText: "飞书",
    badgeColor: "#00b96b",
    tagline: "读写飞书云文档、多维表格（Bitable）、知识库 Wiki、日程与群消息",
    capabilities: ["云文档/Wiki", "多维表格", "群聊与审批"],
    popular: true,
    docsUrl: "https://open.feishu.cn/",
    mcp: {
      serverId: "feishu",
      name: "飞书 OpenAPI",
      command: "npx",
      args: ["-y", "lark-mcp", "mcp", "-a", "{{secret:FEISHU_APP_ID}}", "-s", "{{secret:FEISHU_APP_SECRET}}"],
    },
    secrets: [
      { secretKey: "FEISHU_APP_ID", envName: "LARK_APP_ID", label: "飞书 App ID", placeholder: "cli_xxxxxxxxxx", required: true },
      { secretKey: "FEISHU_APP_SECRET", envName: "LARK_APP_SECRET", label: "飞书 App Secret", placeholder: "输入应用密钥", required: true },
    ],
  },
  {
    id: "mcp-obsidian",
    name: "Obsidian 本地知识库",
    vendor: "Obsidian",
    category: "office_cn",
    kind: "mcp",
    badgeText: "OB",
    badgeColor: "#7c3aed",
    tagline: "直连本机 Obsidian Vault，检索双链笔记、自动整理调研报告并落盘 Markdown",
    capabilities: ["双链 Vault 读写", "本地离线安全", "知识沉淀"],
    popular: true,
    docsUrl: "https://obsidian.md/",
    mcp: {
      serverId: "obsidian",
      name: "Obsidian Vault",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents/Obsidian"],
      pathArgIndex: 2,
      pathArgLabel: "Obsidian Vault 目录路径",
      pathArgPlaceholder: "~/Documents/Obsidian",
    },
  },
  {
    id: "mcp-notion",
    name: "Notion 官方 MCP",
    vendor: "Notion",
    category: "office_cn",
    kind: "mcp",
    badgeText: "N",
    badgeColor: "#334155",
    tagline: "官方 Notion MCP 服务：搜索页面、写入项目文档、维护 Database 数据库条目",
    capabilities: ["页面读写", "Database 增改查", "团队知识同步"],
    popular: true,
    docsUrl: "https://developers.notion.com/",
    mcp: {
      serverId: "notion",
      name: "Notion",
      command: "npx",
      args: ["-y", "@notionhq/notion-mcp-server"],
    },
    secrets: [
      { secretKey: "NOTION_TOKEN", envName: "OPENAPI_MCP_HEADERS", label: "Notion Integration Token", placeholder: "ntn_xxxxxxxx", required: true },
    ],
  },
  {
    id: "mcp-dingtalk",
    name: "钉钉开放平台 MCP",
    vendor: "DingTalk",
    category: "office_cn",
    kind: "mcp",
    badgeText: "钉钉",
    badgeColor: "#2563eb",
    tagline: "连接钉钉待办、群消息、组织通讯录与日程协同，适合国内企业工作流",
    capabilities: ["钉钉待办", "组织与群消息", "企业办公联动"],
    docsUrl: "https://open.dingtalk.com/",
    mcp: {
      serverId: "dingtalk",
      name: "钉钉开放平台",
      command: "npx",
      args: ["-y", "dingtalk-mcp"],
    },
    secrets: [
      { secretKey: "DINGTALK_APP_KEY", envName: "DINGTALK_CLIENT_ID", label: "钉钉 Client ID / AppKey", placeholder: "dingxxxxxxxx", required: true },
      { secretKey: "DINGTALK_APP_SECRET", envName: "DINGTALK_CLIENT_SECRET", label: "钉钉 Client Secret", placeholder: "输入密钥", required: true },
    ],
  },
  {
    id: "mcp-slack",
    name: "Slack 工作区 MCP",
    vendor: "Slack",
    category: "office_cn",
    kind: "mcp",
    badgeText: "SL",
    badgeColor: "#9333ea",
    tagline: "检索 Slack 频道历史讨论、回复线程、自动汇总每日研发同步进展",
    capabilities: ["频道检索", "线程回复", "工作区同步"],
    docsUrl: "https://api.slack.com/apps",
    mcp: {
      serverId: "slack",
      name: "Slack",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-slack"],
    },
    secrets: [
      { secretKey: "SLACK_BOT_TOKEN", envName: "SLACK_BOT_TOKEN", label: "Slack Bot Token", placeholder: "xoxb-...", required: true },
      { secretKey: "SLACK_TEAM_ID", envName: "SLACK_TEAM_ID", label: "Slack Team ID", placeholder: "T01234567", required: true },
    ],
  },

  // ==================== 3. 研发与云原生工程 ====================
  {
    id: "mcp-github",
    name: "GitHub MCP",
    vendor: "GitHub",
    category: "engineering",
    kind: "mcp",
    badgeText: "GH",
    badgeColor: "#1f2937",
    tagline: "全功能 GitHub 工具集：读写仓库、创建/审阅 PR、管理 Issue 与 Actions 状态",
    capabilities: ["PR 审阅与创建", "Issue 联动", "代码检索"],
    popular: true,
    docsUrl: "https://github.com/settings/tokens",
    mcp: {
      serverId: "github",
      name: "GitHub",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
    },
    secrets: [
      { secretKey: "GITHUB_TOKEN", envName: "GITHUB_PERSONAL_ACCESS_TOKEN", label: "GitHub Personal Access Token", placeholder: "ghp_xxxxxxxx", required: true },
    ],
  },
  {
    id: "mcp-gitlab",
    name: "GitLab MCP",
    vendor: "GitLab",
    category: "engineering",
    kind: "mcp",
    badgeText: "GL",
    badgeColor: "#ea580c",
    tagline: "支持 GitLab SaaS 与企业自托管实例的 Merge Request、Issue 与流水线操作",
    capabilities: ["MR 审阅", "自托管支持", "CI 流水线"],
    docsUrl: "https://docs.gitlab.com/ee/user/profile/personal_access_tokens.html",
    mcp: {
      serverId: "gitlab",
      name: "GitLab",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-gitlab"],
    },
    secrets: [
      { secretKey: "GITLAB_TOKEN", envName: "GITLAB_PERSONAL_ACCESS_TOKEN", label: "GitLab Token", placeholder: "glpat-xxxxxxxx", required: true },
      { secretKey: "GITLAB_API_URL", envName: "GITLAB_API_URL", label: "GitLab API 地址（自托管可选）", placeholder: "https://gitlab.com/api/v4", required: false },
    ],
  },
  {
    id: "mcp-linear",
    name: "Linear 工单 MCP",
    vendor: "Linear",
    category: "engineering",
    kind: "mcp",
    badgeText: "LN",
    badgeColor: "#4f46e5",
    tagline: "同步研发排期、认领 Linear Issue、自动把 PR 与执行结果回写工单状态",
    capabilities: ["Issue 增改查", "迭代周期", "自动回写进度"],
    popular: true,
    docsUrl: "https://linear.app/settings/api",
    mcp: {
      serverId: "linear",
      name: "Linear",
      command: "npx",
      args: ["-y", "mcp-remote", "https://mcp.linear.app/sse"],
    },
    secrets: [
      { secretKey: "LINEAR_API_KEY", envName: "LINEAR_API_KEY", label: "Linear API Key（可选，远程 OAuth 也可）", placeholder: "lin_api_...", required: false },
    ],
  },
  {
    id: "mcp-figma",
    name: "Figma 设计稿 MCP",
    vendor: "Figma",
    category: "engineering",
    kind: "mcp",
    badgeText: "FG",
    badgeColor: "#f43f5e",
    tagline: "让前端智能体直接读取 Figma 图层树、设计 Token 与切图，精准 1:1 还原 UI",
    capabilities: ["读取设计图层", "提取设计 Token", "设计稿转代码"],
    popular: true,
    docsUrl: "https://www.figma.com/developers/api",
    mcp: {
      serverId: "figma",
      name: "Figma",
      command: "npx",
      args: ["-y", "figma-developer-mcp", "--stdio"],
    },
    secrets: [
      { secretKey: "FIGMA_API_KEY", envName: "FIGMA_API_KEY", label: "Figma Personal Access Token", placeholder: "figd_xxxxxxxx", required: true },
    ],
  },
  {
    id: "mcp-context7",
    name: "Context7 实时文档 MCP",
    vendor: "Upstash",
    category: "engineering",
    kind: "mcp",
    badgeText: "C7",
    badgeColor: "#10b981",
    tagline: "免密钥实时拉取最新版 React / Next / Swift / Bun 等开源库官方文档，告别过时 API 幻觉",
    capabilities: ["最新版库文档", "代码范例检索", "零密钥免费用"],
    popular: true,
    docsUrl: "https://context7.com/",
    mcp: {
      serverId: "context7",
      name: "Context7 文档",
      command: "npx",
      args: ["-y", "@upstash/context7-mcp@latest"],
    },
  },
  {
    id: "mcp-sentry",
    name: "Sentry 线上告警 MCP",
    vendor: "Sentry",
    category: "engineering",
    kind: "mcp",
    badgeText: "SN",
    badgeColor: "#7e22ce",
    tagline: "直接拉取线上异常堆栈与错误频率，配合代码执行手自动定位根因并出修复 PR",
    capabilities: ["异常堆栈分析", "根因诊断", "自动修 Bug"],
    docsUrl: "https://docs.sentry.io/",
    mcp: {
      serverId: "sentry",
      name: "Sentry",
      command: "npx",
      args: ["-y", "@sentry/mcp-server@latest"],
    },
    secrets: [
      { secretKey: "SENTRY_AUTH_TOKEN", envName: "SENTRY_ACCESS_TOKEN", label: "Sentry Auth Token", placeholder: "sntrys_...", required: true },
    ],
  },
  {
    id: "mcp-vercel",
    name: "Vercel 部署平台 MCP",
    vendor: "Vercel",
    category: "engineering",
    kind: "mcp",
    badgeText: "VC",
    badgeColor: "#18181b",
    tagline: "查询构建日志、管理环境变量与预览域名，实现从编码到上线的全自动闭环",
    capabilities: ["部署日志诊断", "项目域名管理", "预览验证"],
    docsUrl: "https://vercel.com/account/tokens",
    mcp: {
      serverId: "vercel",
      name: "Vercel",
      command: "npx",
      args: ["-y", "mcp-remote", "https://mcp.vercel.com"],
    },
    secrets: [
      { secretKey: "VERCEL_TOKEN", envName: "VERCEL_TOKEN", label: "Vercel Token（可选）", placeholder: "输入 Token", required: false },
    ],
  },
  {
    id: "mcp-cloudflare",
    name: "Cloudflare 边缘云 MCP",
    vendor: "Cloudflare",
    category: "engineering",
    kind: "mcp",
    badgeText: "CF",
    badgeColor: "#f97316",
    tagline: "管理 Workers、KV、D1、R2 与 DNS 配置，随时发布边缘服务与公网路由",
    capabilities: ["Workers / KV / D1", "R2 存储", "边缘发布"],
    docsUrl: "https://dash.cloudflare.com/profile/api-tokens",
    mcp: {
      serverId: "cloudflare",
      name: "Cloudflare",
      command: "npx",
      args: ["-y", "@cloudflare/mcp-server-cloudflare", "run"],
    },
    secrets: [
      { secretKey: "CLOUDFLARE_API_TOKEN", envName: "CLOUDFLARE_API_TOKEN", label: "Cloudflare API Token", placeholder: "输入 API Token", required: true },
    ],
  },
  {
    id: "mcp-jira",
    name: "Jira & Confluence MCP",
    vendor: "Atlassian",
    category: "engineering",
    kind: "mcp",
    badgeText: "JR",
    badgeColor: "#0052cc",
    tagline: "打通企业级 Jira 需求单与 Confluence 技术方案文档，自动更新研发流转状态",
    capabilities: ["Jira 工单流转", "Confluence 文档", "企业研发协同"],
    docsUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
    mcp: {
      serverId: "atlassian",
      name: "Jira / Confluence",
      command: "npx",
      args: ["-y", "mcp-remote", "https://mcp.atlassian.com/v1/sse"],
    },
  },
  {
    id: "mcp-docker",
    name: "Docker 容器运维 MCP",
    vendor: "Docker",
    category: "engineering",
    kind: "mcp",
    badgeText: "DK",
    badgeColor: "#0284c7",
    tagline: "免密钥接管本机 Docker 容器、Compose 栈与日志诊断，轻松排查本地环境故障",
    capabilities: ["容器启停", "日志排查", "Compose 管理"],
    docsUrl: "https://docs.docker.com/",
    mcp: {
      serverId: "docker",
      name: "Docker",
      command: "npx",
      args: ["-y", "docker-mcp"],
    },
  },

  // ==================== 4. 浏览器与深度采集 ====================
  {
    id: "mcp-playwright",
    name: "Playwright 浏览器自动化",
    vendor: "Microsoft",
    category: "browser_research",
    kind: "mcp",
    badgeText: "PW",
    badgeColor: "#16a34a",
    tagline: "免密钥启动高可靠浏览器自动化：结构化 DOM 快照、表单测试、截图验收与端到端回归",
    capabilities: ["可访问性树操作", "E2E 自动验收", "零密钥即装即用"],
    popular: true,
    docsUrl: "https://github.com/microsoft/playwright-mcp",
    mcp: {
      serverId: "playwright",
      name: "Playwright",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
    },
  },
  {
    id: "mcp-fetch",
    name: "Fetch 网页正文提取",
    vendor: "Anthropic MCP",
    category: "browser_research",
    kind: "mcp",
    badgeText: "Web",
    badgeColor: "#0ea5e9",
    tagline: "免密钥将任意网页自动清洗为干净 Markdown 正文，适合调研与文档研读",
    capabilities: ["HTML 转 Markdown", "分段长文抓取", "零密钥"],
    mcp: {
      serverId: "fetch",
      name: "Fetch 网页抓取",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-fetch"],
    },
  },
  {
    id: "mcp-brave",
    name: "Brave 联网搜索 MCP",
    vendor: "Brave",
    category: "browser_research",
    kind: "mcp",
    badgeText: "BV",
    badgeColor: "#fb923c",
    tagline: "高质量隐私网页与新闻检索接口，赋予全体智能体高速联网调研能力",
    capabilities: ["全网搜索", "本地商铺/新闻", "低延迟高准确"],
    docsUrl: "https://brave.com/search/api/",
    mcp: {
      serverId: "brave-search",
      name: "Brave Search",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-brave-search"],
    },
    secrets: [
      { secretKey: "BRAVE_API_KEY", envName: "BRAVE_API_KEY", label: "Brave Search API Key", placeholder: "BSAxxxxxxxx", required: true },
    ],
  },
  {
    id: "mcp-firecrawl",
    name: "Firecrawl 整站爬虫 MCP",
    vendor: "Firecrawl",
    category: "browser_research",
    kind: "mcp",
    badgeText: "FC",
    badgeColor: "#ea580c",
    tagline: "处理动态渲染 SPA 与整站文档抓取，自动结构化提取 JSON/Markdown 数据",
    capabilities: ["动态页面抓取", "整站索引", "结构化提取"],
    docsUrl: "https://firecrawl.dev/",
    mcp: {
      serverId: "firecrawl",
      name: "Firecrawl",
      command: "npx",
      args: ["-y", "firecrawl-mcp"],
    },
    secrets: [
      { secretKey: "FIRECRAWL_API_KEY", envName: "FIRECRAWL_API_KEY", label: "Firecrawl API Key", placeholder: "fc-xxxxxxxx", required: true },
    ],
  },

  // ==================== 5. 数据库与文件资产 ====================
  {
    id: "mcp-postgres",
    name: "PostgreSQL 数据库 MCP",
    vendor: "PostgreSQL",
    category: "database_files",
    kind: "mcp",
    badgeText: "PG",
    badgeColor: "#2563eb",
    tagline: "只读安全直连 PostgreSQL：自动洞察表结构 Schema、执行 SQL 诊断与业务数据分析",
    capabilities: ["表结构自省", "只读 SQL 分析", "数据报表生成"],
    popular: true,
    mcp: {
      serverId: "postgres",
      name: "PostgreSQL",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-postgres", "{{secret:POSTGRES_URL}}"],
    },
    secrets: [
      { secretKey: "POSTGRES_URL", envName: "POSTGRES_URL", label: "PostgreSQL 连接串", placeholder: "postgresql://user:pass@localhost:5432/mydb", required: true },
    ],
  },
  {
    id: "mcp-sqlite",
    name: "SQLite 本地库 MCP",
    vendor: "SQLite",
    category: "database_files",
    kind: "mcp",
    badgeText: "SQL",
    badgeColor: "#0891b2",
    tagline: "直连任意本地 .db / .sqlite 数据文件，做数据分析、异常校验与报表汇总",
    capabilities: ["本地零运维库", "SQL 统计", "Schema 洞察"],
    mcp: {
      serverId: "sqlite",
      name: "SQLite",
      command: "uvx",
      args: ["mcp-server-sqlite", "--db-path", "~/data.db"],
      pathArgIndex: 2,
      pathArgKind: "file",
      pathArgLabel: "SQLite 数据库文件路径",
      pathArgPlaceholder: "~/data.db",
    },
  },
  {
    id: "mcp-filesystem",
    name: "Filesystem 目录授权 MCP",
    vendor: "Anthropic MCP",
    category: "database_files",
    kind: "mcp",
    badgeText: "FS",
    badgeColor: "#475569",
    tagline: "把指定本地目录按标准 MCP 协议暴露给外部工具与多智能体协同读写",
    capabilities: ["安全沙箱目录", "批量文件读写", "跨工具通用"],
    mcp: {
      serverId: "filesystem",
      name: "Filesystem",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"],
      pathArgIndex: 2,
      pathArgLabel: "授权目录路径",
      pathArgPlaceholder: "~/Documents",
    },
  },
  {
    id: "mcp-memory",
    name: "Knowledge Graph 知识图谱",
    vendor: "Anthropic MCP",
    category: "database_files",
    kind: "mcp",
    badgeText: "KG",
    badgeColor: "#8b5cf6",
    tagline: "免密钥持久化实体-关系知识图谱，为跨项目团队沉淀结构化业务事实",
    capabilities: ["实体关系图谱", "跨会话持久化", "零密钥即装"],
    mcp: {
      serverId: "memory-graph",
      name: "知识图谱 MCP",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-memory"],
    },
  },
];

export function getIntegrationSpec(id: string): IntegrationSpec | undefined {
  return INTEGRATION_CATALOG.find((x) => x.id === id);
}

/** 构造可直接写入 mcp.json 的 McpServerConfig，并将所需密钥以 {{secret:KEY}} 占位绑定 */
export function buildIntegrationMcpConfig(
  spec: IntegrationSpec,
  opts?: { pathArg?: string },
): McpServerConfig {
  if (!spec.mcp) throw new Error(`集成「${spec.name}」不是 MCP 类型`);
  const args = [...spec.mcp.args];
  if (spec.mcp.pathArgIndex !== undefined && opts?.pathArg?.trim()) {
    args[spec.mcp.pathArgIndex] = opts.pathArg.trim();
  }
  const env: Record<string, string> = {};
  for (const s of spec.secrets ?? []) {
    const envName = s.envName || s.secretKey;
    if (spec.id === "mcp-notion" && envName === "OPENAPI_MCP_HEADERS") {
      env[envName] = `{"Authorization":"Bearer {{secret:${s.secretKey}}}","Notion-Version":"2022-06-28"}`;
    } else {
      env[envName] = `{{secret:${s.secretKey}}}`;
    }
  }
  return {
    id: spec.mcp.serverId,
    name: spec.mcp.name,
    command: spec.mcp.command,
    args,
    ...(Object.keys(env).length > 0 ? { env } : {}),
    enabled: true,
  };
}

/** 计算全部应用集成的实时可用状态 */
export function resolveIntegrationStatuses(input: {
  isMacos: boolean;
  macosEnabledMap: Record<string, boolean>;
  mcpServers: McpServerConfig[];
  mcpLiveStatus: Array<{ id: string; connected?: boolean; tools?: number; error?: string }>;
  existingSecretKeys: Set<string>;
}): IntegrationStatusItem[] {
  const mcpById = new Map(input.mcpServers.map((s) => [s.id, s]));
  const liveById = new Map(input.mcpLiveStatus.map((s) => [s.id, s]));

  return INTEGRATION_CATALOG.map((spec) => {
    const requiredSecrets = (spec.secrets ?? []).filter((s) => s.required !== false);
    const configuredSecrets = (spec.secrets ?? [])
      .map((s) => s.secretKey)
      .filter((k) => input.existingSecretKeys.has(k));
    const missingSecrets = requiredSecrets
      .map((s) => s.secretKey)
      .filter((k) => !input.existingSecretKeys.has(k));

    if (spec.kind === "macos_native") {
      if (!input.isMacos) {
        return {
          ...spec,
          installed: false,
          enabled: false,
          ready: false,
          status: "unsupported",
          missingSecrets,
          configuredSecrets,
        };
      }
      const modKey = spec.macosModule || spec.id;
      const enabled = input.macosEnabledMap[modKey] !== false;
      return {
        ...spec,
        installed: true,
        enabled,
        ready: enabled,
        status: enabled ? "ready" : "disabled",
        missingSecrets: [],
        configuredSecrets: [],
      };
    }

    const serverId = spec.mcp!.serverId;
    const srv = mcpById.get(serverId);
    const live = liveById.get(serverId);
    const installed = !!srv;
    const enabled = !!srv && srv.enabled !== false;
    const currentPathArg =
      srv && spec.mcp?.pathArgIndex !== undefined
        ? srv.args?.[spec.mcp.pathArgIndex]
        : spec.mcp?.pathArgIndex !== undefined
          ? spec.mcp.args[spec.mcp.pathArgIndex]
          : undefined;

    let status: IntegrationStatusItem["status"] = "not_installed";
    if (installed && !enabled) status = "disabled";
    else if (installed && missingSecrets.length > 0) status = "needs_secret";
    else if (installed && enabled && live?.error) status = "error";
    else if (installed && enabled) status = "ready";

    return {
      ...spec,
      installed,
      enabled,
      ready: status === "ready",
      status,
      missingSecrets,
      configuredSecrets,
      mcpServerId: serverId,
      mcpConnected: !!live?.connected,
      mcpToolCount: live?.tools ?? 0,
      mcpError: live?.error,
      currentPathArg,
    };
  });
}
