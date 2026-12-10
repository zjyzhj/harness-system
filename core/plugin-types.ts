/**
 * G21 插件系统核心契约：
 * - 对标 DeepSeek Harness (Cordis) 可逆副作用微内核 + Capability Seams + Creator Mode
 * - 融合 VS Code activationEvents 按需懒激活 + Worker 沙箱隔离 + 六维安全权限清单
 */

export type DisposeFn = () => void;

export type PluginPermission =
  | "tools"
  | "hooks:read"
  | "hooks:intercept"
  | "skills"
  | "ui"
  | "commands"
  | "pipelines"
  | "scheduler"
  | "storage"
  | "llm:complete"
  | "fs:workspace"
  | "net"
  | `net:${string}`
  | `secrets:${string}`;

export type PluginActivationEvent =
  | "onStartup"
  | `onTool:${string}`
  | `onCommand:${string}`
  | `onPanel:${string}`
  | `onHook:${"beforePrompt" | "beforeTurn" | "beforeToolCall" | "afterToolCall" | "afterTurn"}`
  | `onPipeline:${string}`;

export type PluginCategory =
  | "tools"
  | "guardrails"
  | "ui-panels"
  | "automation"
  | "data"
  | "devtools";

export type PluginTrustTier =
  | "official"
  | "verified"
  | "community"
  | "local"
  | "workspace";

export type PluginExecutionMode = "worker" | "in-process";

export type PluginSideEffect = "none" | "write" | "network" | "exec";

export type PluginRuntimeStatus =
  | "active"
  | "lazy"
  | "disabled"
  | "needs_secret"
  | "untrusted_workspace"
  | "crashed"
  | "error";

export interface PluginConfigField {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "select";
  default?: string | number | boolean;
  description?: string;
  placeholder?: string;
  options?: Array<{ label: string; value: string }>;
}

export interface PluginSecretField {
  key: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  helpUrl?: string;
}

export interface PluginToolContribution {
  name: string;
  description: string;
  schema?: Record<string, unknown>;
  readOnly?: boolean;
  sideEffect?: PluginSideEffect;
  timeoutMs?: number;
}

export interface PluginCommandContribution {
  id: string;
  title: string;
  description?: string;
  slash?: string;
  shortcut?: string;
}

export interface PluginPanelContribution {
  id: string;
  title: string;
  slot: "stage" | "hub";
  entry: string;
  icon?: string;
  description?: string;
}

/** G23：受控声明式主界面状态条槽位（零 DOM 注入风险，停用/卸载自动撤除） */
export interface PluginStatusBarItem {
  id: string;
  text: string;
  badge?: string;
  tooltip?: string;
  tone?: "neutral" | "accent" | "success" | "warn";
  commandId?: string;
  panelId?: string;
}

/** G23：受控声明式聊天输入框快捷胶囊槽位 */
export interface PluginComposerAction {
  id: string;
  label: string;
  description?: string;
  commandId?: string;
  panelId?: string;
  prompt?: string;
}

export interface PluginManifest {
  apiVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  forkedFrom?: string;
  homepage?: string;
  repository?: string;
  license?: string;
  icon?: string;
  categories?: PluginCategory[];
  main: string;
  execution?: PluginExecutionMode;
  activationEvents?: PluginActivationEvent[];
  engines?: { harness?: string };
  provides?: string[];
  inject?: string[];
  permissions: PluginPermission[];
  configSchema?: PluginConfigField[];
  secrets?: PluginSecretField[];
  contributes?: {
    tools?: PluginToolContribution[];
    commands?: PluginCommandContribution[];
    panels?: PluginPanelContribution[];
    skills?: string[];
  };
}

export interface PluginToolExecContext {
  botId: string;
  botName?: string;
  sessionId?: string;
  originalText?: string;
  unattended?: boolean;
}

export interface PluginToolResult {
  output: string;
  openPanelId?: string;
}

export interface PluginToolDefinition extends PluginToolContribution {
  execute: (
    args: Record<string, unknown>,
    execCtx: PluginToolExecContext,
  ) => Promise<PluginToolResult | string> | PluginToolResult | string;
}

export interface BeforeTurnHookEvent {
  botId: string;
  botName: string;
  sessionId: string;
  text: string;
  unattended?: boolean;
}

export interface BeforeTurnHookResult {
  text?: string;
  block?: boolean;
  reason?: string;
}

export interface BeforePromptHookEvent {
  botId: string;
  botName: string;
  query: string;
  kind: "stable" | "volatile";
}

export interface BeforeToolCallHookEvent {
  botId: string;
  sessionId?: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface BeforeToolCallHookResult {
  args?: Record<string, unknown>;
  block?: boolean;
  reason?: string;
}

export interface AfterToolCallHookEvent {
  botId: string;
  sessionId?: string;
  tool: string;
  args: Record<string, unknown>;
  output: string;
  durationMs: number;
  ok: boolean;
}

export interface AfterToolCallHookResult {
  output?: string;
}

export interface AfterTurnHookEvent {
  botId: string;
  sessionId: string;
  text: string;
  reply: string;
  toolCount: number;
  durationMs: number;
}

export interface PluginHookMap {
  beforeTurn: (ev: BeforeTurnHookEvent) => Promise<BeforeTurnHookResult | void> | BeforeTurnHookResult | void;
  beforePrompt: (ev: BeforePromptHookEvent) => Promise<string | void> | string | void;
  beforeToolCall: (ev: BeforeToolCallHookEvent) => Promise<BeforeToolCallHookResult | void> | BeforeToolCallHookResult | void;
  afterToolCall: (ev: AfterToolCallHookEvent) => Promise<AfterToolCallHookResult | void> | AfterToolCallHookResult | void;
  afterTurn: (ev: AfterTurnHookEvent) => Promise<void> | void;
}

export type PluginHookName = keyof PluginHookMap;

export interface PluginFetchResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
  json?: unknown;
}

export interface HarnessPluginContext {
  readonly pluginId: string;
  readonly manifest: PluginManifest;
  readonly signal: AbortSignal;
  /** Cordis 式可逆副作用：返回清理函数，插件停用/热重载时按 LIFO 逆序自动执行 */
  effect(setup: () => DisposeFn | void): DisposeFn;
  /** Capability Seam：向内核与其他插件提供命名服务 */
  provide<T = unknown>(serviceName: string, impl: T): DisposeFn;
  /** Capability Seam：消费内核或前置插件提供的服务 */
  inject<T = unknown>(serviceName: string): T | undefined;
  tools: {
    register(def: PluginToolDefinition): DisposeFn;
  };
  hooks: {
    on<K extends PluginHookName>(
      event: K,
      handler: PluginHookMap[K],
      opts?: { priority?: number },
    ): DisposeFn;
  };
  commands: {
    register(cmd: PluginCommandContribution & {
      run: (args?: Record<string, unknown>) => Promise<string | void> | string | void;
    }): DisposeFn;
  };
  ui: {
    registerPanel(panel: PluginPanelContribution): DisposeFn;
    onRpc(
      method: string,
      handler: (params: Record<string, unknown>) => Promise<unknown> | unknown,
    ): DisposeFn;
    emit(event: string, payload: unknown): void;
    /** G23：更新或清除主界面底部/输入框状态条声明式徽标（传 null 清除） */
    setStatusBar?(item: PluginStatusBarItem | null): void;
    /** G23：注册聊天输入框上方快捷胶囊动作（随插件停用/卸载自动摘除） */
    registerComposerAction?(action: PluginComposerAction): DisposeFn;
  };
  pipelines: {
    emit(eventKey: string, payload: Record<string, unknown>): Promise<{ triggered: number }>;
  };
  scheduler: {
    every(intervalMs: number, fn: () => Promise<void> | void): DisposeFn;
  };
  storage: {
    get<T = unknown>(key: string, fallback?: T): T;
    set(key: string, value: unknown): void;
    delete(key: string): void;
    all(): Record<string, unknown>;
  };
  config: {
    get<T = unknown>(key: string, fallback?: T): T;
    all(): Record<string, unknown>;
  };
  secrets: {
    get(key: string): string | undefined;
    has(key: string): boolean;
  };
  fs: {
    readText(relPath: string): string;
    writeText(relPath: string, content: string): void;
    list(relPath?: string): string[];
  };
  fetch(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
  ): Promise<PluginFetchResponse>;
  llm: {
    complete(req: { system?: string; user: string }): Promise<string>;
  };
  log: {
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
  };
}

export interface PluginModuleExports {
  default?: (ctx: HarnessPluginContext) => Promise<void> | void;
  apply?: (ctx: HarnessPluginContext) => Promise<void> | void;
  healthcheck?: (ctx: HarnessPluginContext) => Promise<{ ok: boolean; message: string } | boolean>;
  migrate?: (
    prevVersion: string,
    nextVersion: string,
    storage: HarnessPluginContext["storage"],
  ) => Promise<void> | void;
}

export interface PluginScanFinding {
  severity: "info" | "warn" | "high";
  code: string;
  file: string;
  line?: number;
  message: string;
  suggestedPermission?: PluginPermission;
}

export interface PluginScanReport {
  safe: boolean;
  riskLevel: "low" | "medium" | "high";
  findings: PluginScanFinding[];
}

export interface PluginHumanizedDiagnostic {
  summary: string;
  suggestion: string;
  rawError: string;
  missingPermission?: PluginPermission;
  fixableByAi: boolean;
  at: number;
}

export interface PluginLogEntry {
  at: number;
  level: "info" | "warn" | "error";
  message: string;
}

export interface PluginTelemetry {
  loadTimeMs?: number;
  activatedAt?: number;
  toolCalls: number;
  hookCalls: number;
  rpcCalls: number;
  errors: number;
  timeouts: number;
  avgLatencyMs: number;
  lastActiveAt?: number;
}

export interface PluginHealthReport {
  ok: boolean;
  message: string;
  checkedAt: number;
  latencyMs: number;
}

export interface InstalledPluginView {
  id: string;
  manifest: PluginManifest;
  dir: string;
  source: "official" | "registry" | "github" | "npm" | "local_link" | "bundle" | "workspace" | "created";
  sourceRef?: string;
  trustTier: PluginTrustTier;
  signatureVerified?: boolean;
  sha256?: string;
  enabled: boolean;
  workspaceTrusted?: boolean;
  executionMode: PluginExecutionMode;
  status: PluginRuntimeStatus;
  registeredTools: Array<{ name: string; exposedName: string; description: string; conflictRenamed?: boolean }>;
  registeredHooks: PluginHookName[];
  registeredCommands: PluginCommandContribution[];
  registeredPanels: PluginPanelContribution[];
  registeredSkills: string[];
  missingSecrets: string[];
  configuredSecrets: string[];
  configValues: Record<string, unknown>;
  telemetry: PluginTelemetry;
  diagnostic?: PluginHumanizedDiagnostic;
  lastHealth?: PluginHealthReport;
  scanReport?: PluginScanReport;
  logs: PluginLogEntry[];
  hasUpdate?: boolean;
  latestVersion?: string;
  devWatch?: boolean;
}

export interface MarketplacePluginEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  categories: PluginCategory[];
  trustTier: PluginTrustTier;
  icon?: string;
  badgeText?: string;
  badgeColor?: string;
  popular?: boolean;
  downloads?: number;
  permissions: PluginPermission[];
  highlights: string[];
  homepage?: string;
  repository?: string;
  downloadUrl?: string;
  npmPackage?: string;
  githubRepo?: string;
  sha256?: string;
  signature?: string;
  registryId: string;
  contributesSummary: {
    tools: string[];
    hooks: string[];
    panels: string[];
    skills: string[];
    commands: string[];
  };
}

export interface MarketplaceRegistrySource {
  id: string;
  name: string;
  indexUrl: string;
  builtin?: boolean;
  enabled: boolean;
  trusted?: boolean;
  lastSyncedAt?: number;
  lastError?: string;
  itemCount?: number;
}

/** 第 1 阶：零代码可视化插件拼装器输入规格 */
export interface NoCodePluginSpec {
  id?: string;
  name: string;
  description: string;
  author?: string;
  icon?: string;
  category?: PluginCategory;
  /** 1) 可视化 HTTP API 工具列表 */
  httpTools?: Array<{
    name: string;
    description: string;
    method: "GET" | "POST" | "PUT" | "DELETE";
    urlTemplate: string;
    headers?: Record<string, string>;
    secretKey?: string;
    secretHeader?: string;
    queryParams?: Array<{ name: string; description: string; required?: boolean }>;
    bodyTemplate?: string;
  }>;
  /** 2) 提示词规则护栏 / 上下文注入 */
  promptRule?: {
    enabled: boolean;
    kind: "stable" | "volatile";
    content: string;
  };
  /** 3) 输出关键词安全/合规过滤（afterToolCall） */
  outputFilter?: {
    enabled: boolean;
    blockedKeywords: string[];
    replacement?: string;
  };
  /** 4) 声明式右侧舞台可视化面板 */
  panel?: {
    enabled: boolean;
    title: string;
    layout: "requests_log" | "checklist" | "metrics";
    checklistItems?: string[];
  };
  /** 5) 随包快捷指令 */
  slashCommand?: {
    slash: string;
    title: string;
    promptToSend: string;
  };
}
