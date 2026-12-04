/**
 * 共用渲染器 — 面板与宠物窗口同源。
 * 纯函数 + 白名单转义，无 DOM 依赖，可被任意 renderer 脚本加载。
 */
/** 本地绝对路径 → file URL（路径含空格/#/? 时必须编码，如 ~/Library/Application Support） */
function fileUrl(path) {
  return "file://" + encodeURI(path).replace(/#/g, "%23").replace(/\?/g, "%3F");
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** IPC / Error → 可读短句（G14 InlineError 共用） */
function errText(e) {
  return String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

/** 面板开合同时写 aria-hidden，避免只改 class 时读屏状态和画面不一致。 */
function setPaneHidden(el, hidden) {
  if (!el) return;
  el.classList.toggle("hidden", !!hidden);
  el.setAttribute("aria-hidden", hidden ? "true" : "false");
}

/** 当前可见的菜单项。折叠在「更多」里、或 aria-hidden 面板里的不算。 */
function menuItems(menu) {
  if (!menu) return [];
  const seen = new Set();
  return [...menu.querySelectorAll("[role=menuitem], .ctx-item, .menu-item, button, summary")].filter((el) => {
    if (seen.has(el)) return false;
    seen.add(el);
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  });
}

function rememberMenuFocus(menu) {
  const prev = document.activeElement;
  if (prev && prev !== document.body && !menu.contains(prev)) menu._restoreFocus = prev;
}

function restoreMenuFocus(menu) {
  const back = menu?._restoreFocus;
  if (back?.isConnected && !menu.contains(back)) back.focus();
}

function moveMenuFocus(menu, dir) {
  const items = menuItems(menu);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  let next = 0;
  if (dir === "first") next = 0;
  else if (dir === "last") next = items.length - 1;
  else if (i < 0) next = dir > 0 ? 0 : items.length - 1;
  else next = (i + dir + items.length) % items.length;
  items.forEach((el, n) => { el.tabIndex = n === next ? 0 : -1; });
  items[next].focus();
}

/** 方向键在菜单条目间移动；Enter 只对非 button 的 menuitem 触发点击。 */
function bindMenuKeys(menu) {
  if (!menu || menu.dataset.menuKeys) return;
  menu.dataset.menuKeys = "1";
  menu.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); moveMenuFocus(menu, 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); moveMenuFocus(menu, -1); }
    else if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); moveMenuFocus(menu, "first"); }
    else if (e.key === "End") { e.preventDefault(); e.stopPropagation(); moveMenuFocus(menu, "last"); }
    else if ((e.key === "Enter" || e.key === " ") && menu.contains(document.activeElement)) {
      const el = document.activeElement;
      if (el.tagName === "BUTTON") return;
      if (el.tagName === "SUMMARY" || el.getAttribute("role") === "menuitem") {
        e.preventDefault();
        el.click();
      }
    }
  });
}

function focusMenu(menu) {
  if (!menu) return;
  bindMenuKeys(menu);
  rememberMenuFocus(menu);
  moveMenuFocus(menu, "first");
}

/** 输入框自适应高度；程序化改 value 不会触发 input，必须手动调一次，否则长文只露出末尾一行 */
function fitComposerInput() {
  const el = typeof document !== "undefined" ? document.getElementById("input") : null;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

/** 写入主输入框并刷新高度；focus/caret 可选 */
function setComposerInput(text, { focus = false, caret } = {}) {
  const el = typeof document !== "undefined" ? document.getElementById("input") : null;
  if (!el) return;
  el.value = text ?? "";
  fitComposerInput();
  if (!focus) return;
  el.focus();
  if (caret === "start") el.setSelectionRange(0, 0);
  else if (caret === "end") el.setSelectionRange(el.value.length, el.value.length);
}

/** 例行最近一次：执行中 / 成功 / 失败 / 没有新内容 / 离开较久已暂停 */
function routineResultLabel(t) {
  if (t && t.pausedReason === "away" && t.enabled === false) return "已暂停 · 离开较久";
  if (!t || !t.lastResult) return "";
  if (t.lastResult === "running") return typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
  if (t.lastResult === "quiet") return "没有新内容";
  if (t.lastResult === "ok") return "完成";
  if (t.lastResult === "error") {
    const lab = typeof statusLabelOf === "function" ? statusLabelOf("error") : "失败";
    return t.lastError ? `${lab}：${String(t.lastError).slice(0, 40)}` : lab;
  }
  return "";
}

/** 一条运行记录：完成 / 失败 / 没有新内容 / 取消 */
function routineHistLabel(h) {
  if (!h) return "";
  if (h.status === "quiet") return "没有新内容";
  if (h.status === "error" || h.ok === false) {
    if (h.error && /取消|abort|停止/i.test(h.error)) return `取消：${String(h.error).slice(0, 80)}`;
    const lab = typeof statusLabelOf === "function" ? statusLabelOf("error") : "失败";
    return `${lab}${h.error ? `：${String(h.error).slice(0, 80)}` : ""}`;
  }
  return "完成";
}

/** 5 段 cron → 人话（例行 / 定时任务共用） */
function describeCron(cron) {
  const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  const [mi, h, d, mo, w] = String(cron || "").trim().split(/\s+/);
  if (!mi) return String(cron || "");
  const t = /^\d+$/.test(h) && /^\d+$/.test(mi) ? `${h.padStart(2, "0")}:${mi.padStart(2, "0")}` : null;
  if (mi === "*" && h === "*" && d === "*" && mo === "*" && w === "*") return "每分钟";
  if (/^\*\/(\d+)$/.test(mi) && h === "*" && d === "*" && w === "*") {
    const n = Number(mi.slice(2));
    if (n >= 60) return "每小时整点";
    if (n > 0 && 60 % n !== 0) return `约每 ${n} 分钟（整点前会短一截）`;
    return `每 ${n} 分钟`;
  }
  if (/^\d+$/.test(mi) && h === "*" && d === "*" && w === "*") return `每小时第 ${mi} 分`;
  if (t && d === "*" && mo === "*" && w === "*") return `每天 ${t}`;
  if (t && d === "*" && mo === "*" && w === "1-5") return `工作日 ${t}`;
  if (t && d === "*" && mo === "*" && /^\d$/.test(w)) return `每周${WEEK[Number(w) % 7]} ${t}`;
  if (t && /^\d+$/.test(d) && mo === "*" && w === "*") return `每月 ${d} 日 ${t}`;
  return String(cron);
}

/** 编辑框下面的一句人话。步长 ≥60 只会落在第 0 分，不能按字面理解成「每 N 分钟」。 */
function cronFieldHint(cron) {
  const spoken = describeCron(cron);
  const mi = String(cron || "").trim().split(/\s+/)[0] || "";
  const step = mi.match(/^\*\/(\d+)$/);
  if (step && Number(step[1]) >= 60) {
    return `${spoken}。分钟只有 0–59，不会按 ${step[1]} 分钟滚动。要每小时请写 0 * * * *。`;
  }
  return spoken && spoken !== String(cron || "").trim() ? spoken : "";
}

/** 能被人直接看懂的排期。对不上就留给「其他」。 */
const ROUTINE_EVERY_MINUTES = [5, 10, 15, 20, 30];
function parseRoutineSchedule(cron) {
  const parts = String(cron || "").trim().split(/\s+/);
  if (parts.length !== 5) return { freq: "cron", cron: String(cron || "").trim() };
  const [mi, h, d, mo, w] = parts;
  const step = mi.match(/^\*\/(\d+)$/);
  if (step && h === "*" && d === "*" && mo === "*" && w === "*") {
    const n = Number(step[1]);
    if (ROUTINE_EVERY_MINUTES.includes(n)) return { freq: "every", every: n };
  }
  if (/^\d+$/.test(mi) && h === "*" && d === "*" && mo === "*" && w === "*") return { freq: "hour", minute: Number(mi) };
  if (/^\d+$/.test(mi) && /^\d+$/.test(h)) {
    const time = `${String(Number(h)).padStart(2, "0")}:${String(Number(mi)).padStart(2, "0")}`;
    if (d === "*" && mo === "*" && w === "*") return { freq: "day", time };
    if (d === "*" && mo === "*" && w === "1-5") return { freq: "work", time };
    if (d === "*" && mo === "*" && /^\d$/.test(w)) return { freq: "week", time, wd: Number(w) };
    if (/^\d+$/.test(d) && Number(d) >= 1 && Number(d) <= 28 && mo === "*" && w === "*") return { freq: "month", time, md: Number(d) };
  }
  return { freq: "cron", cron: parts.join(" ") };
}

function routineScheduleToCron(s) {
  const freq = s?.freq || "day";
  if (freq === "cron") {
    const cron = String(s.cron || "").trim();
    if (!cron) throw new Error("写一下时间");
    return cron;
  }
  if (freq === "every") {
    const n = Number(s.every);
    if (!ROUTINE_EVERY_MINUTES.includes(n)) throw new Error("间隔用 5、10、15、20 或 30 分钟");
    return `*/${n} * * * *`;
  }
  if (freq === "hour") {
    const m = Number(s.minute);
    if (!Number.isInteger(m) || m < 0 || m > 59) throw new Error("分钟要在 0 到 59 之间");
    return `${m} * * * *`;
  }
  const [hh, mm] = String(s.time || "09:00").split(":").map(Number);
  const minute = Number.isFinite(mm) ? mm : 0;
  const hour = Number.isFinite(hh) ? hh : 9;
  if (freq === "day") return `${minute} ${hour} * * *`;
  if (freq === "work") return `${minute} ${hour} * * 1-5`;
  if (freq === "week") return `${minute} ${hour} * * ${Number(s.wd) || 0}`;
  if (freq === "month") {
    const md = Number(s.md);
    if (!Number.isInteger(md) || md < 1 || md > 28) throw new Error("日期用 1 到 28 号");
    return `${minute} ${hour} ${md} * *`;
  }
  throw new Error("选一个频率");
}

function routineWhen(t) {
  const short = (ts) => {
    if (!ts) return "";
    if (typeof fmtTime === "function") return fmtTime(ts);
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  if (t.schedule === false && t.webhookToken) return t.enabled === false ? "Webhook · 已暂停" : "当 Webhook 触发时";
  if (t.kind === "once") {
    if (!t.enabled && t.lastRunAt) return "已触发";
    return t.nextRunAt ? `一次性 · ${short(t.nextRunAt)}` : "一次性";
  }
  const when = describeCron(t.cron);
  const tz = t.timezone ? ` · ${t.timezone}` : "";
  return t.enabled && t.nextRunAt ? `${when}${tz} · 下次 ${short(t.nextRunAt)}` : `${when}${tz}`;
}

/** 例行创建/编辑用的时区选项（空 = 本机） */
const ROUTINE_TZ_OPTS = [
  ["", "本机时区"],
  ["Asia/Shanghai", "中国 (上海)"],
  ["Asia/Tokyo", "日本 (东京)"],
  ["America/New_York", "美东"],
  ["America/Los_Angeles", "美西"],
  ["Europe/London", "伦敦"],
  ["UTC", "UTC"],
];
function timezoneSelectHtml(id, value) {
  const v = value || "";
  const known = ROUTINE_TZ_OPTS.some(([z]) => z === v);
  const extra = !known && v ? `<option value="${esc(v)}" selected>${esc(v)}</option>` : "";
  return `<select id="${esc(id)}" class="skin-select">${ROUTINE_TZ_OPTS.map(([z, l]) => `<option value="${esc(z)}" ${z === v ? "selected" : ""}>${esc(l)}</option>`).join("")}${extra}</select>`;
}

function stripBoardLine(text) {
  // stripBareToolJson 在 chat-blocks.js；历史消息若曾落盘裸 JSON，展示时也剥掉
  const base = typeof stripBareToolJson === "function" ? stripBareToolJson(text) : String(text ?? "");
  return base.replace(/^【(?:已定|交给)】[^\n]*\n?/gm, "").replace(/\n{3,}/g, "\n\n");
}

/** 内容块列表 → HTML（text/code/image/tool_call/file/thinking） */
function renderBlocks(blocks) {
  if (!Array.isArray(blocks)) return renderMarkdown(esc(stripBoardLine(String(blocks ?? ""))));
  return blocks.map(renderBlock).join("");
}

function renderBlock(b) {
  switch (b.type) {
    case "text": return renderMarkdown(esc(stripBoardLine(b.text ?? "")));
    case "code": return `<pre class="code-block"><code${b.lang ? ` class="lang-${esc(b.lang)}"` : ""}>${esc(b.code)}</code></pre>`;
    case "image": {
      const src = b.dataUrl || (b.url || (b.path ? fileUrl(b.path) : ""));
      return src ? `<img class="msg-img" src="${esc(src)}" alt="${esc(b.alt || "image")}" />` : "";
    }
    case "tool_call": return "";
    case "file": return `<div class="file-card">📎 ${esc(b.name || b.path)}${b.size ? ` <span class="hint">${formatBytes(b.size)}</span>` : ""}</div>`;
    case "thinking": return thinkHtml(b);
    default: return "";
  }
}

/** 思考过程：默认折叠成一行「已深度思考 N 秒」，展开看全文 */
function thinkSecs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "不到 1 秒";
  if (n < 1000) return "不到 1 秒";
  // 用向下取整，避免 1.4s 被四舍五入成「2 秒」
  const s = Math.floor(n / 1000);
  return s < 10 ? `${(n / 1000).toFixed(1)} 秒` : `${s} 秒`;
}

/** 整轮耗时（含工具），不要跟「深度思考」混淆 */
function fmtLatency(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return `整轮 ${Math.round(n)}ms`;
  if (n < 10_000) return `整轮 ${(n / 1000).toFixed(1)}s`;
  return `整轮 ${Math.round(n / 1000)}s`;
}

function thinkHtml(b, live) {
  let ms = Number(b?.ms);
  // 正文很长但 ms<1s：多半是旧数据/一次性吐出的错误计时，宁可只显示「已深度思考」也不误导
  if (Number.isFinite(ms) && ms > 0 && ms < 1000 && (b?.text?.length ?? 0) > 80) ms = NaN;
  const hasMs = Number.isFinite(ms) && ms > 0;
  const busy = typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
  const label = live ? busy : `已深度思考${hasMs ? ` ${thinkSecs(ms)}` : ""}`;
  const ico = typeof svgIcon === "function" ? svgIcon("brain") : "💭";
  const arrow = typeof svgIcon === "function" ? svgIcon("chevronRight") : "›";
  return `<details class="think-box${live ? " live" : ""}"${live ? " open" : ""}><summary><span class="tb-ico">${ico}</span><span class="tb-label">${label}</span>${live ? `<span class="dots"></span>` : ""}<span class="tb-arrow">${arrow}</span></summary><div class="tb-body">${esc(b.text ?? "")}</div></details>`;
}

/** 正文里的 [1] [2] → 指向来源的角标（sources 是本条回复的来源列表） */
function citeLinks(html, sources) {
  if (!sources || !sources.length) return html;
  return html.replace(/\[(\d{1,2})\](?![(\]])/g, (m, n) => {
    const s = sources[Number(n) - 1];
    if (!s) return m;
    let host = s.url;
    try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch { /* 保留原样 */ }
    return `<a class="cite" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)} · ${esc(host)}">${n}</a>`;
  });
}

/** 软件内引用 [文字](app:类型/标识) → 可点的彩色标签；label / id 已转义 */
const REF_ICON = { skill: "🧩", bot: "🤖", group: "👥", file: "📄", project: "📁", settings: "⚙️", task: "⏰", memory: "🧠" };
const REF_SVG = { skill: "sparkle", bot: "command", group: "globe", file: "file", project: "archive", settings: "sliders", task: "clock", memory: "brain" };
function refHtml(type, id, label) {
  const fallback = REF_ICON[type];
  if (!fallback) return label;
  const icon = typeof svgIcon === "function" && REF_SVG[type] ? svgIcon(REF_SVG[type]) : fallback;
  return `<a class="ref ref-${type}" data-ref="${type}" data-id="${id}" title="点击打开"><span class="ref-ico">${icon}</span>${label}</a>`;
}

/** 轻量无依赖 LaTeX 数学公式渲染（支持 \frac / \sqrt / 上下标 / 希腊字母 / 常用数学符号） */
const MATH_SYM = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ",
  mu: "μ", pi: "π", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Omega: "Ω",
  sum: "∑", prod: "∏", int: "∫", infty: "∞", pm: "±", mp: "∓", times: "×", div: "÷",
  cdot: "·", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈",
  equiv: "≡", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐",
  iff: "⇔", forall: "∀", exists: "∃", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆",
  cup: "∪", cap: "∩", partial: "∂", nabla: "∇", ldots: "…", cdots: "⋯",
};
function formatMathTex(expr) {
  let s = String(expr || "").trim();
  // 先处理 \frac{a}{b} 和 \sqrt{a}（允许一层嵌套）
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="math-frac"><span class="mf-n">$1</span><span class="mf-d">$2</span></span>');
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, '<span class="math-sqrt">√<span class="ms-b">$1</span></span>');
  }
  s = s.replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]+)\}/g, '<span class="math-rm">$1</span>');
  s = s.replace(/\\([a-zA-Z]+)/g, (m, name) => MATH_SYM[name] || (name === "left" || name === "right" ? "" : m));
  s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>").replace(/\^([a-zA-Z0-9])/g, "<sup>$1</sup>");
  s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>").replace(/_([a-zA-Z0-9])/g, "<sub>$1</sub>");
  s = s.replace(/\\[,;! ]/g, " ");
  return s;
}

/** 轻量 markdown 子集：行内 code / 数学公式 / 粗斜体 / 链接 / 代码块 / 标题 / 列表 / 引用。src 须已 esc() 转义 */
function renderMarkdown(src) {
  if (!src) return "";
  const lines = src.split(/\n/);
  let out = "", i = 0, inCode = false, codeBuf = [], codeLang = "", inMath = false, mathBuf = [];
  // app:type/id ；也认模型常写的 app:tasks / app:task（无斜杠）
  const appRef = (label, type, id) => {
    const t = type === "tasks" ? "task" : type;
    return refHtml(t, id ?? "", label);
  };
  const inline = (t) => {
    // 保护行内 code 不被数学/斜体误匹配
    const codes = [];
    let s = t.replace(/`([^`]+)`/g, (_, c) => {
      codes.push(`<code>${c}</code>`);
      return `\u0000C${codes.length - 1}\u0000`;
    });
    // 行内公式 $...$（避开纯金额如 $100）
    s = s.replace(/\$([^\s$][^$\n]*?[^\s$]|[^\s$0-9])\$/g, (m, expr) => {
      if (/^\d[\d,.\s]*$/.test(expr)) return m;
      return `<span class="math-inline">${formatMathTex(expr)}</span>`;
    });
    s = s
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/\[([^\]]+)\]\(app:([a-z]+)\/([^)]+)\)/g, (_, label, type, id) => appRef(label, type, id))
      .replace(/\[([^\]]+)\]\(app:(tasks?|settings|skills?|memory|vault|gateway|share|webhooks?|mcp|models?|voice|image|access|notifications|instructions|projects?)\)/g, (_, label, type) => appRef(label, type, type === "tasks" || type === "task" ? "" : type))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return s.replace(/\u0000C(\d+)\u0000/g, (_, idx) => codes[Number(idx)] ?? "");
  };
  let list = null;
  const closeList = () => { if (list) { out += `</${list}>`; list = null; } };
  const openList = (tag) => { if (list !== tag) { closeList(); out += `<${tag}>`; list = tag; } };
  const cells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const isTableSep = (row) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(row ?? "");
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      closeList();
      if (!inCode) { inCode = true; codeBuf = []; codeLang = line.slice(3).trim(); }
      else {
        inCode = false;
        // 空代码块不渲染（流式撤回 / 裸 ``` 残留会变成灰色空气泡+横向滚动条）
        if (codeBuf.some((l) => l.trim())) {
          out += `<pre class="code-block"><code${codeLang ? ` class="lang-${codeLang}"` : ""}>${codeBuf.join("\n")}</code></pre>`;
        }
      }
      i++; continue;
    }
    if (inCode) { codeBuf.push(line); i++; continue; }
    // 块级数学公式 $$...$$
    if (/^\s*\$\$/.test(line)) {
      closeList();
      const trimmed = line.trim();
      if (!inMath && trimmed.length > 4 && trimmed.endsWith("$$")) {
        out += `<div class="math-block">${formatMathTex(trimmed.slice(2, -2))}</div>`;
        i++; continue;
      }
      if (!inMath) { inMath = true; mathBuf = []; const rest = trimmed.slice(2).trim(); if (rest) mathBuf.push(rest); }
      else {
        inMath = false;
        if (mathBuf.length) out += `<div class="math-block">${formatMathTex(mathBuf.join(" "))}</div>`;
      }
      i++; continue;
    }
    if (inMath) { mathBuf.push(line); i++; continue; }
    if (line.includes("|") && isTableSep(lines[i + 1])) {
      closeList();
      const head = cells(line);
      i += 2;
      let body = "";
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        body += `<tr>${cells(lines[i]).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`;
        i++;
      }
      out += `<table class="md-table"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
      continue;
    }
    if (/^\s*[-*]\s/.test(line)) { openList("ul"); out += `<li>${inline(line.replace(/^\s*[-*]\s/, ""))}</li>`; i++; continue; }
    if (/^\s*\d+\.\s/.test(line)) { openList("ol"); out += `<li>${inline(line.replace(/^\s*\d+\.\s/, ""))}</li>`; i++; continue; }
    closeList();
    if (/^###\s/.test(line)) { out += `<h3>${inline(line.slice(4))}</h3>`; }
    else if (/^##\s/.test(line)) { out += `<h2>${inline(line.slice(3))}</h2>`; }
    else if (/^#\s/.test(line)) { out += `<h1>${inline(line.slice(2))}</h1>`; }
    else if (/^>\s?/.test(line)) { out += `<blockquote>${inline(line.replace(/^>\s?/, ""))}</blockquote>`; }
    else if (/^-{3,}$/.test(line.trim())) { out += "<hr/>"; }
    else if (!line.trim()) { out += "<br/>"; }
    else { out += `<p>${inline(line)}</p>`; }
    i++;
  }
  closeList();
  // 未闭合围栏：有内容才画出，避免半截 ``` 把后文「吃掉」后只剩空气泡
  if (inCode && codeBuf.some((l) => l.trim())) {
    out += `<pre class="code-block"><code>${codeBuf.join("\n")}</code></pre>`;
  } else if (inCode && codeBuf.length) {
    out += codeBuf.map((l) => l.trim() ? `<p>${inline(l)}</p>` : "<br/>").join("");
  }
  return out;
}

function formatBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
  return (n / 1048576).toFixed(1) + " MB";
}

/** 输入浮层（替代 window.prompt —— Electron 沙箱渲染进程不支持 prompt()）。
 * 返回 Promise<string | null>：确定返回输入值（空串返回 null），取消返回 null。
 */
function askInput(label, placeholder, defaultValue) {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "ask-input-mask";
    mask.innerHTML = `
      <div class="ask-input-box">
        <div class="ask-input-label">${esc(label)}</div>
        <input class="ask-input-field" type="text" placeholder="${esc(placeholder || "")}" value="${esc(defaultValue || "")}" />
        <div class="ask-input-actions">
          <button class="ghost-btn ask-input-cancel">取消</button>
          <button class="primary-btn ask-input-ok">确定</button>
        </div>
      </div>`;
    document.body.appendChild(mask);
    const input = mask.querySelector(".ask-input-field");
    const done = (val) => { mask.remove(); resolve(val); };
    mask.querySelector(".ask-input-ok").onclick = () => done(input.value.trim() || null);
    mask.querySelector(".ask-input-cancel").onclick = () => done(null);
    mask.onclick = (e) => { if (e.target === mask) done(null); };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") done(input.value.trim() || null);
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); }
    });
    input.focus();
    input.select();
  });
}
