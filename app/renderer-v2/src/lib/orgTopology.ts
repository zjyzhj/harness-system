/**
 * Harness OS v5 — 组织拓扑、角色徽章分类与神经星图坐标引擎（纯函数，零外部依赖，便于单测）
 */

export interface OrgBotInput {
  id: string;
  name: string;
  role: string;
  persona: string;
  providerId?: string;
  model?: string;
  agentCwd?: string;
  isMaster?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  section?: string;
  chiefOfStaff?: boolean;
  managedSections?: string[];
  computer?: "off" | "host" | "desktop-local" | "desktop-cloud";
  order?: number;
  avatar?: { shape: string; color: string };
}

export interface OrgRelayInput {
  botId: string;
  text: string;
  tools: string[];
  updatedAt: number;
}

export interface OrgConsentInput {
  id: string;
  botId: string;
  cap: string;
  description: string;
}

export type EmblemArchetype =
  | "master"
  | "architect"
  | "engineer"
  | "reviewer"
  | "researcher"
  | "data"
  | "designer"
  | "ops";

export type LivingPulseState = "idle" | "thinking" | "working" | "delegating" | "waiting";

export interface EmblemVisualSpec {
  archetype: EmblemArchetype;
  primary: string;
  secondary: string;
  highlight: string;
  label: string;
}

export interface DepartmentCluster<T extends OrgBotInput = OrgBotInput> {
  id: string;
  name: string;
  isDefaultUnassigned: boolean;
  bots: T[];
  leadBotId?: string;
  activeCount: number;
  waitingCount: number;
}

export interface OrgDelegationEdge {
  id: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  kind: "command" | "department" | "managed" | "live";
  live: boolean;
  preview?: string;
}

export interface ConstellationNodePos<T extends OrgBotInput = OrgBotInput> {
  id: string;
  kind: "bot" | "env" | "channel";
  label: string;
  sub?: string;
  x: number;
  y: number;
  ring: 0 | 1 | 2 | 3;
  deptId?: string;
  color: string;
  pulse: LivingPulseState;
  bot?: T;
}

export interface ConstellationLayout<T extends OrgBotInput = OrgBotInput> {
  width: number;
  height: number;
  cx: number;
  cy: number;
  radii: [number, number, number];
  outerRx: number;
  outerRy: number;
  nodes: ConstellationNodePos<T>[];
  deptArcs: Array<{
    deptId: string;
    name: string;
    startAngle: number;
    endAngle: number;
    midAngle: number;
    color: string;
    count: number;
    totalCount: number;
    activeCount: number;
  }>;
}

/** 选出星图中枢主控：优先 isMaster → chiefOfStaff → 架构/主控角色 → 首位兜底 */
export function resolveMasterBot<T extends OrgBotInput>(bots: T[]): T | undefined {
  if (!bots.length) return undefined;
  return (
    bots.find((b) => b.isMaster) ??
    bots.find((b) => b.chiefOfStaff) ??
    bots.find((b) => /总控|架构主控|主控|指挥|总监|ceo|lead|chief/i.test(`${b.name} ${b.role}`)) ??
    bots[0]
  );
}

const ARCHETYPE_PALETTES: Record<EmblemArchetype, { primary: string; secondary: string; highlight: string; label: string }> = {
  master: { primary: "#18181b", secondary: "#3f3f46", highlight: "#f59e0b", label: "核心主控" },
  architect: { primary: "#2563eb", secondary: "#1d4ed8", highlight: "#93c5fd", label: "架构指挥" },
  engineer: { primary: "#059669", secondary: "#047857", highlight: "#6ee7b7", label: "工程执行" },
  reviewer: { primary: "#d97706", secondary: "#b45309", highlight: "#fde68a", label: "质量审阅" },
  researcher: { primary: "#7c3aed", secondary: "#5b21b6", highlight: "#ddd6fe", label: "深度科研" },
  data: { primary: "#0891b2", secondary: "#0e7490", highlight: "#a5f3fc", label: "数据策略" },
  designer: { primary: "#db2777", secondary: "#9d174d", highlight: "#fbcfe8", label: "体验设计" },
  ops: { primary: "#4f46e5", secondary: "#3730a3", highlight: "#c7d2fe", label: "运维自动化" },
};

const DEPT_COLORS = ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#ec4899", "#06b6d4", "#6366f1"];

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** 根据 Bot 的角色、名称、人设自动归类为 8 大雕塑徽章原型 */
export function resolveEmblemSpec(bot: Pick<OrgBotInput, "id" | "name" | "role" | "persona" | "isMaster" | "chiefOfStaff" | "avatar">): EmblemVisualSpec {
  const text = `${bot.name} ${bot.role} ${bot.persona}`.toLowerCase();
  let archetype: EmblemArchetype = "ops";

  if (bot.isMaster) {
    archetype = "master";
  } else if (/架构|主控|指挥|总监|ceo|lead|chief|统筹|协调/.test(text) || bot.chiefOfStaff) {
    archetype = "architect";
  } else if (/审阅|审查|质检|测试|验收|验证|qa|review|critic|audit|popper|hume/.test(text)) {
    archetype = "reviewer";
  } else if (/代码|编程|开发|全栈|工程|前端|后端|ios|swift|winforge|coder|dev|eng/.test(text)) {
    archetype = "engineer";
  } else if (/科研|研究|学术|数学|情报|论文|搜索|gauss|hilbert|turing|noether|shannon|research/.test(text)) {
    archetype = "researcher";
  } else if (/数据|量化|策略|财务|金融|分析|报表|kairos|quant|data/.test(text)) {
    archetype = "data";
  } else if (/设计|ui|ux|文案|写作|主编|内容|视觉|创意|brand|design/.test(text)) {
    archetype = "designer";
  } else {
    const fallback: EmblemArchetype[] = ["engineer", "researcher", "data", "ops", "designer", "architect"];
    archetype = fallback[hashString(bot.id || bot.name) % fallback.length]!;
  }

  const base = ARCHETYPE_PALETTES[archetype];
  const customColor = bot.avatar?.color?.trim();
  if (customColor && /^#[0-9a-fA-F]{6}$/.test(customColor) && archetype !== "master") {
    return {
      archetype,
      primary: customColor,
      secondary: customColor,
      highlight: base.highlight,
      label: base.label,
    };
  }
  return { archetype, ...base };
}

/** 结合运行时状态、委派流与审批队列判定统一的「活体光语」 */
export function resolveLivingPulse(
  botId: string,
  botStatuses: Record<string, { state: string; currentTask?: string }>,
  consents: OrgConsentInput[],
  b2bRelays: Record<string, Record<string, OrgRelayInput>>,
): LivingPulseState {
  if (consents.some((c) => c.botId === botId)) return "waiting";
  const st = botStatuses[botId]?.state;
  if (st !== "idle" && st !== "error") {
    for (const relayMap of Object.values(b2bRelays)) {
      if (relayMap[botId] && Date.now() - relayMap[botId]!.updatedAt < 45_000) {
        return "delegating";
      }
    }
  }
  if (st === "running") {
    const task = botStatuses[botId]?.currentTask || "";
    if (/思考|规划|分析|检索/.test(task)) return "thinking";
    return "working";
  }
  if (st === "waiting") return "waiting";
  return "idle";
}

/** 按 Bot.section 构建有序部门分组容器 */
export function buildDepartmentClusters<T extends OrgBotInput>(
  bots: T[],
  botStatuses: Record<string, { state: string; currentTask?: string }>,
  consents: OrgConsentInput[],
): DepartmentCluster<T>[] {
  const map = new Map<string, T[]>();
  for (const b of bots) {
    const sec = (b.section || "").trim() || (b.isMaster ? "指挥中枢" : "");
    const key = sec || "__unassigned__";
    const arr = map.get(key) || [];
    arr.push(b);
    map.set(key, arr);
  }

  const clusters: DepartmentCluster<T>[] = [];
  for (const [key, members] of map.entries()) {
    const sorted = [...members].sort(
      (a, b) =>
        Number(!!b.isMaster) - Number(!!a.isMaster) ||
        Number(!!b.chiefOfStaff) - Number(!!a.chiefOfStaff) ||
        (a.order ?? 999) - (b.order ?? 999) ||
        a.name.localeCompare(b.name, "zh-CN"),
    );
    const lead = sorted.find((m) => m.isMaster || m.chiefOfStaff) || (sorted.length > 1 ? sorted[0] : undefined);
    const activeCount = sorted.filter((m) => botStatuses[m.id]?.state === "running").length;
    const waitingCount = sorted.filter((m) => consents.some((c) => c.botId === m.id)).length;
    clusters.push({
      id: key,
      name: key === "__unassigned__" ? "协作池（未分部门）" : key,
      isDefaultUnassigned: key === "__unassigned__",
      bots: sorted,
      leadBotId: lead?.id,
      activeCount,
      waitingCount,
    });
  }

  return clusters.sort((a, b) => {
    const aHasMaster = a.bots.some((m) => m.isMaster) ? 1 : 0;
    const bHasMaster = b.bots.some((m) => m.isMaster) ? 1 : 0;
    if (aHasMaster !== bHasMaster) return bHasMaster - aHasMaster;
    if (a.isDefaultUnassigned !== b.isDefaultUnassigned) return a.isDefaultUnassigned ? 1 : -1;
    return b.bots.length - a.bots.length || a.name.localeCompare(b.name, "zh-CN");
  });
}

/** 构建组织汇报线 + 运行时实时委派边（「谁把工作交给谁」） */
export function buildDelegationEdges<T extends OrgBotInput>(
  bots: T[],
  clusters: DepartmentCluster<T>[],
  b2bRelays: Record<string, Record<string, OrgRelayInput>>,
): OrgDelegationEdge[] {
  const byId = new Map(bots.map((b) => [b.id, b]));
  const edges = new Map<string, OrgDelegationEdge>();

  const add = (
    fromId: string,
    toId: string,
    kind: OrgDelegationEdge["kind"],
    live = false,
    preview?: string,
  ) => {
    if (!fromId || !toId || fromId === toId) return;
    const from = byId.get(fromId);
    const to = byId.get(toId);
    if (!from || !to) return;
    const key = `${fromId}->${toId}`;
    const prev = edges.get(key);
    if (prev) {
      if (live) {
        edges.set(key, { ...prev, live: true, kind: "live", preview: preview || prev.preview });
      }
      return;
    }
    edges.set(key, {
      id: key,
      fromId,
      toId,
      fromName: from.name,
      toName: to.name,
      kind,
      live,
      preview,
    });
  };

  const master = resolveMasterBot(bots);

  // 1. 部门内部 Lead → 成员
  for (const c of clusters) {
    if (c.leadBotId && c.bots.length > 1) {
      for (const m of c.bots) {
        if (m.id !== c.leadBotId) add(c.leadBotId, m.id, "department");
      }
    }
    // 主控 → 各部门 Lead
    if (master && c.leadBotId && c.leadBotId !== master.id) {
      add(master.id, c.leadBotId, "command");
    } else if (master && !c.leadBotId && c.bots.length === 1 && c.bots[0]!.id !== master.id) {
      add(master.id, c.bots[0]!.id, "command");
    }
  }

  // 2. 跨部门分管 managedSections
  for (const chief of bots) {
    for (const sec of chief.managedSections ?? []) {
      const targetCluster = clusters.find((c) => c.name === sec.trim());
      if (!targetCluster) continue;
      const targetLead = targetCluster.leadBotId || targetCluster.bots[0]?.id;
      if (targetLead && targetLead !== chief.id) {
        add(chief.id, targetLead, "managed");
      }
    }
  }

  // 3. 运行时活跃 b2b 委派边（优先点亮）
  const now = Date.now();
  for (const [, relayMap] of Object.entries(b2bRelays)) {
    for (const entry of Object.values(relayMap)) {
      if (now - entry.updatedAt > 90_000) continue;
      if (master && entry.botId !== master.id) {
        add(master.id, entry.botId, "live", true, entry.text.slice(0, 80));
      }
    }
  }

  return Array.from(edges.values());
}

/** 计算「神经星图」三环引力轨道布局 */
export function computeConstellationLayout<T extends OrgBotInput>(
  bots: T[],
  clusters: DepartmentCluster<T>[],
  botStatuses: Record<string, { state: string; currentTask?: string }>,
  consents: OrgConsentInput[],
  b2bRelays: Record<string, Record<string, OrgRelayInput>>,
  externalNodes: Array<{ id: string; kind: "env" | "channel"; label: string; sub?: string; color?: string }>,
): ConstellationLayout<T> {
  const width = 1160;
  const height = 700;
  const cx = width / 2;
  const cy = height / 2;
  const radii: [number, number, number] = [122, 214, 305];
  const outerRx = 432;
  const outerRy = 266;

  const nodes: ConstellationNodePos<T>[] = [];
  const deptArcs: ConstellationLayout["deptArcs"] = [];
  const master = resolveMasterBot(bots);

  if (master) {
    const spec = resolveEmblemSpec(master);
    nodes.push({
      id: master.id,
      kind: "bot",
      label: master.name,
      sub: master.role,
      x: cx,
      y: cy,
      ring: 0,
      color: spec.primary,
      pulse: resolveLivingPulse(master.id, botStatuses, consents, b2bRelays),
      bot: master,
    });
  }

  const nonMasterClusters = clusters
    .map((c) => ({ ...c, nonMasterBots: c.bots.filter((b) => b.id !== master?.id) }))
    .filter((c) => c.nonMasterBots.length > 0);

  const totalOrbitBots = nonMasterClusters.reduce((acc, c) => acc + c.nonMasterBots.length, 0);
  let cursorAngle = -Math.PI / 2;
  const gapRad = nonMasterClusters.length > 1 ? 0.16 : 0;
  const usableRad = Math.max(0.5, Math.PI * 2 - gapRad * nonMasterClusters.length);

  nonMasterClusters.forEach((cluster, idx) => {
    const weight = totalOrbitBots > 0 ? cluster.nonMasterBots.length / totalOrbitBots : 1 / nonMasterClusters.length;
    const span = Math.max(0.35, usableRad * weight);
    const startAngle = cursorAngle;
    const endAngle = cursorAngle + span;
    const midAngle = (startAngle + endAngle) / 2;
    const deptColor = DEPT_COLORS[idx % DEPT_COLORS.length]!;

    deptArcs.push({
      deptId: cluster.id,
      name: cluster.name,
      startAngle,
      endAngle,
      midAngle,
      color: deptColor,
      count: cluster.nonMasterBots.length,
      totalCount: cluster.bots.length,
      activeCount: cluster.activeCount,
    });

    const lead = cluster.nonMasterBots.find((b) => b.id === cluster.leadBotId);
    const members = cluster.nonMasterBots.filter((b) => b.id !== lead?.id);

    if (lead) {
      const spec = resolveEmblemSpec(lead);
      nodes.push({
        id: lead.id,
        kind: "bot",
        label: lead.name,
        sub: lead.role,
        x: cx + Math.cos(midAngle) * radii[0],
        y: cy + Math.sin(midAngle) * radii[0],
        ring: 1,
        deptId: cluster.id,
        color: spec.primary,
        pulse: resolveLivingPulse(lead.id, botStatuses, consents, b2bRelays),
        bot: lead,
      });
    }

    const ringMembers = lead ? members : cluster.nonMasterBots;
    ringMembers.forEach((b, mIdx) => {
      const frac = ringMembers.length === 1 ? 0.5 : (mIdx + 0.5) / ringMembers.length;
      const angle = startAngle + frac * span;
      const r = lead ? radii[1] : (mIdx % 2 === 0 ? radii[0] + 35 : radii[1]);
      const spec = resolveEmblemSpec(b);
      nodes.push({
        id: b.id,
        kind: "bot",
        label: b.name,
        sub: b.role,
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
        ring: 2,
        deptId: cluster.id,
        color: spec.primary,
        pulse: resolveLivingPulse(b.id, botStatuses, consents, b2bRelays),
        bot: b,
      });
    });

    cursorAngle = endAngle + gapRad;
  });

  // 外环：外部算力节点 & 渠道节点（在椭圆外轨上选取与现有节点欧氏间距最大的方位，彻底杜绝标签与节点重叠）
  const ext = externalNodes.length
    ? externalNodes
    : [
        { id: "env-local", kind: "env" as const, label: "这台电脑", sub: "Apple Silicon 本机", color: "#0ea5e9" },
        { id: "ch-apps", kind: "channel" as const, label: "连接应用", sub: "MCP · 外部集成", color: "#8b5cf6" },
      ];

  const preferredAnchors = [Math.PI, 0, -Math.PI * 0.82, Math.PI * 0.18, Math.PI * 0.82, -Math.PI * 0.18];
  const astrolabeLabelR = radii[1] + 84;
  ext.forEach((item, i) => {
    const anchor = preferredAnchors[i % preferredAnchors.length]!;
    let bestAngle = anchor;
    let bestScore = -Infinity;
    const samples = 64;
    for (let s = 0; s < samples; s++) {
      const candAngle = -Math.PI + (s / samples) * Math.PI * 2;
      const candX = cx + Math.cos(candAngle) * outerRx;
      const candY = cy + Math.sin(candAngle) * outerRy;
      let minDist = Infinity;
      for (const existing of nodes) {
        // 水平胶囊更宽（约 170px），按各向异性包络计算安全净距
        const dx = (candX - existing.x) * 0.8;
        const dy = (candY - existing.y) * 1.12;
        const d = Math.hypot(dx, dy);
        if (d < minDist) minDist = d;
      }
      // 也避让部门外圈标签，防止卫星舱压到部门名
      for (const arc of deptArcs) {
        const lx = cx + Math.cos(arc.midAngle) * astrolabeLabelR;
        const ly = cy + Math.sin(arc.midAngle) * astrolabeLabelR;
        const d = Math.hypot((candX - lx) * 0.78, (candY - ly) * 1.15);
        if (d < minDist) minDist = d;
      }
      const angularDiff = Math.atan2(Math.sin(candAngle - anchor), Math.cos(candAngle - anchor));
      const score = minDist - Math.abs(angularDiff) * 16;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = candAngle;
      }
    }

    nodes.push({
      id: item.id,
      kind: item.kind,
      label: item.label,
      sub: item.sub,
      x: cx + Math.cos(bestAngle) * outerRx,
      y: cy + Math.sin(bestAngle) * outerRy,
      ring: 3,
      color: item.color || (item.kind === "env" ? "#0ea5e9" : "#8b5cf6"),
      pulse: "idle",
    });
  });

  return { width, height, cx, cy, radii, outerRx, outerRy, nodes, deptArcs };
}
