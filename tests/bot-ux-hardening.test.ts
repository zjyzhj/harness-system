import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyStreamBlockToDraft, classifyRelayStatus, createEmptyStreamDraft } from "../app/renderer-v2/src/lib/streamDraft";
import { BotRuntime } from "../core/bot-runtime";
import { buildCodingAgentArgs } from "../core/coding-agents";
import { formatCliProgressTail } from "../core/coding-thread";
import { MemorySystem } from "../core/memory-system";
import { ProviderCenter } from "../core/provider-center";
import { SkillRegistry } from "../core/skill-registry";
import { Store } from "../core/store";
import type { Bot, ContentBlock } from "../core/types";

describe("Bot 体验与感知短板专项回归测试", () => {
  test("1. RelayCard 状态判定：正文包含“未完成”绝不误报已中断，真实取消/超时必报已中断", () => {
    const normalIaSpec =
      "选题与UI/UX设计师 回复：# ClearCue · 最小 IA\n- 推进态（非编辑）点列表中任一**未完成**行 → 立即将该行设为 currentIndex";
    expect(classifyRelayStatus("ok", normalIaSpec, false)).toBe("done");
    expect(classifyRelayStatus("done", normalIaSpec, false)).toBe("done");

    expect(classifyRelayStatus("ok", "❌ 询问 设计师 已取消（对方任务已被中止）", false)).toBe("interrupted");
    expect(classifyRelayStatus("ok", "选题与UI/UX设计师 回复：（已取消）", false)).toBe("interrupted");
    expect(classifyRelayStatus("ok", "⏱ 等待超时", false)).toBe("interrupted");
    expect(classifyRelayStatus("error", "普通报错", false)).toBe("interrupted");
    expect(classifyRelayStatus("running", "", false)).toBe("interrupted");
    expect(classifyRelayStatus("running", "⏳ 排队等待上一个任务", true)).toBe("queued");
    expect(classifyRelayStatus("running", "🔧 正在执行 cli.agent", true)).toBe("running");
  });

  test("2. streamDraft retract 穿透尾部 thinking 块，彻底消除跨轮旁白重复", () => {
    let draft = createEmptyStreamDraft("s-retract", "b1");
    draft = applyStreamBlockToDraft(draft, { type: "thinking", text: "第一段思考" });
    draft = applyStreamBlockToDraft(draft, { type: "text", text: "脚手架已实测可编译；本轮核销 ISS-13。" });
    draft = applyStreamBlockToDraft(draft, { type: "thinking", text: "第二段思考" });
    draft = applyStreamBlockToDraft(draft, {
      type: "retract",
      text: "脚手架已实测可编译；本轮核销 ISS-13。已 BUILD SUCCEEDED。",
    });

    const textBlocks = draft.blocks.filter((b) => b.type === "text");
    expect(textBlocks).toHaveLength(1);
    expect(textBlocks[0].text).toBe("脚手架已实测可编译；本轮核销 ISS-13。已 BUILD SUCCEEDED。");
  });

  test("3. cursor / agy / gemini / qwen 派工全部启用 stream-json 且能实时转译工具事件", () => {
    for (const cli of ["cursor", "agy", "gemini", "qwen"] as const) {
      const args = buildCodingAgentArgs(cli, "修复编译错误", "/tmp/demo");
      expect(args).toContain("stream-json");
    }

    expect(
      formatCliProgressTail(
        JSON.stringify({
          type: "tool_call",
          tool_call: { shellToolCall: { args: { command: "xcodebuild -scheme ClearCue build" } } },
        }),
      ),
    ).toBe("💻 执行命令：xcodebuild -scheme ClearCue build");

    expect(
      formatCliProgressTail(
        JSON.stringify({
          type: "tool_call",
          tool_call: { editToolCall: { args: { path: "Sources/ClearCueApp.swift" } } },
        }),
      ),
    ).toBe("📝 修改文件：Sources/ClearCueApp.swift");

    expect(
      formatCliProgressTail(
        JSON.stringify({
          type: "tool_call",
          tool_call: { readToolCall: { args: { path: "Package.swift" } } },
        }),
      ),
    ).toBe("📖 检索/读取：Package.swift");

    expect(
      formatCliProgressTail(
        JSON.stringify({
          event: "step_update",
          step_update: { step_type: "run_command" },
        }),
      ),
    ).toBe("🔧 Agy 执行步骤：run_command");

    expect(
      formatCliProgressTail(
        JSON.stringify({
          type: "tool_use",
          tool_name: "write_file",
        }),
      ),
    ).toBe("🔧 调用工具：write_file");
  });

  test("4. 快工具完工即刻推绿、流式前缀原地覆盖去重、子委派真中断强感知且不缓存", async () => {
    const home = mkdtempSync(join(tmpdir(), "harness-bot-ux-"));
    const store = new Store(home);
    const masterBot: Bot = {
      id: "master",
      name: "项目总控",
      role: "总控",
      persona: "",
      providerId: "",
      petEnabled: false,
      createdAt: Date.now(),
    };
    const designerBot: Bot = {
      id: "designer",
      name: "选题与UI/UX设计师",
      role: "设计师",
      persona: "",
      providerId: "",
      petEnabled: false,
      createdAt: Date.now(),
    };
    store.saveBot(masterBot);
    store.saveBot(designerBot);

    const events: string[] = [];
    const progressSnapshots: string[] = [];
    const promptsSeen: string[] = [];
    let callIdx = 0;
    let askCount = 0;

    class MockProviders extends ProviderCenter {
      override async streamComplete(_p: any, req: any): Promise<any> {
        callIdx++;
        promptsSeen.push(JSON.stringify({ user: req.user, history: req.history, tail: req.tail }));

        if (callIdx === 1) {
          // 第一轮同时派 1 个极快工具 (todo.write) + 1 个耗时且最终被取消的 bot.ask
          return {
            text: "",
            content: [
              {
                type: "tool_call",
                callId: "c-fast-todo",
                tool: "todo.write",
                args: { title: "MVP", steps: [{ id: "s1", title: "设计 IA", status: "in_progress" }] },
              },
              {
                type: "tool_call",
                callId: "c-slow-ask",
                tool: "bot.ask",
                args: { to: "选题与UI/UX设计师", message: "请输出最小 IA" },
              },
            ],
          };
        }
        if (callIdx === 2) {
          // 第二轮：主控收到中断强感知提醒后，再次同参数重试（验证未被 recentAsks 错缓存）
          return {
            text: "",
            content: [
              {
                type: "tool_call",
                callId: "c-retry-ask",
                tool: "bot.ask",
                args: { to: "选题与UI/UX设计师", message: "请输出最小 IA" },
              },
            ],
          };
        }
        const finalText = "已感知首次中断并在重试后拿到完整 IA。";
        req._onChunk?.({ type: "text", text: finalText });
        return { text: finalText, content: [{ type: "text", text: finalText }] };
      }
    }

    const providers = new MockProviders(store);
    providers.addProvider({
      kind: "openai-compat",
      toolMode: "native",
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
      askBot: async (_from, _to, _msg, _depth, _sid, _sig, _chain, onProgress) => {
        askCount++;
        if (askCount === 1) {
          events.push("ask1:start");
          onProgress?.("✍️ 正在整理回执：第一句草稿");
          onProgress?.("✍️ 正在整理回执：第一句草稿加上第二句");
          onProgress?.("✍️ 正在整理回执：最终整理后的完整摘要");
          await new Promise((r) => setTimeout(r, 35));
          events.push("ask1:end");
          return "选题与UI/UX设计师 回复：（已取消）";
        }
        return "选题与UI/UX设计师 回复：# ClearCue IA（含未完成行交互）";
      },
    });

    const toolDoneStatuses: Record<string, string | undefined> = {};
    await rt.handleStream(
      { bot: masterBot, from: "user", text: "开始项目", sessionId: "s-ux-1" },
      {
        onBlock: (blk: ContentBlock) => {
          if (blk.type === "tool_call") {
            if (blk.callId === "c-fast-todo" && blk.status === "ok") {
              events.push("fast-todo:ok");
            }
            if (blk.callId === "c-slow-ask" && blk.status === "running" && blk.result) {
              progressSnapshots.push(blk.result);
            }
            if (blk.status === "ok" || blk.status === "error") {
              toolDoneStatuses[blk.callId ?? blk.tool] = blk.status;
            }
          }
        },
      },
    );

    // 1. 快工具 todo.write 必须在慢工具 bot.ask 启动之前（或完成之前）就立刻推绿，不跟着转圈
    expect(events.indexOf("fast-todo:ok")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("ask1:end")).toBeGreaterThan(events.indexOf("fast-todo:ok"));

    // 2. 同前缀的“✍️ 正在整理回执：”必须原地覆盖，最后一条快照里只能出现 1 次该前缀
    const lastProg = progressSnapshots.at(-1) ?? "";
    expect(lastProg).toContain("最终整理后的完整摘要");
    expect(lastProg.split("✍️ 正在整理回执：").length - 1).toBe(1);

    // 3. 首次被取消的 bot.ask 必须标为 error，并且主控第二轮必须收到系统强感知提醒
    expect(toolDoneStatuses["c-slow-ask"]).toBe("error");
    expect(promptsSeen[1]).toContain("⚠️ 系统强感知提醒");
    expect(promptsSeen[1]).toContain("严禁假定其已完成或将对应进度步骤标为 done");

    // 4. 首次取消的结果绝不被 recentAsks 缓存，第二轮重试真实再次调用了 askBot 并成功标 ok
    expect(askCount).toBe(2);
    expect(toolDoneStatuses["c-retry-ask"]).toBe("ok");

    store.close();
  });
});
