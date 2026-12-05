import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { BudgetGovernor } from "../core/budget-governor";
import { BotRuntime } from "../core/bot-runtime";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";

function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), "harness-gov-"));
  const store = new Store(dir);
  const providers = new ProviderCenter(store);
  const memory = new MemorySystem(dir);
  const skills = new SkillRegistry(dir);
  const governor = new BudgetGovernor(dir);
  store.saveProvider({
    id: "cloud-1",
    kind: "openai-compat",
    name: "CloudGPT",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    isDefault: true,
    createdAt: Date.now(),
  });
  const bot = {
    id: "b1",
    name: "测试主控",
    role: "工程师",
    persona: "严谨",
    providerId: "cloud-1",
    model: "gpt-4o",
    petEnabled: false,
    createdAt: Date.now(),
  };
  store.saveBot(bot);
  return { dir, store, providers, memory, skills, governor, bot };
}

describe("BudgetGovernor 运行时真实执行校验（非假开关）", () => {
  test("每日 Token 硬上限：超限时在 handleStream 入口真实熔断拦截", async () => {
    const fx = makeFixture();
    try {
      fx.governor.update({ maxDailyTokens: 50000 });
      const rt = new BotRuntime({
        store: fx.store,
        providers: fx.providers,
        memory: fx.memory,
        skills: fx.skills,
        governor: fx.governor,
        getTodayTokens: () => 52000,
      });
      await expect(
        rt.handleStream(
          { bot: fx.bot, from: "user", text: "你好", sessionId: "s-daily" },
          { onBlock: () => {} },
        ),
      ).rejects.toThrow(/预算熔断上限/);
    } finally {
      rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  test("单会话最大轮次：超限时真实熔断拦截", async () => {
    const fx = makeFixture();
    try {
      fx.governor.update({ maxSessionTurns: 2 });
      const rt = new BotRuntime({
        store: fx.store,
        providers: fx.providers,
        memory: fx.memory,
        skills: fx.skills,
        governor: fx.governor,
        getTodayTokens: () => 0,
      });
      const history = [
        { sessionId: "s-turns", from: "b1", to: "user", role: "assistant" as const, kind: "chat" as const, content: "r1", createdAt: 1 },
        { sessionId: "s-turns", from: "b1", to: "user", role: "assistant" as const, kind: "chat" as const, content: "r2", createdAt: 2 },
      ];
      await expect(
        rt.handleStream(
          { bot: fx.bot, from: "user", text: "继续", sessionId: "s-turns", history },
          { onBlock: () => {} },
        ),
      ).rejects.toThrow(/调用轮次.*熔断上限/);
    } finally {
      rmSync(fx.dir, { recursive: true, force: true });
    }
  });

  test("隐私飞行模式（Air-Gap）：无本机模型时拒绝调用云端 API", async () => {
    const fx = makeFixture();
    try {
      fx.governor.update({ airGapMode: true });
      const rt = new BotRuntime({
        store: fx.store,
        providers: fx.providers,
        memory: fx.memory,
        skills: fx.skills,
        governor: fx.governor,
      });
      await expect(
        rt.handleStream(
          { bot: fx.bot, from: "user", text: "帮我查一下", sessionId: "s-airgap" },
          { onBlock: () => {} },
        ),
      ).rejects.toThrow(/隐私飞行模式/);
    } finally {
      rmSync(fx.dir, { recursive: true, force: true });
    }
  });
});
