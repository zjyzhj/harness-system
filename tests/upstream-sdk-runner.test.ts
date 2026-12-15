import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BudgetGovernor, DEFAULT_GOVERNOR_CONFIG } from "../core/budget-governor";
import { CliAgentPathError, resolveAgentCwd } from "../core/cli-agent";
import { ConsentCenter } from "../core/consent-center";
import { MemorySystem } from "../core/memory-system";
import { ProviderCenter } from "../core/provider-center";
import { SkillRegistry } from "../core/skill-registry";
import { SmartRouter } from "../core/smart-router";
import { Store } from "../core/store";
import { SubagentOrchestrator } from "../core/subagent-orchestrator";
import { BotRuntime } from "../core/bot-runtime";
import {
  DEFAULT_UPSTREAM_CODING_ENGINE,
  allocateFreeLocalPort,
  buildOpencodeSdkConfig,
  detectUpstreamApiProtocol,
  getInstalledUpstreamSdkStatus,
  normalizeUpstreamBaseUrl,
  resolveBundledOpencodeBinary,
} from "../core/upstream-sdk-runner";

describe("官方上游开源 Coding SDK 薄适配层与默认 OpenCode SDK 引擎", () => {
  test("默认主力引擎固定为 opencode-sdk，且三大官方 npm SDK 与原生 opencode 二进制全部就绪", () => {
    expect(DEFAULT_UPSTREAM_CODING_ENGINE).toBe("opencode-sdk");
    expect(DEFAULT_GOVERNOR_CONFIG.defaultCodingEngine).toBe("opencode-sdk");

    const bin = resolveBundledOpencodeBinary();
    expect(bin).toBeTruthy();
    expect(existsSync(bin!)).toBe(true);

    const status = getInstalledUpstreamSdkStatus();
    expect(status.defaultEngine).toBe("opencode-sdk");
    const ids = status.packages.map((p) => p.id);
    expect(ids).toEqual(["opencode-sdk", "codex-sdk", "claude-sdk"]);

    const opencodePkg = status.packages.find((p) => p.id === "opencode-sdk")!;
    expect(opencodePkg.version).not.toBe("未安装");
    expect(opencodePkg.binaryReady).toBe(true);

    const codexPkg = status.packages.find((p) => p.id === "codex-sdk")!;
    expect(codexPkg.version).not.toBe("未安装");

    const claudePkg = status.packages.find((p) => p.id === "claude-sdk")!;
    expect(claudePkg.version).not.toBe("未安装");
  });

  test("任意自定义 Base URL + API Key 动态生成 OpenCode SDK 内存态配置（OpenAI 兼容 / OpenRouter / Ollama / Anthropic）", () => {
    expect(normalizeUpstreamBaseUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com/v1");
    expect(normalizeUpstreamBaseUrl("https://api.deepseek.com/v1/chat/completions")).toBe(
      "https://api.deepseek.com/v1",
    );
    expect(normalizeUpstreamBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");
    expect(normalizeUpstreamBaseUrl("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions")).toBe(
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
    );
    expect(normalizeUpstreamBaseUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434/v1");

    // 1. OpenRouter 带斜杠模型名 + 自定义网关
    const openRouterCfg = buildOpencodeSdkConfig({
      provider: {
        providerId: "p-or",
        providerName: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1/chat/completions",
        apiKey: "sk-or-test",
        model: "anthropic/claude-sonnet-4",
        fastModel: "google/gemini-2.5-flash",
      },
    });
    expect(openRouterCfg.providerSelection).toEqual({
      providerID: "harness",
      modelID: "anthropic/claude-sonnet-4",
    });
    expect(openRouterCfg.config.enabled_providers).toEqual(["harness"]);
    expect(openRouterCfg.config.provider?.harness?.npm).toBe("@ai-sdk/openai-compatible");
    expect(openRouterCfg.config.provider?.harness?.options?.baseURL).toBe("https://openrouter.ai/api/v1");
    expect(openRouterCfg.config.provider?.harness?.options?.apiKey).toBe("sk-or-test");
    expect(openRouterCfg.config.model).toBe("harness/anthropic/claude-sonnet-4");
    expect(openRouterCfg.config.small_model).toBe("harness/google/gemini-2.5-flash");
    expect(openRouterCfg.config.permission?.edit).toBe("allow");
    expect(openRouterCfg.config.permission?.bash).toBe("allow");

    // 2. 本机无 Key Ollama + 只读审阅权限 + AirGap 断网约束
    const localRoCfg = buildOpencodeSdkConfig({
      provider: {
        baseUrl: "http://127.0.0.1:11434",
        model: "qwen2.5-coder:14b",
      },
      readOnly: true,
      airGap: true,
    });
    expect(localRoCfg.config.provider?.harness?.options?.baseURL).toBe("http://127.0.0.1:11434/v1");
    expect(localRoCfg.config.provider?.harness?.options?.apiKey).toBe("ollama-local");
    expect(localRoCfg.config.permission?.edit).toBe("deny");
    expect(localRoCfg.config.permission?.bash).toBe("deny");
    expect(localRoCfg.config.permission?.webfetch).toBe("deny");

    // 3. Anthropic 协议识别
    expect(detectUpstreamApiProtocol({ baseUrl: "https://api.anthropic.com/v1/messages" })).toBe("anthropic");
    const anthropicCfg = buildOpencodeSdkConfig({
      provider: {
        baseUrl: "https://api.anthropic.com/v1/messages",
        apiKey: "sk-ant-test",
        model: "claude-sonnet-4-5",
      },
    });
    expect(anthropicCfg.config.provider?.harness?.npm).toBe("@ai-sdk/anthropic");
    expect(anthropicCfg.config.provider?.harness?.options?.baseURL).toBe("https://api.anthropic.com/v1");
  });

  test("并发空闲端口分配绝不碰撞默认 4096 端口", async () => {
    const ports = await Promise.all([
      allocateFreeLocalPort(),
      allocateFreeLocalPort(),
      allocateFreeLocalPort(),
      allocateFreeLocalPort(),
    ]);
    for (const p of ports) {
      expect(p).toBeGreaterThan(1024);
    }
    expect(new Set(ports).size).toBe(4);
  });

  test("计费额度严格对齐：当 Bot 选用本机 CLI 额度（如 agy / claude）时，分层路由与后台摘要绝不跨界偷扣第三方付费 API Key", () => {
    const dir = mkdtempSync(join(tmpdir(), "harness-cli-quota-"));
    try {
      const router = new SmartRouter();
      const gov = new BudgetGovernor(dir);
      const candidates = [
        {
          id: "cli-agy",
          name: "本地 agy",
          kind: "cli" as const,
          cliName: "agy",
          isDefault: true,
        },
        {
          id: "paid-api-fast",
          name: "DeepSeek Paid API",
          kind: "openai-compat" as const,
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "sk-paid-key",
          model: "deepseek-chat",
          isDefault: false,
        },
        {
          id: "paid-api-oracle",
          name: "OpenAI Paid o3",
          kind: "openai-compat" as const,
          baseUrl: "https://api.openai.com/v1",
          apiKey: "sk-paid-openai",
          model: "o3",
          isDefault: false,
        },
      ];

      // 即使列表里存有高分云端付费 API Key，只要当前 Bot 绑定或默认走 CLI 额度，fast / coding / oracle / summary 均严守 CLI 额度！
      expect(router.routeModelForTier("fast", candidates, { preferredId: "cli-agy" }).provider?.id).toBe("cli-agy");
      expect(router.routeModelForTier("coding", candidates, { preferredId: "cli-agy" }).provider?.id).toBe("cli-agy");
      expect(router.routeModelForTier("oracle", candidates, { preferredId: "cli-agy" }).provider?.id).toBe("cli-agy");
      expect(gov.routeProvider("summary", candidates, "cli-agy").provider?.id).toBe("cli-agy");
      expect(gov.routeProvider("title", candidates, "cli-agy").provider?.id).toBe("cli-agy");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("resolveAgentCwd 严密保护 harnessHome 数据与密钥，但精确放行系统创建的 worktrees/<子目录>", () => {
    const harnessHome = mkdtempSync(join(tmpdir(), "harness-home-guard-"));
    try {
      expect(() => resolveAgentCwd(harnessHome, { harnessHome })).toThrow(CliAgentPathError);
      expect(() => resolveAgentCwd(join(harnessHome, "workspace"), { harnessHome })).toThrow(CliAgentPathError);
      expect(() => resolveAgentCwd(join(harnessHome, "worktrees"), { harnessHome })).toThrow(CliAgentPathError);

      const childWt = join(harnessHome, "worktrees", "proj-sub-1");
      const allowed = resolveAgentCwd(childWt, { harnessHome, autoCreate: true });
      expect(allowed.endsWith(join("worktrees", "proj-sub-1"))).toBe(true);
    } finally {
      rmSync(harnessHome, { recursive: true, force: true });
    }
  });

  test("端到端闭环：并行 Worktree 目录信任继承 + 无冲突自动合并回主仓 + 冲突安全保留与 worktree.* 工具管理", async () => {
    const harnessHome = mkdtempSync(join(tmpdir(), "harness-wt-e2e-"));
    const repoDir = mkdtempSync(join(tmpdir(), "user-git-repo-"));
    try {
      // 初始化真实用户 Git 仓库
      execFileSync("git", ["init", "-b", "main"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@harness.local"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "Harness Test"], { cwd: repoDir });
      writeFileSync(join(repoDir, "README.md"), "# Demo\nbase-line\n", "utf8");
      execFileSync("git", ["add", "-A"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

      const store = new Store(harnessHome);
      const providers = new ProviderCenter(store);
      const memory = new MemorySystem(harnessHome);
      const skills = new SkillRegistry(harnessHome);
      const governor = new BudgetGovernor(harnessHome);
      const consent = new ConsentCenter(harnessHome);
      const smartRouter = new SmartRouter();

      const bot = {
        id: "bot-lead",
        name: "架构总工",
        role: "全栈研发",
        persona: "严谨",
        providerId: "",
        agentCwd: repoDir,
        petEnabled: false,
        createdAt: Date.now(),
      };
      store.saveBot(bot);

      // 用户已对源仓库点击过「总是允许此目录」；此后如果弹窗会被 decider 拒绝
      consent.grantCliAgentPath(bot.id, repoDir);
      let unexpectedPromptCount = 0;
      consent.decider = () => {
        unexpectedPromptCount += 1;
        return "deny";
      };

      // 阶段 1：2 路并行分身在 harnessHome/worktrees/<子目录> 中修改不同文件 -> 零弹窗自动继承信任 + 自动合并回主仓并清理目录
      const orch = new SubagentOrchestrator({
        providers,
        smartRouter,
        getAirGapMode: () => false,
        getSmartTierEnabled: () => true,
        getMaxParallel: () => 4,
        getWorktreeBaseDir: () => join(harnessHome, "worktrees"),
        resolveDefaultCwd: (_b, explicitCwd) => explicitCwd || repoDir,
        inheritWorktreeTrust: (b, baseRepo, wtPath) => {
          if (consent.hasCodingDir(b.id, baseRepo)) {
            consent.grantCliAgentPath(b.id, wtPath);
          }
        },
        runReadOnlyTool: async () => ({ output: "" }),
        runVerifyShell: async () => ({ ok: true, output: "ok" }),
        runCodingJob: async (b, jobArgs) => {
          const wtCwd = resolveAgentCwd(String(jobArgs.cwd), { harnessHome });
          const grant = await consent.requestCliAgent(b.id, wtCwd, "并行施工");
          if (!grant.granted) return { ok: false, output: "❌ 未获目录信任" };
          const taskText = String(jobArgs.task);
          if (taskText.includes("feature-a")) {
            writeFileSync(join(wtCwd, "a.ts"), "export const a = 1;\n", "utf8");
          } else if (taskText.includes("feature-b")) {
            writeFileSync(join(wtCwd, "b.ts"), "export const b = 2;\n", "utf8");
          } else if (taskText.includes("conflict-1")) {
            writeFileSync(join(wtCwd, "README.md"), "# Demo\nedit-from-worker-1\n", "utf8");
          } else if (taskText.includes("conflict-2")) {
            writeFileSync(join(wtCwd, "README.md"), "# Demo\nedit-from-worker-2\n", "utf8");
          }
          return { ok: true, output: `已完成 ${taskText}`, cwd: wtCwd, cliUsed: "opencode-sdk" };
        },
      });

      const cleanBatch = await orch.spawnParallel(
        bot,
        [
          { title: "模块A", mode: "cli_worker", task: "实现 feature-a", cwd: repoDir },
          { title: "模块B", mode: "cli_worker", task: "实现 feature-b", cwd: repoDir },
        ],
        { sources: [], sessionId: "s-wt" },
      );

      expect(cleanBatch.ok).toBe(true);
      expect(unexpectedPromptCount).toBe(0);
      // 两个分支均已自动无冲突合并回主仓库 main 分支！
      expect(existsSync(join(repoDir, "a.ts"))).toBe(true);
      expect(existsSync(join(repoDir, "b.ts"))).toBe(true);
      expect(readFileSync(join(repoDir, "a.ts"), "utf8")).toContain("export const a = 1;");
      expect(readFileSync(join(repoDir, "b.ts"), "utf8")).toContain("export const b = 2;");
      expect(cleanBatch.formatted).toContain("【Worktree 自动合流】");

      // 阶段 2：2 路并行分身同时改同一行触发真实冲突 -> 第 1 路合入，第 2 路安全中止保持主仓干净并输出【待处理隔离分支】标记
      const conflictBatch = await orch.spawnParallel(
        bot,
        [
          { title: "改README-1", mode: "cli_worker", task: "修改 conflict-1", cwd: repoDir },
          { title: "改README-2", mode: "cli_worker", task: "修改 conflict-2", cwd: repoDir },
        ],
        { sources: [], sessionId: "s-wt" },
      );

      expect(conflictBatch.formatted).toContain("【待处理隔离分支");
      const mainStatus = execFileSync("git", ["status", "--porcelain"], { cwd: repoDir }).toString().trim();
      expect(mainStatus).toBe(""); // 主仓库保持 100% 干净无未解冲突标记！

      // 用 BotRuntime 的 worktree.list 与 worktree.discard 工具闭环管理保留的冲突分支
      const rt = new BotRuntime({
        store,
        providers,
        memory,
        skills,
        governor,
        consent,
        harnessHome,
      });
      const listRes = await (rt as any).executeTool(
        bot,
        { callId: "wt-1", tool: "worktree.list", args: { repoPath: repoDir } },
        "列分支",
        0,
        "s-wt",
      );
      expect(listRes.output).toContain("harness/");

      const retained = conflictBatch.results.find((r) => r.mergeStatus === "conflict")!;
      expect(retained).toBeTruthy();
      const discardRes = await (rt as any).executeTool(
        bot,
        {
          callId: "wt-2",
          tool: "worktree.discard",
          args: {
            repoPath: repoDir,
            worktreePath: retained.worktreePath,
            branch: retained.worktreeBranch,
          },
        },
        "丢弃冲突分支",
        0,
        "s-wt",
      );
      expect(discardRes.output).toContain("✅ 已清理隔离目录");
      expect(existsSync(retained.worktreePath!)).toBe(false);
    } finally {
      rmSync(harnessHome, { recursive: true, force: true });
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});
