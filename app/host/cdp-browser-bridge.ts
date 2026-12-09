/**
 * 本机日常 Chrome / Edge / Brave / Arc 远程调试（CDP）直连桥接器
 * - 支持直接附着到已开启 --remote-debugging-port 的本机浏览器（默认 127.0.0.1:9222）
 * - 支持一键拉起带持久化独立 Profile 的真 Chrome / Edge（保留全部登录态、Passkey 与浏览器扩展，兼容 Chrome 136+ 安全策略）
 * - 开启桥接后，所有 browser.* 原生工具无缝路由至真实外部浏览器执行
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import {
  BROWSER_READ_SCRIPT,
  BROWSER_SNAPSHOT_SCRIPT,
  BROWSER_SOM_CLEANUP_SCRIPT,
  BROWSER_SOM_OVERLAY_SCRIPT,
  formatBrowserSnapshot,
  parseKeyChord,
  type BrowserClickTarget,
  type BrowserDragTarget,
  type BrowserPdfOptions,
  type BrowserReadResult,
  type BrowserScreenshotOptions,
  type BrowserScrollOptions,
  type BrowserSelectTarget,
  type BrowserSnapshot,
  type BrowserSnapshotElement,
  type BrowserTabInfo,
  type BrowserUploadTarget,
  type BrowserWaitOptions,
} from "../../core/browser-presence";

export type LocalChromiumId = "chrome" | "edge" | "brave" | "arc";

export interface InstalledChromiumBrowser {
  id: LocalChromiumId;
  label: string;
  executablePath: string;
}

export interface CdpBridgeStatus {
  enabled: boolean;
  connected: boolean;
  port: number;
  browserName?: string;
  userAgent?: string;
  profileDir: string;
  activeTargetId?: string;
  tabCount: number;
  installedBrowsers: InstalledChromiumBrowser[];
  error?: string;
}

interface CdpTargetJson {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

const MAC_BROWSERS: Array<{ id: LocalChromiumId; label: string; path: string }> = [
  { id: "chrome", label: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
  { id: "edge", label: "Microsoft Edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
  { id: "brave", label: "Brave Browser", path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
  { id: "arc", label: "Arc", path: "/Applications/Arc.app/Contents/MacOS/Arc" },
];

export const CDP_RESOLVE_EL_HELPER = `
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

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 1500): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

class CdpSessionClient {
  private ws!: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  static async connect(wsUrl: string, timeoutMs = 4000): Promise<CdpSessionClient> {
    const client = new CdpSessionClient();
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      client.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error("CDP WebSocket 连接超时"));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP WebSocket 连接失败"));
      });
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
          if (typeof msg.id === "number") {
            const p = client.pending.get(msg.id);
            if (!p) return;
            client.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else p.resolve(msg.result);
          }
        } catch { /* ignore */ }
      });
      ws.addEventListener("close", () => {
        for (const p of client.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error("CDP WebSocket 已断开"));
        }
        client.pending.clear();
      });
    });
    return client;
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} 超时`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

export class CdpBrowserBridge {
  private enabled = false;
  private port = 9222;
  private activeTargetId: string | null = null;
  private readonly profileDir: string;
  private readonly downloadsBaseDir: string;

  constructor(opts: { home: string; downloadsDir?: string }) {
    this.profileDir = join(opts.home, "cdp-chrome-profile");
    this.downloadsBaseDir = opts.downloadsDir || join(homedir(), "Downloads", "harness-bot");
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  detectInstalledBrowsers(): InstalledChromiumBrowser[] {
    return MAC_BROWSERS.filter((b) => existsSync(b.path)).map((b) => ({
      id: b.id,
      label: b.label,
      executablePath: b.path,
    }));
  }

  private baseHttp(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  private async listPageTargets(): Promise<CdpTargetJson[]> {
    const list = await fetchJsonWithTimeout<CdpTargetJson[]>(`${this.baseHttp()}/json/list`);
    return (Array.isArray(list) ? list : []).filter(
      (t) => t.type === "page" && !t.url.startsWith("devtools://") && !t.url.startsWith("chrome-extension://"),
    );
  }

  async status(): Promise<CdpBridgeStatus> {
    const installedBrowsers = this.detectInstalledBrowsers();
    try {
      const ver = await fetchJsonWithTimeout<{ Browser?: string; "User-Agent"?: string }>(`${this.baseHttp()}/json/version`, undefined, 1000);
      const pages = await this.listPageTargets().catch(() => []);
      if (pages.length > 0 && (!this.activeTargetId || !pages.some((p) => p.id === this.activeTargetId))) {
        this.activeTargetId = pages[0]!.id;
      }
      return {
        enabled: this.enabled,
        connected: Boolean(this.enabled),
        port: this.port,
        browserName: ver.Browser || "Chromium",
        userAgent: ver["User-Agent"],
        profileDir: this.profileDir,
        activeTargetId: this.activeTargetId || undefined,
        tabCount: pages.length,
        installedBrowsers,
      };
    } catch (e) {
      return {
        enabled: this.enabled,
        connected: false,
        port: this.port,
        profileDir: this.profileDir,
        tabCount: 0,
        installedBrowsers,
        error: this.enabled ? `端口 ${this.port} 未响应（${e instanceof Error ? e.message : String(e)}）` : undefined,
      };
    }
  }

  async connect(opts?: {
    port?: number;
    launch?: boolean;
    browser?: LocalChromiumId;
    url?: string;
  }): Promise<CdpBridgeStatus> {
    const nextPort = Math.min(Math.max(Number(opts?.port) || 9222, 1024), 65535);
    this.port = nextPort;

    const tryProbe = async () => {
      try {
        await fetchJsonWithTimeout(`${this.baseHttp()}/json/version`, undefined, 900);
        return true;
      } catch {
        return false;
      }
    };

    let alive = await tryProbe();
    if (!alive && opts?.launch) {
      const installed = this.detectInstalledBrowsers();
      const picked =
        (opts.browser ? installed.find((b) => b.id === opts.browser) : undefined) ?? installed[0];
      if (!picked) {
        this.enabled = false;
        return {
          ...(await this.status()),
          error: "未在 /Applications 找到 Chrome / Edge / Brave / Arc，请手动安装或指定端口连接",
        };
      }
      mkdirSync(this.profileDir, { recursive: true });
      const launchUrl = opts.url && /^https?:\/\//i.test(opts.url) ? opts.url : "https://www.google.com";
      const child = spawn(
        picked.executablePath,
        [
          `--remote-debugging-port=${this.port}`,
          `--user-data-dir=${this.profileDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          launchUrl,
        ],
        { detached: true, stdio: "ignore" },
      );
      child.unref();

      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 300));
        if (await tryProbe()) {
          alive = true;
          break;
        }
      }
    }

    if (!alive) {
      this.enabled = false;
      return {
        ...(await this.status()),
        error: `未检测到 127.0.0.1:${this.port} 调试端口。可点击「一键拉起持久化 Chrome」或在日常 Chrome 打开 chrome://inspect/#remote-debugging`,
      };
    }

    this.enabled = true;
    const pages = await this.listPageTargets().catch(() => []);
    if (pages.length === 0) {
      await this.newTab(opts?.url || "https://www.google.com").catch(() => {});
    } else if (!this.activeTargetId || !pages.some((p) => p.id === this.activeTargetId)) {
      this.activeTargetId = pages[0]!.id;
    }
    return this.status();
  }

  disconnect(): void {
    this.enabled = false;
  }

  private async getActiveTarget(): Promise<CdpTargetJson> {
    let pages = await this.listPageTargets();
    if (!pages.length) {
      const created = await fetchJsonWithTimeout<CdpTargetJson>(
        `${this.baseHttp()}/json/new?${encodeURIComponent("about:blank")}`,
        { method: "PUT" },
      ).catch(() =>
        fetchJsonWithTimeout<CdpTargetJson>(`${this.baseHttp()}/json/new?${encodeURIComponent("about:blank")}`),
      );
      pages = [created];
    }
    const hit = (this.activeTargetId ? pages.find((p) => p.id === this.activeTargetId) : undefined) ?? pages[0]!;
    this.activeTargetId = hit.id;
    if (!hit.webSocketDebuggerUrl) throw new Error("目标标签页缺少 webSocketDebuggerUrl");
    return hit;
  }

  private async withSession<T>(fn: (cdp: CdpSessionClient, target: CdpTargetJson) => Promise<T>): Promise<T> {
    const target = await this.getActiveTarget();
    const cdp = await CdpSessionClient.connect(target.webSocketDebuggerUrl!);
    try {
      return await fn(cdp, target);
    } finally {
      cdp.close();
    }
  }

  async evalValue<T = any>(expression: string): Promise<{ ok: true; value: T; url: string; title: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp, target) => {
        const res = await cdp.send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res?.exceptionDetails) {
          return { ok: false as const, error: res.exceptionDetails.text || "脚本执行异常" };
        }
        return {
          ok: true as const,
          value: res?.result?.value as T,
          url: target.url,
          title: target.title,
        };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async openOrGoto(url?: string): Promise<{ ok: true; url: string; title: string } | { ok: false; error: string }> {
    try {
      const targetUrl = url?.trim();
      if (targetUrl && /^(?:file|javascript|vbscript):/i.test(targetUrl)) {
        return { ok: false, error: "禁止访问 file:// 或脚本伪协议" };
      }
      return await this.withSession(async (cdp, target) => {
        if (targetUrl) {
          const normalized = /^https?:\/\//i.test(targetUrl) || /^about:/i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
          await cdp.send("Page.enable");
          await cdp.send("Page.navigate", { url: normalized });
          await new Promise((r) => setTimeout(r, 450));
        }
        const meta = await cdp.send("Runtime.evaluate", {
          expression: "({ url: location.href, title: document.title || '' })",
          returnByValue: true,
        });
        const val = meta?.result?.value || {};
        return { ok: true as const, url: String(val.url || targetUrl || target.url), title: String(val.title || target.title || "") };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async listTabs(): Promise<{ ok: true; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    try {
      const pages = await this.listPageTargets();
      if (pages.length > 0 && (!this.activeTargetId || !pages.some((p) => p.id === this.activeTargetId))) {
        this.activeTargetId = pages[0]!.id;
      }
      return {
        ok: true,
        tabs: pages.map((p) => ({
          id: p.id,
          url: p.url,
          title: p.title,
          loading: false,
          active: p.id === this.activeTargetId,
        })),
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async newTab(url?: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    try {
      const u = url?.trim() ? (/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`) : "about:blank";
      const created = await fetchJsonWithTimeout<CdpTargetJson>(
        `${this.baseHttp()}/json/new?${encodeURIComponent(u)}`,
        { method: "PUT" },
      ).catch(() => fetchJsonWithTimeout<CdpTargetJson>(`${this.baseHttp()}/json/new?${encodeURIComponent(u)}`));
      this.activeTargetId = created.id;
      const all = await this.listTabs();
      const tabs = all.ok ? all.tabs : [{ id: created.id, url: created.url, title: created.title, loading: false, active: true }];
      const tab = tabs.find((t) => t.id === created.id) ?? tabs[0]!;
      return { ok: true, tab, tabs };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async switchTab(tabId: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    try {
      await fetch(`${this.baseHttp()}/json/activate/${encodeURIComponent(tabId)}`).catch(() => {});
      this.activeTargetId = tabId;
      const all = await this.listTabs();
      if (!all.ok) return all;
      const tab = all.tabs.find((t) => t.id === tabId);
      if (!tab) return { ok: false, error: `找不到 Chrome 标签页 ${tabId}` };
      return { ok: true, tab, tabs: all.tabs };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async closeTab(tabId?: string): Promise<{ ok: true; closedId: string; tabs: BrowserTabInfo[] } | { ok: false; error: string }> {
    try {
      const targetId = tabId || this.activeTargetId;
      if (!targetId) return { ok: false, error: "没有可关闭的标签页" };
      await fetch(`${this.baseHttp()}/json/close/${encodeURIComponent(targetId)}`).catch(() => {});
      if (this.activeTargetId === targetId) this.activeTargetId = null;
      const all = await this.listTabs();
      return { ok: true, closedId: targetId, tabs: all.ok ? all.tabs : [] };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async snapshot(): Promise<{ ok: true; snapshot: BrowserSnapshot } | { ok: false; error: string }> {
    const r = await this.evalValue<{
      url: string;
      title: string;
      scroll?: { y: number; max: number; pct: number };
      elements: BrowserSnapshotElement[];
    }>(BROWSER_SNAPSHOT_SCRIPT);
    if (!r.ok || !r.value) return { ok: false, error: r.ok ? "快照为空" : r.error };
    return {
      ok: true,
      snapshot: formatBrowserSnapshot({
        url: r.value.url,
        title: r.value.title,
        scroll: r.value.scroll,
        elements: r.value.elements || [],
      }),
    };
  }

  async read(): Promise<{ ok: true; result: BrowserReadResult } | { ok: false; error: string }> {
    const r = await this.evalValue<BrowserReadResult>(BROWSER_READ_SCRIPT);
    if (!r.ok || !r.value) return { ok: false, error: r.ok ? "读取页面为空" : r.error };
    return { ok: true, result: r.value };
  }

  async click(target: BrowserClickTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp) => {
        const btn = target.button || "left";
        const clickCount = target.doubleClick ? 2 : 1;
        let x = target.x;
        let y = target.y;
        let detail = "";
        if (typeof x !== "number" || typeof y !== "number") {
          const res = await cdp.send("Runtime.evaluate", {
            expression: `(() => {
              ${CDP_RESOLVE_EL_HELPER}
              const rec = resolveTarget(${JSON.stringify(target.ref || "")}, ${JSON.stringify(target.selector || "")});
              if (!rec || !rec.el) return { ok: false, error: '找不到元素（请先 browser.snapshot）' };
              try { rec.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
              const pos = viewportCenter(rec);
              return { ok: true, x: pos.x, y: pos.y, tag: (rec.el.tagName || '').toLowerCase() };
            })()`,
            returnByValue: true,
          });
          const v = res?.result?.value;
          if (!v?.ok) return { ok: false as const, error: v?.error || "点击目标不存在" };
          x = v.x;
          y = v.y;
          detail = `已${btn === "right" ? "右键" : target.doubleClick ? "双击" : "点击"} ${v.tag}`;
        } else {
          detail = `已${btn === "right" ? "右键" : target.doubleClick ? "双击" : "点击"}坐标 (${Math.round(x)}, ${Math.round(y)})`;
        }
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        for (let i = 1; i <= clickCount; i++) {
          await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: btn, clickCount: i });
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: btn, clickCount: i });
        }
        return { ok: true as const, detail };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async drag(target: BrowserDragTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp) => {
        const resolveCoord = async (ref?: string, sel?: string, x?: number, y?: number) => {
          if (typeof x === "number" && typeof y === "number") return { ok: true as const, x, y };
          const res = await cdp.send("Runtime.evaluate", {
            expression: `(() => {
              ${CDP_RESOLVE_EL_HELPER}
              const rec = resolveTarget(${JSON.stringify(ref || "")}, ${JSON.stringify(sel || "")});
              if (!rec || !rec.el) return { ok: false, error: '找不到拖拽元素' };
              try { rec.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
              return { ok: true, ...viewportCenter(rec) };
            })()`,
            returnByValue: true,
          });
          const v = res?.result?.value;
          return v?.ok ? { ok: true as const, x: Number(v.x), y: Number(v.y) } : { ok: false as const, error: v?.error || "找不到元素" };
        };
        const p1 = await resolveCoord(target.fromRef, target.fromSelector, target.fromX, target.fromY);
        if (!p1.ok) return p1;
        const p2 = await resolveCoord(target.toRef, target.toSelector, target.toX, target.toY);
        if (!p2.ok) return p2;
        const steps = Math.min(Math.max(Number(target.steps) || 12, 3), 40);
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p1.x, y: p1.y });
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p1.x, y: p1.y, button: "left", clickCount: 1 });
        for (let i = 1; i <= steps; i++) {
          const nx = Math.round(p1.x + ((p2.x - p1.x) * i) / steps);
          const ny = Math.round(p1.y + ((p2.y - p1.y) * i) / steps);
          await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: nx, y: ny, buttons: 1 });
          await new Promise((r) => setTimeout(r, 12));
        }
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p2.x, y: p2.y, button: "left", clickCount: 1 });
        return { ok: true as const, detail: `已从 (${p1.x}, ${p1.y}) 拖拽至 (${p2.x}, ${p2.y})` };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async type(target: { ref?: string; selector?: string; text: string; submit?: boolean; clear?: boolean }): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp) => {
        const clear = target.clear !== false;
        const prep = await cdp.send("Runtime.evaluate", {
          expression: `(() => {
            ${CDP_RESOLVE_EL_HELPER}
            const rec = resolveTarget(${JSON.stringify(target.ref || "")}, ${JSON.stringify(target.selector || "")});
            if (!rec || !rec.el) return { ok: false, error: '找不到输入元素' };
            const el = rec.el;
            try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
            el.focus();
            const tag = (el.tagName || '').toLowerCase();
            if (el.isContentEditable) {
              if (${clear ? "true" : "false"}) {
                try { document.execCommand('selectAll', false); document.execCommand('delete', false); } catch {}
              }
              return { ok: true, useInsertText: true };
            }
            if (tag === 'input' || tag === 'textarea') {
              const prev = String(el.value || '');
              const next = ${clear ? "true" : "false"} ? ${JSON.stringify(target.text)} : (prev + ${JSON.stringify(target.text)});
              if (el._valueTracker) el._valueTracker.setValue(prev);
              const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, next);
              el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(target.text)}, inputType: 'insertText' }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return { ok: true, useInsertText: false };
            }
            return { ok: false, error: '该元素不支持输入' };
          })()`,
          returnByValue: true,
        });
        const v = prep?.result?.value;
        if (!v?.ok) return { ok: false as const, error: v?.error || "输入失败" };
        if (v.useInsertText) {
          await cdp.send("Input.insertText", { text: target.text });
        }
        if (target.submit) {
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        }
        return { ok: true as const, detail: target.submit ? "已输入并回车提交（Chrome CDP）" : "已输入（Chrome CDP）" };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async keys(keys: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const chords = parseKeyChord(keys);
    if (!chords.length) return { ok: false, error: "无效按键参数" };
    try {
      return await this.withSession(async (cdp) => {
        for (const c of chords) {
          let modifiers = 0;
          if (c.modifiers.includes("alt")) modifiers |= 1;
          if (c.modifiers.includes("control")) modifiers |= 2;
          if (c.modifiers.includes("meta")) modifiers |= 4;
          if (c.modifiers.includes("shift")) modifiers |= 8;
          await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: c.keyCode, modifiers, ...(c.char ? { text: c.char } : {}) });
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: c.keyCode, modifiers });
        }
        return { ok: true as const, detail: `已送按键 ${keys}（Chrome CDP）` };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async hover(target: { ref?: string; selector?: string }): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp) => {
        const res = await cdp.send("Runtime.evaluate", {
          expression: `(() => {
            ${CDP_RESOLVE_EL_HELPER}
            const rec = resolveTarget(${JSON.stringify(target.ref || "")}, ${JSON.stringify(target.selector || "")});
            if (!rec || !rec.el) return { ok: false, error: '找不到元素' };
            try { rec.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch {}
            return { ok: true, ...viewportCenter(rec) };
          })()`,
          returnByValue: true,
        });
        const v = res?.result?.value;
        if (!v?.ok) return { ok: false as const, error: v?.error || "悬停失败" };
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: v.x, y: v.y });
        return { ok: true as const, detail: "已悬停（Chrome CDP）" };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async select(target: BrowserSelectTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const r = await this.evalValue<{ ok: boolean; detail?: string; error?: string }>(`(() => {
      ${CDP_RESOLVE_EL_HELPER}
      const rec = resolveTarget(${JSON.stringify(target.ref || "")}, ${JSON.stringify(target.selector || "")});
      if (!rec || !rec.el || (rec.el.tagName || '').toLowerCase() !== 'select') return { ok: false, error: '找不到 <select> 元素' };
      const el = rec.el;
      const wantVal = ${JSON.stringify(target.value ?? "")};
      const wantLab = ${JSON.stringify(target.label ?? "")};
      const opts = Array.from(el.options || []);
      const hit = (wantVal && opts.find((o) => o.value === wantVal)) || (wantLab && opts.find((o) => (o.text || '').includes(wantLab))) || null;
      if (!hit) return { ok: false, error: '未找到匹配选项' };
      el.value = hit.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, detail: '已选择「' + (hit.text || hit.value).trim() + '」' };
    })()`);
    if (!r.ok) return r;
    return r.value?.ok ? { ok: true, detail: r.value.detail || "已选择" } : { ok: false, error: r.value?.error || "选择失败" };
  }

  async scroll(opts: BrowserScrollOptions): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const dir = opts.direction || "down";
    const amount = Math.min(Math.max(Number(opts.amount) || 600, 100), 4000);
    const r = await this.evalValue<{ ok: boolean; detail?: string }>(`(() => {
      const docEl = document.documentElement || document.body;
      if (${JSON.stringify(dir)} === 'top') window.scrollTo(0, 0);
      else if (${JSON.stringify(dir)} === 'bottom') window.scrollTo(0, docEl ? docEl.scrollHeight : 999999);
      else window.scrollBy(0, ${dir === "up" ? -amount : amount});
      return { ok: true, detail: '已滚动页面（Chrome CDP）' };
    })()`);
    return r.ok ? { ok: true, detail: r.value?.detail || "已滚动" } : r;
  }

  async wait(opts: BrowserWaitOptions): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 8000, 300), 15_000);
    if (opts.ms && !opts.selector && !opts.text) {
      const ms = Math.min(Math.max(Number(opts.ms), 50), 15_000);
      await new Promise((r) => setTimeout(r, ms));
      return { ok: true, detail: `已等待 ${ms}ms` };
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (opts.selector) {
        const chk = await this.evalValue<boolean>(`(() => { ${CDP_RESOLVE_EL_HELPER} return !!deepQuery(document, ${JSON.stringify(opts.selector)}); })()`);
        if (chk.ok && chk.value) return { ok: true, detail: `元素已出现：${opts.selector}` };
      } else if (opts.text) {
        const chk = await this.evalValue<boolean>(`(() => (document.body?.innerText || '').includes(${JSON.stringify(opts.text)}))()`);
        if (chk.ok && chk.value) return { ok: true, detail: `已出现文本「${opts.text}」` };
      }
      await new Promise((r) => setTimeout(r, 220));
    }
    return { ok: false, error: `等待超时（${timeoutMs}ms）` };
  }

  async evalScript(script: string): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
    const wrapped = `(async () => {
      const __res = await (async () => { ${script.includes("return ") ? script : `return (${script});`} })();
      if (__res === undefined) return "undefined";
      if (typeof __res === "string") return __res;
      try { return JSON.stringify(__res, null, 2); } catch { return String(__res); }
    })()`;
    const r = await this.evalValue<string>(wrapped);
    if (!r.ok) return r;
    const text = String(r.value ?? "");
    return { ok: true, result: text.length > 12_000 ? `${text.slice(0, 12_000)}\n…（已截断）` : text };
  }

  async screenshot(opts?: BrowserScreenshotOptions): Promise<{ ok: true; dataUrl: string; url: string; title: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp, target) => {
        try {
          if (opts?.annotate) {
            await cdp.send("Runtime.evaluate", { expression: BROWSER_SNAPSHOT_SCRIPT, returnByValue: true });
            await cdp.send("Runtime.evaluate", { expression: BROWSER_SOM_OVERLAY_SCRIPT, returnByValue: true });
            await new Promise((r) => setTimeout(r, 40));
          }
          const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 82 });
          return {
            ok: true as const,
            dataUrl: `data:image/jpeg;base64,${shot.data}`,
            url: target.url,
            title: target.title,
          };
        } finally {
          if (opts?.annotate) {
            await cdp.send("Runtime.evaluate", { expression: BROWSER_SOM_CLEANUP_SCRIPT }).catch(() => {});
          }
        }
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async pdf(botId: string, opts?: BrowserPdfOptions): Promise<{ ok: true; path: string; url: string; title: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp, target) => {
        const res = await cdp.send<{ data: string }>("Page.printToPDF", {
          printBackground: true,
          landscape: Boolean(opts?.landscape),
        });
        const dir = join(this.downloadsBaseDir, botId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48) || "bot");
        mkdirSync(dir, { recursive: true });
        const baseName = (opts?.filename ? basename(opts.filename).replace(/\.pdf$/i, "") : "webpage")
          .replace(/[\\/:*?"<>|]/g, "_") || "webpage";
        const outPath = join(dir, `${baseName}-${Date.now().toString(36)}.pdf`);
        writeFileSync(outPath, Buffer.from(res.data, "base64"));
        return { ok: true as const, path: outPath, url: target.url, title: target.title };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async upload(target: BrowserUploadTarget, absFiles: string[]): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
    try {
      return await this.withSession(async (cdp) => {
        const evalRes = await cdp.send("Runtime.evaluate", {
          expression: `(() => {
            ${CDP_RESOLVE_EL_HELPER}
            const rec = resolveTarget(${JSON.stringify(target.ref || "")}, ${JSON.stringify(target.selector || 'input[type="file"]')});
            if (rec?.el && rec.el.tagName === 'INPUT') return rec.el;
            return deepQuery(document, 'input[type="file"]')?.el || null;
          })()`,
          returnByValue: false,
        });
        const objectId = evalRes?.result?.objectId;
        if (!objectId) return { ok: false as const, error: "找不到文件上传框 input[type=\"file\"]" };
        await cdp.send("DOM.setFileInputFiles", { objectId, files: absFiles });
        await cdp.send("Runtime.callFunctionOn", {
          objectId,
          functionDeclaration: `function() { this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); }`,
        });
        return { ok: true as const, detail: `已上传 ${absFiles.length} 个文件（Chrome CDP）` };
      });
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
}
