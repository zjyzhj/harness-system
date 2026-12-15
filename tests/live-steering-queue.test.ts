import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotRuntime } from "../core/bot-runtime";
import { DelegationIsolationHub, isProgressQueryText } from "../core/delegation-isolation";
import { MemorySystem } from "../core/memory-system";
import { ProviderCenter } from "../core/provider-center";
import { SkillRegistry } from "../core/skill-registry";
import { Store } from "../core/store";
import type { Bot } from "../core/types";

describe("Live Steering 生命周期、子委派进度遥测与残留清理", () => {
  test("DelegationIsolationHub 实时记录 childSessionId、当前工具、步数与最新动态摘要", () => {
    const hub = new DelegationIsolationHub();
    const reg = hub.register({
      runId: "ask-ios-1",
      parentSessionId: "s-master",
      childSessionId: "b2b-master-ios",
      fromBotId: "master",
      toBotId: "ios",
      toBotName: "iOS功能架构师",
      preview: "创建新仓并初始化工程",
      idleTimeoutMs: 5000,
      maxTimeoutMs: 30000,
    });

    reg.touch({
      currentTool: "cli.agent",
      currentToolSummary: "正在初始化 ClearCue 仓库",
      preview: "初始化 Package.swift",
    });
    let snap = hub.list("s-master")[0]!;
    expect(snap.childSessionId).toBe("b2b-master-ios");
    expect(snap.currentTool).toBe("cli.agent");
    expect(snap.currentToolSummary).toBe("正在初始化 ClearCue 仓库");
    expect(snap.lastActivityPreview).toBe("初始化 Package.swift");
    expect(snap.stepCount).toBe(0);

    reg.touch({ currentTool: null, currentToolSummary: null, stepDelta: 1 });
    snap = hub.list("s-master")[0]!;
    expect(snap.currentTool).toBeUndefined();
    expect(snap.stepCount).toBe(1);

    reg.cleanup();
    expect(hub.list("s-master")).toHaveLength(0);
  });

  test("BotRuntime 正确追踪活跃会话、触发 onSteerApplied 并在中断/结束后清理残留纠偏", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-steer-life-"));
    const store = new Store(home);
    const bot: Bot = {
      id: "b1",
      name: "主控",
      role: "总控",
      persona: "",
      providerId: "",
      petEnabled: false,
      createdAt: Date.now(),
    };
    store.saveBot(bot);

    let rtRef: BotRuntime | null = null;
    let activeDuringCall = false;
    let calls = 0;
    const appliedLog: string[][] = [];

    class MockProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        calls++;
        activeDuringCall = rtRef?.isSessionActive("s-life-1") ?? false;
        if (calls === 1) {
          rtRef?.steer("s-life-1", "优先输出清单格式");
          const text = "初版回复";
          req._onChunk?.({ type: "text", text });
          return { text, content: [{ type: "text", text }] };
        }
        const text = "已按清单格式输出。";
        req._onChunk?.({ type: "text", text });
        return { text, content: [{ type: "text", text }] };
      }
    }

    const providers = new MockProviders(store);
    providers.addProvider({
      kind: "openai-compat",
      toolMode: "text",
      name: "mock",
      baseUrl: "https://fake/v1",
      apiKey: "x",
      model: "m",
      isDefault: true,
    });
    const rt = new BotRuntime({
      store,
      providers,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
    });
    rtRef = rt;

    expect(rt.isSessionActive("s-life-1")).toBe(false);
    await rt.handleStream(
      { bot, from: "user", text: "帮我整理方案", sessionId: "s-life-1" },
      {
        onBlock: () => {},
        onSteerApplied: (steers) => appliedLog.push(steers),
      },
    );
    expect(activeDuringCall).toBe(true);
    expect(rt.isSessionActive("s-life-1")).toBe(false);
    expect(appliedLog).toEqual([["优先输出清单格式"]]);

    // 模拟中断场景：运行期间注入纠偏但立即取消，残留纠偏必须在 finally 中清空，绝不污染下一轮
    const ctrl = new AbortController();
    class AbortProviders extends ProviderCenter {
      override async streamComplete(): Promise<any> {
        rtAbort.steer("s-abort-1", "这条旧纠偏不应该污染下一轮");
        ctrl.abort("user_cancel");
        throw new Error("aborted");
      }
    }
    const providers2 = new AbortProviders(store);
    providers2.addProvider({
      kind: "openai-compat",
      toolMode: "text",
      name: "mock",
      baseUrl: "https://fake/v1",
      apiKey: "x",
      model: "m",
      isDefault: true,
    });
    const rtAbort = new BotRuntime({
      store,
      providers: providers2,
      memory: new MemorySystem(home),
      skills: new SkillRegistry(join(home, "skills")),
    });

    await rtAbort
      .handleStream(
        { bot, from: "user", text: "长任务", sessionId: "s-abort-1" },
        { onBlock: () => {}, signal: ctrl.signal },
      )
      .catch(() => {});
    expect(rtAbort.isSessionActive("s-abort-1")).toBe(false);
    expect(rtAbort.pendingSteerCount("s-abort-1")).toBe(0);

    store.close();
  });

  test("isProgressQueryText 精准识别进度查询且不误伤真实纠偏指令", () => {
    for (const q of ["进度", "进度？", "看下进度", "现在怎么样了", "有没有工作", "卡住了吗？", "做到哪了"]) {
      expect(isProgressQueryText(q)).toBe(true);
    }
    for (const cmd of [
      "改用 SwiftUI 实现进度条",
      "把进度百分比精确到小数点后一位",
      "立即停止 RunSheet 改写 ClearCue",
      "先别跑测试，直接出代码",
    ]) {
      expect(isProgressQueryText(cmd)).toBe(false);
    }
  });
});
