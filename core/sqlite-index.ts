/**
 * Wave 2：原生 SQLite WAL + FTS5 全文检索加速层（零原生编译依赖）
 * - 自动适配 Bun（bun:sqlite）与 Electron/Node 22+（node:sqlite DatabaseSync）
 * - 支持 WAL 并发读、Unicode61 全文倒排索引与升级前自动热备
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

interface SqliteAdapter {
  backend: "bun:sqlite" | "node:sqlite";
  exec: (sql: string) => void;
  run: (sql: string, ...params: unknown[]) => void;
  all: <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => T[];
  get: <T = Record<string, unknown>>(sql: string, ...params: unknown[]) => T | null;
  close: () => void;
}

function openNativeSqlite(dbPath: string): SqliteAdapter | null {
  // 优先在 Bun 环境用 bun:sqlite
  if (typeof (globalThis as any).Bun !== "undefined") {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require("bun:sqlite") as { Database: new (p: string) => any };
      const db = new mod.Database(dbPath);
      return {
        backend: "bun:sqlite",
        exec: (sql) => db.exec(sql),
        run: (sql, ...params) => db.query(sql).run(...params),
        all: <T>(sql: string, ...params: unknown[]) => db.query(sql).all(...params) as T[],
        get: <T>(sql: string, ...params: unknown[]) => (db.query(sql).get(...params) as T | null) ?? null,
        close: () => db.close(),
      };
    } catch { /* fallback to node:sqlite */ }
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("node:sqlite") as { DatabaseSync: new (p: string) => any };
    const db = new mod.DatabaseSync(dbPath);
    return {
      backend: "node:sqlite",
      exec: (sql) => db.exec(sql),
      run: (sql, ...params) => db.prepare(sql).run(...params),
      all: <T>(sql: string, ...params: unknown[]) => db.prepare(sql).all(...params) as T[],
      get: <T>(sql: string, ...params: unknown[]) => (db.prepare(sql).get(...params) as T | null) ?? null,
      close: () => db.close(),
    };
  } catch {
    return null;
  }
}

export interface FtsMessageInput {
  sessionId: string;
  botId: string;
  msgId: number;
  role: string;
  createdAt: number;
  content: string;
}

export interface FtsSearchHit {
  sessionId: string;
  botId: string;
  msgId: number;
  role: string;
  createdAt: number;
  snippet: string;
}

export class SqliteSearchIndex {
  private dbPath: string;
  private db: SqliteAdapter | null;

  constructor(homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.dbPath = join(homeDir, "search-index.sqlite");
    this.db = openNativeSqlite(this.dbPath);
    if (this.db) {
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS indexed_docs (
          doc_key TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          bot_id TEXT NOT NULL,
          msg_id INTEGER NOT NULL,
          role TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          content TEXT NOT NULL
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          doc_key UNINDEXED,
          session_id UNINDEXED,
          bot_id UNINDEXED,
          msg_id UNINDEXED,
          role UNINDEXED,
          created_at UNINDEXED,
          content,
          tokenize = 'unicode61'
        );
      `);
    }
  }

  get available(): boolean {
    return !!this.db;
  }

  get backend(): "bun:sqlite" | "node:sqlite" | "unavailable" {
    return this.db?.backend ?? "unavailable";
  }

  indexMessage(rec: FtsMessageInput): void {
    if (!this.db) return;
    const text = (rec.content ?? "").trim();
    if (!text) return;
    const docKey = `${rec.sessionId}:${rec.msgId}`;
    this.db.run(`DELETE FROM messages_fts WHERE doc_key = ?`, docKey);
    this.db.run(
      `INSERT OR REPLACE INTO indexed_docs (doc_key, session_id, bot_id, msg_id, role, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      docKey,
      rec.sessionId,
      rec.botId,
      rec.msgId,
      rec.role,
      rec.createdAt,
      text,
    );
    this.db.run(
      `INSERT INTO messages_fts (doc_key, session_id, bot_id, msg_id, role, created_at, content) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      docKey,
      rec.sessionId,
      rec.botId,
      rec.msgId,
      rec.role,
      rec.createdAt,
      text,
    );
  }

  deleteSession(sessionId: string): void {
    if (!this.db) return;
    this.db.run(`DELETE FROM messages_fts WHERE session_id = ?`, sessionId);
    this.db.run(`DELETE FROM indexed_docs WHERE session_id = ?`, sessionId);
  }

  hasDoc(docKey: string): boolean {
    if (!this.db) return false;
    const row = this.db.get<{ one: number }>(`SELECT 1 AS one FROM indexed_docs WHERE doc_key = ? LIMIT 1`, docKey);
    return !!row;
  }

  /** 启动时把既有会话历史消息增量回填到 FTS5（已索引过的 docKey 自动跳过） */
  backfillFromStore(
    store: {
      listSessions: () => Array<{ id: string; botId: string }>;
      listMessages: (sid: string) => Array<{ id?: number; from: string; role: string; createdAt: number; content: unknown; kind?: string }>;
    },
    contentToText: (c: unknown) => string,
    maxSessions = 200,
  ): number {
    if (!this.db) return 0;
    let added = 0;
    const sessions = store.listSessions().slice(0, maxSessions);
    for (const s of sessions) {
      let msgs;
      try { msgs = store.listMessages(s.id); } catch { continue; }
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        if (!m || m.kind === "event") continue;
        const msgId = m.id ?? (i + 1);
        const docKey = `${s.id}:${msgId}`;
        if (this.hasDoc(docKey)) continue;
        const text = contentToText(m.content).trim();
        if (!text) continue;
        this.indexMessage({
          sessionId: s.id,
          botId: s.botId || m.from || "",
          msgId,
          role: m.role,
          createdAt: m.createdAt || Date.now(),
          content: text,
        });
        added++;
      }
    }
    return added;
  }

  search(query: string, opts?: { botId?: string; limit?: number }): FtsSearchHit[] {
    if (!this.db) return [];
    const kw = (query ?? "").trim();
    if (!kw) return [];
    const limit = Math.max(1, Math.min(100, opts?.limit ?? 30));
    const safeFts = kw
      .replace(/["'*^():-]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => `"${t}"*`)
      .join(" AND ");

    try {
      if (safeFts) {
        const sql = opts?.botId
          ? `SELECT session_id, bot_id, msg_id, role, created_at, snippet(messages_fts, 6, '', '', '…', 24) AS snip
             FROM messages_fts WHERE messages_fts MATCH ? AND bot_id = ? ORDER BY created_at DESC LIMIT ?`
          : `SELECT session_id, bot_id, msg_id, role, created_at, snippet(messages_fts, 6, '', '', '…', 24) AS snip
             FROM messages_fts WHERE messages_fts MATCH ? ORDER BY created_at DESC LIMIT ?`;
        const rows = opts?.botId
          ? this.db.all<any>(sql, safeFts, opts.botId, limit)
          : this.db.all<any>(sql, safeFts, limit);
        if (rows.length > 0) {
          return rows.map((r) => ({
            sessionId: String(r.session_id),
            botId: String(r.bot_id),
            msgId: Number(r.msg_id) || 0,
            role: String(r.role),
            createdAt: Number(r.created_at) || 0,
            snippet: String(r.snip ?? ""),
          }));
        }
      }
    } catch { /* fall through to LIKE for CJK substrings */ }

    // 中文连续子串精确回退（unicode61 对中文词切分不足时由 LIKE 兜底，仍走 SQLite 单文件内存页缓存）
    const like = `%${kw}%`;
    const fallbackSql = opts?.botId
      ? `SELECT session_id, bot_id, msg_id, role, created_at, content FROM indexed_docs WHERE bot_id = ? AND content LIKE ? ORDER BY created_at DESC LIMIT ?`
      : `SELECT session_id, bot_id, msg_id, role, created_at, content FROM indexed_docs WHERE content LIKE ? ORDER BY created_at DESC LIMIT ?`;
    const rows = opts?.botId
      ? this.db.all<any>(fallbackSql, opts.botId, like, limit)
      : this.db.all<any>(fallbackSql, like, limit);
    return rows.map((r) => {
      const content = String(r.content ?? "");
      const idx = content.toLowerCase().indexOf(kw.toLowerCase());
      const snippet = idx >= 0
        ? content.slice(Math.max(0, idx - 24), idx + kw.length + 44)
        : content.slice(0, 72);
      return {
        sessionId: String(r.session_id),
        botId: String(r.bot_id),
        msgId: Number(r.msg_id) || 0,
        role: String(r.role),
        createdAt: Number(r.created_at) || 0,
        snippet,
      };
    });
  }

  stats(): { backend: string; indexedDocs: number; dbBytes: number } {
    if (!this.db) return { backend: "unavailable", indexedDocs: 0, dbBytes: 0 };
    const row = this.db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM indexed_docs`);
    const dbBytes = existsSync(this.dbPath) ? statSync(this.dbPath).size : 0;
    return {
      backend: this.db.backend,
      indexedDocs: Number(row?.cnt) || 0,
      dbBytes,
    };
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

/** 迁移/升级前自动热备核心数据文件到 ~/.harness-bot/backups/<timestamp>/ */
export function createDataSafetyBackup(homeDir: string, tag = "auto"): { ok: boolean; backupDir: string; files: string[] } {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupDir = join(homeDir, "backups", `${stamp}-${tag}`);
  mkdirSync(backupDir, { recursive: true });
  const candidates = [
    "store-meta.json",
    "bots.json",
    "providers.json",
    "issues.json",
    "governor.json",
    "usage.json",
    "channel-bridges.json",
    "plugins-registry.json",
    "plugin-registries.json",
  ];
  const copied: string[] = [];
  for (const name of candidates) {
    const src = join(homeDir, name);
    if (existsSync(src)) {
      try {
        copyFileSync(src, join(backupDir, name));
        copied.push(name);
      } catch { /* ignore individual error */ }
    }
  }
  for (const dirName of ["plugins", "plugin-data"]) {
    const srcDir = join(homeDir, dirName);
    if (existsSync(srcDir)) {
      try {
        cpSync(srcDir, join(backupDir, dirName), { recursive: true });
        copied.push(`${dirName}/`);
      } catch { /* ignore individual dir error */ }
    }
  }
  return { ok: true, backupDir, files: copied };
}
