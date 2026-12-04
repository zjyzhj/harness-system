/**
 * G12-T：地点 — 主进程保存；UI 只有名字/颜色/待处理数；地址不进渲染进程。
 * <2 个地点时侧栏不显示这一排。
 */

export type PlaceKind = "local" | "profile" | "remote" | "cloud";

/** 主进程完整记录 */
export type PlaceRecord = {
  id: string;
  name: string;
  color: string;
  kind: PlaceKind;
  /** profile：另一套 HARNESS_HOME；remote：手填 harness base URL；cloud 预留 */
  path?: string;
  url?: string;
  token?: string;
  createdAt: number;
};

/** 给渲染进程的安全视图 */
export type PlaceView = {
  id: string;
  name: string;
  color: string;
  kind: PlaceKind;
  pending: number;
  active?: boolean;
};

const COLORS = ["#2f8f4e", "#3b6fd4", "#c98a1a", "#a3481a", "#6b7c93", "#7a5af8"];

export function defaultLocalPlace(): PlaceRecord {
  return {
    id: "place-local",
    name: "这台电脑",
    color: COLORS[0]!,
    kind: "local",
    createdAt: Date.now(),
  };
}

export function newPlaceId(): string {
  return `place_${Date.now().toString(36)}`;
}

export function pickColor(i: number): string {
  return COLORS[i % COLORS.length]!;
}

export function toPlaceView(
  p: PlaceRecord,
  opts: { pending: number; activeId?: string | null },
): PlaceView {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    kind: p.kind,
    pending: opts.pending,
    active: opts.activeId ? opts.activeId === p.id : p.kind === "local",
  };
}

/** UI 条是否显示：≥2 */
export function shouldShowPlacesBar(places: PlaceRecord[]): boolean {
  return places.length >= 2;
}

export function validateRemoteUrl(url: string): { ok: true; url: string } | { ok: false; error: string } {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return { ok: false, error: "地点地址需 http(s)://" };
    return { ok: true, url: u.toString().replace(/\/$/, "") };
  } catch {
    return { ok: false, error: "地点地址无效" };
  }
}

export class PlaceStore {
  private places: PlaceRecord[] = [];
  private activeId: string;

  constructor(
    private persist?: (data: { places: PlaceRecord[]; activeId: string }) => void,
    initial?: { places?: PlaceRecord[]; activeId?: string },
  ) {
    this.places = initial?.places?.length ? initial.places.map((p) => ({ ...p })) : [defaultLocalPlace()];
    this.activeId = initial?.activeId && this.places.some((p) => p.id === initial.activeId)
      ? initial.activeId
      : this.places[0]!.id;
  }

  private save() {
    this.persist?.({ places: this.places.map((p) => ({ ...p })), activeId: this.activeId });
  }

  list(): PlaceRecord[] {
    return this.places.map((p) => ({ ...p }));
  }

  active(): PlaceRecord {
    return this.places.find((p) => p.id === this.activeId) ?? this.places[0]!;
  }

  views(pendingOf: (p: PlaceRecord) => number): PlaceView[] {
    return this.places.map((p) => toPlaceView(p, { pending: pendingOf(p), activeId: this.activeId }));
  }

  add(input: {
    name: string;
    kind: PlaceKind;
    color?: string;
    path?: string;
    url?: string;
    token?: string;
  }): PlaceRecord {
    if (input.kind === "remote") {
      const v = validateRemoteUrl(input.url || "");
      if (!v.ok) throw new Error(v.error);
      input = { ...input, url: v.url };
    }
    if (input.kind === "profile" && !(input.path || "").trim()) {
      throw new Error("本机配置档需要目录路径");
    }
    const row: PlaceRecord = {
      id: newPlaceId(),
      name: (input.name || "地点").slice(0, 40),
      color: input.color || pickColor(this.places.length),
      kind: input.kind,
      path: input.path,
      url: input.url,
      token: input.token,
      createdAt: Date.now(),
    };
    this.places.push(row);
    this.save();
    return { ...row };
  }

  patch(id: string, patch: Partial<Pick<PlaceRecord, "name" | "color" | "url" | "token" | "path">>): PlaceRecord | null {
    const i = this.places.findIndex((p) => p.id === id);
    if (i < 0) return null;
    const cur = this.places[i]!;
    if (patch.url != null && cur.kind === "remote") {
      const v = validateRemoteUrl(patch.url);
      if (!v.ok) throw new Error(v.error);
      patch = { ...patch, url: v.url };
    }
    this.places[i] = { ...cur, ...patch, name: patch.name != null ? String(patch.name).slice(0, 40) : cur.name };
    this.save();
    return { ...this.places[i]! };
  }

  remove(id: string): boolean {
    if (this.places.length <= 1) return false;
    const row = this.places.find((p) => p.id === id);
    if (!row || row.kind === "local") return false; // 本地根地点不删
    this.places = this.places.filter((p) => p.id !== id);
    if (this.activeId === id) this.activeId = this.places[0]!.id;
    this.save();
    return true;
  }

  switchTo(id: string): PlaceRecord {
    const row = this.places.find((p) => p.id === id);
    if (!row) throw new Error("地点不存在");
    this.activeId = id;
    this.save();
    return { ...row };
  }
}
