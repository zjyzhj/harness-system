/**
 * G12-R：配对会话 — 局域网令牌；可吊销；响应剔除密钥与引擎游标。
 * 手机不跑 agent（R1）。
 */

import { randomBytes, createHash } from "node:crypto";

export type PairRecord = {
  id: string;
  /** 显示名 */
  label: string;
  /** 明文 token 只在创建时返回一次；落盘只存 hash */
  tokenHash: string;
  createdAt: number;
  lastSeenAt?: number;
  revokedAt?: number | null;
};

export type PairCreateResult = {
  id: string;
  label: string;
  token: string;
  /** 扫码用：局域网 base + token */
  pairUrl: string;
  /** 离线生成的二维码 PNG DataURL（无需外网） */
  qrDataUrl?: string;
  /** 若检测到本机 Tailscale 100.64.0.0/10 异地组网网卡，同时返回异地直连地址与二维码 */
  tailscaleUrl?: string;
  tailscaleQrDataUrl?: string;
  port?: number;
  createdAt: number;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newPairToken(): string {
  return randomBytes(24).toString("base64url");
}

export class PairStore {
  private pairs: PairRecord[] = [];

  constructor(private persist?: (rows: PairRecord[]) => void, initial?: PairRecord[]) {
    this.pairs = Array.isArray(initial) ? initial.map((p) => ({ ...p })) : [];
  }

  private save() {
    this.persist?.(this.pairs.map((p) => ({ ...p })));
  }

  list(): Array<Omit<PairRecord, "tokenHash"> & { active: boolean }> {
    return this.pairs.map(({ tokenHash: _t, ...rest }) => ({
      ...rest,
      active: !rest.revokedAt,
    }));
  }

  create(label: string, lanBase: string): PairCreateResult {
    const token = newPairToken();
    const id = `pair_${Date.now().toString(36)}_${randomBytes(2).toString("hex")}`;
    const createdAt = Date.now();
    const row: PairRecord = {
      id,
      label: (label || "手机").slice(0, 40),
      tokenHash: hashToken(token),
      createdAt,
      revokedAt: null,
    };
    this.pairs.push(row);
    this.save();
    const base = lanBase.replace(/\/$/, "");
    return {
      id,
      label: row.label,
      token,
      pairUrl: `${base}/pair?t=${encodeURIComponent(token)}`,
      createdAt,
    };
  }

  revoke(id: string): boolean {
    const row = this.pairs.find((p) => p.id === id);
    if (!row || row.revokedAt) return false;
    row.revokedAt = Date.now();
    this.save();
    return true;
  }

  /** 清理已吊销的历史记录 */
  pruneRevoked(): number {
    const before = this.pairs.length;
    this.pairs = this.pairs.filter((p) => !p.revokedAt);
    if (this.pairs.length !== before) this.save();
    return before - this.pairs.length;
  }

  /** 校验 Bearer / query token；成功则刷新 lastSeen */
  authenticate(token: string): PairRecord | null {
    const h = hashToken(token);
    const row = this.pairs.find((p) => p.tokenHash === h && !p.revokedAt);
    if (!row) return null;
    row.lastSeenAt = Date.now();
    this.save();
    return row;
  }
}

/** R2：从会话/消息 DTO 去掉引擎游标与密钥 */
export function sanitizePairPayload<T extends Record<string, unknown>>(input: T): T {
  const drop = new Set([
    "apiKey", "api_key", "token", "secret", "password", "resumeCursor", "engineCursor",
    "cliResume", "agentResumeCursor", "keyCipher", "enc", "privateKey",
  ]);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (drop.has(k) || /(?:secret|password|api[_-]?key|token|cursor)$/i.test(k)) continue;
        out[k] = walk(val);
      }
      return out;
    }
    return v;
  };
  return walk(input) as T;
}
