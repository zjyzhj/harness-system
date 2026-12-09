import { describe, expect, test } from "bun:test";
import {
  buildDelegationEdges,
  buildDepartmentClusters,
  computeConstellationLayout,
  resolveEmblemSpec,
  resolveLivingPulse,
  resolveMasterBot,
  type OrgBotInput,
} from "../app/renderer-v2/src/lib/orgTopology";

const SAMPLE_BOTS: OrgBotInput[] = [
  { id: "m1", name: "MausBot", role: "总控指挥", persona: "全局统筹", isMaster: true, section: "领导办公室" },
  { id: "c1", name: "Hilbert", role: "数学首席", persona: "科研统筹", chiefOfStaff: true, section: "模型数学研究部" },
  { id: "r1", name: "Popper", role: "独立验证官", persona: "反驳验证", section: "模型数学研究部" },
  { id: "e1", name: "WinForge", role: "Windows 工程专家", persona: "全栈代码", section: "工程部" },
  { id: "d1", name: "Kairos", role: "量化策略师", persona: "数据分析", chiefOfStaff: true, section: "策略部", managedSections: ["工程部"] },
  { id: "u1", name: "灵感助手", role: "UI 视觉设计", persona: "品牌体验" },
];

describe("orgTopology (Harness OS v5 M1)", () => {
  test("resolveEmblemSpec classifies 8 sculpted role archetypes accurately", () => {
    expect(resolveEmblemSpec(SAMPLE_BOTS[0]!).archetype).toBe("master");
    expect(resolveEmblemSpec(SAMPLE_BOTS[1]!).archetype).toBe("architect");
    expect(resolveEmblemSpec(SAMPLE_BOTS[2]!).archetype).toBe("reviewer");
    expect(resolveEmblemSpec(SAMPLE_BOTS[3]!).archetype).toBe("engineer");
    expect(resolveEmblemSpec(SAMPLE_BOTS[4]!).archetype).toBe("architect"); // chiefOfStaff elevates to architect
    expect(resolveEmblemSpec({ id: "q", name: "Quant", role: "量化策略", persona: "回测" }).archetype).toBe("data");
    expect(resolveEmblemSpec(SAMPLE_BOTS[5]!).archetype).toBe("designer");
  });

  test("resolveLivingPulse prioritizes waiting > delegating > thinking/working > idle", () => {
    const now = Date.now();
    expect(
      resolveLivingPulse(
        "r1",
        { r1: { state: "running", currentTask: "写代码" } },
        [{ id: "c", botId: "r1", cap: "bash", description: "run" }],
        {},
      ),
    ).toBe("waiting");

    expect(
      resolveLivingPulse(
        "r1",
        { r1: { state: "running", currentTask: "写代码" } },
        [],
        { s1: { r1: { botId: "r1", text: "doing", tools: [], updatedAt: now } } },
      ),
    ).toBe("delegating");

    // 当子 Bot 已回到 idle 状态时，即便 b2bRelays 仍在 45s 窗口内，也不应继续残留紫色 delegating 脉冲
    expect(
      resolveLivingPulse(
        "r1",
        { r1: { state: "idle" } },
        [],
        { s1: { r1: { botId: "r1", text: "done", tools: [], updatedAt: now } } },
      ),
    ).toBe("idle");

    expect(resolveLivingPulse("e1", { e1: { state: "running", currentTask: "深度思考架构" } }, [], {})).toBe("thinking");
    expect(resolveLivingPulse("e1", { e1: { state: "running", currentTask: "编辑文件" } }, [], {})).toBe("working");
    expect(resolveLivingPulse("e1", {}, [], {})).toBe("idle");
  });

  test("buildDepartmentClusters orders master dept first and unassigned last", () => {
    const clusters = buildDepartmentClusters(
      SAMPLE_BOTS,
      { r1: { state: "running" }, e1: { state: "running" } },
      [{ id: "c1", botId: "e1", cap: "bash", description: "run" }],
    );
    expect(clusters[0]!.name).toBe("领导办公室");
    expect(clusters.at(-1)!.isDefaultUnassigned).toBe(true);
    const math = clusters.find((c) => c.name === "模型数学研究部")!;
    expect(math.leadBotId).toBe("c1");
    expect(math.activeCount).toBe(1);
    const eng = clusters.find((c) => c.name === "工程部")!;
    expect(eng.waitingCount).toBe(1);
  });

  test("buildDelegationEdges combines command, department, managedSections, and live b2b relays", () => {
    const clusters = buildDepartmentClusters(SAMPLE_BOTS, {}, []);
    const edges = buildDelegationEdges(SAMPLE_BOTS, clusters, {
      s1: { r1: { botId: "r1", text: "交叉验证假设 A", tools: [], updatedAt: Date.now() } },
    });
    expect(edges.some((e) => e.fromId === "m1" && e.toId === "c1" && e.kind === "command")).toBe(true);
    expect(edges.some((e) => e.fromId === "c1" && e.toId === "r1" && e.kind === "department")).toBe(true);
    expect(edges.some((e) => e.fromId === "d1" && e.toId === "e1" && e.kind === "managed")).toBe(true);
    const liveEdge = edges.find((e) => e.fromId === "m1" && e.toId === "r1");
    expect(liveEdge?.live).toBe(true);
    expect(liveEdge?.preview).toContain("交叉验证");
  });

  test("computeConstellationLayout places master at ring 0, departments in rings 1-2, and external nodes on ring 3", () => {
    const clusters = buildDepartmentClusters(SAMPLE_BOTS, {}, []);
    const layout = computeConstellationLayout(
      SAMPLE_BOTS,
      clusters,
      {},
      [],
      {},
      [
        { id: "env-gpu", kind: "env", label: "GPU 工作站", sub: "RTX 4090" },
        { id: "ch-discord", kind: "channel", label: "Discord", sub: "#bugs" },
      ],
    );
    const center = layout.nodes.find((n) => n.id === "m1");
    expect(center?.ring).toBe(0);
    expect(center?.x).toBe(layout.cx);
    expect(center?.y).toBe(layout.cy);
    expect(layout.nodes.filter((n) => n.ring === 3).length).toBe(2);
    expect(layout.deptArcs.length).toBeGreaterThanOrEqual(3);
  });

  test("computeConstellationLayout keeps external satellite badges collision-free across team sizes 1..14", () => {
    for (let n = 1; n <= 14; n++) {
      const poolBots: OrgBotInput[] = Array.from({ length: n }, (_, idx) => ({
        id: `b${idx}`,
        name: `智能体${idx}`,
        role: idx === 0 ? "总控" : "工程专家",
        persona: "专注交付",
        isMaster: idx === 0,
      }));
      const clusters = buildDepartmentClusters(poolBots, {}, []);
      const layout = computeConstellationLayout(poolBots, clusters, {}, [], {}, [
        { id: "env-mac", kind: "env", label: "这台电脑", sub: "本机环境" },
        { id: "ch-mcp", kind: "channel", label: "MCP / 渠道", sub: "连接外部应用与群聊" },
      ]);
      const botNodes = layout.nodes.filter((x) => x.kind === "bot");
      const extNodes = layout.nodes.filter((x) => x.ring === 3);
      for (const ext of extNodes) {
        for (const bot of botNodes) {
          const dist = Math.hypot(ext.x - bot.x, ext.y - bot.y);
          expect(dist).toBeGreaterThanOrEqual(130);
        }
      }
    }
  });

  test("resolveMasterBot prefers architect/lead role over arbitrary first bot when isMaster is unset", () => {
    const team: OrgBotInput[] = [
      { id: "b1", name: "测", role: "通用助手", persona: "日常辅助" },
      { id: "b2", name: "群", role: "通用助手", persona: "群聊辅助" },
      { id: "b3", name: "架构主控", role: "技术负责人", persona: "架构统筹" },
    ];
    expect(resolveMasterBot(team)?.id).toBe("b3");
    const clusters = buildDepartmentClusters(team, {}, []);
    const layout = computeConstellationLayout(team, clusters, {}, [], {}, []);
    const center = layout.nodes.find((n) => n.ring === 0);
    expect(center?.id).toBe("b3");
    // 外环协作池计数应与实际落在该扇区的外环成员数一致（2 名而非包含中枢的 3 名）
    expect(layout.deptArcs[0]?.count).toBe(2);
  });
});
