import { describe, expect, test } from "bun:test";
import { classifyClipboardText, filterPetSlashCommands, isSelfAppName, profileActiveApp } from "../core/pet/desktop-context";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PetSkinRegistry, estimateSpriteGrid } from "../core/pet-skin";
import { resolveSafeSkinDir, sanitizeSkinSlug, detectSpriteExt } from "../core/petdex";
import { RealmStore } from "../core/realm/store";
import {
  parsePetIntent,
  parsePetIntentsRule,
  shouldUseDirectorModel,
} from "../core/pet-director";
import { expandPhraseToBeats } from "../core/pet-script";
import { PetEffectRegistry } from "../core/pet-effects";
import { PetEvolveEngine } from "../core/pet-evolve";
import { PetVisitEngine } from "../core/pet-visit";
import {
  PET_EVO_STAGES,
  extractCompanionFact,
  formatMindForPrompt,
  buildPetMind,
  levelFromXp,
  xpForLevel,
} from "../core/pet-mind";
import { CompanionEngine } from "../core/companion";
import { normalizePetPrefs, mergePrefs, DEFAULT_PET_PREFS } from "../core/pet-prefs";
import { runPetTool } from "../core/pet/tools";
import { Store } from "../core/store";
import type { Bot } from "../core/types";

describe("宠物系统底层缺陷修复与极限加固回归", () => {
  test("PetSkinRegistry.has 严格区分未安装皮肤，frame 与 grid 边界安全", () => {
    const dir = mkdtempSync(join(tmpdir(), "pet-skin-fix-"));
    const reg = new PetSkinRegistry(dir);
    expect(reg.has("live2d-hiyori")).toBe(true);
    expect(reg.has("pd-guga-2")).toBe(false);
    // get 仍安全回退默认皮，但 has 绝不误报已安装
    expect(reg.get("pd-guga-2").id).toBe("live2d-hiyori");
    expect(reg.frame("live2d-hiyori", "idle", -3)).toBeTruthy();
    expect(reg.frame("live2d-hiyori", "idle", Number.NaN)).toBeTruthy();
    expect(estimateSpriteGrid(800, 900, 0, 0)).toEqual({ cellW: 100, cellH: 100 });
    expect(estimateSpriteGrid(800, 900, -4, -2)).toEqual({ cellW: 800, cellH: 900 });
  });

  test("皮肤目录与灵境 RealmStore 严防路径穿越删除", () => {
    const dir = mkdtempSync(join(tmpdir(), "pet-sec-"));
    const safeDir = resolveSafeSkinDir(dir, "../../etc/passwd");
    expect(safeDir.startsWith(join(dir, "skins"))).toBe(true);
    expect(() => sanitizeSkinSlug("..")).toThrow();
    expect(() => sanitizeSkinSlug("...")).toThrow();
    expect(detectSpriteExt("https://cdn.petdex.dev/a.PNG?v=2")).toBe("png");

    const realm = new RealmStore(dir);
    expect(() => realm.remove("")).toThrow();
    expect(() => realm.remove(".")).toThrow();
    expect(() => realm.remove("..")).toThrow();
    expect(() => realm.remove("../../outside")).toThrow();
  });

  test("PetDirector 不劫持工作指令、闲聊与单字，保留真实桌宠意图", () => {
    const skins = [
      { id: "live2d-haru", name: "春 Haru" },
      { id: "pd-doro-5", name: "Doro 卫衣" },
    ];
    // 工作/闲聊绝不被劫持
    expect(parsePetIntent({ text: "生成一个Python脚本", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "画个微服务架构图", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "做个周报表格", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "来个笑话", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "整一个技术方案", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "春", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "短视频", skins }).type).toBe("chat");
    expect(parsePetIntent({ text: "d", skins }).type).toBe("chat");
    expect(expandPhraseToBeats("技术方案")).toBeNull();
    expect(shouldUseDirectorModel("帮我重构一下登录模块", null)).toBe(false);

    // 真实桌宠指令正常触发
    expect(parsePetIntent({ text: "生成一只戴耳机的橘猫", skins }).type).toBe("generatePersona");
    expect(parsePetIntent({ text: "画个球", skins }).type).toBe("generatePersona");
    expect(parsePetIntent({ text: "下次再说", skins }).type).toBe("evolveReject");

    // 复合句首「好的，换成咕嘎」在无待确认进化时不生成伪 evolveAccept
    const multi = parsePetIntentsRule({ text: "好的，换成咕嘎", skins, hasPendingEvolve: false });
    expect(multi?.map((x) => x.type)).toEqual(["installPetdex"]);
  });

  test("PetEffectRegistry 钉住特效永不被截断，且无 2 字前缀误复用", () => {
    const home = mkdtempSync(join(tmpdir(), "pet-fx-sticky-"));
    const reg = new PetEffectRegistry(home, { maxCustom: 3 });
    const first = reg.register({
      name: "红色火焰",
      recipe: { overlay: "burst", color: "#f87171", motion: "jump", holdSec: 2, durationMs: 1500 },
      sticky: true,
    });
    expect(first.sticky).toBe(true);
    // 红色激光不应被「红色」2字前缀误判复用成红色火焰
    expect(reg.findReusable("放出红色激光")).toBeNull();

    for (let i = 0; i < 18; i++) {
      reg.register({
        name: `临时招式${i}`,
        recipe: { overlay: "spark", color: "#60a5fa" },
      });
    }
    const reloaded = new PetEffectRegistry(home, { maxCustom: 3 });
    expect(reloaded.get("红色火焰")?.sticky).toBe(true);
  });

  test("PetEvolveEngine 按 botId 隔离指纹 + 支持 8 位短 ID 接受", async () => {
    const home = mkdtempSync(join(tmpdir(), "pet-evo-iso-"));
    const b1: Bot = { id: "b1", name: "甲", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const b2: Bot = { id: "b2", name: "乙", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const applied: string[] = [];
    const eng = new PetEvolveEngine(home, {
      bots: () => [b1, b2],
      memory: () => [],
      recentUserMessages: () => [
        { sessionId: "s1", from: "user", to: "b1", role: "user", content: "以后都要先给结论", kind: "chat", createdAt: 1 },
      ],
      petXp: () => 200,
      deliver: () => {},
      apply: (bid) => applied.push(bid),
    });

    const p1 = await eng.tick();
    expect(p1?.botId).toBe("b1");
    // b2 同一句话不应被 b1 的 seen 指纹永久锁死
    const p2 = await eng.tick();
    expect(p2?.botId).toBe("b2");

    // 8 位截断 ID 可直接 accept
    const shortId = p1!.id.slice(0, 8);
    expect(eng.accept(shortId)?.status).toBe("accepted");
    expect(applied).toContain("b1");
  });

  test("PetVisitEngine forgetBot 清理双向亲密度 + PetMind 输出关系与防套娃提取", () => {
    const home = mkdtempSync(join(tmpdir(), "pet-visit-aff-"));
    const b1: Bot = { id: "b1", name: "小狐", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const b2: Bot = { id: "b2", name: "小白", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const visit = new PetVisitEngine(home, { bots: () => [b1, b2] });
    visit.visit(b1, b2, { force: true });
    expect(visit.affinityOf("b1").b2).toBeGreaterThan(0);

    const mind = buildPetMind({
      bot: b1,
      xp: 900,
      prefs: DEFAULT_PET_PREFS,
      memories: [],
      affinity: visit.affinityOf("b1"),
    });
    expect(formatMindForPrompt(mind, { peers: [{ id: "b2", name: "小白" }] })).toContain("关系：小白=");

    visit.forgetBot("b2");
    expect(visit.affinityOf("b1").b2).toBeUndefined();

    // 防 OfflinePersona 递归套娃提取
    expect(extractCompanionFact("对了，我记得你之前说「喜欢喝美式」。这件事进展还顺利吗？")).toBeNull();
    // 等级阈值与公式严格一致
    for (const st of PET_EVO_STAGES) {
      expect(levelFromXp(st.minXp)).toBe(st.level);
      expect(xpForLevel(st.level)).toBe(st.minXp);
    }
  });

  test("CompanionEngine 单宠独立配额不互相挤占，normalizePetPrefs 防 null 归零", async () => {
    const p = normalizePetPrefs({ idleMinutes: null as any, maxChatPerDay: "" as any });
    expect(p.idleMinutes).toBe(DEFAULT_PET_PREFS.idleMinutes);
    expect(p.maxChatPerDay).toBe(DEFAULT_PET_PREFS.maxChatPerDay);

    const merged = mergePrefs(
      { petBots: { b1: { companionChat: true, maxChatPerDay: 5 } } },
      { petBots: { b1: { idleWork: true } } },
    );
    expect((merged.petBots as any).b1).toEqual({ companionChat: true, maxChatPerDay: 5, idleWork: true });

    const home = mkdtempSync(join(tmpdir(), "pet-comp-perbot-"));
    const b1: Bot = { id: "b1", name: "甲", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const b2: Bot = { id: "b2", name: "乙", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    let now = Date.now();
    const eng = new CompanionEngine(home, {
      bots: () => [b1, b2],
      memory: () => [{ id: "1", botId: "b1", kind: "fact", content: "推进季度规划", createdAt: 1, updatedAt: 1 }],
      lastUserActivity: () => now - 120 * 60_000,
      isBusy: () => false,
      deliver: () => {},
      now: () => now,
      prefs: () => ({
        companionChat: true,
        idleWork: false,
        autoAppearance: false,
        idleMs: 5 * 60_000,
        maxChatPerDay: 1,
        maxWorkPerDay: 1,
        maxAppearPerWeek: 1,
      }),
    }, { hours: [0, 24], gapMs: 1 });

    const first = await eng.tick();
    now += 20;
    const second = await eng.tick();
    expect(new Set([first, second])).toEqual(new Set(["b1", "b2"]));
  });

  test("pet.* 工具层：给他人换皮先验权、未知目标日志不越界、create 自动注册总线", async () => {
    const home = mkdtempSync(join(tmpdir(), "pet-tools-sec-"));
    const store = new Store(home);
    const b1: Bot = { id: "b1", name: "主宠", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    const b2: Bot = { id: "b2", name: "副宠", role: "", persona: "", providerId: "", petEnabled: true, createdAt: 1 };
    store.saveBot(b1);
    store.saveBot(b2);

    let installedFor = "";
    let registeredId = "";
    const host = {
      show: () => {},
      hide: () => {},
      skinLabel: () => "默认",
      maySpawn: () => false,
      registerBot: (nb: Bot) => { registeredId = nb.id; },
      listSkins: () => [{ id: "live2d-hiyori", name: "日和 Hiyori" }],
      installCatalog: async (_slug: string, opts?: { wearBotId?: string }) => {
        installedFor = opts?.wearBotId || "";
        return { ok: true as const, id: "pd-guga-2", label: "咕嘎", worn: true };
      },
      activity: () => [{ at: Date.now(), botId: "b1", kind: "chat", via: "model", note: "secret" }],
    };

    // maySpawn=false 时，试图给副宠换未安装的社区皮应直接拦截，绝不下载到自己身上
    const skinRes = await runPetTool(b1, "pet.skin", { bot: "副宠", skin: "guga-2" }, { store, host });
    expect(skinRes.output).toContain("允许召唤");
    expect(installedFor).toBe("");

    // 查询不存在的桌宠日志应明确报错，不返回全体日志
    const actRes = await runPetTool(b1, "pet.activity", { name: "不存在的名字" }, { store, host });
    expect(actRes.output).toContain("找不到");

    // 开启召唤后创建新宠自动触发 registerBot
    const spawnHost = { ...host, maySpawn: () => true };
    await runPetTool(b1, "pet.create", { name: "新伙伴" }, { store, host: spawnHost });
    expect(registeredId.startsWith("bot-")).toBe(true);
  });

  test("desktop-context: 剪贴板智能分类、活跃 App 画像与斜杠技能过滤", () => {
    expect(classifyClipboardText("", true).kind).toBe("image");
    expect(classifyClipboardText("   ", false).kind).toBe("empty");
    expect(classifyClipboardText("https://example.com/docs/pet").kind).toBe("url");
    expect(classifyClipboardText("TypeError: Cannot read properties of undefined\n    at foo.ts:42").kind).toBe("error");
    expect(classifyClipboardText("export function hello(name: string) {\n  return name;\n}").kind).toBe("code");
    expect(classifyClipboardText("This paragraph explains how Electron desktop capturer works on macOS systems.").kind).toBe("english");
    expect(classifyClipboardText("今天下午三点开产品评审会").kind).toBe("text");

    expect(isSelfAppName("Electron")).toBe(true);
    expect(isSelfAppName("Harness Bot")).toBe(true);
    expect(isSelfAppName("Cursor")).toBe(false);

    const ide = profileActiveApp("Cursor");
    expect(ide.category).toBe("ide");
    expect(ide.badge).toContain("Cursor");

    const browser = profileActiveApp("Google Chrome");
    expect(browser.category).toBe("browser");
    expect(browser.contextChip.action).toBe("screen");

    const fallback = profileActiveApp("Electron");
    expect(fallback.category).toBe("general");
    expect(fallback.appName).toBeNull();

    const slashAll = filterPetSlashCommands("/", [{ key: "weekly-report", name: "周报助手", description: "生成本周周报" }]);
    expect(slashAll.some((x) => x.cmd === "/screen")).toBe(true);
    const slashSkill = filterPetSlashCommands("/week", [{ key: "weekly-report", name: "周报助手", description: "生成本周周报" }]);
    expect(slashSkill.length).toBe(1);
    expect(slashSkill[0].kind).toBe("skill");
    expect(filterPetSlashCommands("普通句子")).toEqual([]);
  });

  test("PetDirector & PetScript: 真位移走位、自主漫游、桌面指令与 move 节拍", async () => {
    const skins = [{ id: "live2d-haru", name: "春 Haru" }];
    const m1 = parsePetIntent({ text: "去屏幕右下角", skins });
    expect(m1.type).toBe("move");
    if (m1.type === "move") expect(m1.to).toBe("bottom-right");

    const m2 = parsePetIntent({ text: "往左走一点", skins });
    expect(m2.type).toBe("move");
    if (m2.type === "move") expect(m2.to).toBe("left");

    const m3 = parsePetIntent({ text: "走两步", skins });
    expect(m3.type).toBe("move");
    if (m3.type === "move") expect(m3.to).toBe("stroll");

    const m4 = parsePetIntent({ text: "过来", skins });
    expect(m4.type).toBe("move");
    if (m4.type === "move") expect(m4.to).toBe("cursor");

    const r1 = parsePetIntent({ text: "开启自由漫游", skins });
    expect(r1.type).toBe("roam");
    if (r1.type === "roam") expect(r1.mode).toBe("on");

    const r2 = parsePetIntent({ text: "别乱跑了", skins });
    expect(r2.type).toBe("roam");
    if (r2.type === "roam") expect(r2.mode).toBe("off");

    const r3 = parsePetIntent({ text: "追我鼠标玩", skins });
    expect(r3.type).toBe("roam");
    if (r3.type === "roam") expect(r3.mode).toBe("follow-cursor");

    const u1 = parsePetIntent({ text: "帮我框选截屏", skins });
    expect(u1.type).toBe("uiCmd");
    if (u1.type === "uiCmd") expect(u1.cmd).toBe("region");

    const u2 = parsePetIntent({ text: "切全身", skins });
    expect(u2.type).toBe("uiCmd");
    if (u2.type === "uiCmd") expect(u2.cmd).toBe("framing-full");

    const u3 = parsePetIntent({ text: "专注半小时", skins });
    expect(u3.type).toBe("uiCmd");
    if (u3.type === "uiCmd") {
      expect(u3.cmd).toBe("focus");
      expect(u3.arg).toBe(30);
    }

    const u4 = parsePetIntent({ text: "隐身 15 分钟", skins });
    expect(u4.type).toBe("uiCmd");
    if (u4.type === "uiCmd") {
      expect(u4.cmd).toBe("snooze");
      expect(u4.arg).toBe(15);
    }

    // 复合走位 + 换装仍可多意图解析
    const multi = parsePetIntentsRule({ text: "去右下角，切全身", skins });
    expect(multi?.map((x) => x.type)).toEqual(["move", "uiCmd"]);

    // 工作任务绝不被走位/UI 指令劫持
    expect(parsePetIntent({ text: "帮我写一个处理左移位的排序算法脚本", skins }).type).toBe("chat");

    // PetScript 支持 move 节拍
    const { parseBeats, estimateScriptMs } = await import("../core/pet-script");
    const beats = parseBeats([
      { type: "move", to: "left", durationMs: 800 },
      { type: "fx", phrase: "龟派气功" },
      { type: "move", to: "home", durationMs: 900 },
    ]);
    expect(beats?.length).toBe(3);
    expect(beats?.[0].type).toBe("move");
    expect(estimateScriptMs(beats!)).toBeGreaterThanOrEqual(3000);
  });
});
