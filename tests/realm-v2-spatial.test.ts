import { describe, test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRegistry } from "../core/tool-registry";
import {
  inferRealmEmotion,
  sanitizeSpeechSentence,
  StreamingSentenceSplitter,
} from "../core/realm/sentence-tts-queue";
import { evaluateVisualGate, hasVisualIntent, isLocalUrl } from "../core/realm/visual-gate";
import { normalizeHudCommand, registerRealmHudTools } from "../core/realm/hud-tools";
import { detectCompatibleRealtimeProvider, RealmRealtimeSession } from "../core/realm/realtime-session";
import { ALLOWED_WASM_FILES, MEDIAPIPE_MODELS, MediaPipeAssetManager } from "../core/realm/mediapipe-assets";
import type { HudProjectCommand } from "../shared/realm-hud";
import type { Bot } from "../core/types";

describe("灵境 2.0 · 流式句级切分与情绪提取", () => {
  test("按中英文自然句末标点即时切分，首句低延迟吐出", () => {
    const sp = new StreamingSentenceSplitter({ firstMinChars: 6, minChars: 12, maxChars: 60 });
    expect(sp.push("你好呀，")).toEqual([]);
    expect(sp.push("系统已就绪。接下来我来")).toEqual(["你好呀，系统已就绪。"]);
    expect(sp.push("为你投影代码差异和架构图！")).toEqual(["接下来我来为你投影代码差异和架构图！"]);
    expect(sp.push("最后一句没有句号")).toEqual([]);
    expect(sp.flush()).toEqual(["最后一句没有句号"]);
  });

  test("清洗 Markdown 代码块与链接，并正确识别情绪标签", () => {
    const raw = "[emotion:proud] **搞定了！** 详情见 [文档](https://example.com) ```ts\nconst a = 1;\n```";
    expect(sanitizeSpeechSentence(raw)).toBe("搞定了！ 详情见 文档");
    expect(inferRealmEmotion(raw)).toBe("proud");
    expect(inferRealmEmotion("检测到高危风险，已拦截执行")).toBe("warn");
    expect(inferRealmEmotion("正在分析代码 diff")).toBe("focus");
  });
});

describe("灵境 2.0 · 智能视觉帧预算网关与 Air-Gap 护栏", () => {
  test("on-demand 默认模式：无视觉词不发图省 Token，有视觉词立刻采帧", () => {
    expect(hasVisualIntent("帮我总结一下今天的任务")).toBe(false);
    expect(hasVisualIntent("你看我手里拿的这个电路板是什么")).toBe(true);

    const skip = evaluateVisualGate({ policy: "on-demand", userText: "今天安排了哪些例行任务？" });
    expect(skip.allowFrame).toBe(false);

    const hit = evaluateVisualGate({ policy: "on-demand", userText: "看看屏幕上这个报错日志" });
    expect(hit.allowFrame).toBe(true);
  });

  test("Air-Gap 隐私飞行模式阻止云端图像外发，放行本机视觉模型", () => {
    const blocked = evaluateVisualGate({
      policy: "always",
      explicitScan: true,
      isLocalEndpoint: false,
      airGapMode: true,
    });
    expect(blocked.allowFrame).toBe(false);
    expect(blocked.blockedByAirGap).toBe(true);

    const localAllowed = evaluateVisualGate({
      policy: "always",
      explicitScan: true,
      isLocalEndpoint: true,
      airGapMode: true,
    });
    expect(localAllowed.allowFrame).toBe(true);
    expect(isLocalUrl("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocalUrl("https://api.openai.com/v1")).toBe(false);
  });
});

describe("灵境 2.0 · AI 反向 HUD 投影工具协议", () => {
  test("注册 hud.* 原生工具到 ToolRegistry 并正确派发结构化指令", async () => {
    const emitted: HudProjectCommand[] = [];
    const reg = new ToolRegistry();
    registerRealmHudTools(reg, (cmd) => emitted.push(cmd));

    const fakeBot = { id: "master", name: "架构主控", role: "主控", persona: "" } as Bot;
    const res1 = await reg.run({
      bot: fakeBot,
      tool: "hud.project",
      args: {
        widgetId: "diff-1",
        kind: "diff-review",
        slot: "right-top",
        title: "权限改动审阅",
        payload: { path: "build/entitlements.mac.plist", diffLines: ["+ <key>device.camera</key>"] },
      },
      originalText: "",
      depth: 0,
    });
    expect(res1.output).toContain("权限改动审阅");
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.op).toBe("project");
    expect(emitted[0]?.kind).toBe("diff-review");

    await reg.run({
      bot: fakeBot,
      tool: "hud.layout",
      args: { preset: "review" },
      originalText: "",
      depth: 0,
    });
    expect(emitted[1]).toMatchObject({ op: "layout", layoutPreset: "review" });

    const clearCmd = normalizeHudCommand("hud.dismiss", { widgetId: "all" });
    expect(clearCmd.op).toBe("clear");

    const genCmd = normalizeHudCommand("hud.project", {
      kind: "generative-widget",
      title: "算力模拟滑块",
      payload: { html: "<!doctype html><script>console.log(1)</script>" },
    });
    expect(genCmd.kind).toBe("generative-widget");
    expect(genCmd.payload?.html).toContain("<script>");
  });
});

describe("灵境 2.0 · Realtime 全双工会话安全护栏", () => {
  test("Air-Gap 模式下拒绝建立云端 Realtime WebSocket 连接", async () => {
    const sess = new RealmRealtimeSession({
      sessionId: "rt-test",
      config: {
        protocol: "gemini-live",
        apiKey: "test-key",
        model: "gemini-2.5-flash-native-audio-preview",
      },
      systemPrompt: "test",
      airGapMode: true,
      onEvent: () => {},
    });
    await expect(sess.connect()).rejects.toThrow(/Air-Gap/);
  });

  test("自动识别官方 Gemini / OpenAI 供应商并免密继承，绝不误匹配第三方 HTTP 中转站", () => {
    const mockProviders = [
      { id: "p-relay", name: "第三方中转", kind: "openai-compat", baseUrl: "https://relay.example.com/v1", apiKey: "sk-relay", isDefault: true },
      { id: "p-cli", name: "Claude CLI", kind: "cli", baseUrl: "", apiKey: "ignored" },
      { id: "p-openai", name: "OpenAI 官方", kind: "openai-compat", baseUrl: "https://api.openai.com/v1", apiKey: "enc:sk-oai" },
      { id: "p-gemini", name: "Gemini 官方", kind: "openai-compat", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: "enc:AIza-gem" },
    ];
    const decrypt = (v: unknown) => String(v || "").replace(/^enc:/, "");

    const first = detectCompatibleRealtimeProvider(mockProviders, undefined, decrypt);
    expect(first?.providerId).toBe("p-openai");
    expect(first?.protocol).toBe("openai-realtime");
    expect(first?.apiKey).toBe("sk-oai");

    const gem = detectCompatibleRealtimeProvider(mockProviders, "gemini-live", decrypt);
    expect(gem?.providerId).toBe("p-gemini");
    expect(gem?.protocol).toBe("gemini-live");
    expect(gem?.apiKey).toBe("AIza-gem");

    // 仅存在第三方中转或 CLI 时必须返回 null
    const none = detectCompatibleRealtimeProvider(mockProviders.slice(0, 2), undefined, decrypt);
    expect(none).toBeNull();
  });
});

describe("灵境 2.0 · MediaPipe 本地神经视觉模型管理与安全协议白名单", () => {
  test("未缓存时返回 3 个模型状态与 harness-model:// 协议地址，Air-Gap 下严禁下载", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "harness-mp-test-"));
    try {
      const mgr = new MediaPipeAssetManager(tmp);
      const list = mgr.statusAll();
      expect(list.map((m) => m.id)).toEqual(["selfie", "face", "hand"]);
      expect(list.every((m) => !m.cached && m.modelUrl.startsWith("harness-model://task/"))).toBe(true);

      await expect(mgr.ensureModel("selfie", { airGapMode: true })).rejects.toThrow(/Air-Gap/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("严格校验模型文件最小体积，并拦截路径穿越与非白名单文件", () => {
    const tmp = mkdtempSync(join(tmpdir(), "harness-mp-sec-"));
    try {
      const mgr = new MediaPipeAssetManager(tmp);
      mkdirSync(mgr.cacheDir, { recursive: true });

      // 路径穿越与非法名称一律拒绝
      expect(mgr.resolveCachedTaskFile("../../etc/passwd")).toBeNull();
      expect(mgr.resolveCachedTaskFile("evil.task")).toBeNull();
      expect(mgr.resolveCachedTaskFile(MEDIAPIPE_MODELS.selfie.fileName)).toBeNull();

      // 写入残缺损坏文件（小于 minBytes）→ isCached 必须为 false
      writeFileSync(mgr.pathOf("selfie"), Buffer.alloc(1024));
      expect(mgr.isCached("selfie")).toBe(false);

      // 写入足额有效模型文件 → isCached 为 true 且白名单解析成功
      writeFileSync(mgr.pathOf("selfie"), Buffer.alloc(MEDIAPIPE_MODELS.selfie.minBytes + 16));
      expect(mgr.isCached("selfie")).toBe(true);
      expect(mgr.resolveCachedTaskFile(MEDIAPIPE_MODELS.selfie.fileName)).toBe(mgr.pathOf("selfie"));

      // WASM 运行时白名单核验
      expect(ALLOWED_WASM_FILES.has("vision_wasm_internal.wasm")).toBe(true);
      expect(ALLOWED_WASM_FILES.has("vision_wasm_module_internal.js")).toBe(true);
      expect(ALLOWED_WASM_FILES.has("../preload.cjs")).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
