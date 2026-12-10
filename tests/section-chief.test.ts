import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canManageBot,
  deleteSection,
  faultsForChief,
  formatTeamDepartmentRoster,
  managedSectionsOf,
  renameSection,
  proposeConfigMessage,
  resolveDepartmentTarget,
} from "../core/section-chief";
import { Store } from "../core/store";
import { ProviderCenter } from "../core/provider-center";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { BotRuntime } from "../core/bot-runtime";
import type { Bot } from "../core/types";

describe("section-chief S", () => {
  const chief = { id: "c1", name: "Chief", section: "工程", chiefOfStaff: true, managedSections: ["设计"] };
  const eng = { id: "e1", name: "工", section: "工程" };
  const des = { id: "d1", name: "设", section: "设计" };
  const sales = { id: "s1", name: "销", section: "销售" };

  test("managedSections 含本部门与额外负责", () => {
    expect(managedSectionsOf(chief).sort()).toEqual(["工程", "设计"].sort());
    expect(canManageBot(chief, eng)).toBe(true);
    expect(canManageBot(chief, des)).toBe(true);
    expect(canManageBot(chief, sales)).toBe(false);
  });

  test("改名/删部门 bot 仍在", () => {
    const renamed = renameSection([chief, eng, des], "工程", "研发");
    expect(renamed.find((b) => b.id === "e1")?.section).toBe("研发");
    expect(renamed.find((b) => b.id === "c1")?.section).toBe("研发");
    const deleted = deleteSection(renamed, "设计");
    expect(deleted.find((b) => b.id === "d1")?.section).toBeUndefined();
    expect(deleted.find((b) => b.id === "d1")?.id).toBe("d1");
  });

  test("故障只在管辖部门", () => {
    const faults = faultsForChief(chief, [eng, des, sales], [
      { sessionId: "1", botId: "e1", state: "error", title: "e" },
      { sessionId: "2", botId: "s1", state: "error", title: "s" },
      { sessionId: "3", botId: "d1", state: "stopped", title: "d" },
    ]);
    expect(faults.map((f) => f.botId).sort()).toEqual(["d1", "e1"]);
    expect(proposeConfigMessage("Chief", "工", "换模型").includes("不会自动改")).toBe(true);
  });

  test("运行时部门组织树注入、按部门名委派 Chief、4 级分级委派与部门共享黑板 (scope:section)", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-dept-rt-"));
    try {
      const store = new Store(home);
      const memory = new MemorySystem(home);
      const providers = new ProviderCenter(store);
      const skills = new SkillRegistry(join(home, "skills"));

      const master: Bot = { id: "b-master", name: "总主控", role: "总监", persona: "", providerId: "", petEnabled: false, isMaster: true, section: "指挥中心", createdAt: 1 };
      const rdChief: Bot = { id: "b-rd-lead", name: "研发主管", role: "技术负责人", persona: "", providerId: "", petEnabled: false, section: "研发工程部", chiefOfStaff: true, createdAt: 2 };
      const iosDev: Bot = { id: "b-ios", name: "iOS工程师", role: "客户端开发", persona: "", providerId: "", petEnabled: false, section: "研发工程部", createdAt: 3 };
      const uiDes: Bot = { id: "b-ui", name: "UI设计师", role: "交互设计", persona: "", providerId: "", petEnabled: false, section: "产品设计部", createdAt: 4 };
      const qaRev: Bot = { id: "b-rev", name: "安全审阅官", role: "代码安全审阅", persona: "", providerId: "", petEnabled: false, section: "质量安全部", chiefOfStaff: true, computer: "off", createdAt: 5 };
      for (const b of [master, rdChief, iosDev, uiDes, qaRev]) store.saveBot(b);

      // 1. 部门层级名册清晰注入部门名与主管标记
      const roster = formatTeamDepartmentRoster(master, store.listBots());
      expect(roster).toContain("部门【研发工程部】");
      expect(roster).toContain("主管: 研发主管");
      expect(roster).toContain("部门【质量安全部】");

      const resolved = resolveDepartmentTarget(store.listBots(), "研发");
      expect(resolved?.sectionName).toBe("研发工程部");
      expect(resolved?.chief?.id).toBe("b-rd-lead");

      // 2. bot.ask 传部门名自动路由给该部门主管，且支持 depth=2 (第3级) 继续委派不卡死，环路仍严格拦截
      const askedTargets: Array<{ from: string; to: string; depth: number }> = [];
      const rt = new BotRuntime({
        store,
        providers,
        memory,
        skills,
        askBot: async (from, target, _msg, depth) => {
          askedTargets.push({ from: from.name, to: target, depth });
          return `${target} 回复：已完成阶段任务`;
        },
      });

      const deptAsk = await rt.toolRegistry().run({
        bot: master,
        tool: "bot.ask",
        args: { to: "研发工程部", message: "请统筹 iOS 登录模块开发" },
        originalText: "",
        depth: 0,
      });
      expect(deptAsk.output).toContain("按部门「研发工程部」自动路由至主管 @研发主管");
      expect(askedTargets[0]).toEqual({ from: "总主控", to: "研发主管", depth: 1 });

      // 第 3 级委派（总主控 0 → 研发主管 1 → iOS工程师 2 → 咨询 UI设计师 3）畅通无阻
      const level3Ask = await rt.toolRegistry().run({
        bot: iosDev,
        tool: "bot.ask",
        args: { to: "UI设计师", message: "确认弹窗圆角与字号 Token" },
        originalText: "",
        depth: 2,
        turn: { sources: [], callChain: ["b-master", "b-rd-lead", "b-ios"] },
      });
      expect(level3Ask.output).toContain("UI设计师 回复：已完成阶段任务");

      // 循环委派（A → B → C → A）依然被精准拦截
      const cycleAsk = await rt.toolRegistry().run({
        bot: iosDev,
        tool: "bot.ask",
        args: { to: "总主控", message: "反向环路测试" },
        originalText: "",
        depth: 2,
        turn: { sources: [], callChain: ["b-master", "b-rd-lead", "b-ios"] },
      });
      expect(cycleAsk.output).toContain("检测到 Bot 间循环委派");

      // 3. 部门共享黑板记忆（研发工程部 vs 质量安全部 中文文件名落盘零冲突、同部门共享、跨部门隔离）
      await rt.toolRegistry().run({
        bot: rdChief,
        tool: "memory.add",
        args: { kind: "fact", scope: "section", content: "登录鉴权统一采用 PKCE OAuth2，契约路径 Docs/AuthSpec.md" },
        originalText: "",
        depth: 0,
      });
      await rt.toolRegistry().run({
        bot: qaRev,
        tool: "memory.add",
        args: { kind: "rule", scope: "section", content: "所有外网权限必须在 Info.plist 声明最小用途描述" },
        originalText: "",
        depth: 0,
      });

      // 重新从磁盘加载 MemorySystem，验证两个中文部门 namespace 互不覆盖
      const reloadedMem = new MemorySystem(home);
      const iosCtx = reloadedMem.buildContext(iosDev.id, "鉴权契约", [], { section: iosDev.section });
      expect(iosCtx).toContain("【部门共享黑板 · 研发工程部】");
      expect(iosCtx).toContain("PKCE OAuth2");
      expect(iosCtx).not.toContain("Info.plist 声明最小用途描述");

      const revCtx = reloadedMem.buildContext(qaRev.id, "隐私合规", [], { section: qaRev.section });
      expect(revCtx).toContain("【部门共享黑板 · 质量安全部】");
      expect(revCtx).toContain("Info.plist 声明最小用途描述");

      store.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
