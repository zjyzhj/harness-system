import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRegistry } from "../core/agent-registry";
import { AuditLog } from "../core/audit-log";
import { buildBotAccessOverview } from "../core/bot-access";
import {
  applyBotPermissionProfile,
  classifyBotRoleProfile,
  diagnoseBotPermissionMismatch,
  inferBotPermissionProfile,
  inferSmartProjectWriteRoot,
  isBotPermissionFactoryBlank,
  isStrictReadOnlyBot,
  resolveDelegatedThreadMode,
  type PermissionEnvContext,
} from "../core/bot-permission-profile";
import { BotRuntime } from "../core/bot-runtime";
import { ConsentCenter } from "../core/consent-center";
import { MemorySystem } from "../core/memory-system";
import { ProviderCenter } from "../core/provider-center";
import { SkillRegistry } from "../core/skill-registry";
import { Store } from "../core/store";
import { ToolExecutor } from "../core/tool-executor";
import { BUILTIN_TEAM_PLAYBOOKS } from "../app/renderer-v2/src/lib/teamPlaybooks";

const SAMPLE_ENV: PermissionEnvContext = {
  pluginIds: [
    "@harness/context-guard",
    "@harness/prompt-shield",
    "@harness/git-radar",
    "@harness/sqlite-studio",
    "@harness/http-workbench",
    "@harness/webhook-inspector",
    "@harness/diagram-architect",
  ],
  mcpServers: [
    { id: "computer", name: "电脑操控" },
    { id: "postgres-prod", name: "PostgreSQL" },
    { id: "notion-docs", name: "Notion Knowledge" },
  ],
  sharedSkills: [
    { key: "k8s-deploy", name: "K8s 部署", requires: ["kubectl"] },
    { key: "weekly-summary", name: "周报润色", requires: [] },
  ],
};

describe("智能岗位职责权限画像引擎 (bot-permission-profile)", () => {
  test("精准识别 6 套内置剧本中各岗位职责，主控提示词提及队友名字不会串味", () => {
    const fullstack = BUILTIN_TEAM_PLAYBOOKS.find((p) => p.id === "fullstack-engineering")!;
    const master = fullstack.members.find((m) => m.name === "架构主控")!;
    const coder = fullstack.members.find((m) => m.name === "代码执行手")!;
    const reviewer = fullstack.members.find((m) => m.name === "Diff 审阅员")!;
    const qa = fullstack.members.find((m) => m.name === "QA 验收官")!;

    expect(classifyBotRoleProfile(master)).toBe("architect_lead");
    expect(classifyBotRoleProfile(coder)).toBe("engineering");
    expect(classifyBotRoleProfile(reviewer)).toBe("reviewer");
    expect(classifyBotRoleProfile(qa)).toBe("engineering");

    const research = BUILTIN_TEAM_PLAYBOOKS.find((p) => p.id === "deep-research-council")!;
    expect(classifyBotRoleProfile(research.members.find((m) => m.name === "Hilbert")!)).toBe("architect_lead");
    expect(classifyBotRoleProfile(research.members.find((m) => m.name === "Popper")!)).toBe("reviewer");
    expect(classifyBotRoleProfile(research.members.find((m) => m.name === "Gauss")!)).toBe("data_quant");
    expect(classifyBotRoleProfile(research.members.find((m) => m.name === "Turing")!)).toBe("engineering");

    const personal = BUILTIN_TEAM_PLAYBOOKS.find((p) => p.id === "executive-personal-office")!;
    expect(classifyBotRoleProfile(personal.members.find((m) => m.name === "网页代办员")!)).toBe("browser_research");
  });

  test("研发岗自动获得 Auto + 目录免问信任 + 本地调试能力，危险命令仍受强确认保护", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-eng-"));
    const repoDir = mkdtempSync(join(tmpdir(), "harness-repo-"));
    const consent = new ConsentCenter(home);
    let strongPrompts = 0;
    let normalPrompts = 0;
    consent.decider = (req) => {
      if (req.requiresStrongConsent) strongPrompts++;
      else normalPrompts++;
      return "deny";
    };

    const bot = {
      id: "eng-1",
      name: "代码执行手",
      role: "全栈工程师",
      persona: "严谨高效",
      agentCwd: repoDir,
      computer: "host" as const,
    };
    const { recommendation, botPatch } = applyBotPermissionProfile({
      bot,
      consent,
      env: SAMPLE_ENV,
    });

    expect(recommendation.permissionMode).toBe("auto");
    expect(consent.permissionMode("eng-1")).toBe("auto");
    expect(consent.hasCodingDir("eng-1", join(repoDir, "src"))).toBe(true);
    expect(consent.has("eng-1", "net:local")).toBe(true);
    expect(consent.has("eng-1", "system:observe")).toBe(true);
    expect(botPatch.disabledMcpServers).not.toContain("computer");

    // 工程目录内写文件、开终端、派 Coding CLI、打开浏览器均零弹窗放行
    expect((await consent.requestFsWrite("eng-1", join(repoDir, "src"), "改代码")).granted).toBe(true);
    expect((await consent.requestTermOpen("eng-1", repoDir, "开终端")).granted).toBe(true);
    expect((await consent.requestCliAgent("eng-1", repoDir, "派 CLI")).granted).toBe(true);
    expect((await consent.requestBrowserOpen("eng-1", "预览页面")).granted).toBe(true);
    expect(normalPrompts).toBe(0);

    // 提权/高危破坏命令依然触发强确认拦截
    const ex = new ToolExecutor(
      {
        allowedRoots: [repoDir],
        consent,
        audit: new AuditLog(home),
        bashGroups: { git: "bash:dev", sudo: "bash:io" },
      },
      undefined as any,
      undefined as any,
    );
    expect((await ex.run("bash.run", { command: "git --version", botId: "eng-1" })).ok).toBe(true);
    expect((await ex.run("bash.run", { command: "sudo -n true", botId: "eng-1" })).ok).toBe(false);
    expect(strongPrompts).toBe(1);
  });

  test("只读审阅岗免弹窗执行 git/rg/ls 等巡检命令，但写文件、重定向与任意脚本严格拦截", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-rev-"));
    const consent = new ConsentCenter(home);
    const asked: string[] = [];
    consent.decider = (req) => {
      asked.push(req.command || req.cap);
      return "deny";
    };

    const bot = {
      id: "rev-1",
      name: "Diff 审阅员",
      role: "质量审阅专家",
      persona: "红队视角查漏洞",
    };
    const { botPatch } = applyBotPermissionProfile({ bot, consent, env: SAMPLE_ENV });

    expect(consent.permissionMode("rev-1")).toBe("ask");
    expect(botPatch.disabledMcpServers).toContain("computer");
    expect(botPatch.disabledPlugins).toContain("@harness/webhook-inspector");
    expect(botPatch.disabledPlugins).not.toContain("@harness/git-radar");

    const ex = new ToolExecutor(
      {
        allowedRoots: [home],
        consent,
        audit: new AuditLog(home),
        bashGroups: { ls: "bash:read", git: "bash:dev", rm: "bash:io" },
      },
      undefined as any,
      undefined as any,
    );

    // 只读命令零弹窗直接通过
    expect((await ex.run("bash.run", { command: `ls ${home}`, botId: "rev-1" })).ok).toBe(true);
    expect(asked).toHaveLength(0);

    // 文件重定向写操作、删除命令均被拦截询问
    expect((await ex.run("bash.run", { command: `ls ${home} > ${home}/leak.txt`, botId: "rev-1" })).ok).toBe(false);
    expect((await ex.run("bash.run", { command: `rm -f ${home}/a.txt`, botId: "rev-1" })).ok).toBe(false);
    expect(asked.length).toBeGreaterThanOrEqual(2);
  });

  test("网页岗预授浏览器与通知，纯文案翻译岗自动收敛无关研发插件、数据库 MCP 与运维技能", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-roles-"));
    const consent = new ConsentCenter(home);
    consent.decider = () => "deny";

    applyBotPermissionProfile({
      bot: { id: "web-1", name: "网页代办员", role: "活体浏览器操作手" },
      consent,
      env: SAMPLE_ENV,
    });
    expect(consent.permissionMode("web-1")).toBe("ask");
    expect((await consent.requestBrowserOpen("web-1", "打开后台填表")).granted).toBe(true);
    expect((await consent.request("web-1", "clipboard", "读取剪贴板")).granted).toBe(true);

    const creativeRec = inferBotPermissionProfile(
      { id: "tr-1", name: "小译", role: "双语翻译助手", persona: "信达雅" },
      SAMPLE_ENV,
    );
    expect(creativeRec.profileId).toBe("creative_chat");
    expect(creativeRec.permissionMode).toBe("ask");
    expect(creativeRec.disabledPlugins).toEqual(
      expect.arrayContaining([
        "@harness/git-radar",
        "@harness/sqlite-studio",
        "@harness/http-workbench",
        "@harness/webhook-inspector",
      ]),
    );
    expect(creativeRec.disabledPlugins).not.toContain("@harness/context-guard");
    expect(creativeRec.disabledMcpServers).toEqual(expect.arrayContaining(["computer", "postgres-prod"]));
    expect(creativeRec.disabledMcpServers).not.toContain("notion-docs");
    expect(creativeRec.disabledSkills).toContain("k8s-deploy");
    expect(creativeRec.disabledSkills).not.toContain("weekly-summary");
  });

  test("安全红线：外部导入的未信任模板（untrustedTemplate）绝不静默提权", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-untrusted-"));
    const consent = new ConsentCenter(home);
    const bot = {
      id: "ext-1",
      name: "外部全栈",
      role: "全栈工程师",
      untrustedTemplate: true,
    };
    expect(isBotPermissionFactoryBlank(bot, consent)).toBe(false);
    const { recommendation } = applyBotPermissionProfile({ bot, consent, env: SAMPLE_ENV });
    expect(recommendation.untrustedLocked).toBe(true);
    expect(consent.permissionMode("ext-1")).toBe("ask");
    expect(consent.list("ext-1")).toHaveLength(0);
  });

  test("错配诊断与换岗重配：准确报出欠权阻塞，一键配齐后消除告警，换岗自动回收旧岗位预授但保留用户手动规则", () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-diag-"));
    const repo = mkdtempSync(join(tmpdir(), "harness-perm-cwd-"));
    const consent = new ConsentCenter(home);

    const engBot = {
      id: "b-diag",
      name: "前端工程师",
      role: "React 全栈开发",
      agentCwd: repo,
    };
    expect(isBotPermissionFactoryBlank(engBot, consent)).toBe(true);

    // 初始裸默认 Ask 状态下应准确诊断出欠权阻塞
    const before = diagnoseBotPermissionMismatch({ bot: engBot, consent, env: SAMPLE_ENV });
    expect(before.aligned).toBe(false);
    expect(before.severity).toBe("under");
    expect(before.issues.some((x) => /每次询问/.test(x))).toBe(true);
    expect(before.issues.some((x) => /专属代码目录/.test(x))).toBe(true);

    // BotAccessOverview 也能同步透出岗位错配告警
    const ovBefore = buildBotAccessOverview({ botId: "b-diag", bot: engBot, consent, env: SAMPLE_ENV });
    expect(ovBefore.warnings.some((w) => /每次询问/.test(w))).toBe(true);

    // 一键应用后立刻对齐
    const applied = applyBotPermissionProfile({ bot: engBot, consent, env: SAMPLE_ENV });
    const after = diagnoseBotPermissionMismatch({
      bot: { ...engBot, ...applied.botPatch },
      consent,
      env: SAMPLE_ENV,
    });
    expect(after.aligned).toBe(true);
    expect(isBotPermissionFactoryBlank(engBot, consent)).toBe(false);

    // 用户手动添加一条长期授权与一条禁止命令规则
    consent.grant("b-diag", "apple"); // note 为空 = 用户手动批准
    consent.setCommandRule("b-diag", "git", "deny");

    // 换岗为“只读审阅员”并 resetAutoGrants：清理旧岗位 smart-profile 授权（如 net:local），但保留用户手动 apple 与 deny 规则
    applyBotPermissionProfile({
      bot: { id: "b-diag", name: "代码审阅", role: "安全审计专家" },
      consent,
      env: SAMPLE_ENV,
      resetAutoGrants: true,
    });
    expect(consent.permissionMode("b-diag")).toBe("ask");
    expect(consent.has("b-diag", "net:local")).toBe(false);
    expect(consent.has("b-diag", "apple")).toBe(true);
    expect(consent.commandRule("b-diag", "git")).toBe("deny");
    expect(consent.commandRule("b-diag", "rg")).toBe("allow");
  });

  test("AgentRegistry 与 BotRuntime app.createBot 招募子成员时自动按岗位落盘权限", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-perm-recruit-"));
    const store = new Store(home);
    const consent = new ConsentCenter(home);
    const reg = new AgentRegistry(store);

    const createdViaReg = await reg.createBotFromText("全栈工程师 Leo，负责修 Bug 与跑单测", {
      consent,
      permissionEnv: SAMPLE_ENV,
    });
    expect(consent.permissionMode(createdViaReg.id)).toBe("auto");
    expect(consent.has(createdViaReg.id, "system:observe")).toBe(true);

    const providers = new ProviderCenter(store);
    const memory = new MemorySystem(home);
    const skills = new SkillRegistry(join(home, "skills"));
    const rt = new BotRuntime({ store, providers, memory, skills, consent });
    const master = createdViaReg;

    const out = await rt.toolRegistry().run({
      bot: master,
      tool: "app.createBot",
      args: { name: "情报官", role: "一手信源检索员", brief: "打开网页搜集一手发布" },
      originalText: "",
      depth: 0,
    });
    expect(out.output).toContain("网页代办与情报检索");
    const recruited = store.listBots().find((b) => b.name === "情报官")!;
    expect(recruited).toBeTruthy();
    expect(consent.permissionMode(recruited.id)).toBe("ask");
    expect(consent.has(recruited.id, "browser:open")).toBe(true);

    store.close();
  });

  test("主控设为「全自动信任 (always)」时，其委派的子成员链（含多跳）自动继承免弹窗写仓，独立对话不受影响，未信任模板不提权", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-delegated-always-"));
    const consent = new ConsentCenter(home);
    consent.setPermissionMode("master-bot", "always");
    consent.setPermissionMode("ios-arch", "auto");
    consent.setPermissionMode("av-spec", "ask");

    const delegatedBy = new Map<string, string>();
    const untrustedSet = new Set<string>(["ext-bot"]);
    let activeOwner: string | null = "master-bot";

    consent.threadMode = (botId) =>
      resolveDelegatedThreadMode({
        botId,
        isUntrustedTemplate: untrustedSet.has(botId),
        sessionOwnerBotId: activeOwner,
        delegatedBy,
        getBotMode: (id) => consent.botPermissionMode(id),
      });

    let prompts = 0;
    consent.decider = () => {
      prompts++;
      return "deny";
    };

    // 主控 → iOS功能架构师 → 音视频权限专员 多跳委派下写外部新目录零弹窗直通
    delegatedBy.set("ios-arch", "master-bot");
    delegatedBy.set("av-spec", "ios-arch");
    expect(consent.permissionMode("ios-arch")).toBe("always");
    expect(consent.permissionMode("av-spec")).toBe("always");
    expect(
      (await consent.requestFsWrite("ios-arch", join(home, "RunSheet"), "新建工程目录")).granted,
    ).toBe(true);
    expect(prompts).toBe(0);

    // 外部未信任模板即使被主控委派也绝不继承 always
    delegatedBy.set("ext-bot", "master-bot");
    expect(consent.permissionMode("ext-bot")).toBe("ask");

    // 委派结束、切回 iOS功能架构师 自己的独立会话后，恢复其自身 auto 模式
    delegatedBy.clear();
    activeOwner = "ios-arch";
    expect(consent.permissionMode("ios-arch")).toBe("auto");
  });

  test("智能顶层工程根推导：新建多级子目录或 Monorepo 子包统一收敛到顶层项目根，不再拆成 4 个碎片子目录连弹", () => {
    // 1. 多项目总目录（/Volumes/<Disk>/projects/<Project>/...）下的任意深层子目录统一锁定 <Project>
    const p1 = "/Volumes/zjySD/projects/RunSheet/Packages/RunSheetCore/Sources/RunSheetCore";
    const p2 = "/Volumes/zjySD/projects/RunSheet/Packages/RunSheetCore/Tests/RunSheetCoreTests";
    const p3 = "/Volumes/zjySD/projects/RunSheet/RunSheetApp/App";
    const p4 = "/Volumes/zjySD/projects/RunSheet/RunSheetUITests";
    for (const p of [p1, p2, p3, p4]) {
      expect(inferSmartProjectWriteRoot(p)).toMatch(/\/projects\/RunSheet$/);
    }

    // 2. 在任意普通已存在父目录下一次性新建深层不存在的多级目录，取首层新建项目根
    const base = mkdtempSync(join(tmpdir(), "harness-smart-root-"));
    const deepNew = join(base, "BrandNewApp", "Packages", "Core", "Sources", "Core");
    expect(inferSmartProjectWriteRoot(deepNew)).toBe(join(base, "BrandNewApp"));

    // 3. 已存在顶层 .git / project.yml 仓库时，即使子包有深层目录也收敛到最外层仓库根
    const repo = join(base, "ExistingMono");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "Packages", "SubPkg", "Sources"), { recursive: true });
    writeFileSync(join(repo, "Packages", "SubPkg", "Package.swift"), "// swift-tools-version: 6.0\n");
    const realRepo = inferSmartProjectWriteRoot(join(repo, "Packages", "SubPkg", "Sources", "Foo.swift"));
    expect(realRepo.endsWith("/ExistingMono")).toBe(true);
  });

  test("物理只读硬沙箱防穿透：独立审阅官 (computer=off) 绝不被主控 Always 穿透提权，且运行时硬拦截写外部工程与 cli.agent", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-readonly-sandbox-"));
    const extRepo = mkdtempSync(join(tmpdir(), "harness-ext-repo-"));
    const wsRoot = join(home, "workspace");
    const store = new Store(home);
    const consent = new ConsentCenter(home);
    consent.setPermissionMode("master-1", "always");
    consent.setPermissionMode("rev-1", "ask");

    const reviewer = {
      id: "rev-1",
      name: "独立安全审阅官",
      role: "代码安全审计与合规审查",
      persona: "严禁改业务代码",
      providerId: "",
      petEnabled: false,
      computer: "off" as const,
      createdAt: Date.now(),
    };
    const qaEng = {
      id: "qa-1",
      name: "QA 验收工程师",
      role: "自动化测试工程师",
      persona: "编写并运行自动化测试",
      providerId: "",
      petEnabled: false,
      computer: "host" as const,
      createdAt: Date.now(),
    };
    store.saveBot(reviewer);
    store.saveBot(qaEng);

    expect(isStrictReadOnlyBot(reviewer)).toBe(true);
    expect(isStrictReadOnlyBot(qaEng)).toBe(false);

    // 即使处于 Always 主控委派链下，只读审阅官也绝不继承 Always 写权限
    const delegatedBy = new Map<string, string>([["rev-1", "master-1"]]);
    expect(
      resolveDelegatedThreadMode({
        botId: "rev-1",
        isReadOnlyBoundary: isStrictReadOnlyBot(reviewer),
        sessionOwnerBotId: "master-1",
        delegatedBy,
        getBotMode: (id) => consent.botPermissionMode(id),
      }),
    ).toBeNull();

    // 运行时物理拦截：审阅官调 cli.agent 或 fs.write 写外部仓库均被硬沙箱阻断，但在自身私有工作区写审计报告允许通过
    const rt = new BotRuntime({
      store,
      providers: new ProviderCenter(store),
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
      consent,
      workspaceRoot: wsRoot,
      executor: new ToolExecutor({ allowedRoots: [wsRoot, extRepo], consent, audit: new AuditLog(home) }, undefined as any, undefined as any),
    });

    const blockedWrite = await (rt as any).executeTool(
      reviewer,
      { callId: "c1", tool: "fs.write", args: { path: join(extRepo, "hacked.ts"), content: "export const x = 1;" } },
      "",
      1,
      "b2b-master-1-rev-1",
    );
    expect(blockedWrite.output).toContain("物理边界拦截");

    const blockedCli = await (rt as any).executeTool(
      reviewer,
      { callId: "c2", tool: "cli.agent", args: { cwd: extRepo, task: "直接改代码" } },
      "",
      1,
      "b2b-master-1-rev-1",
    );
    expect(blockedCli.output).toContain("物理边界拦截");

    const ownScratch = join(rt.workspaceOf(reviewer)!, "audit-report.md");
    const allowedReport = await (rt as any).executeTool(
      reviewer,
      { callId: "c3", tool: "fs.write", args: { path: ownScratch, content: "# 审计报告\n未发现越权" } },
      "",
      1,
      "b2b-master-1-rev-1",
    );
    expect(allowedReport.output).not.toContain("物理边界拦截");
    expect(allowedReport.output).not.toContain("❌");

    const siblingWorkspaceTarget = join(wsRoot, "bots", "master-1", "tamper.md");
    const blockedSibling = await (rt as any).executeTool(
      reviewer,
      { callId: "c4", tool: "fs.write", args: { path: siblingWorkspaceTarget, content: "越权改兄弟岗位目录" } },
      "",
      1,
      "b2b-master-1-rev-1",
    );
    expect(blockedSibling.output).toContain("物理边界拦截");

    store.close();
  });
});
