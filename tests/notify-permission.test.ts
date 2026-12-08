import { describe, test, expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../core/store";
import { MemorySystem } from "../core/memory-system";
import { SkillRegistry } from "../core/skill-registry";
import { BotRuntime } from "../core/bot-runtime";
import { ProviderCenter } from "../core/provider-center";
import { Scheduler } from "../core/scheduler";
import { SystemKit, type NotifyPayload } from "../core/system-kit";
import { ToolExecutor } from "../core/tool-executor";
import { ConsentCenter } from "../core/consent-center";
import type { Bot } from "../core/types";

const bot: Bot = { id: "b1", name: "代码助手", role: "编程", persona: "", providerId: "", petEnabled: false, createdAt: 1 };

function setup(notifyOk: boolean) {
  const home = mkdtempSync(join(tmpdir(), "harness-notify-"));
  const store = new Store(home);
  const tasks = new Scheduler(home);
  const consent = new ConsentCenter(home);
  const checks: string[] = [];
  const payloads: NotifyPayload[] = [];
  const rt = new BotRuntime({
    store, providers: new ProviderCenter(store), memory: new MemorySystem(home), skills: new SkillRegistry(join(home, "skills")),
    tasks,
    consent,
    executor: new ToolExecutor(
      { allowedRoots: [home] },
      new SystemKit({ notify: (p) => { payloads.push(p); return notifyOk; } }),
    ),
    notifyCheck: async (title, body) => { checks.push(`${title}|${body}`); return notifyOk; },
  });
  const run = (tool: string, args: Record<string, unknown>, sid = "s-1") =>
    (rt as any).executeBuiltin(bot, { tool, args }, "", 0, sid);
  return { run, tasks, checks, payloads, consent };
}

describe("系统通知权限", () => {
  test("设提醒时确认通知能弹；没权限就如实告诉 bot", async () => {
    const { run, tasks, checks } = setup(false);
    const r = await run("task.create", { name: "喝水", in: "5m" });
    expect(tasks.listForBot("b1")).toHaveLength(1);
    expect(checks[0]).toContain("提醒已设好");
    expect(r.output).toContain("系统通知现在弹不出来");
    expect(r.output).toContain("到点时提醒会发到这个聊天里");
    expect(r.output).toContain("[去开启通知](app:settings/notifications)");
  });

  test("通知正常时只回创建结果", async () => {
    const { run } = setup(true);
    const r = await run("task.create", { name: "喝水", in: "5m" });
    expect(r.output).toStartWith("已创建一次性任务");
    expect(r.output).not.toContain("弹不出来");
  });

  test("notify 正常时照常回已通知，并透传当前会话 sessionId", async () => {
    const { run, payloads } = setup(true);
    expect((await run("notify", { title: "提醒", body: "喝水" }, "s-target-42")).output).toBe("已通知: 提醒");
    expect(payloads).toEqual([{ title: "提醒", body: "喝水", sessionId: "s-target-42" }]);
  });

  test("notify 被系统拦下时不能说已通知", async () => {
    const { run } = setup(false);
    const r = await run("notify", { title: "提醒", body: "喝水" });
    expect(r.output).toContain("没弹出来");
    expect(r.output).not.toStartWith("已通知");
    expect(r.output).toContain("app:settings/notifications");
  });

  test("notify 遵守权限中心命令禁止规则与自定义 Ask-first 规则", async () => {
    const { run, consent, payloads } = setup(true);
    consent.setCommandRule("b1", "notify", "deny");
    const denied = await run("notify", { title: "禁止", body: "不应送达" });
    expect(denied.output).toContain("已被权限规则禁止");
    expect(payloads).toHaveLength(0);

    consent.removeCommandRule("b1", "notify");
    consent.actionRules.add("notify", "ask_first");
    let asked = 0;
    consent.decider = async () => { asked++; return "deny" as const; };
    const rejected = await run("notify", { title: "询问", body: "需确认" });
    expect(asked).toBe(1);
    expect(rejected.output).toContain("用户拒绝发送系统通知");
    expect(payloads).toHaveLength(0);

    consent.decider = async () => { asked++; return "allow-once" as const; };
    const allowed = await run("notify", { title: "询问", body: "已批准" });
    expect(asked).toBe(2);
    expect(allowed.output).toBe("已通知: 询问");
    expect(payloads).toHaveLength(1);
  });

  test("纯提醒闹钟（runPrompt=false）在 notifyPet=false 时仍触发 onReminder，不丢提醒且不打扰桌宠", async () => {
    const { tasks } = setup(true);
    const alarms: string[] = [];
    const reminders: string[] = [];
    let promptRuns = 0;
    tasks.onAlarm = (t) => alarms.push(t.id);
    tasks.onReminder = (t) => { reminders.push(t.name); };
    tasks.onRun = async () => { promptRuns++; };

    tasks.create({
      botId: "b1",
      name: "关桌宠喝水提醒",
      cron: "* * * * *",
      kind: "once",
      alarmAt: Date.now() - 1000,
      runPrompt: false,
      notifyPet: false,
      deleteAfterRun: true,
    });
    await tasks.tick(Date.now());
    expect(alarms).toEqual([]);
    expect(promptRuns).toBe(0);
    expect(reminders).toEqual(["关桌宠喝水提醒"]);
    expect(tasks.listForBot("b1")).toHaveLength(0);
  });
});
