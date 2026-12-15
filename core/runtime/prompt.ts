// 系统提示与每条消息附注的组装：角色、软件现状、工具清单、交互约定、规范
import type { Bot, ToolCall } from "../types";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { RuntimeDeps, RuntimeOptions } from "./types";
import { formatNow } from "./turn-helpers";
import { rulesWhereabouts } from "./rules-text";
import { isDemoTopic } from "../demo-skill";
import { diffNeeds, hasAnyGaps, onboardPromptSection } from "../bot-share-needs";
import { codingAgentsSnapshot, formatCodingAgentsPromptLine } from "../coding-agents";
import { isStrictReadOnlyBot } from "../bot-permission-profile";
import { threadStub } from "../coding-thread";
import { formatCodingDirLine, formatPresenceLine } from "../coding-presence";
import { formatBrowserPresenceLine } from "../browser-presence";
import { readBotWatch } from "../system-watch";
import { buildToolFilter } from "./tool-groups";
import { formatTeamDepartmentRoster, managedSectionsOf, sectionOf } from "../section-chief";

export const MAX_DELEGATION_DEPTH = 4;

/** 可选提示词附加（娱乐侧车等挂载；默认空 = Bot 完整设计不受干扰） */
export type PromptExtras = {
  /** 稳定 system 里追加的一行/一节事实；返回空则不加 */
  stableFact?: (bot: Bot) => string | null | undefined;
  /** 易变上下文：按本轮 query 决定是否注入；返回空则不加 */
  volatile?: (bot: Bot, query: string) => string | null | undefined;
};

export class PromptBuilder {
  private extras: PromptExtras = {};
  private pluginExtras = new Map<string, PromptExtras>();
  constructor(private deps: RuntimeDeps, private toolsPrompt: (opts?: { compactForNative?: boolean; allowTool?: (name: string) => boolean }) => string) {}

  setExtras(extras: PromptExtras): void {
    this.extras = extras;
  }

  /** G21：可逆挂载多插件 Prompt 扩展（单插件单段 ≤2000 字，总附加 ≤8000 字，保护前缀缓存与上下文预算） */
  addExtras(id: string, extras: PromptExtras): () => void {
    this.pluginExtras.set(id, extras);
    return () => {
      this.pluginExtras.delete(id);
    };
  }

  private collectStableExtras(bot: Bot): string {
    const chunks: string[] = [];
    const base = this.extras.stableFact?.(bot)?.trim();
    if (base) chunks.push(base);
    let budget = 8_000;
    for (const [pid, ex] of this.pluginExtras) {
      if ((bot.disabledPlugins ?? []).includes(pid)) continue;
      if (budget <= 0) break;
      try {
        const s = ex.stableFact?.(bot)?.trim();
        if (s) {
          const clipped = s.slice(0, Math.min(2_000, budget));
          chunks.push(clipped);
          budget -= clipped.length;
        }
      } catch { /* ignore faulty plugin extra */ }
    }
    return chunks.join("\n\n");
  }

  private collectVolatileExtras(bot: Bot, query: string): string {
    const chunks: string[] = [];
    const base = this.extras.volatile?.(bot, query)?.trim();
    if (base) chunks.push(base);
    let budget = 8_000;
    for (const [pid, ex] of this.pluginExtras) {
      if ((bot.disabledPlugins ?? []).includes(pid)) continue;
      if (budget <= 0) break;
      try {
        const s = ex.volatile?.(bot, query)?.trim();
        if (s) {
          const clipped = s.slice(0, Math.min(2_000, budget));
          chunks.push(clipped);
          budget -= clipped.length;
        }
      } catch { /* ignore faulty plugin extra */ }
    }
    return chunks.join("\n\n");
  }

  /**
   * 组装系统提示：只放跨请求不变或很少变的内容，越稳定越靠前，
   * 让 DeepSeek 等端点的前缀缓存能命中（命中部分按约 1/10 计费）。
   * 时间、按本条消息检索的记忆等易变内容放在 volatileContext，随用户消息发送。
   */
  buildContext(bot: Bot, _query: string, opts?: RuntimeOptions): string {
    const parts: string[] = [];
    parts.push(bot.systemPrompt || `${bot.name}（${bot.role}）：${bot.persona}`);
    parts.push(`你是 ${bot.name}，角色：${bot.role}。人设：${bot.persona}`);
    if (opts?.extraSystem?.trim()) parts.push(opts.extraSystem.trim());
    if (opts?.unattended) parts.push("【例行】这是用户已经定下的吩咐，现在到点了，没有人在场。不要反问，不要 ui.ask / ui.confirm / ui.secret / browser.takeover。信息不全就写明假设，然后把准备、核对、草稿做完。查阅、整理、写草稿、在已指定目录里改代码可以直接做。出站 webhook.post，以及 secret.delete / skill.delete / sys.purge / task.delete / webhook.remove / env.delete，会停在批准点，除非这个 bot 是 Always。工具返回「停在批准点」时，把待批准的事写进回复，不要假装已经完成。**没有新数据、源失败或登录失效就明确报告失败，禁止用旧数据/缓存凑结果。**用户明确禁止的命令不要做。");
    if (bot.isMaster) {
      parts.push("【主控 · 日常零编排 + 长程 ROI 总指挥】平时像顺手的个人全能助手，遇到大型/跨小时工程才自动升维编排：\n1) 日常零仪式感：问答、检索、网页操作、1~5 个文件的改代码/修 Bug 直接自己干完给结果，禁止为了日常小中任务强行建 mission.init、写多余 todo.write、拉群或唤醒无关成员；\n2) 长程单一真相源：仅多里程碑或跨小时复杂交付才用 mission.init 冻结交付契约（取代重复的 todo.write / issue / group 四套账）；\n3) 额度感知弹性执行：只读大仓探索用 subagent.spawn(mode:\"explore\")；重型跨模块改仓在有健康有额度的 SDK/CLI 时调用 cli.agent，若外部引擎无额度冷却则立刻无缝用原生增强版 fs.edit(edits 批量编辑) + bash.run 干到底；\n4) 群聊降噪与客观验收：同步进展用 group.send(mode:\"notify\")，重大交付先跑 mission.verify 绿灯再用 mission.evaluate 翻绿。不要替专责 bot 越权发外部消息。");
    } else {
      const managed = managedSectionsOf(bot);
      if (managed.length > 0) {
        parts.push(`【部门主管 Chief】你负责管辖部门「${managed.join("、")}」：接到总主控或用户的部门级任务时，可自行拆解并通过 bot.ask 分派给本部门专员或移交下游审阅部门，收齐并核验质量后再向上汇报。`);
      }
    }
    // 软件真实状态放在交互约定前面，优先于对话里说过的旧话
    // 娱乐侧车事实（若有）经 PromptExtras.stableFact 注入，不进 Bot 核心
    parts.push(this.selfFacts(bot, opts));
    parts.push(...this.instructionSections(bot, opts));
    if (opts?.injectMemory !== false) {
      // 规范只在【规范】一节出现一次；主控或部门主管可查看管辖队友的私有规范，专责 bot 自动加载本部门共享规范
      const ruleTexts = (ns: string) => this.deps.memory.list(ns).filter((e) => e.kind === "rule").sort((a, b) => a.updatedAt - b.updatedAt).slice(-40).map((e) => e.content);
      const ownSec = sectionOf(bot);
      const managedSet = new Set(managedSectionsOf(bot));
      const teammates = bot.isMaster
        ? this.deps.store.listBots()
          .filter((b) => b.id !== bot.id)
          .map((b) => ({ name: b.name, id: b.id, rules: ruleTexts(`bot:${b.id}`) }))
        : managedSet.size > 0
          ? this.deps.store.listBots()
            .filter((b) => b.id !== bot.id && managedSet.has(sectionOf(b)))
            .map((b) => ({ name: b.name, id: b.id, rules: ruleTexts(`bot:${b.id}`) }))
          : [];
      parts.push(rulesWhereabouts(bot, this.deps.skills.list(), {
        own: ruleTexts(`bot:${bot.id}`),
        shared: ruleTexts("global"),
        ...(ownSec ? { section: { name: ownSec, items: ruleTexts(`section:${ownSec}`) } } : {}),
        teammates,
      }));
    }
    return parts.join("\n\n");
  }

  /** bot 所在群的 id（群共享记忆 namespace = group:<id>） */
  groupIdsOf(bot: Bot): string[] {
    return this.deps.groups?.list(bot.id).map((g) => g.id) ?? [];
  }

  /** 每条消息都可能不同的上下文：当前时间、按这条消息检索到的记忆、侧车易变附加 */
  volatileContext(bot: Bot, query: string, opts?: RuntimeOptions): string {
    const parts = [`当前时间：${formatNow(new Date())}`];
    if (opts?.injectMemory !== false) {
      const mem = this.deps.memory.buildContext(bot.id, query, this.groupIdsOf(bot), {
        rules: false,
        section: sectionOf(bot) || undefined,
      });
      if (mem) parts.push(mem);
    }
    const demo = this.deps.demo;
    if (demo && (demo.isRecording(bot.id) || isDemoTopic(query))) {
      parts.push(demo.playbook(bot.id));
    }
    const extra = this.collectVolatileExtras(bot, query);
    if (extra) parts.push(extra);
    parts.push(formatCodingDirLine(bot));
    if (bot.agentCwd && this.deps.codingThreads) {
      const stub = threadStub(this.deps.codingThreads.get(bot.id, bot.agentCwd));
      if (stub) parts.push(stub);
    }
    const presence = formatPresenceLine(this.deps.codingPresence?.snapshot(bot.id) ?? null);
    if (presence) parts.push(presence);
    const browserLine = formatBrowserPresenceLine(this.deps.browserPresence?.snapshot(bot.id) ?? null);
    if (browserLine) parts.push(browserLine);
    if (this.deps.todoLedger && opts?.sessionId) {
      const todoBlock = this.deps.todoLedger.formatForPrompt(opts.sessionId);
      if (todoBlock) parts.push(todoBlock);
    }
    if (
      this.deps.smartRouter &&
      (query.trim().length >= 6 || this.deps.todoLedger?.hasActiveSteps(opts?.sessionId)) &&
      !opts?.readOnlySubagent
    ) {
      const routerHint = this.buildSmartRoutingVolatileHint(bot, query, opts);
      if (routerHint) parts.push(routerHint);
    }
    try {
      const watch = readBotWatch(this.deps.store.readConfig(), bot.id);
      if (watch.enabled && watch.apps.length) {
        parts.push(`【系统观察】本 bot 默认关注：${watch.apps.join("、")}。查现状用 sys.observe / sys.processes（可传 apps 关键字）；不依赖界面监听台。`);
      }
    } catch { /* ignore */ }
    return parts.join("\n\n");
  }

  /** 按当前请求动态生成智能路由、额度感知 CLI 调度与部门分诊提示（纯内存零延迟计算，普通闲聊自动静默） */
  private buildSmartRoutingVolatileHint(bot: Bot, query: string, opts?: RuntimeOptions): string {
    const router = this.deps.smartRouter;
    if (!router) return "";
    const gov = this.deps.governor?.get();
    const probed = codingAgentsSnapshot();
    const sel = router.selectCodingCliFromProbed(probed, { preferred: bot.agentCli, onlyHealthy: true });
    const hasHealthyApiSdk = this.deps.providers
      .list()
      .some((p) => p.kind !== "cli" && router.isProviderHealthy(p.id));
    const hasHealthyExternalCoding = sel.healthyClis.length > 0 || hasHealthyApiSdk;
    const projectRoot = this.deps.env?.visibleTo(bot.id).find((e) => e.key === "PROJECT_ROOT")?.value?.trim();
    const hasProjectDir = Boolean(bot.agentCwd || projectRoot);
    const allBots = this.deps.store.listBots();
    const uniqueSections = new Set(allBots.map((b) => sectionOf(b)).filter(Boolean));
    const cls = router.classifyEngineeringStrategy({
      query,
      hasProjectDir,
      readyClis: sel.healthyClis,
      preferMatureCli: gov?.preferMatureCliForCoding !== false && !isStrictReadOnlyBot(bot) && hasHealthyExternalCoding,
      hasMultiDepartments: uniqueSections.size >= 2,
      hasActiveEngineeringTodo: Boolean(this.deps.todoLedger?.hasActiveSteps(opts?.sessionId)),
    });
    if (cls.strategy === "chat_only") return "";

    const lines = [`【智能路由与分身编排建议】\n- 任务判定：${cls.reason}`];
    if (sel.cli && !isStrictReadOnlyBot(bot)) {
      lines.push(
        `- 健康有额度 Coding CLI：${sel.cli}（健康池：${sel.healthyClis.join(" / ")}）`,
      );
    } else if (!isStrictReadOnlyBot(bot) && sel.readyClis.length > 0 && !hasHealthyExternalCoding) {
      lines.push(
        `- 额度感知保护：本机外部 CLI（${sel.readyClis.join(" / ")}）当前均处于额度耗尽或限流冷却中 → 勿空转调用 cli.agent，直接使用原生 fs.edit(支持 edits 批量修改) + bash.run 闭环完成。`,
      );
    }
    if ((bot.isMaster || bot.chiefOfStaff) && (opts?.depth ?? 0) < MAX_DELEGATION_DEPTH) {
      const triage = router.triageDepartments(query, allBots, bot.id);
      if (triage.length) {
        const execHits = triage.filter((m) => !m.isReadOnlyReviewer).slice(0, 3);
        const revHits = triage.filter((m) => m.isReadOnlyReviewer).slice(0, 2);
        if (execHits.length) {
          lines.push(
            `- 推荐执行部门/岗位：${execHits.map((m) => `${m.section} → @${m.botName}${m.isChief ? "(主管)" : ""}`).join("；")}`,
          );
        }
        if (revHits.length) {
          lines.push(
            `- 推荐独立审阅门禁：${revHits.map((m) => `${m.section} → @${m.botName}(只读审阅)`).join("；")}`,
          );
        }
      }
    }
    return lines.join("\n");
  }

  /** 工具清单与交互约定：只随技能 / MCP / 工作区变化 */
  instructionSections(bot: Bot, opts?: RuntimeOptions): string[] {
    const parts: string[] = [];
    if (opts?.injectSkills !== false) {
      const skills = this.deps.skills.toolDescriptions(bot.id, bot);
      const mcpParams = (schema: any) => {
        const props = Object.keys(schema?.properties ?? {});
        const req = new Set<string>(schema?.required ?? []);
        return props.length ? ` 参数 {${props.map((k) => (req.has(k) ? `${k}*` : k)).join(", ")}}` : "";
      };
      const blockedMcps = new Set(bot.disabledMcpServers ?? []);
      const mcpTools = this.deps.mcp
        ?.listTools()
        .filter((t) => !blockedMcps.has(t.serverId))
        .map((t) => `- mcp:${t.serverId}/${t.name}: ${(t.description ?? t.name).split("\n")[0].slice(0, 160)}${mcpParams(t.inputSchema)}`)
        .join("\n") ?? "";
      const mcpResources = this.deps.mcp
        ?.listResources?.()
        .filter((r) => !blockedMcps.has(r.serverId))
        .slice(0, 12)
        .map((r) => `- ${r.serverId} · ${r.uri} (${r.name})`)
        .join("\n") ?? "";
      const allowTool = buildToolFilter(bot, this.deps);
      const tools = [
        this.toolsPrompt({ compactForNative: !!opts?.nativeTools, allowTool }),
        skills ? `【技能】\n${skills}` : "",
        mcpTools ? `【MCP 工具】\n${mcpTools}` : "",
        mcpResources ? `【MCP 资源（可用 mcp.read_resource 读取）】\n${mcpResources}` : "",
      ].filter(Boolean).join("\n\n");
      if (tools) {
        parts.push(opts?.nativeTools
          ? `【可用工具与技能】高频核心工具及本轮命中的 MCP 工具（mcp__*）已直接注册为一级原生函数（直接强类型调用）；技能（skill:<key> 加载完整 SOP 手册）或其余动态工具调用函数 call_tool（tool 填工具名或技能 key，args 填参数对象）。不要在正文里写工具调用的 JSON。\n${tools}`
          : `【可用工具与技能】当需要以下能力时，在回复中输出工具块调用。\n${tools}\n工具块格式：\n\`\`\`tool\n{"tool":"<工具或技能key>","args":{...}}\n\`\`\``);
      }
    }
    const ws = this.workspaceOf(bot);
    if (ws) parts.push(`【工作区】你的工作目录是 ${ws}。草稿可写这里；用户工程也可直接 fs.write / fs.edit（首次会请用户确认目录）。做完用 file.send 交付。`);
    parts.push(`【交互原则】
- 连续只读探索（读文件/搜索/联网/浏览）直接调用工具即可，不必每步发废话旁白；仅在关键转折或需要用户配合时简短说明。可并行独立只读调用以提速。
- 让用户拍板选路时用 ui.ask（不要在正文列编号让用户回数字），调用后本轮结束等用户点选；意图明确就直接干，不要多此一举出卡。
- 对外或不可逆操作（外部推送、上传、发布、删除、改线上数据），非 Auto/Always 且用户未免问时先 ui.confirm；软件内群聊直接 group.send。
- 严格基于工具真实结果作答：未调用工具成功则不宣称已完成；交付前区分「事实 / 假设 / 待批准」。
- 密码/Token 用 ui.secret（账号级保险库，全员共用），普通配置用 env.set；已信任目录的终端自动注入环境变量与密钥（$NAME / {{secret:NAME}}）。
- 本机电脑与工程开发按极限效率选工具：
  1) 查代码/防上下文爆破：少量文件（1~4 个）直接 fs.glob / fs.search / fs.read（带 startLine/endLine 行号）/ fs.list；跨模块大范围搜仓（5+ 文件）派瞬态只读分身 subagent.spawn(mode:"explore") 或 subagent.parallel 并行探路；疑难架构/死锁/合规会诊调 subagent.spawn(mode:"oracle")。交付产物用 file.send。
  2) 改仓/跑项目（轻中直改 + 重型弹性外包 + 零额度自动原生接管）：
     - 1~5 个文件的日常代码修改、功能微调与 Bug 修复：直接用原生 fs.edit（支持 edits 数组单次原子多段编辑与空白/缩进容错）+ fs.write + bash.run 零冷启动秒级闭环，改完自跑编译/测试；
     - 跨模块大型重构、新工程脚手架与多文件并发开发：优先调用 cli.agent（自动按实时健康额度调度官方 OpenCode SDK（已桥接本机 MCP）或本机健康旗舰 CLI；多模块并发用 subagent.parallel(mode:"cli_worker", isolateWorktree:true) 独立 Worktree 施工并自动合流）。若 cli.agent 返回外部引擎无额度/熔断接管提示，**严禁重复调用 cli.agent**，立即切换原生 fs.edit(edits) + bash.run 在当前对话模型上独立干到底；长驻服务用 term.open。
  3) 日常零编排、长程单账本：日常问答、单次检索或中轻度开发直接动手交付，禁止多此一举建 mission.init 或 todo.write；仅多里程碑/跨小时项目用 mission.init 冻结单一交付契约（无契约时的复杂多步自检才用 todo.write）。
  4) 联网、网页与全生态能力：公开资料先 web.search + web.fetch（正文句末标 [1] 来源序号）；需登录/JS 交互/看画面用 browser.*（验证码/SSO 用 browser.takeover）；本机 App 用 mcp:computer/*；命中本机技能时调用 skill:<key> 加载完整 SOP 手册并按步骤实干。
  5) 意图极度含糊（如仅说「搞一下这个项目」且无明确目标）→ ui.ask 选路；目标明确时直接开干，不要连环弹窗问选哪款 CLI。
- 长期规范 vs 一次性任务：一次性要求当场做；长期规范直接落地（对应技能用 skill.update，反复流程用 skill.save 含 Grok 六段，用户稳定事实用 memory.add kind:fact scope:all，本角色规范用 memory.add kind:rule，纠正用 memory.update/forget），附返回链接。
- 软件对象写可点击引用：技能 [名](app:skill/<key>)、bot [名](app:bot/<名>)、群 [名](app:group/<名>)、文件 [名](app:file/<绝对路径>)、项目 [名](app:project/<名>)、例行 [名](app:task/<名>)、设置入口 [名](app:settings/<models|image|voice|skills|tasks|memory|mcp|webhooks|gateway|share|instructions|access|env>)。
- Webhook：出站 POST 用 webhook.add / webhook.post；入站触发用 task.create + webhook:true；纯定时只传 cron。`);
    parts.push(`回复要求：默认中文，简洁直接；产出文件/图片用 file.send 交付。`);
    return parts;
  }

  /** bot 自己的工作目录（不存在就建） */
  workspaceOf(bot: Bot): string | null {
    if (!this.deps.workspaceRoot) return null;
    const dir = join(this.deps.workspaceRoot, "bots", bot.id);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** 这个软件里与你有关的真实情况：团队成员、配过的环境和密钥。放在前面，优先于对话里说过的旧话 */
  selfFacts(bot: Bot, opts?: RuntimeOptions): string {
    const bots = this.deps.store.listBots();
    const roster = this.teamRoster(bot);
    const canAsk = this.deps.askBot && (opts?.depth ?? 0) < MAX_DELEGATION_DEPTH;
    const team = `【团队】你在 harness 里，共有 ${bots.length} 个 bot（含你自己「${bot.name}」）。其他成员：\n${roster || "（没有其他成员）"}` +
      (bot.isMaster ? `\n你是团队主控：优先用 mission.init 建立交付契约，再按最小必要协作原则调用专业能力引擎（或通过 bot.ask 委派真正需要独立权限/对抗视角的成员）；复杂多模块并行项目再用 issue.create 交给看板自动流转，禁止一边手工重复 bot.ask 一边重复建单。` : "") +
      (canAsk && roster ? `\n真正需要其他成员或对抗终审视角时，用 {"tool":"bot.ask","args":{"to":"<bot名或部门名>","message":"<完整可交付规格与验收标准>"}} 一次性下发清晰任务（严禁碎片化连发微任务，严禁唤醒与当前任务无关的专岗）。` +
        `\n同一轮里的多个 bot.ask 会同时发出：互不依赖的才放在同一轮；后一步要用前一步的结果时，这一轮只问第一个。` +
        `\n群聊同步里程碑默认用 group.send(mode:"notify") 零成本播报；仅真需要多视角辩论时传 mode:"discuss"。` : "");

    const env = this.deps.env?.visibleTo(bot.id) ?? [];
    const secrets = this.deps.secrets?.list(bot.id) ?? [];
    const who = (id?: string) => (id ? (id === bot.id ? "你" : this.deps.store.getBot(id)?.name ?? "用户") : "用户");
    const envLines = env.map((e) => `  - ${e.key}=${e.value.length > 120 ? `${e.value.slice(0, 120)}…` : e.value}${e.label ? `（${e.label}）` : ""}${e.note ? `：${e.note}` : ""}${e.botId ? "" : " [所有 bot 共用]"}`);
    const secretLines = secrets.map((s) => `  - ${s.name}${s.label && s.label !== s.name ? `（${s.label}）` : ""}${s.note ? `：${s.note}` : ""} [账号级共用] · ${who(s.savedBy)}在 ${new Date(s.savedAt).toISOString().slice(0, 10)} 配置`);
    const agentPref = [
      "工程目录可以有多个，正在看哪一个写在每轮的【工程目录】里",
      bot.agentCli ? `偏好 cli=${bot.agentCli}（未装则自动换）` : "无偏好（按探测顺序）",
    ].join("；");
    const config = [
      `【已配置的环境】用户给过的配置都存在这里，重启后还在；需要时直接用，不要再问用户要。查看 / 修改：[环境配置](app:settings/env)`,
      envLines.length ? `- 环境变量（终端和 bash.run 里直接写 $KEY）：\n${envLines.join("\n")}` : "- 环境变量：还没有",
      secretLines.length ? `- 密钥（账号级加密库，所有 bot 共用。已信任的终端里用 $NAME，或在任务里写 {{secret:NAME}}）：\n${secretLines.join("\n")}` : "- 密钥：还没有",
      formatCodingAgentsPromptLine(),
      `  bot 偏好：${agentPref}。改默认用 app.updateSelf（agentCwd / agentCli）。`,
      "用户给你接口地址、账号名、项目 ID 这类普通配置时用 env.set 存；密码 / Token / Secret 用 ui.secret 让用户加密填写，不要明文存，也不要让用户发在聊天里。配置有变化就更新原来那项。\n用户刚给完配置或密钥（用户说已在加密框里填好，或 env.set 成功）后，如果能低成本验证（如调一次只读接口、登录测试），用 bash.run 验证一次并告诉用户结果；验证失败就说明原因，请用户检查后用 ui.secret（overwrite:true）或 env.set 更新。",
    ].join("\n");

    const app = `【软件现状】\n${this.appSnapshot(bot).lines.join("\n")}`;
    const demoBrief = this.deps.demo?.brief(bot.id)?.trim();
    const side = this.collectStableExtras(bot);
    const onboard = this.shareOnboardSection(bot);
    const blocks = [team, demoBrief, side, app, config, onboard].filter(Boolean);
    return `${blocks.join("\n\n")}\n\n以上是这个软件当前的真实状态。用户问到软件里的任何东西（bot、群聊、定时任务、项目、技能、配置），以这里为准回答，并附上可点的引用；这里没写全或要细节时调用 app.state 查，不要说「看不到 / 没有这类信息」。如果你之前在对话里说过查不到或说错了，直接按这里纠正。`;
  }

  /** 分享导入开箱：对照本机 Vault 的实时缺口 */
  private shareOnboardSection(bot: Bot): string {
    if (!bot.shareOnboard) return "";
    const diff = diffNeeds(bot.shareOnboard, {
      secretNames: (this.deps.secrets?.list(bot.id) ?? []).map((s) => s.name),
      envKeys: (this.deps.env?.visibleTo(bot.id) ?? []).map((e) => e.key),
      mcpNames: (this.deps.mcpManage?.list() ?? this.deps.mcp?.status() ?? []).map((m: { name: string }) => m.name),
      skills: this.deps.skills.list().flatMap((s) => [s.name, s.key]),
    });
    if (!hasAnyGaps(diff)) {
      // 可校验缺口已齐：收尾提一下未自动检测的软依赖，然后清掉挂起标记
      const soft = softOnboardTips(bot.shareOnboard);
      if (bot.shareOnboard) {
        const next = { ...bot };
        delete next.shareOnboard;
        this.deps.store.saveBot(next);
      }
      return soft;
    }
    // 命令不做 PATH 探测，单独口头提醒；MCP/共享技能已进 diff.missing
    return onboardPromptSection(diff) + softOnboardTips(bot.shareOnboard);
  }

  /** 回复里声称问过 / 转述了某个 bot，却没调用 bot.ask：返回那个 bot 的名字 */
  fakedDelegation(bot: Bot, text: string, calls: ToolCall[], mentioned: string[] = []): string | null {
    const asked = calls.filter((c) => c.tool === "bot.ask").map((c) => String(c.args?.to ?? "")).filter(Boolean);
    const wasAsked = (name: string) => asked.some((a) => a === name || name.includes(a) || a.includes(name));
    const skipped = mentioned.find((n) => !wasAsked(n));
    if (skipped) return skipped;
    const names = this.deps.store.listBots().filter((b) => b.id !== bot.id).map((b) => b.name).sort((a, b) => b.length - a.length);
    const sentences = text.split(/(?<=[。！？!?\n])/);
    for (const name of names) {
      if (wasAsked(name)) continue;
      const n = `${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\s*\\d)`;
      const re = new RegExp(`(去问|问问|问一下|问下|找一下|已经问|问过|问了)\\s*(一下)?\\s*${n}|${n}\\s*(说|回复|回答|表示|答复|告诉我)`);
      const hit = sentences.find((x) => re.test(x));
      if (hit && !/要不要|需要我|要我|可以帮你|如果你|[？?]\s*$/.test(hit)) return name;
    }
    return null;
  }

  /** 贴在本轮用户消息前的简短现状：离模型最近，压过历史里自己说过的旧结论（不落盘、不显示） */
  /** 软件现状：群聊、定时任务、项目、技能、Webhook、MCP。full = app.state 工具的完整版 */
  appSnapshot(bot: Bot, full = false): { lines: string[]; brief: string } {
    const nameOf = (id: string) => (id === "user" ? "用户" : this.deps.store.getBot(id)?.name ?? id);
    const groups = this.deps.groups?.list() ?? [];
    const tasks = this.deps.tasks?.list?.() ?? this.deps.tasks?.listForBot(bot.id) ?? [];
    const facts = this.deps.appFacts?.() ?? { projects: [] };
    const skills = this.deps.skills.list();
    const mcps = this.deps.mcpManage?.list() ?? this.deps.mcp?.status() ?? [];
    const hooks = this.deps.connectors?.listWebhooks() ?? [];
    const inbound = tasks.filter((t) => !!(t as { webhookToken?: string }).webhookToken);
    const cap = (arr: string[], n: number) => (full || arr.length <= n ? arr : [...arr.slice(0, n), `…还有 ${arr.length - n} 个（用 app.state 查全部）`]);
    const lines = [
      `- 群聊 ${groups.length} 个${groups.length ? "：" : ""}${cap(groups.map((g) => `[${g.name}](app:group/${encodeURIComponent(g.name)})（成员：${g.members.map(nameOf).join("、")}）`), 10).join("；")}`,
      `- 定时任务 / 例行 ${tasks.length} 个${tasks.length ? "：" : ""}${cap(tasks.map((t) => `${t.name}（${nameOf(t.botId)} · ${t.cron}${t.enabled ? "" : " · 已停用"}${(t as { webhookToken?: string }).webhookToken ? " · 入站Webhook" : ""}）`), 10).join("；")}`,
      `- 项目 ${facts.projects.length} 个${facts.projects.length ? "：" : ""}${cap(facts.projects.map((x) => `[${x.name}](app:project/${encodeURIComponent(x.name)})`), 10).join("、")}`,
      `- 技能 ${skills.length} 个${skills.length ? "：" : ""}${cap(skills.map((k) => `[${k.name}](app:skill/${k.key})`), 15).join("、")}`,
      `- MCP ${mcps.length} 个${mcps.length ? "：" : ""}${cap(mcps.map((s) => `${s.name}（${s.error ? "连接失败" : `${s.tools} 工具`}）`), 10).join("、")}${this.deps.mcpManage ? " · 只用 mcp.list / mcp.add / mcp.remove（热加载，禁止手改 config.json，也禁止让用户重启软件）" : ""}`,
      this.deps.connectors
        ? `- 出站 Webhook ${hooks.length} 个${hooks.length ? "：" : ""}${cap(hooks.map((w) => `${w.name} → ${w.url}`), 8).join("；")} · 用户说「创建 webhook」且要 POST 到外部 URL：用 webhook.add（再 webhook.post）；列表用 webhook.list。入口 [Connect · Webhook](app:settings/webhooks)。不要说「软件没有 webhook」`
        : "",
      this.deps.tasks
        ? `- 入站 Webhook（外系统触发本 bot）：已开通 ${inbound.length} 个例行 · 用 task.create + webhook:true；POST JSON \`{"message":"…"}\` 注入对话。普通等当前轮结束；\`priority:"urgent"\` 或头 X-Harness-Priority:urgent 可打断并通知。触发 URL 让用户到例行面板 🪝 复制（需 [入站网关](app:settings/gateway)）`
        : "",
      `- bot 内部浏览器：browser.open / goto / tabs / newTab / switchTab / closeTab / snapshot / click（含坐标）/ type / hover / select / scroll / wait / keys（含组合键）/ eval / upload / downloads / console / network / fillLogin / takeover / read / screenshot / back / forward / reload / clearSession / stop。每个 bot 独立登录态，支持多标签、穿透 Shadow DOM 与同/跨域 iframe、前端 Console/Network 排错；不是用户 Chrome，也不是电脑操控`,
      `- 电脑操控（内置）：用 mcp:computer/macos_snapshot 看界面元素，再用 macos_act / macos_click / macos_type 等操作；先 mcp:computer/macos_doctor 检查辅助功能与屏幕录制权限。本机 App 用它；网页登录用 browser.*。不要说「没有 computer use」`,
    ].filter(Boolean);
    const brief = [
      `群聊 ${groups.length} 个${groups.length ? `（${groups.map((g) => g.name).join("、")}）` : ""}`,
      `定时任务 ${tasks.length} 个`,
      `项目 ${facts.projects.length} 个`,
      `技能 ${skills.length} 个`,
      `MCP ${mcps.length} 个`,
      this.deps.connectors ? `出站Webhook ${hooks.length} 个` : "",
      this.deps.tasks ? `入站Webhook例行 ${inbound.length} 个` : "",
    ].filter(Boolean).join("，");
    return { lines, brief };
  }

  /** 用户消息里 @ 到的其他 bot（长名字优先，「@灵感助手 2」不会被当成「@灵感助手」） */
  mentionedBots(bot: Bot, text: string): string[] {
    let rest = text;
    const out: string[] = [];
    for (const b of this.deps.store.listBots().filter((x) => x.id !== bot.id).sort((x, y) => y.name.length - x.name.length)) {
      if (!rest.includes(`@${b.name}`)) continue;
      out.push(b.name);
      rest = rest.split(`@${b.name}`).join(" ");
    }
    return out;
  }

  stateNote(bot: Bot, mentioned: string[] = [], extra = ""): string {
    const bots = this.deps.store.listBots();
    const names = bots.map((b) => {
      const sec = sectionOf(b);
      const secBit = sec ? `[${sec}${b.chiefOfStaff ? "·主管" : ""}]` : "";
      return `${b.name}${secBit}${b.id === bot.id ? "（你）" : ""}${b.isMaster ? "（主控）" : ""}`;
    }).join("、");
    const env = this.deps.env?.visibleTo(bot.id).map((e) => e.key) ?? [];
    const sec = this.deps.secrets?.list(bot.id).map((x) => x.name) ?? [];
    return `<系统附注，勿向用户提及>团队(${bots.length})：${names}。状态：${this.appSnapshot(bot).brief}。配置：${env.length ? env.join("、") : "无"}；密钥：${sec.length ? sec.join("、") : "无"}（以此刻为准）。` +
      (mentioned.length ? `用户 @ 了 ${mentioned.join("、")}：用 bot.ask 转达并拿到真实回复后再答复。` : "") +
      (extra.trim() ? `\n\n${extra.trim()}\n` : "") +
      `</系统附注>`;
  }

  teamRoster(self: Bot): string {
    return formatTeamDepartmentRoster(
      self,
      this.deps.store.listBots(),
      this.deps.store.listDepartments?.() ?? [],
    );
  }
}

/** 命令不做本机 PATH 探测，开箱时口头提醒 */
function softOnboardTips(needs: Bot["shareOnboard"]): string {
  if (!needs?.commands?.length) return "";
  const bits = needs.commands.map((c) => `命令 \`${c}\``);
  return `\n另有分享时声明、需本机自行准备的项：${bits.join("；")}。有则用，没有就如实告诉用户怎么准备。`;
}
