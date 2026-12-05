/**
 * 轻量离线 Mermaid 架构图解析与布局引擎（纯 TypeScript，零外部 CDN 依赖）。
 * 支持：
 * - flowchart / graph（TD / TB / LR / RL / BT）及节点形状 [] / () / {} / ([])、带标签箭头
 * - sequenceDiagram（参与者、消息箭头 ->> / -->> / -> / -->）
 */

export interface MermaidFlowNode {
  id: string;
  label: string;
  shape: "rect" | "round" | "diamond" | "pill";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MermaidFlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
  path: string;
  labelX: number;
  labelY: number;
}

export interface MermaidFlowLayout {
  kind: "flowchart";
  direction: "TD" | "LR";
  width: number;
  height: number;
  nodes: MermaidFlowNode[];
  edges: MermaidFlowEdge[];
}

export interface MermaidSequenceLayout {
  kind: "sequence";
  width: number;
  height: number;
  participants: Array<{ id: string; label: string; x: number }>;
  messages: Array<{ fromX: number; toX: number; y: number; label: string; dashed: boolean }>;
}

export type MermaidParsedDiagram = MermaidFlowLayout | MermaidSequenceLayout;

function parseNodeToken(raw: string): { id: string; label?: string; shape?: MermaidFlowNode["shape"] } {
  const t = raw.trim();
  const pill = t.match(/^([A-Za-z0-9_-]+)\(\[([^\]]+)\]\)$/);
  if (pill) return { id: pill[1]!, label: pill[2]!.replace(/^["']|["']$/g, ""), shape: "pill" };
  const diamond = t.match(/^([A-Za-z0-9_-]+)\{([^}]+)\}$/);
  if (diamond) return { id: diamond[1]!, label: diamond[2]!.replace(/^["']|["']$/g, ""), shape: "diamond" };
  const round = t.match(/^([A-Za-z0-9_-]+)\(([^)]+)\)$/);
  if (round) return { id: round[1]!, label: round[2]!.replace(/^["']|["']$/g, ""), shape: "round" };
  const rect = t.match(/^([A-Za-z0-9_-]+)\[([^\]]+)\]$/);
  if (rect) return { id: rect[1]!, label: rect[2]!.replace(/^["']|["']$/g, ""), shape: "rect" };
  const plain = t.match(/^([A-Za-z0-9_-]+)$/);
  if (plain) return { id: plain[1]! };
  return { id: t.replace(/[^A-Za-z0-9_-]/g, "_") || "n", label: t };
}

function parseFlowchart(lines: string[]): MermaidFlowLayout | null {
  const header = lines[0] ?? "";
  const dirMatch = header.match(/\b(TD|TB|LR|RL|BT)\b/i);
  const rawDir = (dirMatch?.[1] ?? "TD").toUpperCase();
  const direction: "TD" | "LR" = rawDir === "LR" || rawDir === "RL" ? "LR" : "TD";

  const nodeDefs = new Map<string, { id: string; label: string; shape: MermaidFlowNode["shape"] }>();
  const rawEdges: Array<{ from: string; to: string; label?: string; dashed: boolean }> = [];

  const ensureNode = (tok: string) => {
    const parsed = parseNodeToken(tok);
    const cur = nodeDefs.get(parsed.id);
    if (!cur) {
      nodeDefs.set(parsed.id, {
        id: parsed.id,
        label: parsed.label ?? parsed.id,
        shape: parsed.shape ?? "rect",
      });
    } else if (parsed.label) {
      cur.label = parsed.label;
      if (parsed.shape) cur.shape = parsed.shape;
    }
    return parsed.id;
  };

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/%%.*$/, "").trim();
    if (!line || /^(subgraph|end|style|classDef|class|click|linkStyle)\b/i.test(line)) continue;

    // 匹配带标签或普通箭头：A -->|label| B, A -- label --> B, A -.-> B, A ==> B
    const edgeMatch = line.match(
      /^(.+?)\s+(-->|-\.+->|==>|---|--\s+[^-]+?\s+-->)\s*(?:\|([^|]+)\|\s*)?(.+)$/,
    );
    if (edgeMatch) {
      const leftStr = edgeMatch[1]!.trim();
      const arrow = edgeMatch[2]!.trim();
      let label = edgeMatch[3]?.trim();
      const rightStr = edgeMatch[4]!.trim();
      if (!label) {
        const inlineLabel = arrow.match(/^--\s+(.+?)\s+-->$/);
        if (inlineLabel) label = inlineLabel[1]!.trim();
      }
      const fromId = ensureNode(leftStr);
      const toId = ensureNode(rightStr);
      rawEdges.push({ from: fromId, to: toId, label, dashed: arrow.includes(".") });
    } else if (/^[A-Za-z0-9_-]+[\[\(\{]/.test(line)) {
      ensureNode(line);
    }
  }

  if (nodeDefs.size === 0) return null;

  // 计算拓扑层级（最长前置链）
  const preds = new Map<string, string[]>();
  for (const id of nodeDefs.keys()) preds.set(id, []);
  for (const e of rawEdges) {
    if (e.from !== e.to) preds.get(e.to)?.push(e.from);
  }
  const depthCache = new Map<string, number>();
  const depthOf = (id: string, stack = new Set<string>()): number => {
    if (depthCache.has(id)) return depthCache.get(id)!;
    if (stack.has(id)) return 0;
    const ps = preds.get(id) ?? [];
    if (!ps.length) {
      depthCache.set(id, 0);
      return 0;
    }
    stack.add(id);
    const d = 1 + Math.max(...ps.map((p) => depthOf(p, stack)));
    stack.delete(id);
    depthCache.set(id, d);
    return d;
  };

  const layers = new Map<number, string[]>();
  for (const id of nodeDefs.keys()) {
    const l = depthOf(id);
    const arr = layers.get(l) ?? [];
    arr.push(id);
    layers.set(l, arr);
  }

  const NODE_W = 164;
  const NODE_H = 48;
  const GAP_PRIMARY = direction === "LR" ? 72 : 58;
  const GAP_CROSS = direction === "LR" ? 26 : 36;
  const PAD = 32;

  const maxLayer = Math.max(0, ...layers.keys());
  let maxCrossCount = 1;
  for (const arr of layers.values()) maxCrossCount = Math.max(maxCrossCount, arr.length);

  const nodeMap = new Map<string, MermaidFlowNode>();
  const nodes: MermaidFlowNode[] = [];

  for (let l = 0; l <= maxLayer; l++) {
    const bucket = layers.get(l) ?? [];
    const crossSpan = bucket.length * (direction === "LR" ? NODE_H : NODE_W) + Math.max(0, bucket.length - 1) * GAP_CROSS;
    const maxSpan = maxCrossCount * (direction === "LR" ? NODE_H : NODE_W) + Math.max(0, maxCrossCount - 1) * GAP_CROSS;
    const offset = Math.round((maxSpan - crossSpan) / 2);

    bucket.forEach((id, idx) => {
      const def = nodeDefs.get(id)!;
      const x = direction === "LR" ? PAD + l * (NODE_W + GAP_PRIMARY) : PAD + offset + idx * (NODE_W + GAP_CROSS);
      const y = direction === "LR" ? PAD + offset + idx * (NODE_H + GAP_CROSS) : PAD + l * (NODE_H + GAP_PRIMARY);
      const node: MermaidFlowNode = {
        id: def.id,
        label: def.label,
        shape: def.shape,
        x,
        y,
        width: NODE_W,
        height: NODE_H,
      };
      nodeMap.set(id, node);
      nodes.push(node);
    });
  }

  const edges: MermaidFlowEdge[] = rawEdges
    .map((e) => {
      const a = nodeMap.get(e.from);
      const b = nodeMap.get(e.to);
      if (!a || !b) return null;
      if (direction === "LR") {
        const x1 = a.x + a.width;
        const y1 = a.y + a.height / 2;
        const x2 = b.x;
        const y2 = b.y + b.height / 2;
        const cx = (x1 + x2) / 2;
        return {
          ...e,
          path: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
          labelX: cx,
          labelY: (y1 + y2) / 2 - 6,
        };
      }
      const x1 = a.x + a.width / 2;
      const y1 = a.y + a.height;
      const x2 = b.x + b.width / 2;
      const y2 = b.y;
      const cy = (y1 + y2) / 2;
      return {
        ...e,
        path: `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`,
        labelX: (x1 + x2) / 2,
        labelY: cy - 6,
      };
    })
    .filter((x): x is MermaidFlowEdge => !!x);

  const width = Math.max(
    420,
    ...nodes.map((n) => n.x + n.width + PAD),
  );
  const height = Math.max(
    240,
    ...nodes.map((n) => n.y + n.height + PAD),
  );

  return { kind: "flowchart", direction, width, height, nodes, edges };
}

function parseSequence(lines: string[]): MermaidSequenceLayout | null {
  const partMap = new Map<string, string>();
  const rawMsgs: Array<{ from: string; to: string; label: string; dashed: boolean }> = [];

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.replace(/%%.*$/, "").trim();
    if (!line) continue;
    const pMatch = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_-]+)(?:\s+as\s+(.+))?$/i);
    if (pMatch) {
      partMap.set(pMatch[1]!, (pMatch[2] ?? pMatch[1]!).trim());
      continue;
    }
    const mMatch = line.match(/^([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*)\s*:\s*(.*)$/);
    if (mMatch) {
      const from = mMatch[1]!;
      const arrow = mMatch[2]!;
      const to = mMatch[3]!;
      const label = mMatch[4]!.trim();
      if (!partMap.has(from)) partMap.set(from, from);
      if (!partMap.has(to)) partMap.set(to, to);
      rawMsgs.push({ from, to, label, dashed: arrow.startsWith("--") });
    }
  }

  if (partMap.size === 0) return null;
  const COL_W = 156;
  const PAD_X = 88;
  const participants = Array.from(partMap.entries()).map(([id, label], idx) => ({
    id,
    label,
    x: PAD_X + idx * COL_W,
  }));
  const xOf = new Map(participants.map((p) => [p.id, p.x]));
  const messages = rawMsgs.map((m, idx) => ({
    fromX: xOf.get(m.from) ?? PAD_X,
    toX: xOf.get(m.to) ?? PAD_X,
    y: 92 + idx * 46,
    label: m.label,
    dashed: m.dashed,
  }));

  const width = Math.max(420, PAD_X * 2 + Math.max(0, participants.length - 1) * COL_W);
  const height = Math.max(220, 128 + messages.length * 46);
  return { kind: "sequence", width, height, participants, messages };
}

export function parseMermaidDiagram(src: string): MermaidParsedDiagram | null {
  const lines = src
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("%%"));
  if (!lines.length) return null;
  const first = lines[0]!.toLowerCase();
  if (first.startsWith("sequencediagram")) return parseSequence(lines);
  if (first.startsWith("flowchart") || first.startsWith("graph")) return parseFlowchart(lines);
  return null;
}
