/**
 * Electron 宿主：每个 bot 支持多标签页（最多 6 个 WebContentsView）+ 独立 persist 分区。
 * - 支持 Shadow DOM、同源 iframe 与跨域 iframe（通过 Electron webFrameMain 分帧穿透）
 * - 支持真实原生鼠标事件点击（Electron sendInputEvent）与坐标点击
 * - 支持组合修饰键（Cmd/Ctrl/Alt/Shift + key）
 * - 支持 CDP 文件上传（DOM.setFileInputFiles）与网页下载自动接管（will-download）
 * - 支持前端 Console 报错 / 未捕获异常 & Network 4xx/5xx 请求诊断日志
 * - 支持 scroll / wait / hover / select / eval / back / forward / reload / clearSession
 */
import { app, BrowserWindow, WebContentsView, session, type WebFrameMain } from "electron";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import {
  BROWSER_READ_SCRIPT,
  BROWSER_SNAPSHOT_SCRIPT,
  browserPartition,
  formatBrowserSnapshot,
  parseKeyChord,
  type BrowserBounds,
  type BrowserClickTarget,
  type BrowserConsoleEntry,
  type BrowserDownloadEntry,
  type BrowserHost,
  type BrowserNetworkEntry,
  type BrowserReadResult,
  type BrowserScrollOptions,
  type BrowserSelectTarget,
  type BrowserSnapshot,
  type BrowserSnapshotElement,
  type BrowserTabInfo,
  type BrowserUploadTarget,
  type BrowserWaitOptions,
} from "../../core/browser-presence";

const MAX_TABS_PER_BOT = 6;
const MAX_CONSOLE_LOGS = 100;
const MAX_NETWORK_LOGS = 120;
const MAX_DOWNLOADS = 20;

type RefFrameEntry = {
  routingId: number;
  localRef: string;
  selector: string;
  crossOrigin: boolean;
};

type TabEntry = {
  id: string;
  view: WebContentsView;
  attached: boolean;
  consoleLogs: BrowserConsoleEntry[];
  networkLogs: BrowserNetworkEntry[];
  refFrames: Map<string, RefFrameEntry>;
};

type BotSlot = {
  botId: string;
  tabs: Map<string, TabEntry>;
  activeTabId: string;
  nextTabSeq: number;
};

export type BrowserHostDeps = {
  getMainWindow: () => BrowserWindow | null;
  onState?: (
    botId: string,
    patch: {
      url?: string;
      title?: string;
      loading?: boolean;
      phase?: string;
      error?: string;
      canGoBack?: boolean;
      canGoForward?: boolean;
      activeTabId?: string;
      tabs?: BrowserTabInfo[];
    },
  ) => void;
};

function normalizeUrl(raw: string): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^file:\/\//i.test(s)) return s;
  if (/^about:/i.test(s)) return s;
  return `https://${s}`;
}

function expandHomePath(p: string): string {
  const s = String(p || "").trim();
  if (s === "~") return homedir();
  if (s.startsWith("~/")) return join(homedir(), s.slice(2));
  return resolve(s);
}

function uniquePath(dir: string, name: string): string {
  const safe = (basename(name) || "download.bin").replace(/[\\/:*?"<>|]/g, "_");
  let candidate = join(dir, safe);
  if (!existsSync(candidate)) return candidate;
  const ext = extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  for (let i = 1; i < 1000; i++) {
    candidate = join(dir, `${stem}-${i}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
  return join(dir, `${stem}-${Date.now()}${ext}`);
}

/** 注入页面通用元素定位器：先找 window.__hbRefs[ref]（穿透 Shadow DOM/同源 iframe），再深度递归 selector */
const RESOLVE_EL_HELPER = `
  const deepQuery = (root, selector) => {
    if (!root || !selector) return null;
    try {
      const hit = root.querySelector(selector);
      if (hit) return { el: hit, frameEl: null };
    } catch {}
    let all = [];
    try { all = root.querySelectorAll('*'); } catch { all = []; }
    for (const node of all) {
      if (node.shadowRoot) {
        const sub = deepQuery(node.shadowRoot, selector);
        if (sub) return sub;
      }
      if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
        try {
          if (node.contentDocument) {
            const sub = deepQuery(node.contentDocument, selector);
            if (sub) return { el: sub.el, frameEl: sub.frameEl || node };
          }
        } catch {}
      }
    }
    return null;
  };
  const resolveTarget = (ref, selector) => {
    if (ref && window.__hbRefs && window.__hbRefs[ref]) {
      const rec = window.__hbRefs[ref];
      if (rec && rec.el && rec.el.isConnected) return rec;
    }
    if (selector) return deepQuery(document, selector);
    return null;
  };
  const viewportCenter = (rec) => {
    const r = rec.el.getBoundingClientRect();
    let ox = 0, oy = 0;
    if (rec.frameEl) {
      try {
        const fr = rec.frameEl.getBoundingClientRect();
        ox = fr.left;
        oy = fr.top;
      } catch {}
    }
    return {
      x: Math.round(ox + r.left + r.width / 2),
      y: Math.round(oy + r.top + r.height / 2),
      w: r.width,
      h: r.height,
    };
  };
`;

const UNCAUGHT_HOOK_SCRIPT = `(() => {
  if (window.__hbErrHooked) return;
  window.__hbErrHooked = true;
  window.addEventListener('error', (e) => {
    try { console.error('[uncaught] ' + (e.message || e.error?.message || 'Error') + (e.filename ? ' @ ' + e.filename + ':' + e.lineno : '')); } catch {}
  });
  window.addEventListener('unhandledrejection', (e) => {
    try { console.error('[unhandledrejection] ' + (e.reason?.stack || e.reason?.message || String(e.reason || 'Promise rejected'))); } catch {}
  });
})()`;

export class ElectronBrowserHost implements BrowserHost {
  private slots = new Map<string, BotSlot>();
  private downloadsByBot = new Map<string, BrowserDownloadEntry[]>();
  private wiredSessions = new Set<string>();
  private wcToTab = new Map<number, { botId: string; tabId: string }>();
  private bounds: BrowserBounds | null = null;
  private visibleBotId: string | null = null;

  constructor(private deps: BrowserHostDeps) {}

  partitionOf(botId: string): string {
    return browserPartition(botId);
  }

  private ses(botId: string) {
    const part = this.partitionOf(botId);
    const s = session.fromPartition(part, { cache: true });
    this.wireSessionOnce(botId, part, s);
    return s;
  }

  /** 为每个 bot 的独立 session 绑定一次下载拦截与网络诊断 */
  private wireSessionOnce(botId: string, part: string, s: Electron.Session): void {
    if (this.wiredSessions.has(part)) return;
    this.wiredSessions.add(part);

    // 1) 下载自动落盘到 ~/Downloads/harness-bot/<botId>/ 并记录路径
    s.on("will-download", (_event, item) => {
      try {
        const baseDir = (() => {
          try { return app.getPath("downloads"); } catch { return join(homedir(), "Downloads"); }
        })();
        const dir = join(baseDir, "harness-bot", botId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48) || "bot");
        mkdirSync(dir, { recursive: true });
        const savePath = uniquePath(dir, item.getFilename() || "download.bin");
        item.setSavePath(savePath);
        const rec: BrowserDownloadEntry = {
          id: `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          filename: basename(savePath),
          url: item.getURL(),
          savePath,
          totalBytes: item.getTotalBytes(),
          receivedBytes: item.getReceivedBytes(),
          state: "progressing",
          at: Date.now(),
        };
        const list = this.downloadsByBot.get(botId) ?? [];
        list.unshift(rec);
        if (list.length > MAX_DOWNLOADS) list.length = MAX_DOWNLOADS;
        this.downloadsByBot.set(botId, list);
        item.on("updated", (_ev, st) => {
          rec.receivedBytes = item.getReceivedBytes();
          rec.totalBytes = item.getTotalBytes();
          if (st === "interrupted") rec.state = "interrupted";
        });
        item.once("done", (_ev, st) => {
          rec.receivedBytes = item.getReceivedBytes();
          rec.totalBytes = item.getTotalBytes();
          rec.state = st === "completed" ? "completed" : st === "cancelled" ? "cancelled" : "interrupted";
        });
      } catch { /* ignore */ }
    });

    // 2) 网络诊断捕获（按 webContentsId 路由至对应 tab）
    const pushNet = (wcId: number | undefined, entry: BrowserNetworkEntry) => {
      if (typeof wcId !== "number") return;
      const mapped = this.wcToTab.get(wcId);
      if (!mapped) return;
      const tab = this.slots.get(mapped.botId)?.tabs.get(mapped.tabId);
      if (!tab) return;
      tab.networkLogs.push(entry);
      if (tab.networkLogs.length > MAX_NETWORK_LOGS) tab.networkLogs.shift();
    };
    try {
      s.webRequest.onCompleted((d) => {
        pushNet(d.webContentsId, {
          method: d.method || "GET",
          url: String(d.url || "").slice(0, 300),
          statusCode: d.statusCode || 0,
          resourceType: d.resourceType,
          failed: (d.statusCode || 0) >= 400,
          at: Date.now(),
        });
      });
      s.webRequest.onErrorOccurred((d) => {
        if (d.error === "net::ERR_ABORTED") return;
        pushNet(d.webContentsId, {
          method: d.method || "GET",
          url: String(d.url || "").slice(0, 300),
          statusCode: 0,
          resourceType: d.resourceType,
          error: d.error,
          failed: true,
          at: Date.now(),
        });
      });
    } catch { /* ignore */ }
  }

  private navFlags(wc: Electron.WebContents) {
    const nav = (wc as any).navigationHistory;
    const canGoBack = nav?.canGoBack ? !!nav.canGoBack() : wc.canGoBack();
    const canGoForward = nav?.canGoForward ? !!nav.canGoForward() : wc.canGoForward();
    return { canGoBack, canGoForward };
  }

  private tabInfoOf(slot: BotSlot, tab: TabEntry): BrowserTabInfo {
    const wc = tab.view.webContents;
    return {
      id: tab.id,
      url: wc.isDestroyed() ? "" : wc.getURL(),
      title: wc.isDestroyed() ? "" : wc.getTitle(),
      loading: wc.isDestroyed() ? false : wc.isLoading(),
      active: tab.id === slot.activeTabId,
    };
  }

  private allTabsInfo(slot: BotSlot): BrowserTabInfo[] {
    return [...slot.tabs.values()].map((t) => this.tabInfoOf(slot, t));
  }

  private pushSlotState(slot: BotSlot, extra?: { phase?: string; error?: string }): void {
    const active = slot.tabs.get(slot.activeTabId);
    if (!active || active.view.webContents.isDestroyed()) return;
    const wc = active.view.webContents;
    const flags = this.navFlags(wc);
    this.deps.onState?.(slot.botId, {
      url: wc.getURL(),
      title: wc.getTitle(),
      loading: wc.isLoading(),
      phase: extra?.phase ?? (wc.isLoading() ? "loading" : "ready"),
      error: extra?.error,
      activeTabId: slot.activeTabId,
      tabs: this.allTabsInfo(slot),
      ...flags,
    });
  }

  private createTab(slot: BotSlot): TabEntry {
    // 超过单 Bot 最大标签数时自动关闭最早的非活跃标签
    if (slot.tabs.size >= MAX_TABS_PER_BOT) {
      const victim = [...slot.tabs.values()].find((t) => t.id !== slot.activeTabId);
      if (victim) this.destroyTab(slot, victim.id);
    }
    const id = `t${++slot.nextTabSeq}`;
    const view = new WebContentsView({
      webPreferences: {
        session: this.ses(slot.botId),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const wc = view.webContents;
    const tab: TabEntry = {
      id,
      view,
      attached: false,
      consoleLogs: [],
      networkLogs: [],
      refFrames: new Map(),
    };
    slot.tabs.set(id, tab);
    this.wcToTab.set(wc.id, { botId: slot.botId, tabId: id });

    // target="_blank" 自动在新标签页打开并切换
    wc.setWindowOpenHandler(({ url }) => {
      if (url && /^https?:/i.test(url)) {
        void this.newTab(slot.botId, url);
      }
      return { action: "deny" };
    });

    // 捕获控制台消息（兼容 Electron 35+ 对象参数与旧版位置参数）
    wc.on("console-message", (...args: any[]) => {
      let levelNum = 1;
      let message = "";
      let line = 0;
      let source = "";
      if (args.length === 1 && args[0] && typeof args[0] === "object" && "message" in args[0]) {
        const ev = args[0];
        const lv = String(ev.level || "info").toLowerCase();
        levelNum = lv === "error" ? 3 : lv === "warning" || lv === "warn" ? 2 : lv === "debug" || lv === "verbose" ? 0 : 1;
        message = String(ev.message || "");
        line = Number(ev.lineNumber) || 0;
        source = String(ev.sourceId || "");
      } else {
        levelNum = Number(args[1] ?? 1);
        message = String(args[2] ?? "");
        line = Number(args[3] ?? 0);
        source = String(args[4] ?? "");
      }
      const level: BrowserConsoleEntry["level"] =
        levelNum >= 3 ? "error" : levelNum === 2 ? "warn" : levelNum <= 0 ? "debug" : "info";
      tab.consoleLogs.push({
        level,
        message: message.slice(0, 600),
        source: source ? source.slice(0, 200) : undefined,
        line: line || undefined,
        at: Date.now(),
      });
      if (tab.consoleLogs.length > MAX_CONSOLE_LOGS) tab.consoleLogs.shift();
    });

    wc.on("dom-ready", () => {
      void wc.executeJavaScript(UNCAUGHT_HOOK_SCRIPT, true).catch(() => {});
    });

    const onChange = () => {
      if (slot.activeTabId === id) {
        this.pushSlotState(slot);
      } else {
        // 后台标签标题/加载态更新时刷新 tabs 列表
        this.pushSlotState(slot);
      }
    };
    wc.on("did-start-loading", onChange);
    wc.on("did-stop-loading", onChange);
    wc.on("page-title-updated", onChange);
    wc.on("did-navigate", onChange);
    wc.on("did-navigate-in-page", onChange);
    wc.on("did-fail-load", (_e, code, desc, _url, isMain) => {
      if (!isMain || code === -3 /* ERR_ABORTED */) return;
      if (slot.activeTabId === id) {
        this.pushSlotState(slot, { phase: "error", error: desc || "加载失败" });
      }
    });
    return tab;
  }

  private destroyTab(slot: BotSlot, tabId: string): void {
    const tab = slot.tabs.get(tabId);
    if (!tab) return;
    const win = this.deps.getMainWindow();
    if (tab.attached && win && !win.isDestroyed()) {
      try { win.contentView.removeChildView(tab.view); } catch { /* */ }
    }
    try { this.wcToTab.delete(tab.view.webContents.id); } catch { /* */ }
    try { (tab.view.webContents as any).destroy?.(); } catch { /* */ }
    slot.tabs.delete(tabId);
  }

  private ensureSlot(botId: string): { slot: BotSlot; tab: TabEntry } {
    let slot = this.slots.get(botId);
    if (!slot) {
      slot = { botId, tabs: new Map(), activeTabId: "", nextTabSeq: 0 };
      this.slots.set(botId, slot);
    }
    let tab = slot.tabs.get(slot.activeTabId);
    if (!tab) {
      tab = this.createTab(slot);
      slot.activeTabId = tab.id;
    }
    return { slot, tab };
  }

  private getActive(botId: string): { slot: BotSlot; tab: TabEntry } | null {
    const slot = this.slots.get(botId);
    if (!slot) return null;
    const tab = slot.tabs.get(slot.activeTabId);
    if (!tab) return null;
    return { slot, tab };
  }

  private detachAllExcept(keepView: WebContentsView | null): void {
    const win = this.deps.getMainWindow();
    if (!win || win.isDestroyed()) return;
    for (const slot of this.slots.values()) {
      for (const tab of slot.tabs.values()) {
        if (tab.view === keepView) continue;
        if (tab.attached) {
          try { win.contentView.removeChildView(tab.view); } catch { /* */ }
          tab.attached = false;
        }
      }
    }
  }

  private attach(slot: BotSlot, tab: TabEntry): void {
    const win = this.deps.getMainWindow();
    if (!win || win.isDestroyed()) return;
    this.detachAllExcept(tab.view);
    if (!tab.attached) {
      win.contentView.addChildView(tab.view);
      tab.attached = true;
    }
    this.visibleBotId = slot.botId;
    this.applyBounds(tab);
  }

  private applyBounds(tab: TabEntry): void {
    if (!this.bounds || this.bounds.width < 40 || this.bounds.height < 40) {
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      return;
    }
    tab.view.setBounds({ ...this.bounds });
  }

  setBounds(_botId: string, bounds: BrowserBounds): void {
    this.bounds = bounds;
    if (this.visibleBotId) {
      const act = this.getActive(this.visibleBotId);
      if (act?.tab.attached) this.applyBounds(act.tab);
    }
  }

  show(botId: string, on: boolean): void {
    const act = this.getActive(botId);
    const win = this.deps.getMainWindow();
    if (!act || !win || win.isDestroyed()) return;
    if (on) {
      this.attach(act.slot, act.tab);
    } else {
      for (const tab of act.slot.tabs.values()) {
        if (tab.attached) {
          try { win.contentView.removeChildView(tab.view); } catch { /* */ }
          tab.attached = false;
        }
      }
      if (this.visibleBotId === botId) this.visibleBotId = null;
    }
  }

  focus(botId: string): void {
    const act = this.getActive(botId);
    if (!act) return;
    this.attach(act.slot, act.tab);
    try { act.tab.view.webContents.focus(); } catch { /* */ }
  }

  async open(botId: string, url?: string): Promise<{ ok: true; url: string; title: string } | { ok: false; error: string }> {
    try {
      const { slot, tab } = this.ensureSlot(botId);
      this.attach(slot, tab);
      const target = normalizeUrl(url ?? "");
      if (target) {
        await tab.view.webContents.loadURL(target);
      } else if (!tab.view.webContents.getURL() || tab.view.webContents.getURL() === "about:blank") {
        await tab.view.webContents.loadURL("about:blank");
      }
      this.pushSlotState(slot);
      return { ok: true, url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async goto(botId: string, url: string): Promise<{ ok: true; url: string; title: string } | { ok: false; error: string }> {
    const target = normalizeUrl(url);
    if (!target) return { ok: false, error: "无效网址" };
    try {
      const { slot, tab } = this.ensureSlot(botId);
      this.attach(slot, tab);
      await tab.view.webContents.loadURL(target);
      this.pushSlotState(slot);
      return { ok: true, url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async listTabs(botId: string): Promise<{ ok: true; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    const slot = this.slots.get(botId);
    if (!slot) return { ok: false, error: "浏览器还没开" };
    return { ok: true, tabs: this.allTabsInfo(slot) };
  }

  async newTab(botId: string, url?: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    try {
      let slot = this.slots.get(botId);
      if (!slot) {
        slot = { botId, tabs: new Map(), activeTabId: "", nextTabSeq: 0 };
        this.slots.set(botId, slot);
      }
      const tab = this.createTab(slot);
      slot.activeTabId = tab.id;
      this.attach(slot, tab);
      const target = normalizeUrl(url ?? "");
      await tab.view.webContents.loadURL(target || "about:blank");
      this.pushSlotState(slot);
      return { ok: true, tab: this.tabInfoOf(slot, tab), tabs: this.allTabsInfo(slot) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async switchTab(botId: string, tabId: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    const slot = this.slots.get(botId);
    if (!slot) return { ok: false, error: "浏览器还没开" };
    const tab = slot.tabs.get(tabId);
    if (!tab) return { ok: false, error: `找不到标签页「${tabId}」` };
    slot.activeTabId = tab.id;
    this.attach(slot, tab);
    this.pushSlotState(slot);
    return { ok: true, tab: this.tabInfoOf(slot, tab), tabs: this.allTabsInfo(slot) };
  }

  async closeTab(botId: string, tabId?: string): Promise<{ ok: true; closedId: string; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    const slot = this.slots.get(botId);
    if (!slot) return { ok: false, error: "浏览器还没开" };
    const targetId = tabId || slot.activeTabId;
    if (!slot.tabs.has(targetId)) return { ok: false, error: `找不到标签页「${targetId}」` };
    this.destroyTab(slot, targetId);
    const remaining = [...slot.tabs.values()];
    if (remaining.length > 0) {
      if (slot.activeTabId === targetId || !slot.tabs.has(slot.activeTabId)) {
        const next = remaining[remaining.length - 1]!;
        slot.activeTabId = next.id;
        this.attach(slot, next);
      }
      this.pushSlotState(slot);
      return { ok: true, closedId: targetId, tabs: this.allTabsInfo(slot) };
    }
    this.slots.delete(botId);
    if (this.visibleBotId === botId) this.visibleBotId = null;
    return { ok: true, closedId: targetId, tabs: [] };
  }

  private async evalOnFrame<T>(frame: WebFrameMain, script: string): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    try {
      const value = await frame.executeJavaScript(script, true) as T;
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async evalJson<T>(botId: string, script: string): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    try {
      const value = await act.tab.view.webContents.executeJavaScript(script, true) as T;
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** 根据 ref 定位是主 frame 还是跨域子 frame */
  private resolveFrameForTarget(tab: TabEntry, target: { ref?: string; selector?: string }): {
    frame: WebFrameMain;
    localRef: string;
    selector: string;
    crossOrigin: boolean;
  } {
    const wc = tab.view.webContents;
    const main = wc.mainFrame;
    if (target.ref && tab.refFrames.has(target.ref)) {
      const rec = tab.refFrames.get(target.ref)!;
      if (rec.crossOrigin) {
        const hit = (main.framesInSubtree || []).find((f) => f.routingId === rec.routingId);
        if (hit) {
          return { frame: hit, localRef: rec.localRef, selector: rec.selector, crossOrigin: true };
        }
      }
      return { frame: main, localRef: rec.localRef, selector: rec.selector || target.selector || "", crossOrigin: false };
    }
    return { frame: main, localRef: target.ref ?? "", selector: target.selector ?? "", crossOrigin: false };
  }

  private sendNativeClick(wc: Electron.WebContents, x: number, y: number, doubleClick = false): void {
    const clicks = doubleClick ? 2 : 1;
    wc.sendInputEvent({ type: "mouseMove", x, y } as any);
    for (let i = 1; i <= clicks; i++) {
      wc.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: i } as any);
      wc.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: i } as any);
    }
  }

  async snapshot(botId: string): Promise<{ ok: true; snapshot: BrowserSnapshot } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const wc = act.tab.view.webContents;
    const main = wc.mainFrame;
    type RawSnap = {
      url: string;
      title: string;
      scroll?: { y: number; max: number; pct: number };
      elements: BrowserSnapshotElement[];
    };
    const r = await this.evalOnFrame<RawSnap>(main, BROWSER_SNAPSHOT_SCRIPT);
    if (!r.ok) return r;

    const mergedElements: BrowserSnapshotElement[] = [];
    const refFrames = new Map<string, RefFrameEntry>();

    // 1) 主文档（含 Shadow DOM 与同源 iframe）
    r.value.elements.forEach((el, i) => {
      const globalRef = `e${mergedElements.length + 1}`;
      mergedElements.push(el);
      refFrames.set(globalRef, {
        routingId: main.routingId,
        localRef: `e${i + 1}`,
        selector: el.selector,
        crossOrigin: false,
      });
    });

    // 2) 跨域子 frame（Electron webFrameMain 分帧穿透，跳过同源防重复）
    const subFrames = (main.framesInSubtree || []).filter(
      (f) => f !== main && f.url && /^https?:/i.test(f.url) && f.origin !== main.origin,
    );
    for (const sf of subFrames.slice(0, 6)) {
      if (mergedElements.length >= 180) break;
      const sr = await this.evalOnFrame<RawSnap>(sf, BROWSER_SNAPSHOT_SCRIPT);
      if (!sr.ok || !sr.value?.elements?.length) continue;
      let hostLabel = "cross-iframe";
      try { hostLabel = `xframe:${new URL(sf.url).hostname.slice(0, 22)}`; } catch { /* */ }
      for (let i = 0; i < sr.value.elements.length && mergedElements.length < 180; i++) {
        const el = sr.value.elements[i]!;
        const globalRef = `e${mergedElements.length + 1}`;
        mergedElements.push({ ...el, frame: el.frame ? `${hostLabel}>${el.frame}` : hostLabel });
        refFrames.set(globalRef, {
          routingId: sf.routingId,
          localRef: `e${i + 1}`,
          selector: el.selector,
          crossOrigin: true,
        });
      }
    }

    act.tab.refFrames = refFrames;
    return {
      ok: true,
      snapshot: formatBrowserSnapshot({
        url: r.value.url,
        title: r.value.title,
        scroll: r.value.scroll,
        elements: mergedElements,
      }),
    };
  }

  async click(botId: string, target: BrowserClickTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const wc = act.tab.view.webContents;
    if (typeof target.x === "number" && typeof target.y === "number" && Number.isFinite(target.x) && Number.isFinite(target.y)) {
      try {
        const x = Math.max(0, Math.round(target.x));
        const y = Math.max(0, Math.round(target.y));
        this.sendNativeClick(wc, x, y, !!target.doubleClick);
        return { ok: true, detail: `已${target.doubleClick ? "双击" : "点击"}坐标 (${x}, ${y})` };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
    if (!target.ref && !target.selector) return { ok: false, error: "缺少 ref、selector 或坐标 (x, y)" };
    const resolved = this.resolveFrameForTarget(act.tab, target);
    const script = `(() => {
      ${RESOLVE_EL_HELPER}
      const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector)});
      if (!rec || !rec.el) return { ok: false, error: '找不到元素（页面可能已变化，请重新 browser.snapshot）' };
      try { rec.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
      const pos = viewportCenter(rec);
      const crossOrigin = ${resolved.crossOrigin ? "true" : "false"};
      const inView = !crossOrigin && pos.w > 0 && pos.h > 0 && pos.x >= 0 && pos.y >= 0 && pos.x <= window.innerWidth && pos.y <= window.innerHeight;
      if (!inView) {
        for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
          try { rec.el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: pos.x, clientY: pos.y })); } catch {}
        }
        rec.el.click();
        if (${target.doubleClick ? "true" : "false"}) {
          try { rec.el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })); } catch {}
        }
        return { ok: true, native: false, detail: '已点击 ' + (rec.el.tagName || '').toLowerCase() + (crossOrigin ? '（跨域 iframe）' : '') };
      }
      return { ok: true, native: true, x: pos.x, y: pos.y, detail: '已点击 ' + (rec.el.tagName || '').toLowerCase() };
    })()`;
    const r = await this.evalOnFrame<{ ok: boolean; native?: boolean; x?: number; y?: number; detail?: string; error?: string }>(resolved.frame, script);
    if (!r.ok) return r;
    if (!r.value.ok) return { ok: false, error: r.value.error || "点击失败" };
    if (r.value.native && typeof r.value.x === "number" && typeof r.value.y === "number") {
      try {
        this.sendNativeClick(wc, r.value.x, r.value.y, !!target.doubleClick);
      } catch {
        await this.evalOnFrame(resolved.frame, `(() => { ${RESOLVE_EL_HELPER} const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector)}); rec?.el?.click(); })()`);
      }
    }
    return { ok: true, detail: r.value.detail || "已点击" };
  }

  async hover(botId: string, target: { ref?: string; selector?: string }): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const resolved = this.resolveFrameForTarget(act.tab, target);
    const script = `(() => {
      ${RESOLVE_EL_HELPER}
      const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector)});
      if (!rec || !rec.el) return { ok: false, error: '找不到元素' };
      try { rec.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
      const pos = viewportCenter(rec);
      for (const type of ['pointerover', 'mouseover', 'mouseenter']) {
        try { rec.el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: pos.x, clientY: pos.y })); } catch {}
      }
      return { ok: true, x: pos.x, y: pos.y, detail: '已悬停 ' + (rec.el.tagName || '').toLowerCase() };
    })()`;
    const r = await this.evalOnFrame<{ ok: boolean; x?: number; y?: number; detail?: string; error?: string }>(resolved.frame, script);
    if (!r.ok) return r;
    if (!r.value.ok) return { ok: false, error: r.value.error || "悬停失败" };
    if (!resolved.crossOrigin && typeof r.value.x === "number" && typeof r.value.y === "number" && r.value.x >= 0 && r.value.y >= 0) {
      try { act.tab.view.webContents.sendInputEvent({ type: "mouseMove", x: r.value.x, y: r.value.y } as any); } catch { /* */ }
    }
    return { ok: true, detail: r.value.detail || "已悬停" };
  }

  async select(botId: string, target: BrowserSelectTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const resolved = this.resolveFrameForTarget(act.tab, target);
    const script = `(() => {
      ${RESOLVE_EL_HELPER}
      const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector)});
      if (!rec || !rec.el) return { ok: false, error: '找不到下拉框元素' };
      const el = rec.el;
      if ((el.tagName || '').toLowerCase() !== 'select') return { ok: false, error: '目标元素不是 <select>，请改用 click 打开下拉菜单' };
      const wantVal = ${JSON.stringify(target.value ?? "")};
      const wantLab = ${JSON.stringify(target.label ?? "")};
      const opts = Array.from(el.options || []);
      let hit = null;
      if (wantVal) hit = opts.find((o) => o.value === wantVal);
      if (!hit && wantLab) hit = opts.find((o) => (o.text || '').trim() === wantLab || (o.text || '').includes(wantLab));
      if (!hit && wantVal) hit = opts.find((o) => (o.text || '').includes(wantVal));
      if (!hit) return { ok: false, error: '未找到匹配选项：' + (wantLab || wantVal) };
      el.value = hit.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, detail: '已选择「' + (hit.text || hit.value).trim() + '」' };
    })()`;
    const r = await this.evalOnFrame<{ ok: boolean; detail?: string; error?: string }>(resolved.frame, script);
    if (!r.ok) return r;
    if (!r.value.ok) return { ok: false, error: r.value.error || "选择失败" };
    return { ok: true, detail: r.value.detail || "已选择" };
  }

  async type(botId: string, target: { ref?: string; selector?: string; text: string; submit?: boolean; clear?: boolean }): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    if (!target.ref && !target.selector) return { ok: false, error: "缺少 ref 或 selector" };
    const resolved = this.resolveFrameForTarget(act.tab, target);
    const script = `(() => {
      ${RESOLVE_EL_HELPER}
      const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector)});
      if (!rec || !rec.el) return { ok: false, error: '找不到元素（请重新 browser.snapshot）' };
      const el = rec.el;
      try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
      el.focus();
      const text = ${JSON.stringify(target.text)};
      const tag = (el.tagName || '').toLowerCase();
      const win = el.ownerDocument?.defaultView || window;
      if (tag === 'input' || tag === 'textarea' || el.isContentEditable) {
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          desc?.set?.call(el, text);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          el.textContent = text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
        }
      } else return { ok: false, error: '该元素不能输入' };
      if (${target.submit ? "true" : "false"}) {
        const form = el.closest('form');
        if (form) form.requestSubmit?.() || form.submit();
        else {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        }
      }
      return { ok: true, detail: ${target.submit ? "'已输入并提交'" : "'已输入'"} };
    })()`;
    const r = await this.evalOnFrame<{ ok: boolean; detail?: string; error?: string }>(resolved.frame, script);
    if (!r.ok) return r;
    if (!r.value.ok) return { ok: false, error: r.value.error || "输入失败" };
    return { ok: true, detail: r.value.detail || "已输入" };
  }

  /** 通过 CDP DOM.setFileInputFiles 向页面 <input type="file"> 注入真实本地文件 */
  async upload(botId: string, target: BrowserUploadTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const absFiles = target.files.map(expandHomePath);
    const missing = absFiles.filter((p) => !existsSync(p));
    if (missing.length) return { ok: false, error: `本地文件不存在：${missing[0]}` };

    const wc = act.tab.view.webContents;
    const dbg = wc.debugger;
    const wasAttached = dbg.isAttached();
    const resolved = this.resolveFrameForTarget(act.tab, target);
    try {
      if (!wasAttached) dbg.attach("1.3");
      const expr = `(() => {
        ${RESOLVE_EL_HELPER}
        const rec = resolveTarget(${JSON.stringify(resolved.localRef)}, ${JSON.stringify(resolved.selector || 'input[type="file"]')});
        if (rec?.el && rec.el.tagName === 'INPUT' && String(rec.el.type || '').toLowerCase() === 'file') return rec.el;
        const fallback = deepQuery(document, 'input[type="file"]');
        return fallback?.el || null;
      })()`;
      const evalRes = await dbg.sendCommand("Runtime.evaluate", { expression: expr, returnByValue: false });
      const objectId = evalRes?.result?.objectId;
      if (!objectId) return { ok: false, error: "找不到可上传的文件输入框（input[type=\"file\"]）" };
      await dbg.sendCommand("DOM.setFileInputFiles", { objectId, files: absFiles });
      await dbg.sendCommand("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: `function() { this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); }`,
      });
      return { ok: true, detail: `已上传 ${absFiles.length} 个文件：${absFiles.map((f) => basename(f)).join("、")}` };
    } catch (e) {
      return { ok: false, error: `文件上传失败：${e instanceof Error ? e.message : String(e)}` };
    } finally {
      if (!wasAttached && dbg.isAttached()) {
        try { dbg.detach(); } catch { /* */ }
      }
    }
  }

  async downloads(botId: string): Promise<{ ok: true; items: BrowserDownloadEntry[] } | { ok: false; error: string }> {
    return { ok: true, items: [...(this.downloadsByBot.get(botId) ?? [])] };
  }

  async consoleLogs(
    botId: string,
    opts?: { level?: "all" | "error" | "warn"; limit?: number; clear?: boolean },
  ): Promise<{ ok: true; items: BrowserConsoleEntry[] } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const lv = opts?.level || "all";
    const limit = Math.min(Math.max(Number(opts?.limit) || 40, 1), MAX_CONSOLE_LOGS);
    const filtered = act.tab.consoleLogs.filter((c) => {
      if (lv === "error") return c.level === "error";
      if (lv === "warn") return c.level === "error" || c.level === "warn";
      return true;
    });
    const items = filtered.slice(-limit);
    if (opts?.clear) act.tab.consoleLogs = [];
    return { ok: true, items };
  }

  async networkLogs(
    botId: string,
    opts?: { failedOnly?: boolean; filter?: string; limit?: number; clear?: boolean },
  ): Promise<{ ok: true; items: BrowserNetworkEntry[] } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const limit = Math.min(Math.max(Number(opts?.limit) || 40, 1), MAX_NETWORK_LOGS);
    const kw = String(opts?.filter || "").trim().toLowerCase();
    const filtered = act.tab.networkLogs.filter((n) => {
      if (opts?.failedOnly && !n.failed) return false;
      if (kw && !n.url.toLowerCase().includes(kw) && !n.method.toLowerCase().includes(kw)) return false;
      return true;
    });
    const items = filtered.slice(-limit);
    if (opts?.clear) act.tab.networkLogs = [];
    return { ok: true, items };
  }

  async scroll(botId: string, opts: BrowserScrollOptions): Promise<{ ok: true; detail: string; scroll?: { y: number; max: number; pct: number } } | { ok: false; error: string }> {
    const dir = opts.direction || "down";
    const amount = Math.min(Math.max(Number(opts.amount) || 600, 100), 4000);
    const script = `(() => {
      ${RESOLVE_EL_HELPER}
      let target = null;
      if (${JSON.stringify(opts.ref ?? "")} || ${JSON.stringify(opts.selector ?? "")}) {
        const rec = resolveTarget(${JSON.stringify(opts.ref ?? "")}, ${JSON.stringify(opts.selector ?? "")});
        if (!rec || !rec.el) return { ok: false, error: '找不到要滚动的容器' };
        target = rec.el;
      }
      const dir = ${JSON.stringify(dir)};
      const amount = ${amount};
      if (target) {
        if (dir === 'top') target.scrollTop = 0;
        else if (dir === 'bottom') target.scrollTop = target.scrollHeight;
        else target.scrollBy(0, dir === 'up' ? -amount : amount);
        const max = Math.max(0, target.scrollHeight - target.clientHeight);
        const y = Math.round(target.scrollTop);
        const pct = max > 0 ? Math.min(100, Math.round((y / max) * 100)) : 100;
        return { ok: true, scroll: { y, max: Math.round(max), pct }, detail: '容器已滚动至 ' + pct + '%' };
      }
      const docEl = document.documentElement || document.body;
      if (dir === 'top') window.scrollTo(0, 0);
      else if (dir === 'bottom') window.scrollTo(0, docEl ? docEl.scrollHeight : 999999);
      else window.scrollBy(0, dir === 'up' ? -amount : amount);
      const max = Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 800));
      const y = Math.round(window.scrollY || window.pageYOffset || 0);
      const pct = max > 0 ? Math.min(100, Math.round((y / max) * 100)) : 100;
      return { ok: true, scroll: { y, max: Math.round(max), pct }, detail: '页面已滚动至 ' + pct + '%（' + y + '/' + Math.round(max) + 'px）' };
    })()`;
    const r = await this.evalJson<{ ok: boolean; detail?: string; error?: string; scroll?: { y: number; max: number; pct: number } }>(botId, script);
    if (!r.ok) return r;
    if (!r.value.ok) return { ok: false, error: r.value.error || "滚动失败" };
    return { ok: true, detail: r.value.detail || "已滚动", scroll: r.value.scroll };
  }

  async wait(botId: string, opts: BrowserWaitOptions): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 8000, 300), 15_000);
    if (opts.ms && !opts.selector && !opts.text) {
      const ms = Math.min(Math.max(Number(opts.ms), 50), 15_000);
      await new Promise((r) => setTimeout(r, ms));
      return { ok: true, detail: `已等待 ${ms}ms` };
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (opts.selector) {
        const chk = await this.evalJson<boolean>(botId, `(() => { ${RESOLVE_EL_HELPER} return !!deepQuery(document, ${JSON.stringify(opts.selector)}); })()`);
        if (chk.ok && chk.value) return { ok: true, detail: `元素已出现：${opts.selector}` };
      } else if (opts.text) {
        const chk = await this.evalJson<boolean>(botId, `(() => (document.body?.innerText || '').includes(${JSON.stringify(opts.text)}))()`);
        if (chk.ok && chk.value) return { ok: true, detail: `页面已出现文本「${opts.text}」` };
      } else {
        if (!act.tab.view.webContents.isLoading()) return { ok: true, detail: "页面加载已完成" };
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return { ok: false, error: `等待超时（${timeoutMs}ms）：${opts.selector || opts.text || "页面仍在加载"}` };
  }

  async eval(botId: string, script: string): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
    const wrapped = `(async () => {
      const __res = await (async () => { ${script.includes("return ") ? script : `return (${script});`} })();
      if (__res === undefined) return "undefined";
      if (typeof __res === "string") return __res;
      try { return JSON.stringify(__res, null, 2); } catch { return String(__res); }
    })()`;
    const r = await this.evalJson<string>(botId, wrapped);
    if (!r.ok) return r;
    const text = String(r.value ?? "");
    return { ok: true, result: text.length > 12_000 ? `${text.slice(0, 12_000)}\n…（已截断，共 ${text.length} 字）` : text };
  }

  async keys(botId: string, keys: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const chords = parseKeyChord(keys);
    if (!chords.length) return { ok: false, error: "无效按键参数" };
    try {
      const wc = act.tab.view.webContents;
      for (const c of chords) {
        wc.sendInputEvent({ type: "keyDown", keyCode: c.keyCode, modifiers: c.modifiers } as any);
        if (c.char) wc.sendInputEvent({ type: "char", keyCode: c.char, modifiers: c.modifiers } as any);
        wc.sendInputEvent({ type: "keyUp", keyCode: c.keyCode, modifiers: c.modifiers } as any);
      }
      return { ok: true, detail: `已送按键 ${keys}` };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async read(botId: string): Promise<{ ok: true; result: BrowserReadResult } | { ok: false; error: string }> {
    const r = await this.evalJson<BrowserReadResult>(botId, BROWSER_READ_SCRIPT);
    if (!r.ok) return r;
    return { ok: true, result: r.value };
  }

  async screenshot(botId: string): Promise<{ ok: true; dataUrl: string; url: string; title: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    try {
      let img = await act.tab.view.webContents.capturePage();
      const size = img.getSize();
      if (size.width > 1280) {
        img = img.resize({ width: 1280 });
      }
      const buf = img.toJPEG(82);
      return {
        ok: true,
        dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
        url: act.tab.view.webContents.getURL(),
        title: act.tab.view.webContents.getTitle(),
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async back(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const wc = act.tab.view.webContents;
    if (!this.navFlags(wc).canGoBack) return { ok: false, error: "没有上一页" };
    wc.goBack();
    return { ok: true, url: wc.getURL() };
  }

  async forward(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    const wc = act.tab.view.webContents;
    if (!this.navFlags(wc).canGoForward) return { ok: false, error: "没有下一页" };
    wc.goForward();
    return { ok: true, url: wc.getURL() };
  }

  async reload(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
    const act = this.getActive(botId);
    if (!act) return { ok: false, error: "浏览器还没开" };
    act.tab.view.webContents.reload();
    return { ok: true, url: act.tab.view.webContents.getURL() };
  }

  async clearSession(botId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const ses = this.ses(botId);
      await ses.clearStorageData();
      await ses.clearCache();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async stop(botId: string): Promise<void> {
    const slot = this.slots.get(botId);
    if (!slot) return;
    for (const id of [...slot.tabs.keys()]) this.destroyTab(slot, id);
    this.slots.delete(botId);
    if (this.visibleBotId === botId) this.visibleBotId = null;
  }

  stopAll(): void {
    for (const id of [...this.slots.keys()]) void this.stop(id);
  }
}
