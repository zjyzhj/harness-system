/**
 * Bot 内部浏览器 — 成熟 Agent 浏览器引擎：
 * - 每个 bot 一块独立 Chromium WebContentsView + persist 分区，cookie 按 bot 隔离
 * - snapshot 穿透开放 Shadow DOM 与同源 iframe，页面内持久化 window.__hbRefs 句柄表
 * - 支持 open / goto / back / forward / reload / snapshot / click（含坐标与真实鼠标事件）/
 *   type / select / hover / scroll / wait / keys（含组合修饰键）/ eval / read（主干正文+链接）/
 *   screenshot / clearSession / stop
 */

export const MAX_BROWSER_SLOTS = 4;

export type BrowserPhase = "starting" | "loading" | "ready" | "error" | "closed";

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserTabInfo {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  active: boolean;
}

export interface BrowserState {
  botId: string;
  url: string;
  title: string;
  phase: BrowserPhase;
  open?: boolean;
  loading: boolean;
  takeover?: boolean;
  takeoverReason?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  activeTabId?: string;
  tabs?: BrowserTabInfo[];
  error?: string;
  /** 最近一次 snapshot 的摘要行数 */
  snapshotLines?: number;
  updatedAt: number;
}

export interface BrowserConsoleEntry {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  source?: string;
  line?: number;
  at: number;
}

export interface BrowserNetworkEntry {
  method: string;
  url: string;
  statusCode: number;
  resourceType?: string;
  error?: string;
  failed: boolean;
  responseBody?: string;
  at: number;
}

export interface BrowserDownloadEntry {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: "progressing" | "completed" | "cancelled" | "interrupted";
  at: number;
}

export interface BrowserUploadTarget {
  ref?: string;
  selector?: string;
  files: string[];
}

export interface BrowserSnapshotElement {
  selector: string;
  role: string;
  name: string;
  tag: string;
  value?: string;
  password?: boolean;
  inViewport?: boolean;
  frame?: string;
  options?: string[];
}

export interface BrowserSnapshot {
  url: string;
  title: string;
  text: string;
  refs: Record<string, string>;
  scroll?: { y: number; max: number; pct: number };
}

export interface BrowserReadResult {
  url: string;
  title: string;
  text: string;
  scroll?: { y: number; max: number; pct: number };
  links?: Array<{ text: string; href: string }>;
}

export interface BrowserClickTarget {
  ref?: string;
  selector?: string;
  x?: number;
  y?: number;
  doubleClick?: boolean;
  button?: "left" | "right" | "middle";
}

export interface BrowserDragTarget {
  fromRef?: string;
  fromSelector?: string;
  fromX?: number;
  fromY?: number;
  toRef?: string;
  toSelector?: string;
  toX?: number;
  toY?: number;
  steps?: number;
}

export interface BrowserScreenshotOptions {
  annotate?: boolean;
}

export interface BrowserPdfOptions {
  filename?: string;
  landscape?: boolean;
}

export interface BrowserScrollOptions {
  direction?: "down" | "up" | "top" | "bottom";
  amount?: number;
  ref?: string;
  selector?: string;
}

export interface BrowserWaitOptions {
  ms?: number;
  selector?: string;
  text?: string;
  timeoutMs?: number;
}

export interface BrowserSelectTarget {
  ref?: string;
  selector?: string;
  value?: string;
  label?: string;
}

export type KeyModifier = "meta" | "control" | "alt" | "shift";

export interface ParsedKeyChord {
  keyCode: string;
  modifiers: KeyModifier[];
  char?: string;
}

/** 解析组合键（如 Cmd+A / Ctrl+Shift+R / Enter / Tab / Escape / ArrowDown） */
export function parseKeyChord(raw: string): ParsedKeyChord[] {
  const s = String(raw || "").trim();
  if (!s) return [];
  const SPECIAL: Record<string, string> = {
    enter: "Return",
    return: "Return",
    tab: "Tab",
    escape: "Escape",
    esc: "Escape",
    backspace: "Backspace",
    delete: "Delete",
    del: "Delete",
    space: "Space",
    up: "Up",
    arrowup: "Up",
    down: "Down",
    arrowdown: "Down",
    left: "Left",
    arrowleft: "Left",
    right: "Right",
    arrowright: "Right",
    home: "Home",
    end: "End",
    pageup: "PageUp",
    pagedown: "PageDown",
  };
  const MODS: Record<string, KeyModifier> = {
    cmd: "meta",
    command: "meta",
    meta: "meta",
    super: "meta",
    "⌘": "meta",
    ctrl: "control",
    control: "control",
    "⌃": "control",
    alt: "alt",
    option: "alt",
    opt: "alt",
    "⌥": "alt",
    shift: "shift",
    "⇧": "shift",
  };
  // 空格分隔多步按键（如 "Tab Enter"），'+' 表示单个组合键（如 "Cmd+A" / "Ctrl+Shift+K"）
  const seq = s.split(/\s+/).filter(Boolean);
  const out: ParsedKeyChord[] = [];
  for (const token of seq) {
    const parts = token.split("+").filter(Boolean);
    const modifiers: KeyModifier[] = [];
    let mainPart = "";
    for (const part of parts) {
      const low = part.toLowerCase();
      if (MODS[low]) {
        if (!modifiers.includes(MODS[low]!)) modifiers.push(MODS[low]!);
      } else {
        mainPart = part;
      }
    }
    if (!mainPart) continue;
    const low = mainPart.toLowerCase();
    const special = SPECIAL[low];
    if (special) {
      out.push({
        keyCode: special,
        modifiers,
        char: special === "Return" ? "\r" : special === "Space" ? " " : undefined,
      });
    } else if (/^f([1-9]|1[0-2])$/i.test(mainPart)) {
      out.push({ keyCode: mainPart.toUpperCase(), modifiers });
    } else if (mainPart.length === 1) {
      const upper = mainPart.toUpperCase();
      const keyCode = /^[A-Z0-9]$/.test(upper) ? upper : mainPart;
      out.push({
        keyCode,
        modifiers,
        char: modifiers.length === 0 || (modifiers.length === 1 && modifiers[0] === "shift") ? mainPart : undefined,
      });
    } else {
      out.push({ keyCode: mainPart, modifiers });
    }
  }
  return out;
}

/** 从 browser.snapshot 文本输出中解析 ref（兼容 "  [e1] ..." 和 "e1 ..."） */
export function parseSnapshotRefLine(line: string): string | null {
  const m = line.match(/^\s*\[?(e\d+)\]?\s+/i);
  return m ? m[1]! : null;
}

/** 主进程 / 测试注入的真实浏览器能力 */
export interface BrowserHost {
  partitionOf(botId: string): string;
  open(botId: string, url?: string): Promise<{ ok: true; url: string; title: string } | { ok: false; error: string }>;
  goto(botId: string, url: string): Promise<{ ok: true; url: string; title: string } | { ok: false; error: string }>;
  snapshot(botId: string): Promise<{ ok: true; snapshot: BrowserSnapshot } | { ok: false; error: string }>;
  click(botId: string, target: BrowserClickTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  type(botId: string, target: { ref?: string; selector?: string; text: string; submit?: boolean; clear?: boolean }): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  keys(botId: string, keys: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  read(botId: string): Promise<{ ok: true; result: BrowserReadResult } | { ok: false; error: string }>;
  /** 截取当前可视画面（JPEG dataUrl，供多模态模型直接看页面；annotate=true 叠加 [e1]/[e2] 视觉框） */
  screenshot?(botId: string, opts?: BrowserScreenshotOptions): Promise<{ ok: true; dataUrl: string; url: string; title: string; annotatedSummary?: string } | { ok: false; error: string }>;
  /** 拖拽元素或坐标（滑块 / 看板排序 / Canvas） */
  drag?(botId: string, target: BrowserDragTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** 将当前网页导出为本地 PDF 文件 */
  pdf?(botId: string, opts?: BrowserPdfOptions): Promise<{ ok: true; path: string; url: string; title: string } | { ok: false; error: string }>;
  /** 滚屏或滚动指定容器 */
  scroll?(botId: string, opts: BrowserScrollOptions): Promise<{ ok: true; detail: string; scroll?: { y: number; max: number; pct: number } } | { ok: false; error: string }>;
  /** 等待页面稳定 / 元素出现 / 文本出现 / 固定毫秒 */
  wait?(botId: string, opts: BrowserWaitOptions): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** 悬停元素（展开菜单/Tooltip） */
  hover?(botId: string, target: { ref?: string; selector?: string }): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** 选择下拉框 <select> 选项 */
  select?(botId: string, target: BrowserSelectTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** 在页面上下文执行提取脚本并返回 JSON 文本 */
  eval?(botId: string, script: string): Promise<{ ok: true; result: string } | { ok: false; error: string }>;
  /** 多标签页管理 */
  listTabs?(botId: string): Promise<{ ok: true; tabs: BrowserTabInfo[] } | { ok: false; error: string }>;
  newTab?(botId: string, url?: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }>;
  switchTab?(botId: string, tabId: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[] } | { ok: false; error: string }>;
  closeTab?(botId: string, tabId?: string): Promise<{ ok: true; closedId: string; tabs: BrowserTabInfo[] } | { ok: false; error: string }>;
  /** 文件上传（通过 CDP DOM.setFileInputFiles 向 <input type="file"> 注入真实本地文件） */
  upload?(botId: string, target: BrowserUploadTarget): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** 获取该 bot 最近网页下载记录与本地路径 */
  downloads?(botId: string): Promise<{ ok: true; items: BrowserDownloadEntry[] } | { ok: false; error: string }>;
  /** 获取前端控制台日志与未捕获异常 */
  consoleLogs?(botId: string, opts?: { level?: "all" | "error" | "warn"; limit?: number; clear?: boolean }): Promise<{ ok: true; items: BrowserConsoleEntry[] } | { ok: false; error: string }>;
  /** 获取页面网络请求与 4xx/5xx/失败日志（includeBody=true 附带捕获的接口响应摘要） */
  networkLogs?(botId: string, opts?: { failedOnly?: boolean; filter?: string; limit?: number; clear?: boolean; includeBody?: boolean }): Promise<{ ok: true; items: BrowserNetworkEntry[] } | { ok: false; error: string }>;
  /** 清除该 bot 分区的 Cookie / localStorage / 缓存 */
  clearSession?(botId: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** 关掉视图；分区 cookie 默认保留 */
  stop(botId: string): Promise<void> | void;
  back?(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
  forward?(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
  reload?(botId: string): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
  setBounds?(botId: string, bounds: BrowserBounds): void;
  focus?(botId: string): void;
  show?(botId: string, on: boolean): void;
}

export function browserPartition(botId: string): string {
  const id = String(botId || "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64) || "default";
  return `persist:bot-browser-${id}`;
}

/** 把页面元素列表编成带 e1/e2… ref 的文本树 */
export function formatBrowserSnapshot(input: {
  url: string;
  title: string;
  elements: BrowserSnapshotElement[];
  scroll?: { y: number; max: number; pct: number };
}): BrowserSnapshot {
  const refs: Record<string, string> = {};
  const scrollHint = input.scroll && input.scroll.max > 20
    ? `scroll: ${input.scroll.pct}% (${input.scroll.y}/${input.scroll.max}px${input.scroll.pct < 98 ? ", 可向下 scroll" : ", 已到底部"})`
    : "";
  const lines: string[] = [
    `url: ${input.url}`,
    `title: ${input.title || "(无标题)"}`,
    ...(scrollHint ? [scrollHint] : []),
    "elements:",
  ];
  let i = 0;
  for (const el of input.elements) {
    i += 1;
    const ref = `e${i}`;
    refs[ref] = el.selector;
    const name = (el.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const val = el.value != null && el.value !== "" ? ` value=${JSON.stringify(String(el.value).slice(0, 40))}` : "";
    const opts = el.options?.length ? ` options=[${el.options.slice(0, 8).map((o) => JSON.stringify(o)).join(", ")}${el.options.length > 8 ? ", …" : ""}]` : "";
    const frameTag = el.frame ? ` (${el.frame})` : "";
    lines.push(`  [${ref}] ${el.role || el.tag}${name ? ` "${name}"` : ""}${val}${opts}${frameTag}`);
  }
  if (!input.elements.length) lines.push("  (没有可交互元素)");
  return { url: input.url, title: input.title, text: lines.join("\n"), refs, scroll: input.scroll };
}

/**
 * 注入页面：
 * 1) 过滤隐藏节点，递归穿透开放 Shadow DOM 与同源 iframe
 * 2) 优先保留视口内可见元素，收集最多 160 个可交互元素
 * 3) 把 e1/e2... 直接写入 window.__hbRefs，供 click/type/hover/select 零失误命中（哪怕在 Shadow DOM/iframe 内）
 */
export const BROWSER_SNAPSHOT_SCRIPT = `(() => {
  const sel = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
  const collected = [];
  const seen = new Set();
  const vh = window.innerHeight || 800;
  const vw = window.innerWidth || 1280;
  const isVisible = (el, win) => {
    try {
      const st = (win || window).getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    } catch { return true; }
  };
  const walk = (root, win, frameLabel, frameEl) => {
    if (!root || collected.length >= 220) return;
    let nodes = [];
    try { nodes = root.querySelectorAll(sel); } catch { nodes = []; }
    for (const el of nodes) {
      if (collected.length >= 220) break;
      if (seen.has(el) || !isVisible(el, win)) continue;
      if (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'hidden') continue;
      seen.add(el);
      let inVp = true;
      try {
        const r = el.getBoundingClientRect();
        inVp = r.bottom >= 0 && r.top <= vh && r.right >= 0 && r.left <= vw;
      } catch {}
      collected.push({ el, frameLabel, frameEl, inVp });
    }
    if (collected.length >= 220) return;
    let all = [];
    try { all = root.querySelectorAll('*'); } catch { all = []; }
    for (const el of all) {
      if (collected.length >= 220) break;
      if (el.shadowRoot) walk(el.shadowRoot, win, frameLabel, frameEl);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try {
          const doc = el.contentDocument;
          if (doc && doc.body) {
            const label = frameLabel ? frameLabel + '>iframe' : ('iframe:' + (el.name || el.id || 'sub').slice(0, 20));
            walk(doc, el.contentWindow || win, label, el);
          }
        } catch { /* cross-origin iframe */ }
      }
    }
  };
  walk(document, window, '', null);
  // 视口内元素优先排前，上限 160
  collected.sort((a, b) => (a.inVp === b.inVp ? 0 : a.inVp ? -1 : 1));
  const picked = collected.slice(0, 160);
  const refMap = Object.create(null);
  const pathOf = (el) => {
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && depth < 5; depth++) {
      let part = cur.tagName.toLowerCase();
      if (cur.name) part += '[name=' + JSON.stringify(cur.name) + ']';
      else {
        const parent = cur.parentElement;
        if (parent) {
          const sibs = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
          if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
        }
      }
      parts.unshift(part);
      if (cur.id) { parts[0] = '#' + CSS.escape(cur.id); break; }
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  };
  const roleOf = (el) => {
    const r = el.getAttribute('role');
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === 'a') return 'link';
    if (t === 'button') return 'button';
    if (t === 'input') {
      const tp = String(el.type || '').toLowerCase();
      if (tp === 'submit' || tp === 'button' || tp === 'reset') return 'button';
      if (tp === 'checkbox') return 'checkbox';
      if (tp === 'radio') return 'radio';
      return 'textbox';
    }
    if (t === 'textarea') return 'textbox';
    if (t === 'select') return 'combobox';
    return t;
  };
  const nameOf = (el) => {
    let labelText = '';
    try {
      if (el.labels && el.labels.length) labelText = Array.from(el.labels).map((l) => l.innerText || '').join(' ');
    } catch {}
    const raw = (el.getAttribute('aria-label') || labelText || el.getAttribute('placeholder') || el.innerText || el.getAttribute('name') || el.getAttribute('title') || '').trim();
    if (el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'password') return raw || 'password';
    const base = (raw || String(el.value || '')).trim();
    const flags = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') flags.push('disabled');
    if (el.checked || el.getAttribute('aria-checked') === 'true') flags.push('checked');
    if (el.getAttribute('aria-expanded') === 'true') flags.push('expanded');
    return flags.length ? (base ? base + ' [' + flags.join(',') + ']' : '[' + flags.join(',') + ']') : base;
  };
  const elements = picked.map((item, idx) => {
    const el = item.el;
    const ref = 'e' + (idx + 1);
    refMap[ref] = { el, frameEl: item.frameEl };
    const isPass = el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'password';
    let options;
    if (el.tagName === 'SELECT') {
      options = Array.from(el.options || []).slice(0, 12).map((o) => (o.text || o.value || '').trim()).filter(Boolean);
    }
    return {
      selector: pathOf(el),
      role: isPass ? 'textbox' : roleOf(el),
      name: nameOf(el).slice(0, 120),
      tag: el.tagName.toLowerCase(),
      value: isPass ? '[redacted]' : ('value' in el ? String(el.value || '').slice(0, 80) : undefined),
      password: isPass || undefined,
      inViewport: item.inVp,
      frame: item.frameLabel || undefined,
      options,
    };
  });
  try { window.__hbRefs = refMap; } catch {}
  const docEl = document.documentElement || document.body;
  const maxScroll = Math.max(0, (docEl ? docEl.scrollHeight : 0) - vh);
  const y = Math.round(window.scrollY || window.pageYOffset || 0);
  const pct = maxScroll > 0 ? Math.min(100, Math.round((y / maxScroll) * 100)) : 100;
  return {
    url: location.href,
    title: document.title || '',
    scroll: { y, max: Math.round(maxScroll), pct },
    elements,
  };
})()`;

/**
 * Set-of-Marks (SoM) 视觉标记叠加层脚本：
 * 根据最新 window.__hbRefs 在页面上绘制高对比度 [e1]..[eN] 边框与角标，供多模态模型一眼对准 ref。
 */
export const BROWSER_SOM_OVERLAY_SCRIPT = `(() => {
  try {
    const old = document.getElementById('__hb_som_overlay__');
    if (old) old.remove();
    const refs = window.__hbRefs;
    if (!refs || typeof refs !== 'object') return 0;
    const host = document.createElement('div');
    host.id = '__hb_som_overlay__';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    let count = 0;
    for (const [ref, rec] of Object.entries(refs)) {
      if (count >= 85) break;
      const el = rec && rec.el;
      if (!el || !el.isConnected) continue;
      const r = el.getBoundingClientRect();
      let ox = 0, oy = 0;
      if (rec.frameEl && rec.frameEl.getBoundingClientRect) {
        const fr = rec.frameEl.getBoundingClientRect();
        ox = fr.left; oy = fr.top;
      }
      const left = Math.round(ox + r.left);
      const top = Math.round(oy + r.top);
      const width = Math.round(r.width);
      const height = Math.round(r.height);
      if (width < 4 || height < 4 || left + width < 0 || top + height < 0 || left > vw || top > vh) continue;
      const tag = (el.tagName || '').toLowerCase();
      const color = tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable
        ? '#f59e0b'
        : tag === 'a'
          ? '#0ea5e9'
          : '#10b981';
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:' + left + 'px;top:' + top + 'px;width:' + width + 'px;height:' + height + 'px;border:2px solid ' + color + ';background:' + color + '14;border-radius:4px;box-sizing:border-box;';
      const badge = document.createElement('span');
      badge.textContent = ref;
      const badgeTop = top >= 18 ? (top - 16) : Math.max(0, top);
      badge.style.cssText = 'position:fixed;left:' + Math.max(0, left) + 'px;top:' + badgeTop + 'px;background:' + color + ';color:#fff;font:700 10px/14px ui-monospace,SFMono-Regular,Menlo,monospace;padding:0 4px;border-radius:3px;box-shadow:0 1px 3px rgba(0,0,0,0.45);letter-spacing:0.2px;';
      host.appendChild(box);
      host.appendChild(badge);
      count++;
    }
    (document.documentElement || document.body).appendChild(host);
    return count;
  } catch { return 0; }
})()`;

export const BROWSER_SOM_CLEANUP_SCRIPT = `(() => {
  try {
    const old = document.getElementById('__hb_som_overlay__');
    if (old) old.remove();
  } catch {}
})()`;

/** 注入页面：智能提取主干正文（优先 main/article，过滤 nav/footer/script 噪声）+ 关键链接 + 滚动进度 */
export const BROWSER_READ_SCRIPT = `(() => {
  const vh = window.innerHeight || 800;
  const docEl = document.documentElement || document.body;
  const maxScroll = Math.max(0, (docEl ? docEl.scrollHeight : 0) - vh);
  const y = Math.round(window.scrollY || window.pageYOffset || 0);
  const pct = maxScroll > 0 ? Math.min(100, Math.round((y / maxScroll) * 100)) : 100;

  const cleanText = (node) => {
    if (!node) return '';
    try {
      const clone = node.cloneNode(true);
      clone.querySelectorAll('script, style, noscript, svg, template, [aria-hidden="true"]').forEach((n) => n.remove());
      return (clone.innerText || clone.textContent || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim();
    } catch {
      return (node.innerText || '').replace(/\\s+/g, ' ').trim();
    }
  };

  let text = '';
  const main = document.querySelector('main, article, [role="main"]');
  if (main) {
    const t = cleanText(main);
    if (t.length >= 160) text = t;
  }
  if (!text && document.body) {
    try {
      const clone = document.body.cloneNode(true);
      clone.querySelectorAll('script, style, noscript, svg, template, nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"]').forEach((n) => n.remove());
      text = (clone.innerText || clone.textContent || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim();
    } catch {}
    if (text.length < 80) text = cleanText(document.body);
  }

  const links = [];
  const seenHref = new Set();
  try {
    for (const a of document.querySelectorAll('a[href]')) {
      if (links.length >= 20) break;
      const href = a.href || '';
      if (!/^https?:/i.test(href) || seenHref.has(href)) continue;
      const label = (a.innerText || a.getAttribute('aria-label') || a.title || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
      if (!label) continue;
      seenHref.add(href);
      links.push({ text: label, href });
    }
  } catch {}

  return {
    url: location.href,
    title: document.title || '',
    text: text.slice(0, 10000),
    scroll: { y, max: Math.round(maxScroll), pct },
    links,
  };
})()`;

export function formatBrowserPresenceLine(state: BrowserState | null): string {
  if (!state || state.phase === "closed") return "";
  const where = state.title || state.url || "空白页";
  if (state.phase === "loading" || state.loading) return `【浏览器】正在加载 ${where}`;
  if (state.phase === "error") return `【浏览器】出错：${state.error || where}`;
  if (state.phase === "starting") return `【浏览器】正在打开…`;
  return `【浏览器】${where}${state.url && state.title ? ` · ${state.url}` : ""}`;
}

export class BrowserPresence {
  private slots = new Map<string, BrowserState>();
  private refs = new Map<string, Record<string, string>>();
  private listener: ((state: BrowserState) => void) | null = null;
  private openOrder: string[] = [];

  constructor(private host: BrowserHost, private opts: { now?: () => number; maxSlots?: number } = {}) {}

  setStateListener(fn: ((state: BrowserState) => void) | null): void {
    this.listener = fn;
  }

  partitionOf(botId: string): string {
    return this.host.partitionOf(botId);
  }

  snapshot(botId: string): BrowserState | null {
    return this.slots.get(botId) ?? null;
  }

  list(): BrowserState[] {
    return [...this.slots.values()].filter((s) => s.phase !== "closed");
  }

  line(botId: string): string {
    return formatBrowserPresenceLine(this.snapshot(botId));
  }

  resolveTarget(botId: string, target: { ref?: string; selector?: string }): { ref?: string; selector?: string; error?: string } {
    const ref = String(target.ref ?? "").trim();
    const selector = String(target.selector ?? "").trim();
    if (selector) return { ref: ref || undefined, selector };
    if (!ref) return { error: "需要 ref（来自 browser.snapshot）或 selector" };
    const map = this.refs.get(botId) ?? {};
    const hit = map[ref];
    if (!hit) return { error: `找不到 ref「${ref}」。先 browser.snapshot 再点/填。` };
    return { ref, selector: hit };
  }

  private ensureOpen(botId: string): { ok: true } | { ok: false; error: string } {
    if (!this.slots.get(botId) || this.slots.get(botId)!.phase === "closed") {
      return { ok: false, error: "浏览器还没开。先 browser.open 或 browser.goto。" };
    }
    return { ok: true };
  }

  /** 标记/解除该 Bot 浏览器等待人工接管状态，供前端画布与舞台实时联动 */
  setTakeover(botId: string, reason?: string): BrowserState {
    return this.touch(botId, {
      takeover: true,
      takeoverReason: reason || "需要人工完成登录或验证码校验",
    });
  }

  clearTakeover(botId: string): BrowserState | undefined {
    const prev = this.slots.get(botId);
    if (!prev || !prev.takeover) return prev;
    return this.touch(botId, { takeover: false, takeoverReason: undefined });
  }

  private touch(botId: string, patch: Partial<BrowserState>): BrowserState {
    const prev = this.slots.get(botId);
    const phase = patch.phase ?? prev?.phase ?? "ready";
    const closed = phase === "closed";
    const next: BrowserState = {
      botId,
      url: patch.url ?? prev?.url ?? "",
      title: patch.title ?? prev?.title ?? "",
      phase,
      open: !closed,
      loading: patch.loading ?? prev?.loading ?? false,
      takeover: closed ? false : patch.takeover !== undefined ? patch.takeover : prev?.takeover,
      takeoverReason: closed
        ? undefined
        : patch.takeover === false
          ? undefined
          : patch.takeoverReason !== undefined
            ? patch.takeoverReason
            : prev?.takeoverReason,
      canGoBack: patch.canGoBack ?? prev?.canGoBack,
      canGoForward: patch.canGoForward ?? prev?.canGoForward,
      activeTabId: patch.activeTabId !== undefined ? patch.activeTabId : prev?.activeTabId,
      tabs: patch.tabs !== undefined ? patch.tabs : prev?.tabs,
      error: patch.error,
      snapshotLines: patch.snapshotLines ?? prev?.snapshotLines,
      updatedAt: this.opts.now?.() ?? Date.now(),
    };
    this.slots.set(botId, next);
    this.listener?.(next);
    return next;
  }

  private async ensureSlot(botId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.slots.has(botId) && this.slots.get(botId)!.phase !== "closed") return { ok: true };
    const max = this.opts.maxSlots ?? MAX_BROWSER_SLOTS;
    const live = [...this.slots.values()].filter((s) => s.phase !== "closed");
    if (live.length >= max && !this.slots.has(botId)) {
      const victim = this.openOrder.find((id) => id !== botId && this.slots.get(id)?.phase !== "closed");
      if (victim) await this.stop(victim);
      else return { ok: false, error: `浏览器同时最多开 ${max} 个，先 browser.stop 关掉一个。` };
    }
    return { ok: true };
  }

  private markOpen(botId: string) {
    this.openOrder = this.openOrder.filter((id) => id !== botId);
    this.openOrder.push(botId);
  }

  async open(botId: string, url?: string): Promise<{ ok: true; state: BrowserState; output: string } | { ok: false; error: string }> {
    if (url && /^(?:file|javascript|vbscript):/i.test(url.trim())) {
      return { ok: false, error: "出于安全隔离限制，浏览器禁止直接访问 file:// 或脚本伪协议，请改用 fs.read 读取授权文件" };
    }
    const slot = await this.ensureSlot(botId);
    if (!slot.ok) return slot;
    this.touch(botId, { phase: "starting", loading: true, error: undefined });
    this.markOpen(botId);
    const r = await this.host.open(botId, url);
    if (!r.ok) {
      this.touch(botId, { phase: "error", loading: false, error: r.error });
      return { ok: false, error: r.error };
    }
    const state = this.touch(botId, { phase: "ready", loading: false, url: r.url, title: r.title, error: undefined });
    return { ok: true, state, output: `已打开 bot 浏览器${r.url ? `：${r.title || r.url}` : "（空白页，可用 browser.goto）"}` };
  }

  async goto(botId: string, url: string): Promise<{ ok: true; state: BrowserState; output: string } | { ok: false; error: string }> {
    const u = String(url || "").trim();
    if (!u) return { ok: false, error: "browser.goto 需要 url" };
    if (/^(?:file|javascript|vbscript):/i.test(u)) {
      return { ok: false, error: "出于安全隔离限制，浏览器禁止直接访问 file:// 或脚本伪协议，请改用 fs.read 读取授权文件" };
    }
    const opened = this.slots.get(botId);
    if (!opened || opened.phase === "closed") {
      const o = await this.open(botId, u);
      if (!o.ok) return o;
      return { ok: true, state: o.state, output: `已打开并前往 ${o.state.url || u}` };
    }
    this.touch(botId, { phase: "loading", loading: true, error: undefined });
    const r = await this.host.goto(botId, u);
    if (!r.ok) {
      this.touch(botId, { phase: "error", loading: false, error: r.error });
      return { ok: false, error: r.error };
    }
    this.refs.delete(botId);
    const state = this.touch(botId, { phase: "ready", loading: false, url: r.url, title: r.title });
    return { ok: true, state, output: `已前往 ${r.title || r.url}` };
  }

  async takeSnapshot(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    const r = await this.host.snapshot(botId);
    if (!r.ok) return r;
    this.refs.set(botId, r.snapshot.refs);
    this.touch(botId, {
      url: r.snapshot.url,
      title: r.snapshot.title,
      snapshotLines: Object.keys(r.snapshot.refs).length,
      phase: "ready",
      loading: false,
    });
    return { ok: true, output: r.snapshot.text };
  }

  async click(botId: string, target: BrowserClickTarget): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (typeof target.x === "number" && typeof target.y === "number" && Number.isFinite(target.x) && Number.isFinite(target.y)) {
      const r = await this.host.click(botId, {
        x: target.x,
        y: target.y,
        doubleClick: target.doubleClick,
        button: target.button,
      });
      if (!r.ok) return r;
      return { ok: true, output: r.detail || `已点击坐标 (${Math.round(target.x)}, ${Math.round(target.y)})` };
    }
    const resolved = this.resolveTarget(botId, target);
    if (resolved.error) return { ok: false, error: resolved.error };
    const r = await this.host.click(botId, {
      ref: resolved.ref,
      selector: resolved.selector,
      doubleClick: target.doubleClick,
      button: target.button,
    });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "已点击" };
  }

  async drag(botId: string, target: BrowserDragTarget): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.drag) return { ok: false, error: "当前宿主不支持拖拽操作" };
    const resolved: BrowserDragTarget = { ...target };
    if (target.fromRef || target.fromSelector) {
      const rFrom = this.resolveTarget(botId, { ref: target.fromRef, selector: target.fromSelector });
      if (rFrom.error) return { ok: false, error: `拖拽起点：${rFrom.error}` };
      resolved.fromRef = rFrom.ref;
      resolved.fromSelector = rFrom.selector;
    }
    if (target.toRef || target.toSelector) {
      const rTo = this.resolveTarget(botId, { ref: target.toRef, selector: target.toSelector });
      if (rTo.error) return { ok: false, error: `拖拽终点：${rTo.error}` };
      resolved.toRef = rTo.ref;
      resolved.toSelector = rTo.selector;
    }
    const r = await this.host.drag(botId, resolved);
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "已完成拖拽" };
  }

  async type(botId: string, target: { ref?: string; selector?: string; text: string; submit?: boolean; clear?: boolean }): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    const resolved = this.resolveTarget(botId, target);
    if (resolved.error) return { ok: false, error: resolved.error };
    const r = await this.host.type(botId, {
      ref: resolved.ref,
      selector: resolved.selector,
      text: target.text,
      submit: target.submit,
      clear: target.clear,
    });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || (target.submit ? "已输入并提交" : "已输入") };
  }

  async hover(botId: string, target: { ref?: string; selector?: string }): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.hover) return { ok: false, error: "当前宿主不支持 hover" };
    const resolved = this.resolveTarget(botId, target);
    if (resolved.error) return { ok: false, error: resolved.error };
    const r = await this.host.hover(botId, { ref: resolved.ref, selector: resolved.selector });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "已悬停" };
  }

  async select(botId: string, target: BrowserSelectTarget): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.select) return { ok: false, error: "当前宿主不支持 select" };
    const resolved = this.resolveTarget(botId, target);
    if (resolved.error) return { ok: false, error: resolved.error };
    const r = await this.host.select(botId, {
      ref: resolved.ref,
      selector: resolved.selector,
      value: target.value,
      label: target.label,
    });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "已选择选项" };
  }

  async scroll(botId: string, opts: BrowserScrollOptions): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.scroll) return { ok: false, error: "当前宿主不支持 scroll" };
    let resolved: { ref?: string; selector?: string } = {};
    if (opts.ref || opts.selector) {
      const res = this.resolveTarget(botId, opts);
      if (res.error) return { ok: false, error: res.error };
      resolved = { ref: res.ref, selector: res.selector };
    }
    const r = await this.host.scroll(botId, { ...opts, ...resolved });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "已滚动页面" };
  }

  async wait(botId: string, opts: BrowserWaitOptions): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.wait) {
      const ms = Math.min(Math.max(Number(opts.ms) || 1000, 50), 15_000);
      await new Promise((r) => setTimeout(r, ms));
      return { ok: true, output: `已等待 ${ms}ms` };
    }
    const r = await this.host.wait(botId, opts);
    if (!r.ok) return r;
    return { ok: true, output: r.detail || "等待条件已满足" };
  }

  async eval(botId: string, script: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.eval) return { ok: false, error: "当前宿主不支持 eval" };
    const code = String(script || "").trim();
    if (!code) return { ok: false, error: "browser.eval 需要 script" };
    const r = await this.host.eval(botId, code);
    if (!r.ok) return r;
    return { ok: true, output: r.result };
  }

  async keys(botId: string, keys: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    const r = await this.host.keys(botId, keys);
    if (!r.ok) return r;
    return { ok: true, output: r.detail || `已送按键 ${keys}` };
  }

  async read(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    const r = await this.host.read(botId);
    if (!r.ok) return r;
    this.touch(botId, { url: r.result.url, title: r.result.title, phase: "ready", loading: false });
    const parts: string[] = [`url: ${r.result.url}`, `title: ${r.result.title}`];
    if (r.result.scroll && r.result.scroll.max > 20) {
      parts.push(`scroll: ${r.result.scroll.pct}% (${r.result.scroll.y}/${r.result.scroll.max}px)`);
    }
    parts.push("", r.result.text);
    if (r.result.links?.length) {
      parts.push("", "links:");
      for (const l of r.result.links.slice(0, 15)) {
        parts.push(`- ${l.text}: ${l.href}`);
      }
    }
    return { ok: true, output: parts.join("\n") };
  }

  async screenshot(botId: string, opts?: BrowserScreenshotOptions): Promise<{ ok: true; dataUrl: string; url: string; title: string; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.screenshot) {
      return { ok: false, error: "当前宿主不支持浏览器截屏（请改用 browser.snapshot / browser.read）" };
    }
    let snapSummary = "";
    if (opts?.annotate) {
      const snap = await this.takeSnapshot(botId);
      if (snap.ok) {
        snapSummary = snap.output.split("\n").slice(0, 45).join("\n");
      }
    }
    const r = await this.host.screenshot(botId, opts);
    if (!r.ok) return r;
    this.touch(botId, { url: r.url, title: r.title, phase: "ready", loading: false });
    const extra = r.annotatedSummary || snapSummary;
    const output = opts?.annotate
      ? `已截取带 [e1]/[e2] 视觉标记（Set-of-Marks）的网页画面：${r.title || r.url}${extra ? `\n${extra}` : ""}`
      : `已截取当前网页画面：${r.title || r.url}`;
    return { ...r, output };
  }

  async pdf(botId: string, opts?: BrowserPdfOptions): Promise<{ ok: true; path: string; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.pdf) return { ok: false, error: "当前宿主不支持导出 PDF" };
    const r = await this.host.pdf(botId, opts);
    if (!r.ok) return r;
    return { ok: true, path: r.path, output: `已将网页「${r.title || r.url}」导出为 PDF：${r.path}` };
  }

  async back(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.back) return { ok: false, error: "不支持后退" };
    const r = await this.host.back(botId);
    if (!r.ok) return r;
    this.refs.delete(botId);
    return { ok: true, output: `已后退至 ${r.url || "上一页"}` };
  }

  async forward(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.forward) return { ok: false, error: "不支持前进" };
    const r = await this.host.forward(botId);
    if (!r.ok) return r;
    this.refs.delete(botId);
    return { ok: true, output: `已前进至 ${r.url || "下一页"}` };
  }

  async reload(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.reload) return { ok: false, error: "不支持刷新" };
    const r = await this.host.reload(botId);
    if (!r.ok) return r;
    this.refs.delete(botId);
    return { ok: true, output: `已刷新 ${r.url || "当前页"}` };
  }

  async listTabs(botId: string): Promise<{ ok: true; tabs: BrowserTabInfo[]; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.listTabs) {
      const s = this.slots.get(botId)!;
      const tabs: BrowserTabInfo[] = [{ id: "t1", url: s.url, title: s.title, loading: s.loading, active: true }];
      return { ok: true, tabs, output: `[t1]* ${s.title || "(无标题)"} · ${s.url || "about:blank"}` };
    }
    const r = await this.host.listTabs(botId);
    if (!r.ok) return r;
    const lines = r.tabs.map((t) => `${t.active ? "*" : " "} [${t.id}] ${t.title || "(无标题)"} · ${t.url || "about:blank"}${t.loading ? " (加载中)" : ""}`);
    return { ok: true, tabs: r.tabs, output: lines.length ? lines.join("\n") : "(暂无标签页)" };
  }

  async newTab(botId: string, url?: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[]; output: string } | { ok: false; error: string }> {
    const opened = this.slots.get(botId);
    if (!opened || opened.phase === "closed") {
      const o = await this.open(botId, url);
      if (!o.ok) return o;
      const tab: BrowserTabInfo = { id: o.state.activeTabId || "t1", url: o.state.url, title: o.state.title, loading: false, active: true };
      return { ok: true, tab, tabs: o.state.tabs ?? [tab], output: `已新建标签页 [${tab.id}]：${tab.title || tab.url || "空白页"}` };
    }
    if (!this.host.newTab) return { ok: false, error: "当前宿主不支持多标签页" };
    const r = await this.host.newTab(botId, url);
    if (!r.ok) return r;
    this.refs.delete(botId);
    this.touch(botId, { url: r.tab.url, title: r.tab.title, loading: r.tab.loading, activeTabId: r.tab.id, tabs: r.tabs, phase: "ready" });
    return { ok: true, tab: r.tab, tabs: r.tabs, output: `已新建并切换到标签页 [${r.tab.id}]：${r.tab.title || r.tab.url || "空白页"}` };
  }

  async switchTab(botId: string, tabId: string): Promise<{ ok: true; tab: BrowserTabInfo; tabs: BrowserTabInfo[]; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.switchTab) return { ok: false, error: "当前宿主不支持切换标签页" };
    const id = String(tabId || "").trim();
    if (!id) return { ok: false, error: "browser.switchTab 需要 tabId（如 t1、t2）" };
    const r = await this.host.switchTab(botId, id);
    if (!r.ok) return r;
    this.refs.delete(botId);
    this.touch(botId, { url: r.tab.url, title: r.tab.title, loading: r.tab.loading, activeTabId: r.tab.id, tabs: r.tabs, phase: "ready" });
    return { ok: true, tab: r.tab, tabs: r.tabs, output: `已切换到标签页 [${r.tab.id}]：${r.tab.title || r.tab.url}` };
  }

  async closeTab(botId: string, tabId?: string): Promise<{ ok: true; tabs: BrowserTabInfo[]; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.closeTab) return { ok: false, error: "当前宿主不支持关闭单个标签页" };
    const r = await this.host.closeTab(botId, tabId ? String(tabId).trim() : undefined);
    if (!r.ok) return r;
    this.refs.delete(botId);
    const active = r.tabs.find((t) => t.active) ?? r.tabs[0];
    if (active) {
      this.touch(botId, { url: active.url, title: active.title, loading: active.loading, activeTabId: active.id, tabs: r.tabs, phase: "ready" });
    } else {
      this.touch(botId, { phase: "closed", loading: false, url: "", title: "", activeTabId: undefined, tabs: [] });
      this.openOrder = this.openOrder.filter((id) => id !== botId);
    }
    return { ok: true, tabs: r.tabs, output: active ? `已关闭标签页 [${r.closedId}]，当前标签 [${active.id}]：${active.title || active.url}` : `已关闭最后一个标签页 [${r.closedId}]` };
  }

  async upload(botId: string, target: BrowserUploadTarget): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.upload) return { ok: false, error: "当前宿主不支持文件上传" };
    const files = (target.files || []).map((f) => String(f || "").trim()).filter(Boolean);
    if (!files.length) return { ok: false, error: "browser.upload 需要至少一个本地文件路径 files" };
    let resolved: { ref?: string; selector?: string } = {};
    if (target.ref || target.selector) {
      const res = this.resolveTarget(botId, target);
      if (res.error) return { ok: false, error: res.error };
      resolved = { ref: res.ref, selector: res.selector };
    } else {
      resolved = { selector: 'input[type="file"]' };
    }
    const r = await this.host.upload(botId, { ...resolved, files });
    if (!r.ok) return r;
    return { ok: true, output: r.detail || `已上传 ${files.length} 个文件` };
  }

  async downloads(botId: string): Promise<{ ok: true; items: BrowserDownloadEntry[]; output: string } | { ok: false; error: string }> {
    if (!this.host.downloads) return { ok: false, error: "当前宿主不支持查看下载记录" };
    const r = await this.host.downloads(botId);
    if (!r.ok) return r;
    if (!r.items.length) return { ok: true, items: [], output: "当前 bot 浏览器还没有下载记录。" };
    const lines = r.items.map((d) => {
      const kb = d.totalBytes > 0 ? `${Math.round(d.receivedBytes / 1024)}/${Math.round(d.totalBytes / 1024)}KB` : `${Math.round(d.receivedBytes / 1024)}KB`;
      return `- [${d.state}] ${d.filename} (${kb}) → ${d.savePath}`;
    });
    return { ok: true, items: r.items, output: lines.join("\n") };
  }

  async consoleLogs(
    botId: string,
    opts?: { level?: "all" | "error" | "warn"; limit?: number; clear?: boolean },
  ): Promise<{ ok: true; items: BrowserConsoleEntry[]; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.consoleLogs) return { ok: false, error: "当前宿主不支持读取控制台日志" };
    const r = await this.host.consoleLogs(botId, opts);
    if (!r.ok) return r;
    if (!r.items.length) return { ok: true, items: [], output: "控制台暂无匹配的日志或报错。" };
    const lines = r.items.map((c) => {
      const loc = c.source ? ` (${c.source.split("/").pop()}${c.line ? `:${c.line}` : ""})` : "";
      return `[${c.level.toUpperCase()}] ${c.message}${loc}`;
    });
    return { ok: true, items: r.items, output: lines.join("\n") };
  }

  async networkLogs(
    botId: string,
    opts?: { failedOnly?: boolean; filter?: string; limit?: number; clear?: boolean; includeBody?: boolean },
  ): Promise<{ ok: true; items: BrowserNetworkEntry[]; output: string } | { ok: false; error: string }> {
    const chk = this.ensureOpen(botId);
    if (!chk.ok) return chk;
    if (!this.host.networkLogs) return { ok: false, error: "当前宿主不支持读取网络请求日志" };
    const r = await this.host.networkLogs(botId, opts);
    if (!r.ok) return r;
    if (!r.items.length) return { ok: true, items: [], output: opts?.failedOnly ? "暂无失败的网络请求（4xx/5xx/断网）。" : "暂无匹配的网络请求记录。" };
    const lines = r.items.map((n) => {
      const st = n.error ? `ERR:${n.error}` : String(n.statusCode);
      const rt = n.resourceType ? ` [${n.resourceType}]` : "";
      const bodyLine = opts?.includeBody && n.responseBody ? `\n    body: ${n.responseBody.replace(/\s+/g, " ").slice(0, 600)}` : "";
      return `${n.failed ? "❌" : "✓"} ${n.method} ${st}${rt} ${n.url}${bodyLine}`;
    });
    return { ok: true, items: r.items, output: lines.join("\n") };
  }

  async clearSession(botId: string): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    if (!this.host.clearSession) return { ok: false, error: "当前宿主不支持清除登录态" };
    const r = await this.host.clearSession(botId);
    if (!r.ok) return r;
    this.refs.delete(botId);
    return { ok: true, output: "已清除该 bot 浏览器的 Cookie 与本地存储" };
  }

  async stop(botId: string): Promise<{ ok: true; output: string }> {
    await this.host.stop(botId);
    this.refs.delete(botId);
    this.touch(botId, { phase: "closed", loading: false, url: "", title: "", canGoBack: false, canGoForward: false, activeTabId: undefined, tabs: [] });
    this.openOrder = this.openOrder.filter((id) => id !== botId);
    return { ok: true, output: "已关掉浏览器面板（登录态仍保留在该 bot 分区里）" };
  }

  setBounds(botId: string, bounds: BrowserBounds): void {
    this.host.setBounds?.(botId, bounds);
  }

  focus(botId: string): BrowserState | null {
    const s = this.slots.get(botId);
    if (!s || s.phase === "closed") return null;
    this.host.show?.(botId, true);
    this.host.focus?.(botId);
    return s;
  }

  show(botId: string, on: boolean): void {
    this.host.show?.(botId, on);
  }

  /** 宿主导航回调：同步 url/title/loading/canGoBack/canGoForward/tabs */
  applyHostState(
    botId: string,
    patch: Partial<Pick<BrowserState, "url" | "title" | "loading" | "phase" | "error" | "canGoBack" | "canGoForward" | "activeTabId" | "tabs">>,
  ): void {
    if (!this.slots.has(botId)) return;
    this.touch(botId, patch);
  }

  stopAll(): void {
    for (const id of [...this.slots.keys()]) void this.stop(id);
  }
}
