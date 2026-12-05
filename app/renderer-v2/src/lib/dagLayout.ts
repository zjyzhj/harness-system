/**
 * G18：任务依赖拓扑图（DAG）纯函数布局引擎
 * 按最长前置路径分配横向层级（Layer），生成节点坐标与平滑贝塞尔曲线路径，零外部依赖、完全可单测。
 */

export interface DagIssueInput {
  id: string;
  title: string;
  status: string;
  priority: string;
  assigneeBotId?: string;
  blockedBy: string[];
}

export interface DagNodeLayout {
  id: string;
  title: string;
  status: string;
  priority: string;
  assigneeBotId?: string;
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DagEdgeLayout {
  from: string;
  to: string;
  path: string;
  resolved: boolean;
}

export interface DagLayoutResult {
  nodes: DagNodeLayout[];
  edges: DagEdgeLayout[];
  width: number;
  height: number;
}

export function computeDagLayout(issues: DagIssueInput[]): DagLayoutResult {
  const NODE_W = 216;
  const NODE_H = 74;
  const COL_GAP = 72;
  const ROW_GAP = 22;
  const PAD_X = 28;
  const PAD_Y = 28;

  const byId = new Map(issues.map((i) => [i.id, i]));
  const depthCache = new Map<string, number>();

  const depthOf = (id: string, stack = new Set<string>()): number => {
    const cached = depthCache.get(id);
    if (cached !== undefined) return cached;
    if (stack.has(id)) return 0;
    const item = byId.get(id);
    if (!item) return 0;
    const validDeps = item.blockedBy.filter((d) => byId.has(d) && d !== id);
    if (!validDeps.length) {
      depthCache.set(id, 0);
      return 0;
    }
    stack.add(id);
    const d = 1 + Math.max(...validDeps.map((dep) => depthOf(dep, stack)));
    stack.delete(id);
    depthCache.set(id, d);
    return d;
  };

  const layers = new Map<number, DagIssueInput[]>();
  for (const it of issues) {
    const l = depthOf(it.id);
    const bucket = layers.get(l) ?? [];
    bucket.push(it);
    layers.set(l, bucket);
  }

  const maxLayer = layers.size ? Math.max(...layers.keys()) : 0;
  let maxRows = 1;
  const nodeMap = new Map<string, DagNodeLayout>();
  const nodes: DagNodeLayout[] = [];

  for (let l = 0; l <= maxLayer; l++) {
    const bucket = layers.get(l) ?? [];
    maxRows = Math.max(maxRows, bucket.length);
    bucket.forEach((it, idx) => {
      const node: DagNodeLayout = {
        id: it.id,
        title: it.title,
        status: it.status,
        priority: it.priority,
        assigneeBotId: it.assigneeBotId,
        layer: l,
        x: PAD_X + l * (NODE_W + COL_GAP),
        y: PAD_Y + idx * (NODE_H + ROW_GAP),
        width: NODE_W,
        height: NODE_H,
      };
      nodeMap.set(it.id, node);
      nodes.push(node);
    });
  }

  const edges: DagEdgeLayout[] = [];
  for (const it of issues) {
    const target = nodeMap.get(it.id);
    if (!target) continue;
    for (const depId of it.blockedBy) {
      const src = nodeMap.get(depId);
      if (!src) continue;
      const x1 = src.x + src.width;
      const y1 = src.y + src.height / 2;
      const x2 = target.x;
      const y2 = target.y + target.height / 2;
      const cx = (x1 + x2) / 2;
      edges.push({
        from: depId,
        to: it.id,
        path: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        resolved: src.status === "done",
      });
    }
  }

  const width = Math.max(640, PAD_X * 2 + (maxLayer + 1) * NODE_W + maxLayer * COL_GAP);
  const height = Math.max(320, PAD_Y * 2 + maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP);
  return { nodes, edges, width, height };
}

/** 计算某个聚焦节点的完整上游前置链与下游依赖链（用于悬浮关键路径高亮） */
export function computeDagChain(
  issues: DagIssueInput[],
  focusId: string | null,
): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (!focusId) return { nodes, edges };

  const byId = new Map(issues.map((i) => [i.id, i]));
  if (!byId.has(focusId)) return { nodes, edges };

  const childrenOf = new Map<string, string[]>();
  for (const it of issues) {
    for (const dep of it.blockedBy) {
      if (!byId.has(dep) || dep === it.id) continue;
      const list = childrenOf.get(dep) ?? [];
      list.push(it.id);
      childrenOf.set(dep, list);
    }
  }

  nodes.add(focusId);
  // 向上溯源
  const upQueue = [focusId];
  while (upQueue.length) {
    const cur = upQueue.shift()!;
    const item = byId.get(cur);
    if (!item) continue;
    for (const dep of item.blockedBy) {
      if (!byId.has(dep) || dep === cur) continue;
      edges.add(`${dep}->${cur}`);
      if (!nodes.has(dep)) {
        nodes.add(dep);
        upQueue.push(dep);
      }
    }
  }

  // 向下追踪
  const downQueue = [focusId];
  while (downQueue.length) {
    const cur = downQueue.shift()!;
    for (const child of childrenOf.get(cur) ?? []) {
      edges.add(`${cur}->${child}`);
      if (!nodes.has(child)) {
        nodes.add(child);
        downQueue.push(child);
      }
    }
  }

  return { nodes, edges };
}
