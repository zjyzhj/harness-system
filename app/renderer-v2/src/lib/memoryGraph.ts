/**
 * Harness OS v5 M6 v2 — 透明记忆知识图谱布局 & 睡眠期 AutoDream 健康与冲突分析引擎（纯函数，零外部依赖）
 */

export interface MemoryNodeInput {
  id: string;
  kind?: string;
  content: string;
  createdAt?: number;
  updatedAt?: number;
  source?: string;
}

export interface MemoryGraphNode {
  id: string;
  kind: "rule" | "preference" | "fact" | "note" | "summary" | "other";
  content: string;
  shortLabel: string;
  x: number;
  y: number;
  color: string;
  degree: number;
}

export interface MemoryGraphEdge {
  from: string;
  to: string;
  weight: number;
}

export interface MemoryConflictPair {
  aId: string;
  aContent: string;
  bId: string;
  bContent: string;
  reason: string;
}

export interface AutoDreamReport {
  total: number;
  duplicateIds: string[];
  duplicatePairs: Array<{ keepId: string; dropId: string; preview: string; similarity: number }>;
  conflicts: MemoryConflictPair[];
  /** 无记忆时返回 null，避免 0 条记忆误显示 100/100 假健康分 */
  healthScore: number | null;
  kindCounts: Record<string, number>;
}

const KIND_COLOR: Record<MemoryGraphNode["kind"], string> = {
  rule: "#f59e0b",
  preference: "#ec4899",
  fact: "#3b82f6",
  note: "#06b6d4",
  summary: "#10b981",
  other: "#8b5cf6",
};

function normalizeKind(k?: string): MemoryGraphNode["kind"] {
  const s = (k || "").toLowerCase();
  if (s === "rule") return "rule";
  if (s === "preference") return "preference";
  if (s === "fact") return "fact";
  if (s === "note") return "note";
  if (s === "summary") return "summary";
  return "other";
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>();
  const clean = text.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]+/g, " ");
  for (const part of clean.split(/\s+/)) {
    if (!part) continue;
    if (/[\u4e00-\u9fff]/.test(part)) {
      for (let i = 0; i < part.length - 1; i++) tokens.add(part.slice(i, i + 2));
      if (part.length === 1) tokens.add(part);
    } else if (part.length >= 2) {
      tokens.add(part);
    }
  }
  return tokens;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

const NEG_RE = /(不要|禁止|避免|严禁|切勿|关闭|禁用|取消|never|don't|do not|forbid|disable)/i;
const POS_RE = /(必须|务必|始终|优先|一律|开启|启用|默认用|always|must|prefer|enable)/i;
const ZH_RE = /(用中文|中文回复|简体中文)/i;
const EN_RE = /(用英文|英文回复|reply in english|english only)/i;

function detectConflictReason(a: MemoryNodeInput, b: MemoryNodeInput, tokA: Set<string>, tokB: Set<string>): string | null {
  const ka = normalizeKind(a.kind);
  const kb = normalizeKind(b.kind);
  if ((ka !== "rule" && ka !== "preference") || (kb !== "rule" && kb !== "preference")) return null;
  if ((ZH_RE.test(a.content) && EN_RE.test(b.content)) || (EN_RE.test(a.content) && ZH_RE.test(b.content))) {
    return "语言偏好冲突（中文 vs 英文）";
  }
  const opposite = (NEG_RE.test(a.content) && POS_RE.test(b.content)) || (POS_RE.test(a.content) && NEG_RE.test(b.content));
  if (!opposite) return null;
  let overlap = 0;
  for (const t of tokA) if (tokB.has(t)) overlap++;
  return overlap >= 2 ? "同主题正反指令冲突" : null;
}

/** 按记忆类型聚类并基于词面相似度构建星云连线 */
export function buildMemoryGraph(memories: MemoryNodeInput[]): {
  width: number;
  height: number;
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
} {
  const width = 880;
  const height = 460;
  const cx = width / 2;
  const cy = height / 2;

  const limited = memories.slice(0, 56);
  const byKind = new Map<MemoryGraphNode["kind"], MemoryNodeInput[]>();
  for (const m of limited) {
    const k = normalizeKind(m.kind);
    const arr = byKind.get(k) || [];
    arr.push(m);
    byKind.set(k, arr);
  }

  const kinds = [...byKind.keys()];
  const nodes: MemoryGraphNode[] = [];
  const tokenMap = new Map<string, Set<string>>();

  kinds.forEach((kind, kIdx) => {
    const group = byKind.get(kind) || [];
    const baseAngle = -Math.PI / 2 + (kIdx / Math.max(1, kinds.length)) * Math.PI * 2;
    const clusterCx = kinds.length === 1 ? cx : cx + Math.cos(baseAngle) * 195;
    const clusterCy = kinds.length === 1 ? cy : cy + Math.sin(baseAngle) * 125;

    group.forEach((m, idx) => {
      const ring = Math.floor(idx / 7);
      const ang = (idx % 7) * ((Math.PI * 2) / Math.min(7, Math.max(1, group.length))) + kIdx * 0.4;
      const r = group.length === 1 ? 0 : 48 + ring * 44;
      const x = Math.max(58, Math.min(width - 58, clusterCx + Math.cos(ang) * r));
      const y = Math.max(44, Math.min(height - 44, clusterCy + Math.sin(ang) * r));
      tokenMap.set(m.id, tokenize(m.content));
      nodes.push({
        id: m.id,
        kind,
        content: m.content,
        shortLabel: m.content.trim().slice(0, 14) + (m.content.trim().length > 14 ? "…" : ""),
        x,
        y,
        color: KIND_COLOR[kind],
        degree: 0,
      });
    });
  });

  const edges: MemoryGraphEdge[] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const sim = jaccardSimilarity(tokenMap.get(a.id)!, tokenMap.get(b.id)!);
      if (sim >= 0.22) {
        edges.push({ from: a.id, to: b.id, weight: sim });
        a.degree++;
        b.degree++;
      }
    }
  }

  return { width, height, nodes, edges };
}

/** AutoDream 睡眠期计算健康诊断：侦测重复碎片 + 相反指令冲突（避免把矛盾规则误当重复静默删掉） */
export function analyzeAutoDream(memories: MemoryNodeInput[]): AutoDreamReport {
  const kindCounts: Record<string, number> = {};
  const tokens = memories.map((m) => ({ m, tok: tokenize(m.content) }));
  const dropped = new Set<string>();
  const duplicatePairs: AutoDreamReport["duplicatePairs"] = [];
  const conflicts: MemoryConflictPair[] = [];

  for (const { m } of tokens) {
    const k = normalizeKind(m.kind);
    kindCounts[k] = (kindCounts[k] || 0) + 1;
  }

  for (let i = 0; i < tokens.length; i++) {
    if (dropped.has(tokens[i]!.m.id)) continue;
    for (let j = i + 1; j < tokens.length; j++) {
      if (dropped.has(tokens[j]!.m.id)) continue;
      const a = tokens[i]!;
      const b = tokens[j]!;
      const conflictReason = detectConflictReason(a.m, b.m, a.tok, b.tok);
      if (conflictReason) {
        conflicts.push({
          aId: a.m.id,
          aContent: a.m.content,
          bId: b.m.id,
          bContent: b.m.content,
          reason: conflictReason,
        });
        continue;
      }
      const sim = jaccardSimilarity(a.tok, b.tok);
      if (sim >= 0.72) {
        dropped.add(b.m.id);
        duplicatePairs.push({
          keepId: a.m.id,
          dropId: b.m.id,
          preview: b.m.content.slice(0, 72),
          similarity: Math.round(sim * 100),
        });
      }
    }
  }

  const total = memories.length;
  if (total === 0) {
    return { total: 0, duplicateIds: [], duplicatePairs: [], conflicts: [], healthScore: null, kindCounts };
  }

  const dupPenalty = Math.min(35, Math.round((dropped.size / total) * 80));
  const conflictPenalty = Math.min(30, conflicts.length * 12);
  return {
    total,
    duplicateIds: [...dropped],
    duplicatePairs,
    conflicts,
    healthScore: Math.max(45, 100 - dupPenalty - conflictPenalty),
    kindCounts,
  };
}
