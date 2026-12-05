// Bot 内部浏览器面板：chrome 在 renderer；页面由主进程 WebContentsView 盖在 #bb-stage 上。
// 内置 ResizeObserver 自动同步坐标 + 浮层/弹窗自动防遮挡（开弹窗或命令面板时自动隐藏原生 WebContentsView）。
let botBrowserOpen = false;
let botBrowserState = null;
let bbWidth = Number(localStorage.getItem("harness.bbWidth")) || 540;
let bbHeight = Number(localStorage.getItem("harness.bbHeight")) || 360;
let bbDock = localStorage.getItem("harness.bbDock") === "bottom" ? "bottom" : "right";
let bbPaintGen = 0;
let bbOccluded = false;
let bbResizeObs = null;
let bbSyncRaf = 0;
const BB_HINT = "遇验证码或本人登录时可直接操作网页；完成后在聊天说「继续」。";

function bbEls() {
  return {
    box: $("#bot-browser"),
    stage: $("#bb-stage"),
    tabs: $("#bb-tabs"),
    url: $("#bb-url"),
    status: $("#bb-status"),
    toggle: $("#bb-toggle"),
    back: $("#bb-back"),
    forward: $("#bb-forward"),
  };
}

function renderBrowserTabs(st) {
  const { tabs } = bbEls();
  if (!tabs) return;
  const list = Array.isArray(st?.tabs) ? st.tabs : [];
  if (list.length <= 1) {
    tabs.classList.add("hidden");
    tabs.innerHTML = "";
    return;
  }
  tabs.classList.remove("hidden");
  const closeIco = typeof svgIcon === "function" ? svgIcon("close") : "✕";
  tabs.innerHTML = list.map((t) => {
    const label = (t.title || (t.url && t.url !== "about:blank" ? t.url.replace(/^https?:\/\//, "") : "新标签页")).slice(0, 26);
    return `<div class="bb-tab ${t.active ? "on" : ""}" role="tab" aria-selected="${t.active ? "true" : "false"}" data-tab="${esc(t.id)}" title="${esc(t.url || label)}">
      <span class="bb-tab-t">${esc(label)}</span>
      <button type="button" class="bb-tab-x" data-close-tab="${esc(t.id)}" aria-label="关闭标签">${closeIco}</button>
    </div>`;
  }).join("") + `<button type="button" class="bb-tab-add" id="bb-tab-add" title="新建标签页" aria-label="新建标签页">+</button>`;

  tabs.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", async (e) => {
      if (e.target.closest("[data-close-tab]")) return;
      if (!currentBot || !api.browser.switchTab) return;
      await api.browser.switchTab(currentBot.id, el.dataset.tab);
      await refreshBrowserState();
      scheduleBrowserBounds();
    });
  });
  tabs.querySelectorAll("[data-close-tab]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!currentBot || !api.browser.closeTab) return;
      const r = await api.browser.closeTab(currentBot.id, btn.dataset.closeTab);
      if (r?.ok && (!r.tabs || r.tabs.length === 0)) {
        showBotBrowser(false);
        applyBrowserState(null);
      } else {
        await refreshBrowserState();
        scheduleBrowserBounds();
      }
    });
  });
  tabs.querySelector("#bb-tab-add")?.addEventListener("click", async () => {
    if (!currentBot || !api.browser.newTab) return;
    await api.browser.newTab(currentBot.id);
    await refreshBrowserState();
    scheduleBrowserBounds();
    $("#bb-url")?.focus();
  });
}

/** 检查当前是否有弹窗/灯箱/命令面板/下拉菜单/全页工作区，若有则临时隐藏原生 WebContentsView 彻底防遮挡 */
function hasBlockingOverlay() {
  const hub = document.getElementById("studio-hub");
  if (hub && !hub.classList.contains("hidden")) return true;
  const modal = document.getElementById("modal-root");
  if (modal && modal.childElementCount > 0) return true;
  const lb = document.getElementById("lightbox");
  if (lb && !lb.classList.contains("hidden")) return true;
  if (document.querySelector(".cmd-palette-mask, .ctx-menu, .pop-float, .lightbox")) return true;
  for (const id of ["more-menu", "tools-menu"]) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains("hidden")) return true;
  }
  return false;
}

function updateBrowserOcclusion() {
  if (!botBrowserOpen || !currentBot) return;
  const occ = hasBlockingOverlay();
  const { stage } = bbEls();
  stage?.classList.toggle("is-occluded", occ);
  if (occ === bbOccluded) return;
  bbOccluded = occ;
  if (occ) {
    api.browser.show(currentBot.id, false);
  } else {
    api.browser.show(currentBot.id, true);
    scheduleBrowserBounds();
  }
}

function scheduleBrowserBounds() {
  if (bbSyncRaf) return;
  bbSyncRaf = requestAnimationFrame(() => {
    bbSyncRaf = 0;
    syncBrowserBounds();
  });
}

function syncBottomDockGeometry() {
  const active = !!(botBrowserOpen && bbDock === "bottom");
  document.body.classList.toggle("bb-bottom-open", active);
  const root = document.documentElement;
  if (!active) {
    root.style.removeProperty("--bb-bottom-left");
    root.style.removeProperty("--bb-bottom-width");
    root.style.removeProperty("--bb-bottom-h");
    return;
  }
  const chat = document.getElementById("chat");
  const { box } = bbEls();
  const h = Math.round(box?.getBoundingClientRect().height || bbHeight || 360);
  root.style.setProperty("--bb-bottom-h", `${h}px`);
  if (chat) {
    const r = chat.getBoundingClientRect();
    if (r.width > 0) {
      root.style.setProperty("--bb-bottom-left", `${Math.round(r.left + 12)}px`);
      root.style.setProperty("--bb-bottom-width", `${Math.max(320, Math.round(r.width - 24))}px`);
    }
  }
}

function applyBrowserDock() {
  const { box } = bbEls();
  if (!box) return;
  const isRight = bbDock === "right";
  box.dataset.dock = bbDock;
  box.classList.toggle("bb-dock-right", isRight);
  box.classList.toggle("bb-dock-bottom", !isRight);
  if (isRight) {
    box.style.height = "";
    const railW = document.getElementById("activity-rail")?.getBoundingClientRect().width || 52;
    const sideEl = document.getElementById("sidebar");
    const sideW = sideEl && getComputedStyle(sideEl).display !== "none" ? sideEl.getBoundingClientRect().width : 0;
    const maxByChat = Math.max(320, Math.floor(window.innerWidth - railW - sideW - 320));
    const w = Math.min(Math.max(bbWidth, 320), Math.floor(window.innerWidth * 0.7), maxByChat);
    box.style.width = `${w}px`;
  } else {
    box.style.width = "";
    const h = Math.min(Math.max(bbHeight, 240), Math.floor(window.innerHeight * 0.62));
    box.style.height = `${h}px`;
  }
  syncBottomDockGeometry();
  const dockBtn = document.getElementById("bb-dock");
  if (dockBtn) dockBtn.title = isRight ? "当前：右侧并排（点此切到底部）" : "当前：底部浮窗（点此切到右侧并排）";
}

function showBotBrowser(on) {
  const { box, toggle } = bbEls();
  if (!box) return;
  botBrowserOpen = !!on;
  setPaneHidden(box, !on);
  document.body.classList.toggle("bb-open", !!on);
  toggle?.classList.toggle("on", !!on);
  if (on) {
    // 右侧并排模式打开时自动收起右栏详情与工作台，给侧栏 + 聊天 + 浏览器留足舒适三栏视野
    if (bbDock === "right") {
      if (typeof showWorkbench === "function" && document.body.classList.contains("wb-open")) {
        showWorkbench(false);
      }
      if (typeof toggleDetails === "function" && document.body.classList.contains("details-open")) {
        toggleDetails(false);
      }
    }
    applyBrowserDock();
    bbOccluded = hasBlockingOverlay();
    if (currentBot) {
      if (!bbOccluded) {
        api.browser.show(currentBot.id, true);
        api.browser.focus(currentBot.id);
        scheduleBrowserBounds();
      } else {
        api.browser.show(currentBot.id, false);
      }
      void refreshBrowserState(++bbPaintGen);
    }
  } else {
    syncBottomDockGeometry();
    if (currentBot) {
      bbOccluded = false;
      api.browser.show(currentBot.id, false);
      api.browser.bounds(currentBot.id, { x: 0, y: 0, width: 0, height: 0 });
      paintBrowserHint("");
    } else {
      bbOccluded = false;
      paintBrowserHint("");
    }
  }
}

function syncBrowserBounds() {
  if (!botBrowserOpen || !currentBot || bbOccluded) return;
  const { stage } = bbEls();
  if (!stage) return;
  const r = stage.getBoundingClientRect();
  api.browser.bounds(currentBot.id, {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height),
  });
}

async function refreshBrowserState(gen = ++bbPaintGen) {
  if (!currentBot) return;
  const st = await api.browser.state(currentBot.id).catch(() => null);
  if (gen !== bbPaintGen) return;
  applyBrowserState(st);
}

function paintBrowserHint(message) {
  const hint = document.getElementById("bb-hint");
  if (!hint) return;
  if (message) {
    hint.textContent = message;
    hint.classList.add("is-error", "inline-error");
    hint.setAttribute("role", "alert");
  } else if (hint.classList.contains("is-error")) {
    hint.textContent = BB_HINT;
    hint.classList.remove("is-error", "inline-error");
    hint.removeAttribute("role");
  }
}

function browserPhaseLabel(st) {
  const lab = (key, fallback) => (typeof statusLabelOf === "function" ? statusLabelOf(key) : fallback);
  if (!st || st.phase === "closed") return lab("idle", "空闲");
  if (st.loading || st.phase === "loading") return lab("running", "加载中");
  if (st.phase === "error") {
    const err = lab("error", "失败");
    return st.error ? `${err} · ${st.error}` : err;
  }
  const idle = lab("idle", "就绪");
  return st.title ? `${idle} · ${st.title}` : idle;
}

function applyBrowserState(st) {
  botBrowserState = st;
  const { url, status, back, forward } = bbEls();
  if (!url) return;
  if (st?.url && document.activeElement !== url) url.value = st.url === "about:blank" ? "" : st.url;
  if (status) {
    status.textContent = browserPhaseLabel(st);
    status.dataset.phase = st?.phase || "closed";
  }
  if (back) back.disabled = st?.canGoBack === false;
  if (forward) forward.disabled = st?.canGoForward === false;
  renderBrowserTabs(st);
  if (st?.phase === "error") paintBrowserHint(st.error || "这一页打不开");
  else paintBrowserHint("");
  if (st && st.phase !== "closed" && st.phase !== "error" && !botBrowserOpen) showBotBrowser(true);
}

async function openBotBrowser(url) {
  if (!currentBot) {
    showBotBrowser(true);
    applyBrowserState({ phase: "error", error: "先选一只 bot，再打开它的浏览器。" });
    return;
  }
  showBotBrowser(true);
  const r = await api.browser.open(currentBot.id, url || undefined);
  if (r?.ok === false) {
    bbPaintGen += 1;
    applyBrowserState({ phase: "error", error: r.error || "打开失败", url: url || "" });
    return;
  }
  await refreshBrowserState();
  scheduleBrowserBounds();
}

async function gotoBotBrowser() {
  if (!currentBot) return;
  const { url } = bbEls();
  const raw = (url?.value || "").trim();
  if (!raw) {
    paintBrowserHint("先填写要打开的地址");
    return;
  }
  showBotBrowser(true);
  const r = await api.browser.goto(currentBot.id, raw);
  if (r?.ok === false) {
    bbPaintGen += 1;
    applyBrowserState({ phase: "error", error: r.error || "前往失败", url: raw });
    return;
  }
  await refreshBrowserState();
}

function bindBotBrowser() {
  const { box, stage, url } = bbEls();
  if (!box) return;
  $("#bb-toggle")?.addEventListener("click", () => {
    if (botBrowserOpen) showBotBrowser(false);
    else void openBotBrowser();
  });
  $("#bb-hide")?.addEventListener("click", () => showBotBrowser(false));
  $("#bb-go")?.addEventListener("click", () => void gotoBotBrowser());
  $("#bb-back")?.addEventListener("click", async () => {
    if (!currentBot) return;
    await api.browser.back(currentBot.id);
    await refreshBrowserState();
  });
  $("#bb-forward")?.addEventListener("click", async () => {
    if (!currentBot || !api.browser.forward) return;
    await api.browser.forward(currentBot.id);
    await refreshBrowserState();
  });
  $("#bb-reload")?.addEventListener("click", async () => {
    if (!currentBot) return;
    await api.browser.reload(currentBot.id);
    await refreshBrowserState();
  });
  $("#bb-newtab")?.addEventListener("click", async () => {
    if (!currentBot || !api.browser.newTab) return;
    await api.browser.newTab(currentBot.id);
    await refreshBrowserState();
    scheduleBrowserBounds();
    url?.focus();
  });
  $("#bb-diag")?.addEventListener("click", async () => {
    if (!currentBot || typeof sheet !== "function") return;
    const [con, net, dls] = await Promise.all([
      api.browser.consoleLogs?.(currentBot.id, { level: "all", limit: 40 }).catch(() => null),
      api.browser.networkLogs?.(currentBot.id, { failedOnly: false, limit: 40 }).catch(() => null),
      api.browser.downloads?.(currentBot.id).catch(() => null),
    ]);
    const conItems = con?.items ?? [];
    const netItems = net?.items ?? [];
    const dlItems = dls?.items ?? [];
    const errCount = conItems.filter((c) => c.level === "error").length;
    const failNet = netItems.filter((n) => n.failed);
    const modal = sheet({
      icon: "诊",
      title: "页面诊断（Console / Network / 下载）",
      sub: `${errCount} 条控制台报错 · ${failNet.length} 条失败请求 · ${dlItems.length} 条下载记录`,
      wide: true,
    });
    const body = modal.querySelector(".mx-body");
    body.innerHTML = `
      <div class="d-sec">
        <h4>控制台日志（最近 ${conItems.length} 条）</h4>
        ${conItems.length
          ? `<div class="diag-list">${conItems.slice().reverse().map((c) => `<div class="diag-row ${c.level === "error" ? "err" : c.level === "warn" ? "warn" : ""}"><code>[${esc(c.level.toUpperCase())}]</code> <span>${esc(c.message)}</span></div>`).join("")}</div>`
          : `<p class="hint">暂无控制台日志或报错。</p>`}
      </div>
      <div class="d-sec" style="margin-top:12px">
        <h4>网络请求（失败 ${failNet.length} / 总计 ${netItems.length}）</h4>
        ${netItems.length
          ? `<div class="diag-list">${netItems.slice().reverse().map((n) => `<div class="diag-row ${n.failed ? "err" : ""}"><code>${esc(n.method)} ${esc(n.error || String(n.statusCode))}</code> <span>${esc(n.url)}</span></div>`).join("")}</div>`
          : `<p class="hint">暂无网络请求记录。</p>`}
      </div>
      ${dlItems.length ? `<div class="d-sec" style="margin-top:12px">
        <h4>网页下载（最近 ${dlItems.length} 条）</h4>
        <div class="diag-list">${dlItems.map((d) => `<div class="diag-row"><code>[${esc(d.state)}]</code> <span>${esc(d.filename)} → ${esc(d.savePath)}</span></div>`).join("")}</div>
      </div>` : ""}
      <div class="actions" style="margin-top:14px">
        <button class="ghost-btn" id="bb-diag-send" type="button">发给 Bot 排查</button>
        <button class="primary-btn" id="bb-diag-close" type="button">关闭</button>
      </div>`;
    body.querySelector("#bb-diag-close").onclick = closeModal;
    body.querySelector("#bb-diag-send").onclick = () => {
      const summary = [
        `请帮我排查当前内置浏览器页面（${botBrowserState?.url || ""}）的报错：`,
        errCount ? `\n控制台报错：\n${conItems.filter((c) => c.level === "error").slice(-10).map((c) => `- ${c.message}`).join("\n")}` : "\n控制台无报错。",
        failNet.length ? `\n失败网络请求：\n${failNet.slice(-10).map((n) => `- ${n.method} ${n.error || n.statusCode} ${n.url}`).join("\n")}` : "\n无失败网络请求。",
      ].join("");
      const inp = $("#input");
      if (inp) { inp.value = summary; inp.dispatchEvent(new Event("input")); inp.focus(); }
      closeModal();
    };
  });
  $("#bb-snap")?.addEventListener("click", async () => {
    if (!currentBot || !api.browser.screenshot) return;
    const r = await api.browser.screenshot(currentBot.id).catch((e) => ({ ok: false, error: String(e) }));
    if (!r?.ok || !r.dataUrl) {
      paintBrowserHint(r?.error || "截屏失败");
      return;
    }
    if (typeof pendingAtt !== "undefined" && typeof renderPending === "function") {
      pendingAtt.push({ type: "image", dataUrl: r.dataUrl, alt: r.title || r.url || "网页截图" });
      renderPending();
      if (typeof toast === "function") toast("已截取当前网页并附到聊天输入框");
      $("#input")?.focus();
    }
  });
  $("#bb-ext")?.addEventListener("click", async () => {
    const targetUrl = (botBrowserState?.url && /^https?:/i.test(botBrowserState.url) ? botBrowserState.url : (url?.value || "").trim());
    if (!targetUrl) return paintBrowserHint("当前没有可打开的网址");
    const full = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;
    await api.browser.openExternal?.(full);
  });
  $("#bb-clear")?.addEventListener("click", async () => {
    if (!currentBot || !api.browser.clearSession) return;
    if (!confirm(`确定清除「${currentBot.name}」的内置浏览器登录态（Cookie 与本地存储）吗？`)) return;
    const r = await api.browser.clearSession(currentBot.id).catch((e) => ({ ok: false, error: String(e) }));
    if (r?.ok) {
      if (typeof toast === "function") toast("已清除该 bot 的浏览器登录态");
      await api.browser.reload(currentBot.id).catch(() => {});
    } else {
      paintBrowserHint(r?.error || "清除失败");
    }
  });
  $("#bb-stop")?.addEventListener("click", async () => {
    if (!currentBot) return;
    await api.browser.stop(currentBot.id);
    showBotBrowser(false);
    applyBrowserState(null);
  });
  url?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void gotoBotBrowser();
    }
  });
  $("#bb-dock")?.addEventListener("click", () => {
    bbDock = bbDock === "right" ? "bottom" : "right";
    try { localStorage.setItem("harness.bbDock", bbDock); } catch {}
    applyBrowserDock();
    scheduleBrowserBounds();
  });
  const resize = $("#bb-resize");
  if (resize) {
    resize.title = "拖动调整浏览器尺寸（双击恢复默认）";
    resize.addEventListener("dblclick", () => {
      if (bbDock === "right") {
        bbWidth = 540;
        try { localStorage.removeItem("harness.bbWidth"); } catch {}
      } else {
        bbHeight = 360;
        try { localStorage.removeItem("harness.bbHeight"); } catch {}
      }
      applyBrowserDock();
      scheduleBrowserBounds();
    });
    resize.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = box.getBoundingClientRect();
      const startW = rect.width;
      const startH = rect.height;
      resize.classList.add("dragging");
      document.body.classList.add(bbDock === "right" ? "is-resizing" : "is-resizing-v");
      try { resize.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const onMove = (ev) => {
        if (bbDock === "right") {
          const dx = startX - ev.clientX;
          bbWidth = Math.round(Math.min(Math.max(startW + dx, 320), Math.floor(window.innerWidth * 0.72)));
          box.style.width = `${bbWidth}px`;
          try { localStorage.setItem("harness.bbWidth", String(bbWidth)); } catch {}
        } else {
          const dy = startY - ev.clientY;
          bbHeight = Math.round(Math.min(Math.max(startH + dy, 220), Math.floor(window.innerHeight * 0.68)));
          box.style.height = `${bbHeight}px`;
          try { localStorage.setItem("harness.bbHeight", String(bbHeight)); } catch {}
          syncBottomDockGeometry();
        }
        scheduleBrowserBounds();
      };
      const onUp = (ev) => {
        resize.classList.remove("dragging");
        document.body.classList.remove("is-resizing", "is-resizing-v");
        try { resize.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
        resize.removeEventListener("pointermove", onMove);
        resize.removeEventListener("pointerup", onUp);
        resize.removeEventListener("pointercancel", onUp);
      };
      resize.addEventListener("pointermove", onMove);
      resize.addEventListener("pointerup", onUp);
      resize.addEventListener("pointercancel", onUp);
    });
  }
  // 监听 #bb-stage 与布局容器尺寸变化（切换右栏详情 / 工作台 / 侧栏时实时同步原生视图坐标）
  if (typeof ResizeObserver === "function" && stage) {
    bbResizeObs = new ResizeObserver(() => {
      if (botBrowserOpen && bbDock === "bottom") syncBottomDockGeometry();
      if (botBrowserOpen && !bbOccluded) scheduleBrowserBounds();
    });
    bbResizeObs.observe(stage);
    const chat = document.getElementById("chat");
    if (chat && chat !== stage) bbResizeObs.observe(chat);
  }
  window.addEventListener("resize", () => {
    if (botBrowserOpen && bbDock === "bottom") syncBottomDockGeometry();
    if (botBrowserOpen && !bbOccluded) scheduleBrowserBounds();
  });

  // 监听弹窗、灯箱、命令面板与各类菜单，自动隐藏原生 WebContentsView 防止浮层被网页遮挡
  if (typeof MutationObserver === "function") {
    const mo = new MutationObserver(() => updateBrowserOcclusion());
    const modal = document.getElementById("modal-root");
    if (modal) mo.observe(modal, { childList: true });
    for (const id of ["lightbox", "more-menu", "tools-menu"]) {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    }
    mo.observe(document.body, { childList: true });
  }

  api.onBrowserState?.((st) => {
    if (!currentBot || st?.botId !== currentBot.id) return;
    applyBrowserState(st);
  });
}

let lastBrowserBotId = null;

/** 切换 bot 时同步面板与宿主视图（绝不让上一只 bot 的原生网页悬空残留） */
function syncBotBrowser() {
  if (lastBrowserBotId && lastBrowserBotId !== currentBot?.id) {
    api.browser.show(lastBrowserBotId, false);
  }
  lastBrowserBotId = currentBot?.id || null;
  if (!currentBot) {
    showBotBrowser(false);
    return;
  }
  void api.browser.state(currentBot.id).catch(() => null).then((st) => {
    if (!currentBot || currentBot.id !== lastBrowserBotId) return;
    if (!st || st.phase === "closed") {
      api.browser.show(currentBot.id, false);
      showBotBrowser(false);
      return;
    }
    applyBrowserState(st);
    if (botBrowserOpen && !bbOccluded) {
      api.browser.show(currentBot.id, true);
      scheduleBrowserBounds();
    }
  });
}

bindBotBrowser();
