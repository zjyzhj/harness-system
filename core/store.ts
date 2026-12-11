import { contentText, type Bot, type ChatMessage, type ContentBlock, type DepartmentRecord, type OrgDeploymentSnapshot, type PetState, type Provider, type SearchHit, type Session, type ThreadFolder } from "./types";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, chmodSync, rmSync, openSync, readSync, statSync, closeSync } from "node:fs";
import { appendLinesSafe, parseJsonl, readJsonSafe, writeFileAtomic, writeJsonAtomic } from "./atomic-fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { isUserThread, newUserThreadId } from "./user-thread";
import { appendDelegateStage } from "./delegate-trail";

export const DEFAULT_HOME = join(homedir(), ".harness-bot");

/** 模型 apiKey 落盘加密（Electron 里是 safeStorage → 系统钥匙串） */
export interface KeyCipher {
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}
const isCipherText = (v: string | undefined): v is string => !!v && /^(enc|b64):/.test(v);

const MSG_FILE = "messages.json";           // 旧格式：{ sid: ChatMessage[] }
const MSG_DIR = "sessions";                 // G1 新格式：sessions/<sid>.jsonl（append-only）
const META_FILE = "store-meta.json";        // 持久化 nextMsgId，避免启动全量扫描 jsonl
const ATTACH_DIR = "attachments";           // 消息里的图片落盘处（jsonl 里只存路径）
const INLINE_IMAGE_RE = /^data:image\/([\w+.-]+);base64,(.+)$/s;
const MAX_CACHED_SESSIONS = 24;

/** 仅读取文件尾部最多 8KiB 提取最大消息 id（冷升级一次性用，不加载全量消息） */
function readTailMaxId(filePath: string): number {
  let fd: number | null = null;
  try {
    const size = statSync(filePath).size;
    if (size <= 0) return 0;
    const chunk = Math.min(size, 8192);
    const buf = Buffer.alloc(chunk);
    fd = openSync(filePath, "r");
    readSync(fd, buf, 0, chunk, size - chunk);
    const lines = buf.toString("utf8").split("\n").filter((l) => l.trim().startsWith("{"));
    let maxId = 0;
    for (const line of lines) {
      try {
        const obj = JSON.parse(line) as { id?: number };
        if (typeof obj.id === "number" && obj.id > maxId) maxId = obj.id;
      } catch { /* partial head line */ }
    }
    return maxId;
  } catch {
    return 0;
  } finally {
    if (fd !== null) try { closeSync(fd); } catch {}
  }
}

/**
 * 纯 JS 文件存储（兼容 bun / Node / Electron，零原生依赖）。
 * - 配置/元数据：JSON 文件，原子写（临时文件 + rename）
 * - 消息：G1 起按会话分片为 sessions/<sid>.jsonl（append-only，单条 IO 恒定）
 * - 旧 messages.json 在构造时自动迁为 jsonl（原文件保留 + "migrated":true 标记）
 *
 * G1 能力：分页（会话/消息）、全文搜索、归档、会话统计（messageCount/lastSeq/tokenEstimate）
 */
export class Store {
  readonly home: string;
  readonly configPath: string;
  private providers: Record<string, Provider> = {};
  private bots: Record<string, Bot> = {};
  private sessions: Record<string, Session> = {};
  /** 真懒加载 LRU 缓存：仅按需缓存最近活跃会话，启动时不读盘 */
  private messageCache = new Map<string, ChatMessage[]>();
  private pets: Record<string, PetState> = {};
  private threadFolders: Record<string, ThreadFolder> = {};
  private departments: Record<string, DepartmentRecord> = {};
  private orgSnapshots: OrgDeploymentSnapshot[] = [];
  private nextMsgId = 1;
  private keyCipher: KeyCipher | null = null;
  /** 解不开的密文原样保留，避免一次写盘就把 key 弄丢 */
  private lockedKeys = new Map<string, string>();

  constructor(home = process.env.HARNESS_HOME || DEFAULT_HOME) {
    this.home = home;
    if (!existsSync(home)) mkdirSync(home, { recursive: true });
    this.configPath = join(home, "config.json");
    this.providers = this.load("providers.json", {});
    this.bots = this.load("bots.json", {});
    this.sessions = this.load("sessions.json", {});
    this.pets = this.load("pets.json", {});
    this.threadFolders = this.load("thread-folders.json", {});
    this.departments = this.load("departments.json", {});
    const rawSnaps = this.load<OrgDeploymentSnapshot[]>("org-snapshots.json", []);
    this.orgSnapshots = Array.isArray(rawSnaps) ? rawSnaps : [];
    this.ensureConfig();
    // G1：旧格式升级到 jsonl（幂等：仅当 messages.json 存在且 sessions/ 为空）
    this.migrateMessagesToJsonl();
    // 恢复 nextMsgId：优先读 store-meta.json（O(1)），缺失时仅读尾部 8KiB，绝不把全量消息加载进内存
    this.initNextMsgId();
  }

  // ---------- 迁移：messages.json → sessions/<sid>.jsonl ----------

  private migrateMessagesToJsonl() {
    const legacy = join(this.home, MSG_FILE);
    const msgDir = join(this.home, MSG_DIR);
    if (!existsSync(legacy)) return;
    if (existsSync(msgDir) && readdirSync(msgDir).length > 0) return; // 已迁移过
    try {
      const data = JSON.parse(readFileSync(legacy, "utf8")) as Record<string, ChatMessage[]>;
      let moved = 0;
      for (const [sid, arr] of Object.entries(data)) {
        const bySession = sid.startsWith(`s-`) || sid.startsWith("sched-") || sid.startsWith("x-") || (arr.length && arr[0]?.sessionId === sid);
        const realSid = bySession ? sid : (arr[0]?.sessionId ?? sid);
        const lines = arr.map((m) => JSON.stringify({ ...m, id: m.id ?? 0 }));
        this.appendLines(realSid, lines);
        moved += lines.length;
        // 建/补 SessionIndex
        const s = this.sessions[realSid];
        if (s) {
          s.messageCount = arr.length;
          s.updatedAt = Math.max(s.updatedAt, ...arr.map((m) => m.createdAt));
        } else if (arr[0]) {
          this.sessions[realSid] = {
            id: realSid, botId: arr[0].to, title: contentText(arr[0].content).slice(0, 24) || "新会话",
            createdAt: arr[0].createdAt, updatedAt: arr[0].createdAt, messageCount: arr.length,
          };
        }
      }
      // 标记迁移完成（保留原文件供回滚）
      writeFileSync(legacy, JSON.stringify({ migrated: true, at: new Date().toISOString(), moved }, null, 2), "utf8");
      this.persist("sessions.json", this.sessions);
    } catch (e) {
      // 迁移失败：回滚（删掉半写文件），仍用旧格式内存路径
      try { if (existsSync(msgDir)) rmSync(msgDir, { recursive: true, force: true }); } catch {}
      const fallback = this.load<Record<string, ChatMessage[]>>(MSG_FILE, {});
      for (const [k, v] of Object.entries(fallback)) this.cacheSet(k, v);
    }
  }

  private cacheGet(sid: string): ChatMessage[] | undefined {
    const arr = this.messageCache.get(sid);
    if (!arr) return undefined;
    this.messageCache.delete(sid);
    this.messageCache.set(sid, arr);
    return arr;
  }

  private cacheSet(sid: string, msgs: ChatMessage[]): void {
    this.messageCache.delete(sid);
    this.messageCache.set(sid, msgs);
    while (this.messageCache.size > MAX_CACHED_SESSIONS) {
      const oldest = this.messageCache.keys().next().value;
      if (oldest === undefined) break;
      this.messageCache.delete(oldest);
    }
  }

  /** 当前驻留在内存缓存中的会话数量（观测 / 测试用） */
  cachedSessionCount(): number {
    return this.messageCache.size;
  }

  private initNextMsgId() {
    const meta = this.load<{ nextMsgId?: number }>(META_FILE, {});
    if (typeof meta.nextMsgId === "number" && Number.isFinite(meta.nextMsgId) && meta.nextMsgId >= 1) {
      this.nextMsgId = Math.floor(meta.nextMsgId);
      return;
    }
    const msgDir = join(this.home, MSG_DIR);
    let maxId = 0;
    if (existsSync(msgDir)) {
      for (const f of readdirSync(msgDir)) {
        if (!f.endsWith(".jsonl")) continue;
        const id = readTailMaxId(join(msgDir, f));
        if (id > maxId) maxId = id;
      }
    } else {
      for (const arr of this.messageCache.values()) {
        for (const m of arr) maxId = Math.max(maxId, (m as any).id ?? 0);
      }
    }
    this.nextMsgId = maxId + 1;
    if (maxId > 0) this.persist(META_FILE, { nextMsgId: this.nextMsgId });
  }

  // ---------- 基础 IO ----------

  private load<T>(file: string, fallback: T): T {
    return readJsonSafe(join(this.home, file), fallback);
  }
  private persist(file: string, data: unknown) {
    writeJsonAtomic(join(this.home, file), data);
  }

  private msgDir(): string {
    const d = join(this.home, MSG_DIR);
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    return d;
  }
  private msgPath(sid: string): string {
    return join(this.msgDir(), `${sid}.jsonl`);
  }
  private appendLines(sid: string, lines: string[]) {
    appendLinesSafe(this.msgPath(sid), lines);
  }
  private readSession(sid: string): ChatMessage[] {
    const p = join(this.home, MSG_DIR, `${sid}.jsonl`);
    if (!existsSync(p)) return [];
    try {
      return parseJsonl<ChatMessage>(readFileSync(p, "utf8"));
    } catch {
      return [];
    }
  }
  private rewriteSession(sid: string, msgs: ChatMessage[]) {
    writeFileAtomic(this.msgPath(sid), msgs.map((m) => JSON.stringify(m)).join("\n") + (msgs.length ? "\n" : ""));
  }

  private ensureConfig() {
    if (!existsSync(this.configPath)) {
      writeFileSync(this.configPath, "{}", { mode: 0o600, flag: "w" });
    }
    try { chmodSync(this.configPath, 0o600); } catch {}
  }

  readConfig(): Record<string, unknown> {
    const cfg = readJsonSafe<unknown>(this.configPath, {});
    return cfg && typeof cfg === "object" && !Array.isArray(cfg) ? (cfg as Record<string, unknown>) : {};
  }
  writeConfig(cfg: Record<string, unknown>) {
    writeJsonAtomic(this.configPath, cfg, { mode: 0o600 });
  }

  // ---- providers ----
  /** 设好加密器后：内存里解密，磁盘上的明文 key 立即改写成密文 */
  setKeyCipher(c: KeyCipher) {
    this.keyCipher = c;
    for (const p of Object.values(this.providers)) {
      if (!isCipherText(p.apiKey)) continue;
      try { p.apiKey = c.decrypt(p.apiKey); } catch { this.lockedKeys.set(p.id, p.apiKey); p.apiKey = undefined; }
    }
    this.persistProviders();
  }
  private persistProviders() {
    const c = this.keyCipher;
    const out = Object.fromEntries(Object.entries(this.providers).map(([id, p]) => {
      const key = p.apiKey ? (c ? c.encrypt(p.apiKey) : p.apiKey) : this.lockedKeys.get(id);
      return [id, { ...p, apiKey: key }];
    }));
    writeJsonAtomic(join(this.home, "providers.json"), out, { mode: 0o600 });
    try { chmodSync(join(this.home, "providers.json"), 0o600); } catch {}
  }
  saveProvider(p: Provider) {
    this.providers[p.id] = p;
    if (p.isDefault) {
      for (const id of Object.keys(this.providers)) {
        if (id !== p.id) this.providers[id] = { ...this.providers[id], isDefault: false };
      }
    }
    this.persistProviders();
  }
  listProviders(): Provider[] {
    return Object.values(this.providers).sort((a, b) => a.createdAt - b.createdAt);
  }
  getProvider(id: string): Provider | null {
    return this.providers[id] ?? null;
  }
  getDefaultProvider(): Provider | null {
    const d = Object.values(this.providers).find((p) => p.isDefault);
    if (d) return d;
    return Object.values(this.providers)[0] ?? null;
  }
  deleteProvider(id: string) {
    delete this.providers[id];
    this.lockedKeys.delete(id);
    this.persistProviders();
  }

  // ---- bots ----
  saveBot(b: Bot) {
    this.bots[b.id] = b;
    this.persist("bots.json", this.bots);
  }
  listBots(): Bot[] {
    return Object.values(this.bots).sort((a, b) => a.createdAt - b.createdAt);
  }
  getBot(id: string): Bot | null {
    return this.bots[id] ?? null;
  }
  deleteBot(id: string) {
    delete this.bots[id];
    this.persist("bots.json", this.bots);
    delete this.pets[id];
    this.persist("pets.json", this.pets);
  }

  // ---- sessions / messages（G1） ----

  getSession(sessionId: string): Session | null {
    return this.sessions[sessionId] ?? null;
  }

  /** 会话列表（分页 + 归档过滤），倒序 updatedAt */
  listSessionsPage(opts?: { botId?: string; archived?: boolean; offset?: number; limit?: number }): { sessions: Session[]; total: number } {
    const { botId, archived = false, offset = 0, limit = 50 } = opts ?? {};
    let all = Object.values(this.sessions);
    if (botId) all = all.filter((s) => s.botId === botId);
    all = all.filter((s) => (archived ? !!s.archived : !s.archived));
    all.sort((a, b) => b.updatedAt - a.updatedAt);
    return { sessions: all.slice(offset, offset + limit), total: all.length };
  }

  /** 兼容旧签名：全量会话（保留） */
  listSessions(botId?: string): Session[] {
    const { sessions } = this.listSessionsPage({ botId });
    return sessions;
  }

  private messageListeners = new Set<(m: ChatMessage) => void>();
  private sessionDeletedListeners = new Set<(sessionId: string) => void>();
  /** 订阅新消息落盘（主进程据此把后台产生的消息实时推给界面） */
  onMessageAdded(fn: (m: ChatMessage) => void): () => void {
    this.messageListeners.add(fn);
    return () => this.messageListeners.delete(fn);
  }
  /** 订阅会话删除（供 SQLite FTS5 等二级索引同步清理） */
  onSessionDeleted(fn: (sessionId: string) => void): () => void {
    this.sessionDeletedListeners.add(fn);
    return () => this.sessionDeletedListeners.delete(fn);
  }

  addMessage(m: ChatMessage): ChatMessage {
    const sid = m.sessionId;
    const now = Date.now();
    if (!this.sessions[sid]) {
      this.sessions[sid] = { id: sid, botId: m.to, title: contentText(m.content).slice(0, 24) || "新会话", createdAt: now, updatedAt: now, messageCount: 0, lastSeq: 0, tokenEstimate: 0 };
    }
    const msg = { ...m, content: this.offloadImages(m.content), id: this.nextMsgId++ };
    const cached = this.cacheGet(sid);
    if (cached) cached.push(msg);
    this.appendLines(sid, [JSON.stringify(msg)]);
    this.persist(META_FILE, { nextMsgId: this.nextMsgId });
    const s = this.sessions[sid];
    s.updatedAt = now;
    s.messageCount = (s.messageCount ?? 0) + 1;
    s.tokenEstimate = (s.tokenEstimate ?? 0) + estimateTokens(m.content);
    this.persist("sessions.json", this.sessions);
    for (const fn of this.messageListeners) {
      try { fn(msg); } catch {}
    }
    return msg;
  }

  /** 消息分页：返回最新 window（或 beforeId 之前的更旧窗口），附带 hasMore */
  listMessagesPage(sessionId: string, opts?: { limit?: number; beforeId?: number }): { msgs: ChatMessage[]; hasMore: boolean } {
    const { limit = 50, beforeId } = opts ?? {};
    const all = this.listMessages(sessionId);
    const idx = beforeId === undefined ? all.length : all.findIndex((m) => (m as any).id === beforeId);
    if (idx < 0) return { msgs: [], hasMore: false };
    const start = Math.max(0, idx - limit);
    const msgs = all.slice(start, idx);
    return { msgs, hasMore: start > 0 };
  }

  /** 兼容旧签名：会话全量消息（按需懒加载 + LRU 缓存） */
  listMessages(sessionId: string): ChatMessage[] {
    const cached = this.cacheGet(sessionId);
    if (cached) return cached;
    const arr = this.readSession(sessionId);
    this.cacheSet(sessionId, arr);
    return arr;
  }

  /** 全文搜索（标题 + 消息），冷会话直接流式读盘不污染热缓存 */
  searchMessages(opts?: { q?: string; botId?: string; from?: number; to?: number; limit?: number }): SearchHit[] {
    const { q, botId, from, to, limit = 50 } = opts ?? {};
    const kw = (q ?? "").trim().toLowerCase();
    if (!kw) return [];
    const hits: SearchHit[] = [];
    for (const [sid, s] of Object.entries(this.sessions)) {
      if (botId && s.botId !== botId) continue;
      if (from && s.updatedAt < from) continue;
      if (to && s.updatedAt > to) continue;
      if (s.title.toLowerCase().includes(kw)) {
        hits.push({ sessionId: sid, botId: s.botId, msgId: -1, snippet: s.title, createdAt: s.updatedAt, role: "session" });
        if (hits.length >= limit) break;
      }
      const msgs = this.messageCache.get(sid) ?? this.readSession(sid);
      for (const m of msgs) {
        const t = contentText(m.content).toLowerCase();
        if (t.includes(kw)) {
          const i = t.indexOf(kw);
          hits.push({
            sessionId: sid, botId: s.botId, msgId: (m as any).id ?? 0,
            snippet: t.slice(Math.max(0, i - 24), i + kw.length + 40),
            createdAt: m.createdAt, role: m.role,
          });
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }

  /** 归档/恢复会话（软归档，数据不动） */
  archiveSession(sessionId: string, archived: boolean) {
    const s = this.sessions[sessionId];
    if (!s) return;
    s.archived = archived;
    this.persist("sessions.json", this.sessions);
  }

  setSessionProject(sessionId: string, projectId: string | null) {
    const s = this.sessions[sessionId];
    if (!s) return;
    if (projectId) s.projectId = projectId;
    else delete s.projectId;
    this.persist("sessions.json", this.sessions);
  }

  renameSession(sessionId: string, title: string) {
    const s = this.sessions[sessionId];
    if (!s) return;
    s.title = title.slice(0, 60);
    this.persist("sessions.json", this.sessions);
  }

  /** 删除指定消息并重写该会话 jsonl */
  deleteMessages(sessionId: string, ids: number[]) {
    const drop = new Set(ids);
    const kept = this.listMessages(sessionId).filter((m) => !drop.has((m as any).id));
    this.cacheSet(sessionId, kept);
    this.rewriteSession(sessionId, kept);
    const s = this.sessions[sessionId];
    if (s) {
      s.messageCount = kept.length;
      s.tokenEstimate = kept.reduce((n, m) => n + estimateTokens(m.content), 0);
      this.persist("sessions.json", this.sessions);
    }
  }

  /** 改一条已存的消息（如问题卡片记下用户的选择），整份 jsonl 重写。notify 时当成新消息推给界面 */
  updateMessage(sessionId: string, id: number, mutate: (m: ChatMessage) => ChatMessage, notify = false): ChatMessage | null {
    const list = this.listMessages(sessionId);
    const idx = list.findIndex((m) => (m as any).id === id);
    if (idx < 0) return null;
    const next = mutate(list[idx]);
    const kept = list.map((m, i) => (i === idx ? next : m));
    this.cacheSet(sessionId, kept);
    this.rewriteSession(sessionId, kept);
    if (notify) {
      for (const fn of this.messageListeners) {
        try { fn(next); } catch {}
      }
    }
    return next;
  }

  /** 内嵌的 base64 图片写成文件（同一张图只存一份），消息里只留路径，会话文件不再动辄几 MB */
  private offloadImages(content: ChatMessage["content"]): ChatMessage["content"] {
    if (!Array.isArray(content)) return content;
    let changed = false;
    const out = content.map((b): ContentBlock => {
      if (b.type !== "image" || !b.dataUrl) return b;
      const m = b.dataUrl.match(INLINE_IMAGE_RE);
      if (!m) return b;
      const ext = ({ jpeg: "jpg", "svg+xml": "svg" } as Record<string, string>)[m[1]] ?? m[1];
      const buf = Buffer.from(m[2], "base64");
      const dir = join(this.home, ATTACH_DIR);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${createHash("sha1").update(buf).digest("hex").slice(0, 20)}.${ext}`);
      if (!existsSync(file)) writeFileSync(file, buf);
      changed = true;
      const { dataUrl: _d, ...rest } = b;
      return { ...rest, path: file };
    });
    return changed ? out : content;
  }

  /** 一次性整理：旧会话里内嵌的图片挪成文件，返回处理了几个会话 */
  offloadInlineImages(): number {
    let n = 0;
    const dir = join(this.home, MSG_DIR);
    if (!existsSync(dir)) return 0;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      if (!readFileSync(join(dir, f), "utf8").includes('"dataUrl":"data:image')) continue;
      const sid = basename(f, ".jsonl");
      const msgs = this.readSession(sid).map((m) => ({ ...m, content: this.offloadImages(m.content) }));
      if (this.messageCache.has(sid)) this.cacheSet(sid, msgs);
      this.rewriteSession(sid, msgs);
      n++;
    }
    return n;
  }

  /** 删除会话（含 jsonl 文件） */
  deleteSession(sessionId: string) {
    delete this.sessions[sessionId];
    this.messageCache.delete(sessionId);
    try { rmSync(this.msgPath(sessionId), { force: true }); } catch {}
    this.persist("sessions.json", this.sessions);
    for (const fn of this.sessionDeletedListeners) {
      try { fn(sessionId); } catch { /* ignore */ }
    }
  }

  /**
   * 启动或停止收口时清理异常崩溃/重启/中途取消残留的僵尸态：
   * 1. partial=true 草稿标记 → 转为静态 interrupted=true；
   * 2. 已落盘消息中残留的 tool_call.status === "running" → 统一收口为 status: "error"（已中断），杜绝「正在执行 / 协作中」永久转圈；
   * 3. 委派留痕事件（meta.delegate.phase === "sent"） → 统一收口为 phase: "cancelled"（已中断），杜绝「处理中… / 1 进行中」永久转圈。
   */
  clearStalePartialMessages(): number {
    const dir = join(this.home, MSG_DIR);
    if (!existsSync(dir)) return 0;
    let fixed = 0;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const fp = join(dir, f);
      let raw = "";
      try { raw = readFileSync(fp, "utf8"); } catch { continue; }
      const maybeStale =
        raw.includes('"partial":true') ||
        raw.includes('"status":"running"') ||
        raw.includes('"phase":"sent"');
      if (!maybeStale) continue;
      const sid = basename(f, ".jsonl");
      let dirty = false;
      const msgs = this.readSession(sid).map((m) => {
        let nextMsg = m;
        let msgChanged = false;

        if (nextMsg.meta?.partial) {
          const nextMeta = { ...nextMsg.meta };
          delete nextMeta.partial;
          nextMeta.interrupted = true;
          nextMsg = { ...nextMsg, meta: nextMeta };
          msgChanged = true;
        }

        if (Array.isArray(nextMsg.content) && nextMsg.content.some((b: any) => b?.type === "tool_call" && b?.status === "running")) {
          const nextBlocks = nextMsg.content.map((b: any) => {
            if (b?.type === "tool_call" && b?.status === "running") {
              const prevOut = typeof b.result === "string" && b.result.trim() ? `${b.result.trim()}\n` : "";
              return {
                ...b,
                status: "error" as const,
                result: `${prevOut}（执行已停止，未完成）`,
              };
            }
            return b;
          });
          nextMsg = { ...nextMsg, content: nextBlocks };
          msgChanged = true;
        }

        if (nextMsg.kind === "event" && nextMsg.meta?.delegate && nextMsg.meta.delegate.phase === "sent") {
          const toName = nextMsg.meta.delegate.to || "协作成员";
          const closed = appendDelegateStage(nextMsg, {
            to: toName,
            phase: "cancelled",
            text: `${toName} 已停止（运行已结束）`,
            runId: nextMsg.meta.delegate.runId,
            at: nextMsg.createdAt || Date.now(),
          });
          nextMsg = {
            ...nextMsg,
            content: closed.content,
            meta: { ...nextMsg.meta, delegate: closed.delegate },
          };
          msgChanged = true;
        }

        if (msgChanged) {
          dirty = true;
          fixed++;
        }
        return nextMsg;
      });
      if (dirty) {
        if (this.messageCache.has(sid)) this.cacheSet(sid, msgs);
        this.rewriteSession(sid, msgs);
      }
    }
    return fixed;
  }

  /** 确保会话索引存在（压缩边界要写 lastSeq，不能等首条消息才建） */
  ensureSession(sessionId: string, botId: string, title = "新会话"): Session {
    const s = this.sessions[sessionId];
    if (s) return s;
    const now = Date.now();
    const created: Session = { id: sessionId, botId, title, createdAt: now, updatedAt: now, messageCount: 0, lastSeq: 0, tokenEstimate: 0 };
    this.sessions[sessionId] = created;
    this.persist("sessions.json", this.sessions);
    return created;
  }

  /** G12：侧栏用户线程（排除内部会话与归档） */
  listUserThreads(botId: string): Session[] {
    return this.listSessionsPage({ botId, limit: 200 }).sessions.filter(isUserThread);
  }

  /** G12：新建空用户线程 */
  createUserThread(botId: string, opts?: { title?: string; folderId?: string | null }): Session {
    const id = newUserThreadId();
    const now = Date.now();
    const created: Session = {
      id,
      botId,
      title: (opts?.title || "新对话").slice(0, 60),
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      lastSeq: 0,
      tokenEstimate: 0,
      userThread: true,
      folderId: opts?.folderId ?? null,
    };
    this.sessions[id] = created;
    this.persist("sessions.json", this.sessions);
    return created;
  }

  patchSession(sessionId: string, patch: Partial<Pick<Session, "title" | "folderId" | "modelOverride" | "permissionMode" | "projectRoot" | "userThread" | "branchOf" | "branchRootMsgId">>): Session | null {
    const s = this.sessions[sessionId];
    if (!s) return null;
    Object.assign(s, patch);
    s.updatedAt = Date.now();
    this.persist("sessions.json", this.sessions);
    return s;
  }

  listThreadFolders(botId?: string): ThreadFolder[] {
    let all = Object.values(this.threadFolders);
    if (botId) all = all.filter((f) => f.botId === botId);
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  createThreadFolder(botId: string, name: string): ThreadFolder {
    const folder: ThreadFolder = {
      id: `tf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      botId,
      name: name.trim().slice(0, 40) || "文件夹",
      createdAt: Date.now(),
    };
    this.threadFolders[folder.id] = folder;
    this.persist("thread-folders.json", this.threadFolders);
    return folder;
  }

  renameThreadFolder(id: string, name: string): ThreadFolder | null {
    const f = this.threadFolders[id];
    if (!f) return null;
    f.name = name.trim().slice(0, 40) || f.name;
    this.persist("thread-folders.json", this.threadFolders);
    return f;
  }

  /** 删文件夹：会话 folderId 置空，不删历史 */
  deleteThreadFolder(id: string): void {
    if (!this.threadFolders[id]) return;
    delete this.threadFolders[id];
    for (const s of Object.values(this.sessions)) {
      if (s.folderId === id) s.folderId = null;
    }
    this.persist("thread-folders.json", this.threadFolders);
    this.persist("sessions.json", this.sessions);
  }

  /** 更新会话压缩边界（供 BotRuntime 增量摘要） */
  markCompacted(sessionId: string, lastSeq: number, summary?: string) {
    const s = this.sessions[sessionId];
    if (!s) return;
    s.lastSeq = Math.max(s.lastSeq ?? 0, lastSeq);
    if (summary !== undefined) s.summary = summary;
    this.persist("sessions.json", this.sessions);
  }

  // ---- pets ----
  /** upsert：与已有记录合并（保留 xp/displayId 等未提供的字段，避免移动保存冲掉成长值） */
  savePet(p: PetState) {
    const prev = this.pets[p.botId];
    this.pets[p.botId] = prev ? { ...prev, ...p } : p;
    this.persist("pets.json", this.pets);
  }
  listPets(): PetState[] {
    return Object.values(this.pets);
  }
  deletePet(botId: string) {
    delete this.pets[botId];
    this.persist("pets.json", this.pets);
  }

  // ---- 一等公民部门（Departments） ----
  listDepartments(): DepartmentRecord[] {
    return Object.values(this.departments).sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  getDepartment(name: string): DepartmentRecord | undefined {
    const key = String(name || "").trim();
    return key ? this.departments[key] : undefined;
  }

  upsertDepartment(
    input: Omit<DepartmentRecord, "updatedAt"> & { updatedAt?: number },
  ): DepartmentRecord | null {
    const name = String(input.name || "").trim();
    if (!name) return null;
    const prev = this.departments[name];
    const next: DepartmentRecord = {
      name,
      mission: input.mission !== undefined ? (input.mission?.trim() || undefined) : prev?.mission,
      boundaryNote:
        input.boundaryNote !== undefined ? (input.boundaryNote?.trim() || undefined) : prev?.boundaryNote,
      color: input.color !== undefined ? (input.color?.trim() || undefined) : prev?.color,
      defaultCwd: input.defaultCwd !== undefined ? (input.defaultCwd?.trim() || undefined) : prev?.defaultCwd,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    this.departments[name] = next;
    this.persist("departments.json", this.departments);
    return next;
  }

  renameDepartment(from: string, to: string): void {
    const a = String(from || "").trim();
    const b = String(to || "").trim();
    if (!a || a === b) return;
    const prev = this.departments[a];
    if (!prev) return;
    delete this.departments[a];
    if (b) {
      const target = this.departments[b];
      this.departments[b] = {
        ...prev,
        ...target,
        name: b,
        updatedAt: Date.now(),
      };
    }
    this.persist("departments.json", this.departments);
  }

  deleteDepartment(name: string): void {
    const key = String(name || "").trim();
    if (!key || !this.departments[key]) return;
    delete this.departments[key];
    this.persist("departments.json", this.departments);
  }

  replaceDepartments(list: DepartmentRecord[]): void {
    const next: Record<string, DepartmentRecord> = {};
    for (const item of list) {
      const name = String(item?.name || "").trim();
      if (!name) continue;
      next[name] = {
        name,
        mission: item.mission?.trim() || undefined,
        boundaryNote: item.boundaryNote?.trim() || undefined,
        color: item.color?.trim() || undefined,
        defaultCwd: item.defaultCwd?.trim() || undefined,
        updatedAt: item.updatedAt || Date.now(),
      };
    }
    this.departments = next;
    this.persist("departments.json", this.departments);
  }

  // ---- 组织架构可逆快照（Org Deployment Snapshots） ----
  listOrgSnapshots(): OrgDeploymentSnapshot[] {
    return [...this.orgSnapshots].sort((a, b) => b.createdAt - a.createdAt);
  }

  getOrgSnapshot(id: string): OrgDeploymentSnapshot | undefined {
    return this.orgSnapshots.find((s) => s.id === id);
  }

  saveOrgSnapshot(snap: OrgDeploymentSnapshot): void {
    const rest = this.orgSnapshots.filter((s) => s.id !== snap.id);
    this.orgSnapshots = [snap, ...rest]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 16);
    this.persist("org-snapshots.json", this.orgSnapshots);
  }

  deleteOrgSnapshot(id: string): void {
    const before = this.orgSnapshots.length;
    this.orgSnapshots = this.orgSnapshots.filter((s) => s.id !== id);
    if (this.orgSnapshots.length !== before) {
      this.persist("org-snapshots.json", this.orgSnapshots);
    }
  }

  /** 按给定 Bot 清单完整替换现网 Bot 集合（供组织快照一键无损回滚使用） */
  replaceAllBots(nextBots: Bot[]): void {
    const map: Record<string, Bot> = {};
    for (const b of nextBots) {
      if (b?.id) map[b.id] = { ...b };
    }
    this.bots = map;
    this.persist("bots.json", this.bots);
  }

  close() {}
}

/** G1：token 估算（text/code ~4 chars/token；image=85；工具/文件=小常数） */
/** 中日韩文字大约一个字一个 token，其它字符约四个一个 token */
export function textTokens(s: string): number {
  const cjk = s.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length ?? 0;
  return cjk + Math.ceil((s.length - cjk) / 4);
}

export function estimateTokens(content: string | ChatMessage["content"]): number {
  if (typeof content === "string") return textTokens(content);
  let n = 0;
  for (const b of content) {
    switch (b.type) {
      case "text": n += textTokens(b.text); break;
      case "code": n += textTokens(b.code); break;
      case "thinking": n += textTokens(b.text); break;
      case "image": n += 85; break;
      case "tool_call": n += 60; break;
      case "file": n += 30; break;
      default: n += 20;
    }
  }
  return n;
}
