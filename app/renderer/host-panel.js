/** G12-N/V + G13 Cut C：电脑面板 — 态枚举 off/unavailable/starting/preview/exclusive/error；地图下浮层 */
let hostPanelOpen = false;
let hostPoll = null;
let hostState = null;

function hostEls() {
  return {
    box: $("#host-panel"),
    frame: $("#hp-frame"),
    status: $("#hp-status"),
    toggle: $("#hp-toggle"),
    hint: $("#hp-hint"),
    place: $("#hp-place"),
  };
}

function hostTargetBot() {
  return typeof currentBot !== "undefined" ? currentBot : null;
}

function hostBusyState(botId) {
  if (!hostState || hostState.phase !== "exclusive") return "";
  const owner = hostState.botId || hostTargetBot()?.id;
  if (botId && owner && owner !== botId) return "";
  return "exclusive";
}

function hostWord(state, fallback) {
  return typeof statusLabelOf === "function" ? (statusLabelOf(state) || fallback) : fallback;
}

/** U3.2 显示态：off / unavailable / starting / preview / exclusive / error；主词走 BusyLabel */
function hostUiOf(st) {
  if (!st || st.placement === "off" || st.phase === "off") {
    return { key: "off", label: "未接电脑", reason: st?.reason || "在上方选择电脑后端", cta: null, run: null };
  }
  if (st.phase === "unavailable") {
    const needsPerm = st.computerUse?.needsPermission || st.needsPermission;
    return {
      key: "unavailable",
      label: "不可用",
      reason: st.reason || st.computerUse?.error || "这台电脑现在用不了",
      cta: needsPerm ? { id: "perm", label: "去授权" } : { id: "place", label: "换后端" },
      run: null,
    };
  }
  if (st.phase === "starting") {
    return { key: "starting", label: "启动中", reason: st.reason || "正在准备桌面…", cta: null, run: null };
  }
  if (st.phase === "error") {
    return {
      key: "error",
      label: hostWord("error", "失败"),
      reason: st.reason || "电脑会话失败",
      cta: { id: "retry", label: "重试启动" },
      run: null,
    };
  }
  // ready → preview 或 exclusive
  const who =
    st.exclusiveBy?.label
    || (st.holder?.kind === "user" ? "你" : null)
    || (st.holder?.kind === "bot"
      ? ((typeof bots !== "undefined" ? bots.find((b) => b.id === st.holder.botId)?.name : null) || st.holder.botId)
      : null)
    || (st.exclusiveBy?.kind === "user" ? "你" : st.exclusiveBy?.id);
  const taken =
    st.exclusiveBy?.kind === "user"
    || st.holder?.kind === "user"
    || st.exclusiveBy?.kind === "bot"
    || st.holder?.kind === "bot";
  const run = st.runLabel || (taken && st.exclusiveBy?.kind === "bot" ? "acting" : "recording");
  const runText = run === "acting" ? "bot 正在点控" : run === "recording" ? "正在看画面" : hostWord("idle", "空闲");
  if (taken) {
    return {
      key: "exclusive",
      label: `${hostWord("exclusive", "接管中")} · ${who || "占用"}`,
      reason: `${st.conflict || st.reason || "独占中：交还需显式点「交还」"} · ${runText}`,
      cta: st.exclusiveBy?.kind === "user" || st.holder?.kind === "user"
        ? { id: "release", label: "交还" }
        : null,
      run,
    };
  }
  const actingNote = st.actingOk === false
    ? (st.reason || "可预览；点控还需辅助功能 / 启用电脑操控")
    : "只看画面不等于允许操作；点「接管」后 bot 不能再点控";
  return {
    key: "preview",
    label: hostWord(run === "acting" ? "running" : "idle", run === "acting" ? "工作中" : "空闲"),
    reason: `${actingNote} · ${runText}`,
    cta: { id: "takeover", label: "接管" },
    run,
  };
}

function showHostPanel(on) {
  const { box, toggle } = hostEls();
  if (!box) return;
  hostPanelOpen = !!on;
  setPaneHidden(box, !on);
  toggle?.classList.toggle("on", !!on);
  if (on) {
    try { box.focus({ preventScroll: true }); } catch { /* */ }
    if (typeof showBotBrowser === "function" && typeof botBrowserOpen !== "undefined" && botBrowserOpen) {
      try { showBotBrowser(false); } catch { /* */ }
    }
    syncHostPlacementSelect();
    void refreshHostPanel();
    startHostPoll();
  } else {
    stopHostPoll();
  }
}

function startHostPoll() {
  stopHostPoll();
  hostPoll = setInterval(() => { if (hostPanelOpen) void refreshHostFrame(); }, 1800);
}

function stopHostPoll() {
  if (hostPoll) clearInterval(hostPoll);
  hostPoll = null;
}

function syncHostPlacementSelect() {
  const { place } = hostEls();
  if (!place) return;
  const bot = hostTargetBot();
  const v = bot?.computer || "off";
  place.value = v;
}

function bindHostCta(cta) {
  const { hint } = hostEls();
  if (!hint || !cta) return;
  const btn = hint.querySelector("[data-hp-cta]");
  if (!btn) return;
  btn.onclick = async () => {
    const bot = hostTargetBot();
    if (!bot && cta.id !== "place") return;
    if (cta.id === "retry" || cta.id === "start") {
      await api.desktop.start(bot.id);
      await refreshHostPanel();
    } else if (cta.id === "takeover") {
      await api.host.takeover(bot.id);
      await refreshHostPanel();
    } else if (cta.id === "release") {
      await api.host.release({ user: true, botId: bot.id });
      await refreshHostPanel();
    } else if (cta.id === "perm") {
      $("#sysaccess-btn")?.click();
    } else if (cta.id === "place") {
      hostEls().place?.focus();
    }
  };
}

async function refreshHostPanel() {
  const { status, hint, box } = hostEls();
  const bot = hostTargetBot();
  if (!bot) {
    if (status) status.textContent = "先选一只 bot";
    if (box) box.dataset.hp = "off";
    return;
  }
  hostState = await api.host.status(bot.id).catch(() => null);
  syncHostPlacementSelect();
  const ui = hostUiOf(hostState);
  if (box) box.dataset.hp = ui.key;
  if (status) {
    const placeLabel = { off: "未接电脑", host: "本机 Mac", "desktop-local": "本地 Linux", "desktop-cloud": "云端桌面" }[hostState?.placement || "off"] || "";
    status.textContent = ui.key === "off" ? ui.label : `${placeLabel} · ${ui.label}`;
    status.dataset.hp = ui.key;
  }
  if (hint) {
    const ctaHtml = ui.cta ? ` <button type="button" class="ghost-btn hp-cta" data-hp-cta="${esc(ui.cta.id)}">${esc(ui.cta.label)}</button>` : "";
    const detail = ui.detail ? `<div class="hp-safety">${esc(ui.detail)}</div>` : "";
    const trust = `<div class="trust-strip">预览≠接管≠点控：看画面不授权；接管后 bot 不能点控；点控需电脑工具权限。</div>`;
    hint.innerHTML = `<div class="hp-reason">${esc(ui.reason || "")}${ctaHtml}</div>${detail}${trust}`;
    bindHostCta(ui.cta);
  }
  if (box && ui.run) box.dataset.hpRun = ui.run;
  else if (box) delete box.dataset.hpRun;
  if (typeof reflectPetOverlay === "function") reflectPetOverlay();
  if (ui.key === "off" || ui.key === "unavailable" || ui.key === "error") {
    const { frame } = hostEls();
    if (frame) frame.innerHTML = `<div class="hp-empty" data-hp="${esc(ui.key)}">${esc(ui.reason || ui.label)}</div>`;
    return;
  }
  if (ui.key === "starting") {
    const { frame } = hostEls();
    if (frame) frame.innerHTML = `<div class="hp-empty" data-hp="starting">启动中…</div>`;
    return;
  }
  await refreshHostFrame();
}

async function refreshHostFrame() {
  const { frame } = hostEls();
  const bot = hostTargetBot();
  if (!frame || !hostPanelOpen || !bot) return;
  const ui = hostUiOf(hostState);
  if (ui.key === "unavailable" || ui.key === "off" || ui.key === "error" || ui.key === "starting") return;
  const r = await api.host.frame(bot.id).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!r?.ok) {
    frame.innerHTML = `<div class="hp-empty">${esc(r?.error || "取不到画面")}</div>`;
    return;
  }
  if (r.dataUrl) {
    frame.innerHTML = `<img alt="${esc(r.label || "屏幕")}" src="${r.dataUrl}" />`;
  } else {
    frame.innerHTML = `<div class="hp-empty">${esc(r.label || "桌面已就绪")}<br/><span class="hint">${esc(hostState?.reason || "画面通道稍后接通")}</span></div>`;
  }
}

$("#hp-toggle")?.addEventListener("click", () => {
  showHostPanel(!hostPanelOpen);
});
$("#hp-close")?.addEventListener("click", () => showHostPanel(false));
$("#hp-refresh")?.addEventListener("click", () => void refreshHostPanel());
$("#hp-takeover")?.addEventListener("click", async () => {
  const bot = hostTargetBot();
  if (!bot) return;
  await api.host.takeover(bot.id);
  await refreshHostPanel();
});
$("#hp-release")?.addEventListener("click", async () => {
  const bot = hostTargetBot();
  if (!bot) return;
  await api.host.release({ user: true, botId: bot.id });
  await refreshHostPanel();
});
$("#hp-start")?.addEventListener("click", async () => {
  const bot = hostTargetBot();
  if (!bot) return;
  await api.desktop.start(bot.id);
  await refreshHostPanel();
});
$("#hp-stop")?.addEventListener("click", async () => {
  const bot = hostTargetBot();
  if (!bot) return;
  await api.desktop.stop(bot.id);
  await refreshHostPanel();
});
$("#hp-place")?.addEventListener("change", async (e) => {
  const bot = hostTargetBot();
  if (!bot) return;
  const v = e.target.value;
  await api.desktop.setPlacement(bot.id, v);
  if (typeof currentBot !== "undefined" && currentBot?.id === bot.id) {
    currentBot = { ...currentBot, computer: v === "off" ? undefined : v };
  }
  if (typeof bots !== "undefined") {
    const i = bots.findIndex((b) => b.id === bot.id);
    if (i >= 0) bots[i] = { ...bots[i], computer: v === "off" ? undefined : v };
  }
  await refreshHostPanel();
});

if (typeof api.onHostChanged === "function") {
  api.onHostChanged(() => { if (hostPanelOpen) void refreshHostPanel(); });
}

window.showHostPanel = showHostPanel;
Object.defineProperty(window, "hostPanelOpen", {
  get: () => hostPanelOpen,
  configurable: true,
});
