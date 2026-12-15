/**
 * 通用能力自动发现与绑定器（Universal CapabilityBinder）
 * 100% 领域无关：根据当前任务文本、Bot 角色定位以及本机真实已安装的
 * Skills / MCP Servers / Microagents / Coding CLIs 动态做语义匹配，
 * 自动推导出最相关的能力包并生成紧凑的运行时能力提示。
 *
 * 绝不在内核硬编码任何单一行业规则：用户新装任何 Skill / MCP / Microagent 都会自动进入匹配池。
 */

export interface DiscoverableSkill {
  key: string;
  name?: string;
  description?: string;
}

export interface DiscoverableMcp {
  id: string;
  name?: string;
  description?: string;
  tools?: string[];
  enabled?: boolean;
}

export interface DiscoverableCli {
  id: string;
  label?: string;
  installed?: boolean;
  ready?: boolean;
}

export interface CapabilityInventory {
  skills?: DiscoverableSkill[];
  mcpServers?: DiscoverableMcp[];
  installedClis?: DiscoverableCli[];
}

export interface BoundCapabilities {
  skills: Array<{ key: string; name: string; score: number }>;
  mcpServers: Array<{ id: string; name: string; score: number }>;
  preferredClis: string[];
  promptBlock: string;
}

const STOP_WORDS = new Set([
  "的", "了", "和", "与", "及", "或", "在", "对", "把", "将", "为", "向", "从", "并", "且", "等",
  "一个", "进行", "完成", "需要", "负责", "支持", "实现", "相关", "能力", "工具", "使用",
  "the", "and", "for", "with", "that", "this", "from", "into", "your", "have", "will", "use", "using",
]);

/** 轻量中英文关键词切分器（零外部依赖、0ms 级执行） */
export function extractSemanticTokens(text: string): string[] {
  const clean = String(text || "").toLowerCase();
  if (!clean.trim()) return [];
  const tokens = new Set<string>();
  // 英文标识符/技术词（>=2字符）
  for (const m of clean.matchAll(/[a-z][a-z0-9_-]{1,28}/g)) {
    const w = m[0];
    if (!STOP_WORDS.has(w)) tokens.add(w);
  }
  // 中文 2~4 字连续语义切片（兼顾双字核心词，如 视觉/合规/选品/截图/模拟器/审计/调研）
  for (const m of clean.matchAll(/[\u4e00-\u9fa5]{2,}/g)) {
    const seg = m[0];
    if (seg.length <= 4) {
      if (!STOP_WORDS.has(seg)) tokens.add(seg);
    } else {
      for (let i = 0; i <= seg.length - 2; i++) {
        const bi = seg.slice(i, i + 2);
        if (!STOP_WORDS.has(bi)) tokens.add(bi);
      }
    }
  }
  return Array.from(tokens).slice(0, 80);
}

function overlapScore(queryTokens: string[], targetText: string): number {
  if (!queryTokens.length || !targetText.trim()) return 0;
  const hay = targetText.toLowerCase();
  let score = 0;
  for (const tok of queryTokens) {
    if (hay.includes(tok)) {
      score += tok.length >= 4 ? 3 : 2;
    }
  }
  return score;
}

/**
 * 为指定任务与角色自动匹配本机真实可用的 Skills / MCP / CLIs
 */
export function bindCapabilitiesForTask(input: {
  taskText: string;
  roleText?: string;
  readOnly?: boolean;
  disabledSkills?: string[];
  disabledMcpServers?: string[];
  inventory: CapabilityInventory;
  maxSkills?: number;
  maxMcps?: number;
}): BoundCapabilities {
  const queryTokens = extractSemanticTokens(`${input.taskText || ""}\n${input.roleText || ""}`);
  const disabledSkills = new Set((input.disabledSkills ?? []).map((x) => x.toLowerCase()));
  const disabledMcps = new Set((input.disabledMcpServers ?? []).map((x) => x.toLowerCase()));

  const skills = (input.inventory.skills ?? [])
    .filter((s) => s.key && !disabledSkills.has(s.key.toLowerCase()))
    .map((s) => ({
      key: s.key,
      name: s.name || s.key,
      score: overlapScore(queryTokens, `${s.key} ${s.name ?? ""} ${s.description ?? ""}`),
    }))
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, input.maxSkills ?? 3);

  const mcpServers = (input.inventory.mcpServers ?? [])
    .filter((m) => m.id && m.enabled !== false && !disabledMcps.has(m.id.toLowerCase()))
    .map((m) => ({
      id: m.id,
      name: m.name || m.id,
      score: overlapScore(
        queryTokens,
        `${m.id} ${m.name ?? ""} ${m.description ?? ""} ${(m.tools ?? []).join(" ")}`,
      ),
    }))
    .filter((x) => x.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, input.maxMcps ?? 3);

  const preferredClis = input.readOnly
    ? []
    : (input.inventory.installedClis ?? [])
        .filter((c) => c.ready || c.installed)
        .map((c) => c.id)
        .slice(0, 4);

  const lines: string[] = [];
  if (skills.length > 0) {
    lines.push(`- 推荐直接复用的本机技能（Skills）：${skills.map((s) => `skill:${s.key}（${s.name}）`).join("、")}`);
  }
  if (mcpServers.length > 0) {
    lines.push(`- 推荐优先调用的本机 MCP 工具集：${mcpServers.map((m) => `mcp:${m.id}/*（${m.name}）`).join("、")}`);
  }
  const promptBlock = lines.length > 0 ? `【系统自动发现的本机高匹配能力】\n${lines.join("\n")}` : "";

  return {
    skills,
    mcpServers,
    preferredClis,
    promptBlock,
  };
}
