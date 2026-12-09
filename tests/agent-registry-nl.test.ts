import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";
import { AgentRegistry, inferArchetypeColor, ruleParse } from "../core/agent-registry";

describe("一句话创建专属智能体（自然语言解析与徽章匹配）", () => {
  test("完美解析弹窗示例：头衔 + 英文名 + 具体业务职责", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-nl-bot-"));
    const store = new Store(home);
    const reg = new AgentRegistry(store);
    const bot = await reg.createBotFromText("量化研究员 Kairos，负责策略回测与因子统计分析");
    expect(bot.name).toBe("Kairos");
    expect(bot.role).toBe("量化研究员");
    expect(bot.systemPrompt).toContain("量化研究员");
    expect(bot.systemPrompt).toContain("策略回测与因子统计分析");
    expect(bot.avatar?.color).toBe("#0891b2");
    store.close();
  });

  test("支持 头衔+中文名、擅长模型提取与架构师徽章配色", () => {
    const p = ruleParse("前端架构师 林深，擅长 claude 模型，负责组件体系演进与性能优化");
    expect(p.name).toBe("林深");
    expect(p.role).toBe("前端架构师");
    expect(p.model).toBe("claude");
    expect(p.systemPrompt).toContain("组件体系演进与性能优化");
    expect(inferArchetypeColor(`${p.name} ${p.role} ${p.persona}`)).toBe("#2563eb");
  });

  test("支持 括号头衔与逗号分隔姓名+头衔句式", () => {
    const a = ruleParse("Nova（安全审计专家），负责排查权限边界与并发漏洞");
    expect(a.name).toBe("Nova");
    expect(a.role).toBe("安全审计专家");
    expect(a.systemPrompt).toContain("权限边界与并发漏洞");

    const b = ruleParse("苏苏，体验设计师，专注移动端交互细节");
    expect(b.name).toBe("苏苏");
    expect(b.role).toBe("体验设计师");
    expect(b.systemPrompt).toContain("移动端交互细节");
  });

  test("不写人名只写职业或职责时，用职业作为名称而非退化成千篇一律的「助手」", () => {
    const a = ruleParse("前端工程师，负责 React 性能排障");
    expect(a.name).toBe("前端工程师");
    expect(a.role).toBe("前端工程师");
    expect(a.systemPrompt).toContain("React 性能排障");

    const b = ruleParse("日报整理助手");
    expect(b.name).toBe("日报整理助手");

    const c = ruleParse("负责排查线上 Kubernetes 容器部署故障");
    expect(c.name).not.toBe("助手");
    expect(c.role).toContain("运维");
    expect(c.systemPrompt).toContain("Kubernetes");
  });
});
