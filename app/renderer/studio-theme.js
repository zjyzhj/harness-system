/**
 * Studio Theme, SVG Icon Kit, Floating Toast & Global Shortcuts
 * - 浅色（暖纸工作室）/ 深色（曜石暗黑）/ 跟随系统三态持久化切换
 * - 统一 1.5px 描边线性 SVG 图标，消灭全界面 Emoji / 粗糙 Unicode 符号
 * - 轻盈底部胶囊 Toast 与 macOS 级快捷键（⌘K 搜索 / ⌘N 新线程 / ⌘⇧D 切外观 / ⌘/ 详情）
 */
(function () {
  const THEME_KEY = "harness.theme";
  const mq = typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  const I = (body, sw = "1.6") =>
    `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

  const SVG_ICONS = {
    sun: I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/>'),
    moon: I('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
    monitor: I('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>'),
    check: I('<polyline points="20 6 9 17 4 12"/>', "1.9"),
    close: I('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', "1.8"),
    alert: I('<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>', "1.7"),
    shield: I('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
    key: I('<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>'),
    tool: I('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'),
    file: I('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>'),
    code: I('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'),
    table: I('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/>'),
    archive: I('<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>'),
    media: I('<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/>'),
    music: I('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
    terminal: I('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>'),
    globe: I('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
    search: I('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
    brain: I('<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/>'),
    chevronDown: I('<polyline points="6 9 12 15 18 9"/>', "1.8"),
    chevronRight: I('<polyline points="9 18 15 12 9 6"/>', "1.8"),
    copy: I('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    edit: I('<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
    speak: I('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>'),
    quote: I('<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>'),
    regen: I('<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>'),
    smile: I('<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>'),
    share: I('<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>'),
    trash: I('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6m4-6v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>'),
    sparkle: I('<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>'),
    command: I('<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"/>'),
    clock: I('<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>'),
    sliders: I('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>'),
    plus: I('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', "1.8"),
    link: I('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
    fork: I('<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5v2a3 3 0 0 1-3 3H8.5"/>'),
    listCheck: I('<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>'),
    plug: I('<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>'),
    radio: I('<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>'),
  };

  function svgIcon(name) {
    return SVG_ICONS[name] || SVG_ICONS.tool;
  }

  function getThemeMode() {
    try {
      const v = localStorage.getItem(THEME_KEY);
      if (v === "light" || v === "dark" || v === "auto") return v;
    } catch { /* ignore */ }
    return "auto";
  }

  function resolveTheme(mode) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return mq && mq.matches ? "dark" : "light";
  }

  function applyTheme(mode, syncHost = false) {
    const m = mode || getThemeMode();
    const effective = resolveTheme(m);
    document.documentElement.dataset.theme = effective;
    document.documentElement.dataset.themeMode = m;
    if (syncHost) {
      try { window.harness?.theme?.set?.(m); } catch { /* ignore */ }
    }
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      const labels = {
        auto: "外观：跟随系统（⌘⇧D 切换）",
        dark: "外观：深色模式（⌘⇧D 切换）",
        light: "外观：浅色模式（⌘⇧D 切换）",
      };
      const iconHtml = m === "dark" ? SVG_ICONS.moon : m === "light" ? SVG_ICONS.sun : SVG_ICONS.monitor;
      btn.innerHTML = btn.classList.contains("rail-btn")
        ? `${iconHtml}<span class="rail-tip">外观</span>`
        : iconHtml;
      btn.title = labels[m] || labels.auto;
      btn.setAttribute("aria-label", btn.title);
    }
  }

  function setThemeMode(mode, silent = false) {
    const next = mode === "dark" || mode === "light" ? mode : "auto";
    try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
    applyTheme(next, true);
    if (!silent) {
      const name = next === "dark" ? "曜石深色" : next === "light" ? "暖纸浅色" : "跟随系统";
      studioToast(`外观已切换为「${name}」`);
    }
  }

  function cycleTheme() {
    const cur = getThemeMode();
    const next = cur === "auto" ? "dark" : cur === "dark" ? "light" : "auto";
    setThemeMode(next);
  }

  /** 底部居中的轻盈毛玻璃胶囊 Toast */
  let toastTimer = null;
  function studioToast(message, tone = "info") {
    if (typeof document === "undefined" || !document.body) return;
    let el = document.getElementById("studio-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "studio-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.className = `studio-toast st-${tone}`;
    el.textContent = String(message || "");
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 2200);
  }

  // 立即应用，避免首屏闪烁
  applyTheme(undefined, true);
  if (mq && mq.addEventListener) {
    mq.addEventListener("change", () => {
      if (getThemeMode() === "auto") applyTheme("auto");
    });
  }
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) applyTheme(e.newValue || "auto", false);
  });
  try {
    window.harness?.onThemeChanged?.((mode) => {
      try { localStorage.setItem(THEME_KEY, mode); } catch { /* ignore */ }
      applyTheme(mode, false);
    });
  } catch { /* ignore */ }

  window.addEventListener("DOMContentLoaded", () => {
    applyTheme();
    const btn = document.getElementById("theme-toggle");
    if (btn) btn.addEventListener("click", cycleTheme);
    document.getElementById("cmd-palette-btn")?.addEventListener("click", () => openCommandPalette());
    document.getElementById("quickbar-btn")?.addEventListener("click", () => {
      document.getElementById("more-menu")?.classList.add("hidden");
      window.harness?.quickbar?.toggle?.();
    });
    document.getElementById("meeting-btn")?.addEventListener("click", () => {
      document.getElementById("more-menu")?.classList.add("hidden");
      if (typeof meetingMinutesFlow === "function") void meetingMinutesFlow();
    });

    initSplitResizers();

    // 全局 macOS 级快捷键
    document.addEventListener("keydown", (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      // ⌘K：打开全能命令面板（Command Palette）
      if (k === "k" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openCommandPalette();
      }
      // ⌘⇧D：切换浅色/深色/跟随系统
      if (k === "d" && e.shiftKey && !e.altKey) {
        e.preventDefault();
        cycleTheme();
      }
      // ⌘/：切换右侧详情抽屉
      if (e.key === "/" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (typeof toggleDetails === "function") toggleDetails();
      }
      // ⌘N：为当前 bot 新开一条线程
      if (k === "n" && !e.shiftKey && !e.altKey) {
        if (typeof currentBot !== "undefined" && currentBot && typeof newThreadForCurrentBot === "function") {
          e.preventDefault();
          void newThreadForCurrentBot();
        }
      }
    });
  });

  /** 全能 ⌘K 命令面板：模糊搜索快捷指令、切换 Bot/群聊、打开工具与设置 */
  function openCommandPalette() {
    if (typeof document === "undefined" || !document.body) return;
    const existing = document.getElementById("cmd-palette-mask");
    if (existing) { existing.remove(); return; }

    const items = [];
    const push = (group, title, sub, icon, kbd, run) => items.push({ group, title, sub, icon, kbd, run });

    push("快捷操作", "打开全局悬浮快问条", "在任意应用按 ⌥Space 呼出", "sparkle", "⌥Space", () => window.harness?.quickbar?.toggle?.());
    push("快捷操作", "压缩当前会话上下文", "执行 /compact 提炼早期对话摘要", "archive", "/compact", () => { if (typeof runCompactSession === "function") void runCompactSession(); });
    push("快捷操作", "新开会话线程", "为当前 Bot 开启全新对话", "plus", "⌘N", () => { if (typeof newThreadForCurrentBot === "function") void newThreadForCurrentBot(); });
    push("快捷操作", "切换深度思考", "开启或关闭先推理再回答", "brain", "/think", () => { document.querySelector('#composer-tools [data-ct="think"]')?.click(); });
    push("快捷操作", "切换外观主题", "跟随系统 / 暖纸浅色 / 曜石深色", "sun", "⌘⇧D", () => cycleTheme());
    push("快捷操作", "聚焦消息全文搜索", "搜索所有历史会话与消息", "search", "搜索", () => {
      const box = document.getElementById("search-box");
      if (box && box.classList.contains("hidden")) document.getElementById("search-toggle")?.click();
      else document.getElementById("search-input")?.focus();
    });
    const hubOr = (space, sec, fallback) => () => {
      if (window.StudioHub?.open) window.StudioHub.open(space, sec);
      else fallback?.();
    };
    push("工作区与设置", "本地知识库（RAG）", "管理已索引的本地文档/笔记/代码文件夹", "archive", "⌘3", hubOr("assets", "kb", () => typeof kbFlow === "function" && kbFlow()));
    push("工作区与设置", "记忆中心", "查看、整理与压缩 Bot 长期记忆", "brain", "记忆", hubOr("assets", "memory", () => typeof memoryFlow === "function" && memoryFlow()));
    push("工作区与设置", "定时例行任务", "查看和管理自动执行的例行", "clock", "⌘2", hubOr("automation", "tasks", () => typeof tasksFlow === "function" && tasksFlow()));
    push("工作区与设置", "远程消息桥接（手机遥控）", "配置 Telegram / 飞书 / 企业微信 / Slack 渠道", "radio", "/channels", hubOr("automation", "channels", () => typeof channelsFlow === "function" && channelsFlow()));
    push("工作区与设置", "会议录音转写与纪要", "导入音频自动转写并生成结构化纪要与待办", "speak", "/meeting", hubOr("automation", "meeting", () => typeof meetingMinutesFlow === "function" && void meetingMinutesFlow()));
    push("工作区与设置", "技能管理与能力商店", "安装、编辑与管理技能和 MCP 协议", "sparkle", "⌘4", hubOr("capabilities", "skills", () => typeof skillsFlow === "function" && skillsFlow()));
    push("工作区与设置", "MCP 生态与电脑授权", "配置 MCP 服务器与辅助功能权限", "plug", "MCP", hubOr("capabilities", "mcp", () => typeof mcpFlow === "function" && mcpFlow()));
    push("工作区与设置", "设置中心 · 模型与供应商", "配置 OpenAI / CLI (agy/claude/codex/cursor) / 搜索引擎", "sliders", "⌘,", hubOr("settings", "models", () => typeof settingsFlow === "function" && settingsFlow()));
    push("工作区与设置", "环境配置与密钥", "管理 API Key 与环境变量", "key", "环境", hubOr("settings", "env", () => typeof envFlow === "function" && envFlow()));
    push("协作舞台", "切换内置浏览器", "在右侧舞台打开或收起 Bot 浏览器", "globe", "/browser", () => { window.StudioHub?.close?.(); document.getElementById("bb-toggle")?.click(); });
    push("协作舞台", "切换工作台（Live Preview）", "查看和实时预览 HTML / SVG / Markdown / CSV", "code", "工作台", () => { window.StudioHub?.close?.(); document.getElementById("wb-toggle")?.click(); });
    push("协作舞台", "切换右侧检查器", "查看详情、工作区、会话、产出与记忆", "command", "⌘/", () => { window.StudioHub?.close?.(); if (typeof toggleDetails === "function") toggleDetails(); });
    push("协作舞台", "切换电脑画面面板", "查看或接管本机/云端桌面", "monitor", "电脑", () => { window.StudioHub?.close?.(); document.getElementById("hp-toggle")?.click(); });
    push("协作舞台", "切换舞台分屏比例", "在均衡分屏与宽屏舞台间切换", "sliders", "布局", () => document.getElementById("stage-layout-btn")?.click());

    if (typeof bots !== "undefined" && Array.isArray(bots)) {
      for (const b of bots) {
        if (b.hidden) continue;
        push("切换 Bot", b.name, b.role || "Bot", "command", b.isMaster ? "主控" : "", () => { if (typeof selectBot === "function") void selectBot(b); });
      }
    }
    if (typeof groupList !== "undefined" && Array.isArray(groupList)) {
      for (const g of groupList) {
        push("切换群聊", g.name, `${(g.members || []).length} 位成员`, "globe", "群", () => { if (typeof selectGroup === "function") void selectGroup(g); });
      }
    }

    const mask = document.createElement("div");
    mask.id = "cmd-palette-mask";
    mask.innerHTML = `
      <div id="cmd-palette" role="dialog" aria-modal="true" aria-label="命令面板">
        <div class="cp-head">
          <span class="cp-search-ico">${SVG_ICONS.search}</span>
          <input id="cp-input" type="text" placeholder="搜索命令、Bot、群聊、设置…" autocomplete="off" spellcheck="false" />
          <kbd class="cp-kbd">Esc</kbd>
        </div>
        <div id="cp-list" class="cp-list" role="listbox"></div>
      </div>`;
    document.body.appendChild(mask);

    const input = mask.querySelector("#cp-input");
    const listEl = mask.querySelector("#cp-list");
    let filtered = items;
    let idx = 0;

    const close = () => mask.remove();
    const runAt = (i) => {
      const it = filtered[i];
      if (!it) return;
      close();
      it.run();
    };

    const escapeH = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    const render = () => {
      const q = input.value.trim().toLowerCase();
      filtered = q
        ? items.filter((it) => `${it.group} ${it.title} ${it.sub} ${it.kbd}`.toLowerCase().includes(q))
        : items;
      idx = Math.min(idx, Math.max(0, filtered.length - 1));
      if (!filtered.length) {
        listEl.innerHTML = `<div class="cp-empty">未找到匹配「${escapeH(q)}」的命令</div>`;
        return;
      }
      let html = "";
      let lastGroup = "";
      filtered.forEach((it, i) => {
        if (it.group !== lastGroup) {
          lastGroup = it.group;
          html += `<div class="cp-group">${escapeH(it.group)}</div>`;
        }
        html += `<div class="cp-item${i === idx ? " on" : ""}" role="option" data-i="${i}">
          <span class="cp-ico">${svgIcon(it.icon)}</span>
          <span class="cp-main"><span class="cp-title">${escapeH(it.title)}</span><span class="cp-sub">${escapeH(it.sub)}</span></span>
          ${it.kbd ? `<kbd class="cp-kbd">${escapeH(it.kbd)}</kbd>` : ""}
        </div>`;
      });
      listEl.innerHTML = html;
      listEl.querySelectorAll(".cp-item").forEach((el) => {
        el.onmouseenter = () => {
          idx = Number(el.dataset.i);
          listEl.querySelectorAll(".cp-item").forEach((x) => x.classList.toggle("on", Number(x.dataset.i) === idx));
        };
        el.onmousedown = (ev) => { ev.preventDefault(); runAt(Number(el.dataset.i)); };
      });
      listEl.querySelector(".cp-item.on")?.scrollIntoView({ block: "nearest" });
    };

    input.oninput = () => { idx = 0; render(); };
    input.onkeydown = (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); close(); }
      else if (ev.key === "ArrowDown") { ev.preventDefault(); if (filtered.length) { idx = (idx + 1) % filtered.length; render(); } }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); if (filtered.length) { idx = (idx - 1 + filtered.length) % filtered.length; render(); } }
      else if (ev.key === "Enter") { ev.preventDefault(); runAt(idx); }
    };
    mask.onclick = (ev) => { if (ev.target === mask) close(); };
    render();
    input.focus();
  }

  /** 为所有主分栏（左侧栏 / 右侧工作台 / 右侧详情栏）注入可拖拽分割线，宽度持久化且双击还原默认 */
  function initSplitResizers() {
    const appEl = document.getElementById("app");
    if (!appEl) return;

    const specs = [
      {
        id: "sidebar",
        key: "harness.sideWidth",
        side: "right",
        min: 180,
        max: () => Math.min(400, Math.floor(window.innerWidth * 0.36)),
        apply: (el, w) => { el.style.width = w ? `${w}px` : ""; },
        skip: () => appEl.classList.contains("side-rail"),
      },
      {
        id: "workbench",
        key: "harness.wbWidth",
        side: "left",
        min: 300,
        max: () => Math.floor(window.innerWidth * 0.72),
        apply: (el, w) => { el.style.width = w ? `${w}px` : ""; },
      },
      {
        id: "details",
        key: "harness.detailsWidth",
        side: "left",
        min: 220,
        max: () => Math.min(520, Math.floor(window.innerWidth * 0.48)),
        apply: (el, w) => {
          el.style.width = w ? `${w}px` : "";
          el.style.flexBasis = w ? `${w}px` : "";
        },
      },
    ];

    for (const sp of specs) {
      const target = document.getElementById(sp.id);
      if (!target || target.parentElement !== appEl) continue;

      // 恢复上次拖拽的宽度
      try {
        const saved = Number(localStorage.getItem(sp.key));
        if (saved >= sp.min && saved <= sp.max()) sp.apply(target, saved);
      } catch { /* ignore */ }

      const handle = document.createElement("div");
      handle.className = "split-resizer";
      handle.dataset.for = sp.id;
      handle.title = "拖动调整分栏宽度（双击恢复默认）";
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", "vertical");

      if (sp.side === "right") target.after(handle);
      else target.before(handle);

      handle.addEventListener("dblclick", () => {
        if (sp.skip?.()) return;
        sp.apply(target, 0);
        try { localStorage.removeItem(sp.key); } catch { /* ignore */ }
      });

      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || sp.skip?.()) return;
        e.preventDefault();
        const startX = e.clientX;
        const startW = target.getBoundingClientRect().width;
        handle.classList.add("dragging");
        document.body.classList.add("is-resizing");
        try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }

        const onMove = (ev) => {
          const dx = sp.side === "right" ? (ev.clientX - startX) : (startX - ev.clientX);
          const maxW = sp.max();
          const nextW = Math.round(Math.min(Math.max(startW + dx, sp.min), Math.max(sp.min, maxW)));
          sp.apply(target, nextW);
          try { localStorage.setItem(sp.key, String(nextW)); } catch { /* ignore */ }
        };
        const onUp = (ev) => {
          handle.classList.remove("dragging");
          document.body.classList.remove("is-resizing");
          try { handle.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", onUp);
          handle.removeEventListener("pointercancel", onUp);
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onUp);
      });
    }
  }

  window.svgIcon = svgIcon;
  window.getThemeMode = getThemeMode;
  window.setThemeMode = setThemeMode;
  window.cycleTheme = cycleTheme;
  window.studioToast = studioToast;
  window.openCommandPalette = openCommandPalette;
})();
