export type ProviderKind = "openai-compat" | "cli";

export interface Provider {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  isDefault: boolean;
  cliName?:
    | "codex"
    | "cursor"
    | "claude"
    | "agy"
    | "gemini"
    | "opencode"
    | "qwen"
    | "aider"
    | "copilot"
    | "amp"
    | "cline"
    | "kiro"
    | "goose"
    | "auggie"
    | "droid"
    | (string & {});
  /** 手动指定 wire 协议（探测失败时兜底）：chat/completions 或 responses */
  wireApi?: "chat" | "responses";
  /** 工具调用方式：默认 native（原生 function calling，端点不支持时自动退回 text 工具块） */
  toolMode?: "native" | "text";
  /** 深度思考时换用的推理模型（DeepSeek 不填自动用 deepseek-reasoner） */
  thinkModel?: string;
  /** 模型上下文窗口（token），不填按模型名估计 */
  contextTokens?: number;
  createdAt: number;
}

export interface Bot {
  id: string;
  name: string;
  role: string;
  persona: string;
  providerId: string;
  model?: string;
  systemPrompt?: string;
  petEnabled: boolean;
  avatarPath?: string;
  /** 形状头像（没有 avatarPath 时显示） */
  avatar?: { shape: string; color: string };
  personaCard?: PersonaCard;
  createdAt: number;
  /** G3：宠物皮肤 id（pixel/cute/default…） */
  skinId?: string;
  /** 换装前的皮肤，便于「换回去」 */
  prevSkinId?: string;
  /** 主控 / Primary bot：置顶显示，负责调度其他成员（对齐 Grok primary Bot） */
  isMaster?: boolean;
  /** 侧栏钉住（独立于主控） */
  pinned?: boolean;
  /** 从主列表隐藏；例行仍跑，可在「已隐藏」里恢复 */
  hidden?: boolean;
  /** 花名册分区名 / G12-S 部门名（如「工作」「个人」） */
  section?: string;
  /** 通用执行角色定位（协调官 / 生产主力 / 独立终审官 / 按需专岗） */
  roleKind?: "coordinator" | "producer" | "evaluator" | "specialist";
  /** 按需激活触发标签（仅任务命中关键词时才允许唤醒，未命中 0ms 跳过避免空转） */
  activationTags?: string[];
  /** G12-S：本部门 Chief（可看本部门故障、提议改配置） */
  chiefOfStaff?: boolean;
  /** G12-S：额外负责的部门名 */
  managedSections?: string[];
  /** 对该 bot 关闭的共享技能 key（账号级技能仍在；按角色关掉） */
  disabledSkills?: string[];
  /** G21：对该 bot 关闭的插件 ID（全局启用时仍可按角色精准屏蔽） */
  disabledPlugins?: string[];
  /** G23：对该 bot 关闭的 MCP Server ID（按角色精准隔离 MCP 工具与资源） */
  disabledMcpServers?: string[];
  /** 模型路由：复杂任务先让推理模型想清楚再执行并自检。默认主控 auto、其他 off */
  reasoning?: "auto" | "always" | "off";
  /** 外部模板导入的 bot：首次使用账号级密钥前需用户确认一次 */
  untrustedTemplate?: boolean;
  /** 左栏手动排序（越小越靠前） */
  order?: number;
  /**
   * 从分享模板导入后的依赖清单（无密钥值）。
   * 开箱时对照本机 Vault diff；硬缺口齐了仍可保留作参考，或由宿主清掉。
   */
  shareOnboard?: BotNeeds;
  /** G10：正在看的工程。派工没写 cwd 时用它。 */
  agentCwd?: string;
  /** 这个 bot 记住的工程目录。正在看的也在里面。一块终端对其中一个。 */
  agentDirs?: string[];
  /** G10：cli.agent 偏好后端 id（注册表内；以本机探测为准，未装会自动换） */
  agentCli?: string;
  /** 编码连续性：auto 默认证会话；always 总是续；once 仅下一次新开后回到 auto */
  agentResume?: "auto" | "always" | "once";
  /**
   * G12-V：电脑后端。
   * off = 不接；host = 本机 Mac；desktop-local = 本机 Linux 容器；desktop-cloud = 云端（可先空）。
   */
  computer?: "off" | "host" | "desktop-local" | "desktop-cloud";
  /**
   * 物理只读审阅/风控/合规安全边界（与桌面 GUI 键鼠操控 computer 解耦）：
   * - true：物理禁止改写外部工程文件、禁止启动写仓 Coding CLI / 交互终端，bash.run 强制挂载只读内核沙箱，且不继承主控 Always 写提权；
   * - false：显式开放工程与终端读写（受审批档保护）；
   * - undefined：按角色职责画像自动推断（纯审阅/合规岗默认只读）。
   */
  readOnlyBoundary?: boolean;
}

/** 分享 / 开箱依赖声明：只带名单与说明，不含密钥或 env 值 */
export interface NeedSecret {
  name: string;
  label?: string;
  note?: string;
}

export interface NeedEnv {
  key: string;
  label?: string;
  note?: string;
  hint?: string;
}

export interface NeedSharedSkill {
  name: string;
  description: string;
}

export interface BotNeeds {
  secrets: NeedSecret[];
  env: NeedEnv[];
  commands?: string[];
  mcp?: string[];
  sharedSkills?: NeedSharedSkill[];
}

export interface PersonaCard {
  name: string;
  traits: string[];
  catchphrase?: string;
  background?: string;
  interactionStyle?: string;
}

// ---- V3 消息内容块（对齐 Claude/OpenAI content blocks）----

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "code"; lang?: string; code: string }
  | { type: "image"; path?: string; url?: string; dataUrl?: string; alt?: string }
  | { type: "tool_call"; tool: string; args?: Record<string, unknown>; callId?: string; result?: string; status?: "ok" | "error" | "running" | "queued"; durationMs?: number; summary?: string; batchId?: string; checkpoint?: { id: string; path: string; existed: boolean; added: number; removed: number; diffLines: string[]; truncated?: boolean } }
  /** textPath：附件抽出的全文（PDF / Word / 表格等），chars 为字数 */
  | { type: "file"; path: string; name: string; size?: number; textPath?: string; chars?: number; error?: string }
  /** 灵境等：本机合成语音 */
  | { type: "audio"; path: string; mime?: string }
  /** ms：思考用时 */
  | { type: "thinking"; text: string; ms?: number }
  /** 撤回本轮已流式推送的正文（纠偏 / 截断工具块后的假结果），不落盘 */
  | { type: "retract" }
  /** 联网搜索 / 打开过的网页，正文里的 [1] [2] 对应这里的序号 */
  | { type: "sources"; items: SourceItem[] }
  /** 让用户点选的问题卡片：mode=confirm 时是「确认 / 修改 / 取消」 */
  | { type: "choice"; id: string; question: string; options: string[]; mode?: "choice" | "confirm"; detail?: string; answer?: string }
  /** 让用户在加密输入框里填写的密钥，值只存本机，不进对话 */
  | { type: "secret"; name: string; label: string; note?: string; scope?: "all"; saved?: boolean }
  /** 多字段预填表单卡：用户填完后以一条消息交回 */
  | { type: "form"; id: string; title: string; fields: FormField[]; submitLabel?: string; answer?: Record<string, string> }
  /** 群聊主持人的结论卡片：决定了什么、谁负责什么、还有什么没定 */
  | { type: "conclusion"; summary: string; decisions: string[]; tasks: ConclusionTask[]; open?: string[] }
  /** 对话里创建/展示例行（对齐 Grok Routines in transcript） */
  | { type: "routine"; taskId: string; name: string; when?: string; enabled?: boolean }
  /** 浏览器接管：用户完成验证码/SSO 后交还 bot（G11） */
  | { type: "takeover"; id: string; botId: string; reason?: string; answer?: string };

export interface FormField {
  key: string;
  label: string;
  type?: "text" | "textarea" | "email";
  placeholder?: string;
  required?: boolean;
  value?: string;
}

export interface SourceItem { title: string; url: string; snippet?: string }

export interface ConclusionTask { owner: string; ownerId?: string; task: string; done?: boolean; dispatched?: boolean }

export type MessageContent = string | ContentBlock[];

/** 消息 meta（V3）：模型/耗时/token */
export interface MessageMeta {
  /** 发给模型时按原样带上图片等块（工具循环里的当前问题） */
  inline?: boolean;
  /** 定时任务到点后发回原会话的结果（值为任务名） */
  scheduled?: string;
  /** 例行执行会话 id（sched-*），供「查看这次运行」 */
  runSessionId?: string;
  /** 例行结果帖所在会话，供运行页「回到结果」 */
  returnTo?: string;
  /** 安静运行（没有新内容），不进未读 */
  quiet?: boolean;
  /** bot.ask 委派留痕（同目标多阶段合成一张卡） */
  delegate?: {
    to: string;
    phase: "sent" | "replied" | "failed" | "cancelled";
    /** 同一次/同目标未收口链路 id */
    runId?: string;
    /** sent → cancelled×N → replied|failed */
    stages?: Array<{ phase: "sent" | "replied" | "failed" | "cancelled"; text: string; at: number }>;
  };
  /** G12：助手消息上的一个反应（再点取消 / 换一个替换） */
  reaction?: string;
  /** 该反应触发的继续/停下/同意是否已送达（同一种只送一次） */
  reactionDelivered?: boolean;
  /** bot 主动跟进（不是对用户消息的回复） */
  proactive?: boolean;
  /** 入站 Webhook 注入的用户消息 */
  webhook?: boolean;
  /** 入站优先级：普通等当前轮；紧急可打断 */
  priority?: "normal" | "urgent";
  /** 这一轮所有模型调用的用量合计（含推理预想、自检、工具轮、压缩） */
  /** cached：输入里命中前缀缓存的部分（DeepSeek 约 1/10 计费） */
  usage?: { input: number; output: number; calls: number; cached?: number };
  providerId?: string;
  model?: string;
  latencyMs?: number;
  tokensUsed?: number;
  streamed?: boolean;
  /** 群聊：这条是回应谁的（bot id 或 "user"） */
  replyTo?: string;
  /** 群聊：主持人的小结 / 结论；新建群欢迎房 */
  tag?: "summary" | "conclusion" | "group-welcome" | "call-summary";
  /** 回复后给用户的追问建议 */
  suggestions?: string[];
  /** 灵境 Presence 会话消息 */
  realm?: boolean;
  /** 合成语音本机路径（与 content 里 audio 块一致，便于检索） */
  audioPath?: string;
  /** 回复还没写完就落盘的草稿，结束后会去掉 */
  partial?: boolean;
  /** 上次运行异常退出/重启导致中断的未完成回复 */
  interrupted?: boolean;
  /** 桌宠空闲小事产出 */
  petIdleWork?: boolean;
  /** 桌宠陪伴消息来源（chat / work / appear 等） */
  companion?: string;
  /** 陪伴/空闲小事的生成途径（model / rule） */
  via?: string;
  /** M4：父会话已被软停后，独立存活的子 Bot 完成并自动回传的结果标记 */
  isolatedDelegation?: { fromBotId: string; viaBotId: string; runId: string };
}

export interface ChatMessage {
  id?: number;
  sessionId: string;
  from: string;
  to: string;
  role: "user" | "assistant" | "system";
  content: string | ContentBlock[];
  kind: "chat" | "bot-to-bot" | "event";
  createdAt: number;
  meta?: MessageMeta;
}

/** 取消息可投递给 LLM 的纯文本（数组时拼接 text/thinking 块） */
export function contentText(c: string | ContentBlock[]): string {
  if (typeof c === "string") return c;
  return c
    .map((b) => {
      if (b.type === "text") return b.text ?? "";
      if (b.type === "thinking") return null;
      if (b.type === "file") return `[附件 ${b.name}${b.textPath ? `，全文 ${b.textPath}` : ""}]`;
      if (b.type === "choice") {
        const opts = b.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join(" / ");
        return `[${b.mode === "confirm" ? "请用户确认" : "请用户选择"}] ${b.question}${b.detail ? `（${b.detail}）` : ""}${b.mode === "confirm" ? "" : ` 选项：${opts}`}${b.answer ? ` → 用户已选：${b.answer}` : ""}`;
      }
      if (b.type === "secret") return `[请用户填写密钥「${b.label}」(${b.name})${b.saved ? "，已保存" : ""}]`;
      if (b.type === "form") {
        const filled = b.answer
          ? Object.entries(b.answer).map(([k, v]) => `${k}=${v}`).join("；")
          : b.fields.map((f) => f.label).join("、");
        return `[请用户填写表单「${b.title}」] ${b.answer ? `→ 已填：${filled}` : `字段：${filled}`}`;
      }
      if (b.type === "conclusion") {
        return [`【讨论结论】${b.summary}`, ...b.decisions.map((d) => `- 决定：${d}`), ...b.tasks.map((t) => `- ${t.owner} 负责：${t.task}${t.done ? "（已完成）" : t.dispatched ? "（已分派）" : ""}`), ...(b.open ?? []).map((o) => `- 待定：${o}`)].join("\n");
      }
      if (b.type === "routine") {
        return `[例行「${b.name}」${b.when ? ` · ${b.when}` : ""}${b.enabled === false ? " · 已暂停" : ""}]`;
      }
      return null;
    })
    .filter((t): t is string => t !== null)
    .join("\n");
}

/** 消息是否含图片等非文本块 */
export function hasRichContent(c: string | ContentBlock[]): boolean {
  return Array.isArray(c) && c.some((b) => b.type !== "text" && b.type !== "thinking" && b.type !== "audio");
}

/** G12：线程运行态（内存，不落 sessions.json） */
export type ThreadRunState = "idle" | "running" | "waiting" | "stopped";

export interface Session {
  id: string;
  botId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** G1：归档标记（软归档，不进列表） */
  archived?: boolean;
  /** G1：消息总数（SessionIndex 维护） */
  messageCount?: number;
  /** G1：已压缩边界 seq（增量摘要去重） */
  lastSeq?: number;
  /** 压缩边界之前所有消息的累计摘要 */
  summary?: string;
  /** G1：token 估算（累计） */
  tokenEstimate?: number;
  /** 所属项目（共用项目指令和资料） */
  projectId?: string;
  /** G12：侧栏线程文件夹；删文件夹时置空 */
  folderId?: string | null;
  /** G12：覆盖 bot 默认模型；null/缺省 = 用 bot 的 */
  modelOverride?: { providerId: string; model: string } | null;
  /** G12：覆盖 bot 权限档；null/缺省 = 继承 */
  permissionMode?: "ask" | "auto" | "always" | null;
  /** 会话级独立绑定的工作工程目录（防止同一智能体在多会话并行不同项目时互相篡改全局 agentCwd 串仓） */
  projectRoot?: string | null;
  /** G12：分支父会话 */
  branchOf?: string | null;
  branchRootMsgId?: number | null;
  /**
   * G12：是否作为用户线程出现在侧栏。
   * 显式 false → 隐藏；缺省时按 id 前缀推断（sched/wh/b2b/plan/group 非用户线程）。
   */
  userThread?: boolean;
}

/** G12：一只 bot 下的线程归类 */
export interface ThreadFolder {
  id: string;
  botId: string;
  name: string;
  createdAt: number;
}

/** G1：搜索命中 */
export interface SearchHit {
  sessionId: string;
  botId: string;
  msgId: number;
  snippet: string;
  createdAt: number;
  role: string;
}


export interface PetState {
  botId: string;
  x: number;
  y: number;
  visible: boolean;
  /** G3：多显示器记忆 — 记录所在显示器 id，重启后恢复到同一屏幕 */
  displayId?: number;
  /** 窗口内纵向锚点：贴近屏幕上沿时自动切 top，气泡/面板向下展开，允许拖到屏幕最顶部 */
  anchor?: "bottom" | "top";
  /** G5.5：宠物成长经验（回复/任务完成触发，展示等级与经验条） */
  xp?: number;
}

export interface SkinExport {
  name: string;
  color?: string;
  desc?: string;
  fps: number;
  url?: string;
  rows: number;
  cols: number;
  cellW?: number;
  cellH?: number;
  /** 源 spritesheet 文件绝对路径 */
  path: string;
}

export interface MigrationPayload {
  format: "harness-bot-migration/v2";
  exportedAt: string;
  providers: Provider[];
  bots: Bot[];
  pets: PetState[];
  assets?: Record<string, string>;
  /** V2：全量迁移 */
  memory?: Record<string, MemoryEntry[]>;
  skills?: Record<string, string>;        // skill key -> SKILL.md 内容
  /** G5.5：社区宠物皮肤元数据 + 源文件路径，随迁移往返（导入端重建注册并复制文件） */
  skins?: Record<string, SkinExport>;
  tasks?: ScheduledTask[];
  /** G4：群组随迁移往返 */
  groups?: Group[];
  /** @deprecated 编排已下线；旧导出可能仍带此字段，导入时忽略 */
  plans?: unknown[];
  /** 普通配置（env.json） */
  env?: { key: string; value: string; label?: string; note?: string; botId?: string; updatedAt: number; updatedBy?: string }[];
  /** 项目与自定义指令；files 里的 path / textPath 是导出端的本机路径，导入时复制 */
  projects?: { id: string; name: string; instructions: string; files: Extract<ContentBlock, { type: "file" }>[]; createdAt: number; updatedAt: number }[];
  instructions?: { about?: string; style?: string };
  commandRules?: { botId: string; command: string; decision: "allow" | "deny"; createdAt: number }[];
  /** 密钥绑定本机钥匙串不能带走，只带名单，导入后提示重新填写 */
  secretNames?: { name: string; label?: string; note?: string; botId?: string; savedBy?: string }[];
}

// ---- V3 适配器抽象（对齐 CowAgent LLMModel）----

export interface ToolDescription {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface LLMRequest {
  model?: string;
  system?: string;
  history?: ChatMessage[];
  user?: string | ContentBlock[];
  tools?: ToolDescription[];
  temperature?: number;
  stream?: boolean;
}

export interface LLMResponse {
  content: ContentBlock[];
  raw?: unknown;
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
  model?: string;
  finishReason?: string;
}

export type StreamChunk = ContentBlock | { type: "done"; usage?: LLMResponse["usage"] } | { type: "error"; message: string };

// ---- Bot 底层运行时扩展 ----

export interface Skill {
  key: string;                 // 唯一标识（目录名）
  name: string;
  description: string;         // 给 LLM 看的能力描述（用于决定何时调用）
  path: string;                // SKILL.md 绝对路径
  body: string;                // 指令正文（渐进披露：只在需要时注入）
  enabled: boolean;
  always?: boolean;            // true = 总是注入
  requires?: string[];         // 依赖的命令
  owner?: string;              // 私有技能所属 bot id；空 = 所有 bot 共享
}

export interface MemoryEntry {
  id: string;
  botId: string;
  /** rule：用户给 bot 定的做事规范，始终注入；preference：偏好习惯；fact：稳定事实 */
  kind: "rule" | "preference" | "fact" | "summary" | "note" | "event";
  content: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  source?: string;             // 来源：sessionId 或 user
  /** G2：命名空间（bot:<id> | group:<name> | global）；缺省 = bot:<botId> */
  namespace?: string;
  /** G2：语义检索缓存向量（hash 或 OpenAI） */
  vector?: number[];
  /** G2：嵌入器标记（hash | openai） */
  vectorKind?: "hash" | "openai";
}

export interface ScheduledTask {
  id: string;
  botId: string;
  name: string;
  cron: string;                // 5 段 cron
  prompt?: string;              // 到期时给 bot 的指令（once 闹钟可省略）
  enabled: boolean;
  lastRunAt?: number;
  nextRunAt?: number;
  runCount: number;
  createdAt: number;
  /** V2-D：失败重试与日志 */
  maxRetries?: number;
  retryCount?: number;
  lastResult?: string;
  lastError?: string;
  lastRunLog?: string;
  /** G3：一次性闹钟（kind="once"） */
  kind?: "cron" | "once";
  alarmAt?: number;
  /** G3：到期是否推送到宠物气泡 */
  notifyPet?: boolean;
  /** once 任务到点时把 prompt 交给 bot 执行（而不只是闹钟提醒） */
  runPrompt?: boolean;
  /** once 任务执行后自动删除 */
  deleteAfterRun?: boolean;
  /** G3：一次性闹钟关联的会话 id（用于宠物「打开会话」跳转） */
  sessionId?: string;
  /** 关联技能（演示→例行、模板例行） */
  skillKey?: string;
  /** G23：例行执行完成后自动推送结果摘要到指定的外部消息渠道 ID 列表 */
  notifyChannelIds?: string[];
  /** 来源：聊天 / 演示 / 手动 / 模板 */
  source?: "manual" | "demo" | "chat" | "template";
  /**
   * 入站 Webhook 令牌：网关开启时 POST /routines/:token 可触发一次试跑。
   * 与出站 ConnectorStore.webhooks 不同。
   * 对齐 Grok：定时例行默认无此字段；Webhook 例行才开通。
   */
  webhookToken?: string;
  /**
   * 是否参与 cron/闹钟调度。默认 true。
   * false = 仅 Webhook 触发（到点不跑）；enabled=false 则定时与 Webhook 都暂停。
   */
  schedule?: boolean;
  /** 最近运行历史（上限由 Scheduler 裁剪） */
  history?: TaskRunLog[];
  /** 近一小时内真正开跑的时间戳，用来卡住每小时次数 */
  runStamps?: number[];
  /** away = 用户离开太久，调度器主动暂停 */
  pausedReason?: "away";
  /** IANA 时区（如 Asia/Shanghai）；空=本机墙钟 */
  timezone?: string;
  /** G12 L3：启动时对错过超过 12 小时的那次补跑一次 */
  catchUpOnStart?: boolean;
  /** G12 L4：重复例行记住上次结论（下次 prompt 附带前 2000 字） */
  rememberLast?: boolean;
  /** L4 落盘的上次可见结论 */
  lastConclusion?: string;
}

export interface ToolCall {
  id: string;
  tool: string;                // 技能 key 或内置工具名
  args: Record<string, unknown>;
}

/** 模型在「工具回合」请求调用的工具 */
export interface ToolInvocation {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface RuntimeResult {
  text: string;                // bot 最终回复
  toolCalls: ToolCall[];       // 本次回复前的工具调用记录
  memoryEvents?: MemoryEntry[]; // 本次产生的记忆事件（自动写入）
  usedSkills: string[];        // 实际用到的技能 key
  /** G3：富内容块（工具卡/代码/图片），供宠物/面板展示 */
  content?: ContentBlock[];
}

// ---- V2 扩展 ----

export interface AgentStatus {
  botId: string;
  state: "idle" | "running" | "waiting" | "error";
  lastRunAt?: number;
  lastError?: string;
  currentTask?: string;
  /** 正在哪个会话里干活；群聊发言时为 group-* */
  sessionId?: string;
}

export interface SkillUsageLog {
  key: string;
  botId: string;
  invokedAt: number;
  ok: boolean;
  outputPreview?: string;
}

export interface TaskRunLog {
  taskId: string;
  ranAt: number;
  ok: boolean;
  error?: string;
  prompt: string;
  /** quiet = 没有新内容（C4）；默认按 ok 推断 */
  status?: "ok" | "quiet" | "error";
}

// ---- G4 协作与编排 ----

/** 群组（与 core/group-registry.ts 的 Group 同构，供迁移序列化） */
export interface Group {
  id: string;
  name: string;
  members: string[];
  admin: string;          // "user" 或 bot id
  createdAt: number;
  settings?: { goal?: string; relay?: boolean; maxTurns?: number; moderator?: string; heldBotIds?: string[] };
}

/** 持久化一等公民部门（Department）定义：供组织架构师、侧边栏、全息团队地图与运行时调度共用 */
export interface DepartmentRecord {
  name: string;
  mission?: string;
  boundaryNote?: string;
  color?: string;
  defaultCwd?: string;
  updatedAt: number;
}

export interface OrgSnapshotBotEntry {
  bot: Bot;
  consentMode: "ask" | "auto" | "always";
  allowBrowser: boolean;
  cliAgentPaths: string[];
  termOpenPaths: string[];
}

/** 组织架构变更前自动落盘的可逆快照（支持一键回滚现网编制、权限、群聊、例行与流水线） */
export interface OrgDeploymentSnapshot {
  id: string;
  label: string;
  createdAt: number;
  bots: OrgSnapshotBotEntry[];
  departments: DepartmentRecord[];
  groups: Group[];
  taskIds: string[];
  pipelineIds: string[];
}

