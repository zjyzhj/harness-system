// RuntimeDeps / RuntimeOptions：BotRuntime 的依赖与每轮选项
import type { Bot, ContentBlock, MessageMeta, SourceItem } from "../types";
import type { ConsentCenter } from "../consent-center";
import type { AuditLog } from "../audit-log";
import type { ImageGenConfig } from "../image-tool";
import type { Store } from "../store";
import type { ProviderCenter } from "../provider-center";
import type { MemorySystem } from "../memory-system";
import type { SkillRegistry } from "../skill-registry";
import type { SystemKit } from "../system-kit";
import type { SystemAccess } from "../system-access";
import type { ToolExecutor } from "../tool-executor";
import type { ToolOutcome as RegOutcome } from "../tool-registry";
import type { OfflinePersona } from "../offline-persona";
import type { McpClient } from "../mcp-client";
import type { Scheduler } from "../scheduler";
import type { GroupRegistry } from "../group-registry";
import type { SecretStore } from "../secret-store";
import type { EnvStore } from "../env-store";
import type { DemoSkillEngine } from "../demo-skill";
import type { Vault } from "../vault";
import type { ConnectorStore } from "../connectors";

export interface RuntimeDeps {
  store: Store;
  providers: ProviderCenter;
  memory: MemorySystem;
  skills: SkillRegistry;
  system?: SystemKit;
  systemAccess?: SystemAccess;
  executor?: ToolExecutor;
  offline?: OfflinePersona;
  mcp?: McpClient;
  /**
   * 管理本软件的 MCP server 列表（写入 config.json 的 mcpServers 并热重连）。
   * 有了它 bot 才能在对话里安装 / 删除 MCP，而不必让用户去翻配置文件路径。
   */
  mcpManage?: {
    list(): Array<{ id: string; name: string; command?: string; args?: string[]; url?: string; tools: number; error?: string }>;
    /** 若磁盘 config 与内存不一致（例如 bot 用 shell 改了 config.json），重读并热重连；返回是否发生了重载 */
    resync?(): Promise<{ reloaded: boolean; count: number }>;
    add(server: { id?: string; name: string; command?: string; args?: string[]; url?: string; env?: Record<string, string> }): Promise<{ id: string; name: string; tools: number; error?: string }>;
    remove(idOrName: string): Promise<{ removed: string } | { error: string }>;
  };
  /** bot 间通信：from 向名为 target 的 bot 提问并拿到回复；depth 与 callChain 防止循环委派 */
  askBot?: (
    from: Bot,
    target: string,
    message: string,
    depth: number,
    parentSessionId?: string,
    signal?: AbortSignal,
    callChain?: string[],
    onProgress?: (note: string) => void,
  ) => Promise<string>;
  tasks?: Pick<Scheduler, "create" | "listForBot" | "delete"> & Partial<Pick<Scheduler, "list">>;
  /** 软件里不归 runtime 管的现状：项目等（main 提供） */
  appFacts?: () => { projects: { name: string; instructions?: string }[] };
  groups?: GroupRegistry;
  /** 以 from 的身份在软件里的群聊发言：mode="notify" 0ms 纯动态广播（默认），mode="discuss" 才唤醒群成员讨论 */
  groupPost?: (
    from: Bot,
    group: string,
    message: string,
    signal?: AbortSignal,
    opts?: { mode?: "notify" | "discuss"; maxTurns?: number },
  ) => Promise<
    { ok: true; group: string; replies: { name: string; text: string }[]; reason: string; joined?: boolean; mode?: "notify" | "discuss" } | { ok: false; error: string }
  >;
  /** 确认系统通知能弹（必要时发一条并触发授权）；false = 没权限，到点只能在聊天里提醒 */
  notifyCheck?: (title: string, body: string) => Promise<boolean>;
  secrets?: SecretStore;
  /** 环境配置（非敏感的接口地址、账号名、环境变量等） */
  env?: EnvStore;
  /** bot 的工作目录根（每个 bot 一个子目录，fs.write 可写） */
  workspaceRoot?: string;
  /** 软件数据目录（活动账本等）；缺省时 sys.activity 不可用 */
  harnessHome?: string;
  /** bot 通过 app.* / skill.* 改了软件里的数据：通知界面刷新 */
  onAppChanged?: (what: string) => void;
  /** 工具创建 bot 后：主进程刷新侧栏并跳到欢迎会话 */
  onBotCreated?: (ev: { botId: string; sessionId: string }) => void;
  /** 对话中唤起 AI 场景组织架构师工作台（由用户确认边界与优化后再落盘） */
  onOpenOrgArchitect?: (ev: { scenario: string }) => void;
  // 桌宠不进 RuntimeDeps — 见 core/pet/sidecar.ts → attachPetEntertainment
  /** 演示→技能：录制本机工具轨迹（可选；无则 demo.* 不可用） */
  demo?: DemoSkillEngine;
  /** 文件改动快照库（使 cli.agent / opencode-sdk 改码与 fs.write/edit 统一纳入右侧 Diff 与一键撤销） */
  checkpoints?: import("../file-checkpoint").FileCheckpointStore;
  /** 本机保险库聚合（只读 list/contact；无则 vault.* 不可用） */
  vault?: Vault;
  /** 出站 Webhook 登记；有则开放 webhook.list / add / remove / post */
  connectors?: ConnectorStore;
  /** 编码工作线（bot + 工程目录）。无则派工不续会话、聊天不带摘要 */
  codingThreads?: import("../coding-thread").CodingThreadStore;
  /** 编码进程在不在。无则每次派工都是一次性启动 */
  codingPresence?: import("../coding-presence").CodingPresence;
  /** bot 内部浏览器。无则 browser.* 不可用 */
  browserPresence?: import("../browser-presence").BrowserPresence;
  /** G12-N：本机 Mac 独占锁；电脑操控 / 截屏前占用 */
  hostLock?: import("../host-lock").HostLock;
  /** Vault Login（密码只进 SecretStore）；无则 browser.fillLogin 不可用 */
  logins?: import("../login-store").LoginStore;
  /** 语义回想：返回注入上下文的一节（没开 / 没命中返回空串）；excludeSession 是当前会话（已在历史里） */
  recall?: (bot: Bot, query: string, excludeSession?: string) => Promise<string>;
  /** 本地文件夹知识库 RAG（增量索引 + 精确行号检索） */
  knowledgeBase?: import("../local-rag").LocalKnowledgeBase;
  /** Bot 执行复杂多步任务时实时推送任务清单进度给前端顶部进度面板 */
  onPlanUpdate?: (ev: { sessionId: string; botId: string; title?: string; steps: Array<{ title: string; status: "pending" | "in_progress" | "done" | "skipped" | "failed" }> }) => void;
  /** G17：Multica 式任务看板（存在时向 Bot 开放 issue.* 原生工具） */
  issues?: import("../issue-board").IssueBoard;
  /** G17：当 Bot 创建并 autoStart 或 handoff 任务时，由宿主拉起目标 Bot 执行 */
  onIssueDispatch?: (issueId: string) => void;
  /** G17+：当配置了独立审阅官（reviewerBotId）的任务单进入 in_review 时，由宿主自动拉起审阅官核查 */
  onIssueReviewDispatch?: (issueId: string) => void;
  /** Wave 2：预算熔断 / 飞行模式 / 影子演练 / 分层路由治理器 */
  governor?: import("../budget-governor").BudgetGovernor;
  /** 三级认知模型与成熟 Coding CLI 健康熔断智能路由器 */
  smartRouter?: import("../smart-router").SmartRouter;
  /** 会话级结构化任务进度账本（跨多轮与上下文压缩持久保持步骤状态） */
  todoLedger?: import("../turn-todo").SessionTodoLedger;
  /** 通用交付契约库（MissionContract：单一真相源，Default-FAIL，自动投影到 Todo 与看板） */
  missions?: import("../mission-contract").MissionContractStore;
  /** 全局异步人工拍板收件箱（human.decision 一等公民工具后端） */
  decisions?: import("../decision-inbox").DecisionInboxStore;
  /** 新建异步拍板项时的即时 UI 通知回调 */
  onDecisionCreated?: (item: import("../decision-inbox").HumanDecisionItem) => void;
  /** 通用本地共享资源互斥锁（防设备/仓/浏览器并发踩踏） */
  resourceLocks?: import("../resource-lock").ResourceLockManager;
  /** 可选：通用多模态视觉验收器回调（对任意视觉/截图/海报/PDF 产物按 rubric 打分） */
  evaluateVisual?: import("../verify-pipeline").VisualEvaluatorFn;
  /** 群聊决议拉取回调（供 group.compile_to_mission 工具将群决议一键编入交付契约） */
  getGroupDecisions?: (groupNameOrId: string) => { groupId: string; groupName: string; decisions: string[] } | null;
  /** 出站与工具返回 DLP 脱敏网关（防密钥泄漏给云端模型或外发渠道） */
  dlp?: import("../dlp-guard").DlpGuard;
  /** Dry-Run 影子演练真实暂存队列（支持 Diff 预览与一键批准执行） */
  dryRunStage?: import("../dry-run-stage").DryRunStage;
  /** 影子演练暂存项变更回调（通知前端弹出预览审阅卡片） */
  onDryRunStaged?: (item: import("../dry-run-stage").DryRunItem) => void;
  /** Shell / Coding CLI 执行前自动拍摄 APFS CoW 工作区快照 */
  onAutoSnapshot?: (workspaceDir: string, label: string) => Promise<void>;
  /** 无头官方 SDK / 外部 Coding CLI 实时执行日志广播（同步刷新右侧「终端」可视化面板） */
  onCodingOutput?: (ev: {
    botId: string;
    cwd: string;
    program: { kind: "agent"; cli: string };
    phase: "starting" | "busy" | "idle" | "exited";
    screenTail: string;
  }) => void;
  /** 今日累计 Token 用量查询（供预算熔断器实时校验） */
  getTodayTokens?: () => number;
  /** 每轮结束时上报这一轮的模型用量（主进程汇总成每日统计） */
  onUsage?: (u: { botId: string; providerId: string; model?: string; input: number; output: number; calls: number; cached: number; estimated?: boolean }) => void;
  /** 图片生成接口配置（未配置时 image.* 工具提示用户去设置） */
  imageConfig?: () => ImageGenConfig | null;
  /** 授权中心：MCP 工具、内网地址、工作区外文件、改共享技能都要过它 */
  consent?: ConsentCenter;
  audit?: AuditLog;
  /** G21：Cordis 式可逆插件微内核（挂载生命周期 Hooks、动态插件工具与 AI Creator 工具链） */
  plugins?: import("../plugin-kernel").PluginKernel;
  /** G21：四源联邦插件市场（供智能体检索推荐市场插件） */
  pluginMarketplace?: import("../plugin-marketplace").PluginMarketplace;
  /**
   * 动作落地判决（可选）。生产默认走模型对照事实；单测可注入，避免假 provider 联网挂死。
   * facts 为 buildActionGroundingFacts 的纯文本。
   */
  judgeAction?: (input: { reply: string; facts: string }) => Promise<{ ok: boolean; issues: string[] }>;
}

export type ToolOutcome = RegOutcome;

export interface RuntimeOptions {
  maxToolRounds?: number;        // 最多工具调用轮数
  injectMemory?: boolean;        // 是否注入记忆
  injectSkills?: boolean;        // 是否注入技能描述
  budgetTokens?: number;         // G1：上下文 token 预算（默认 8000）
  depth?: number;                // bot 间转发深度（用户直聊为 0）
  callChain?: string[];          // bot 间调用链（botId[]），用于拦截 A→B→A 环路
  signal?: AbortSignal;          // 停止生成
  skipUserRecord?: boolean;      // 群聊：用户消息已由调用方记录，只记 bot 回复
  /** 记忆提取用的用户原话（text 里带了群聊规则等包装时传）；null = 这一轮不从用户话里提取 */
  memoryText?: string | null;
  /** 回复里出现「完成/成功」时自动记事件（群聊里 bot 互相聊天时关掉） */
  autoEventMemory?: boolean;
  /** 额外写进这条回复 meta 的字段（群聊的 replyTo / tag） */
  meta?: Partial<MessageMeta>;
  /** 深度思考：换推理模型，没有推理模型时让模型先在 <think> 里分析 */
  think?: boolean;
  /** 全局 / 项目自定义指令 */
  extraSystem?: string;
  /** 无人值守（定时任务 / 自动执行）：没有用户能回答提问 / 确认 */
  unattended?: boolean;
  /** 内部：本轮走原生 function calling（影响工具说明的写法） */
  nativeTools?: boolean;
  /** 内部：本轮为瞬态只读 Subagent（Explore / Oracle），仅暴露只读检索工具且不触发额外记忆落盘 */
  readOnlySubagent?: boolean;
  /** 内部：本轮智能路由强制指定的认知层（fast / coding / oracle） */
  cognitiveTier?: "fast" | "coding" | "oracle";
  /** 内部：当前会话 ID（供易变上下文精准注入该会话的 Todo 结构化进度账本） */
  sessionId?: string;
  /** G12-M：检查器诊断（重连 / 引擎），不进气泡 */
  onDiag?: (ev: { kind: "reconnect" | "engine" | "error"; title: string; detail?: string }) => void;
}

/** 一轮回复里共享的状态：联网来源按出现顺序编号，正文用 [n] 引用 */
export interface TurnCtx {
  sources: SourceItem[];
  userImages?: ContentBlock[];
  signal?: AbortSignal;
  unattended?: boolean;
  /** 当前会话（B5 资源租约） */
  sessionId?: string;
  /** bot 间调用链（防 A→B→A 循环委派） */
  callChain?: string[];
  /** 长工具运行中刷新卡片摘要（如 cli.agent 进度尾） */
  onToolProgress?: (text: string) => void;
  /** 本轮已自动拍过 APFS 快照的目录（同轮不重复拍） */
  snapshottedDirs?: Set<string>;
  /** 仅用于用户显式批准一条 Dry-Run 暂存项后跳过 Dry-Run 拦截执行 */
  bypassDryRun?: boolean;
  /** 本轮最近一次未修复的编译/测试/验证失败（用于 todo.write 硬门禁防虚标 done） */
  verifyFailure?: { tool: string; snippet: string } | null;
}
