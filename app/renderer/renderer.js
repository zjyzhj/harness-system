// 主控面板逻辑 — 通过 preload 暴露的 window.harness 调用 core
// 面板脚本按 index.html 里的顺序加载，共享同一个全局作用域：这里是状态、通用工具和消息渲染
const api = window.harness;
const $ = (s) => document.querySelector(s);

let bots = [];
let currentBot = null;
let currentSession = null;

let previews = {};
let currentGroup = null;
let groupList = [];
/** 深度思考开关（全局记住） */
let thinkMode = localStorage.getItem("harness.think") === "1";
/** 当前会话（或还没发出第一句的新会话）所属项目 */
let sessionProject = null;
let projectList = [];
/** 回复完自动朗读 */
let autoSpeak = localStorage.getItem("harness.autoSpeak") === "1";
/** 连续语音对话进行中 */
let voiceMode = false;
const liveStatus = {};
const lastSeen = JSON.parse(localStorage.getItem("harness.lastSeen") || "{}");
/** 切 bot 的代数。慢返回到来时如果已经切走，就不要再改界面 */
let viewGen = 0;
function bumpView() { viewGen += 1; return viewGen; }
/** 每个 bot 上次打开的会话，用来和会话列表并行拉消息 */
const lastSidByBot = new Map();
/** 离开某个 bot 时摘下的消息节点，切回来直接挂上，不必重画 markdown */
const transcriptCache = new Map();
function markSeen(botId) {
  if (!botId) return;
  lastSeen[botId] = Date.now();
  localStorage.setItem("harness.lastSeen", JSON.stringify(lastSeen));
}

function sidebarSig() {
  const botPart = bots.map((b) => [
    b.id, b.name, b.role || "", b.isMaster ? 1 : 0, b.pinned ? 1 : 0, b.hidden ? 1 : 0,
    b.section || "", b.chiefOfStaff ? 1 : 0, (b.managedSections || []).join(","),
    b.petEnabled ? 1 : 0, b.order ?? "", b.avatarPath || "",
    b.avatar?.shape || "", b.avatar?.color || "",
  ].join("\u001f")).join("\u001e");
  const groupPart = groupList.map((g) => `${g.id}\u001f${g.name}\u001f${(g.members || []).join(",")}`).join("\u001e");
  return `${botPart}\u001d${groupPart}`;
}

/** 侧栏预览和忙闲副行去掉我们自己加的图标前缀。用户正文里的图标不动。 */
function plainChrome(raw) {
  const s = String(raw || "").replace(/^(?:🤝|🪝|⏰)\s*/, "").trim();
  if (s === "等待你确认") return "";
  return s;
}

/** 只改一行的在忙 / 预览，不要整栏拆掉重画（头像会重新加载） */
function patchBotRow(b) {
  const el = document.querySelector(`#bot-list .bot-item[data-bot-id="${CSS.escape(b.id)}"]`);
  if (!el) return false;
  const pv = previews[b.id];
  const st = liveStatus[b.id];
  const pc = presenceClass(b.id);
  const unread = currentBot?.id !== b.id && !currentGroup && (pv?.at ?? 0) > (lastSeen[b.id] ?? 0);
  el.classList.toggle("active", currentBot?.id === b.id && !currentGroup);
  el.classList.toggle("unread", unread);
  el.classList.toggle("pinned", !!b.pinned);
  const av = el.querySelector(".bot-avatar");
  if (av) {
    av.classList.toggle("busy", pc === "busy");
    av.classList.toggle("wait", pc === "wait");
    av.title = plainChrome(st?.currentTask);
    let dot = av.querySelector(".run-dot, .wait-dot");
    const want = pc === "busy" ? "run-dot" : pc === "wait" ? "wait-dot" : "";
    if (want) {
      if (!dot || !dot.classList.contains(want)) {
        dot?.remove();
        const s = document.createElement("span");
        s.className = want;
        av.appendChild(s);
      }
    } else dot?.remove();
  }
  const preview = el.querySelector(".bot-preview");
  if (preview) {
    const html = presencePreview(st, b.id);
    if (html) preview.innerHTML = html;
    else preview.textContent = plainChrome(pv?.text) || b.role || "通用助手";
  }
  let ud = el.querySelector(".unread-dot");
  if (unread && !ud) {
    ud = document.createElement("span");
    ud.className = "unread-dot";
    el.appendChild(ud);
  } else if (!unread && ud) ud.remove();
  const stLab = statusLabelOf(displayStateOf(b.id)) || statusLabelOf("idle");
  el.setAttribute("aria-label", `${b.name}，${stLab}`);
  el.title = `${b.name} · ${stLab}`;
  return true;
}

async function refreshBots() {
  const prevSig = bots.length ? sidebarSig() : "";
  [bots, previews, groupList] = await Promise.all([api.bots.list(), api.bots.previews().catch(() => ({})), api.groups.list().catch(() => [])]);
  for (const b of bots) if (lastSeen[b.id] === undefined) lastSeen[b.id] = previews[b.id]?.at ?? 0;
  if (currentBot) markSeen(currentBot.id);
  const recent = (b) => previews[b.id]?.at ?? b.createdAt ?? 0;
  bots.sort((a, b) => {
    if (!!a.isMaster !== !!b.isMaster) return a.isMaster ? -1 : 1;
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    const ao = a.order ?? Infinity, bo = b.order ?? Infinity;
    if (ao !== bo) return ao - bo;
    return recent(b) - recent(a);
  });
  if (currentBot) currentBot = bots.find((b) => b.id === currentBot.id) ?? null;
  const sameList = prevSig && prevSig === sidebarSig() && $("#bot-list [data-bot-id]");
  if (sameList && bots.filter((b) => !b.hidden).every((b) => patchBotRow(b))) {
    saveSidebarCache();
    if (currentBot && !currentGroup) await syncSetupBanner();
    return;
  }
  renderBotList();
  renderHero();
  saveSidebarCache();
  if (currentBot && !currentGroup) await syncSetupBanner();
}

const SIDEBAR_CACHE = "harness.sidebarCache";
/** 上次名单。重开时先画出来，不用等后面的脚本从磁盘读完。 */
function saveSidebarCache() {
  try {
    const preview = {};
    for (const [id, p] of Object.entries(previews || {})) preview[id] = { text: p?.text || "", at: p?.at || 0 };
    localStorage.setItem(SIDEBAR_CACHE, JSON.stringify({
      bots: bots.map((b) => ({
        id: b.id, name: b.name, role: b.role, isMaster: !!b.isMaster, pinned: !!b.pinned,
        hidden: !!b.hidden, section: b.section || "", petEnabled: !!b.petEnabled, order: b.order,
        avatar: b.avatar, avatarPath: b.avatarPath, createdAt: b.createdAt,
      })),
      previews: preview,
      groups: groupList.map((g) => ({ id: g.id, name: g.name, members: g.members || [] })),
      lastSids: Object.fromEntries(lastSidByBot),
    }));
  } catch { /* 配额满了就下次再记 */ }
}
function hydrateSidebar() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(SIDEBAR_CACHE) || "null"); } catch { return; }
  if (!raw?.bots?.length) return;
  bots = raw.bots;
  previews = raw.previews || {};
  groupList = raw.groups || [];
  if (raw.lastSids) {
    for (const [id, sid] of Object.entries(raw.lastSids)) if (sid) lastSidByBot.set(id, sid);
  }
  const list = $("#bot-list");
  if (list) list.removeAttribute("aria-busy");
  renderBotList();
  renderHero();
}
let botsReadyPromise = null;
function whenBotsReady() { return botsReadyPromise || refreshBots(); }

/** 首启空状态：配模型 → 建 bot → 选 bot 开聊 */
async function renderEmptyState() {
  const el = $("#empty-state");
  if (!el) return;
  el.style.display = "";
  $("#chat-bar")?.classList.add("hidden");
  clearMessages();
  if (typeof renderRelayBar === "function") renderRelayBar();
  if (typeof syncBusyBar === "function") syncBusyBar();
  const providers = await api.providers.list().catch(() => []);
  const step = providers.length <= 0 ? "provider" : bots.length <= 0 ? "bot" : "chat";
  const canGroup = bots.length >= 2;
  // G13 U1.5 + G14 S08：可见进度 模型→bot→聊
  const copy = step === "provider"
    ? { title: "先接上一个模型", sub: "OpenAI 兼容 API，或本机 Claude / Codex / Cursor CLI。", primary: "配置模型", secondary: "稍后再说，先建 bot" }
    : step === "bot"
      ? { title: "还没有 bot", sub: "新建一只，或从模板导入", primary: "新建 bot", secondary: "用一句话创建" }
      : { title: "选一个线程开始", sub: canGroup ? "在侧栏点 bot 展开线程，或组队建群。" : "在侧栏点一只 bot，或点「新线程」。", primary: "新建 bot", secondary: canGroup ? "组队建群" : undefined };
  const stepsEl = $("#empty-steps");
  if (stepsEl) {
    const steps = [
      { id: "provider", label: "接模型" },
      { id: "bot", label: "建 bot" },
      { id: "chat", label: "开始聊" },
    ];
    const order = { provider: 0, bot: 1, chat: 2 };
    const cur = order[step] ?? 0;
    stepsEl.innerHTML = steps.map((s, i) => {
      const cls = i < cur ? "done" : i === cur ? "current" : "todo";
      return `<li class="empty-step ${cls}" data-step="${s.id}"><span class="es-n">${i + 1}</span><span class="es-l">${esc(s.label)}</span></li>`;
    }).join("");
  }
  const title = $("#empty-title");
  const sub = $("#empty-sub");
  const actions = $("#empty-actions");
  if (title) title.textContent = copy.title;
  if (sub) sub.textContent = copy.sub;
  if (actions) {
    actions.innerHTML = `
      <button class="primary-btn" id="empty-primary">${esc(copy.primary)}</button>
      ${copy.secondary ? `<button class="ghost-btn" id="empty-secondary">${esc(copy.secondary)}</button>` : ""}`;
    actions.querySelector("#empty-primary").onclick = () => {
      if (step === "provider") quickProviderFlow({ continueToBot: true });
      else if (typeof createBotFlow === "function") createBotFlow();
      else $("#new-bot-btn")?.click();
    };
    const sec = actions.querySelector("#empty-secondary");
    if (sec) {
      sec.onclick = () => {
        if (step === "provider") {
          if (typeof createBotFlow === "function") createBotFlow();
          else $("#new-bot-btn")?.click();
        } else if (step === "chat" && canGroup && typeof groupsFlow === "function") {
          groupsFlow();
        } else if (typeof createBotByTextFlow === "function") createBotByTextFlow();
        else $("#new-bot-btn")?.click();
      };
    }
  }
  const bar = $("#setup-banner");
  if (bar) { bar.classList.add("hidden"); bar.innerHTML = ""; }
}

/** 聊天中仍无模型时，顶条提醒去配置（离线人格也能回，但不火力全开） */
async function syncSetupBanner() {
  const bar = $("#setup-banner");
  if (!bar) return;
  if (!currentBot || currentGroup) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  const providers = await api.providers.list().catch(() => []);
  if (providers.length > 0) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    delete bar.dataset.dismissed;
    return;
  }
  paintSetupBanner(bar.dataset.dismissed === "1" ? "chip" : "full");
}

/** 无模型时的引导。稍后收成一条可点回去的提示，不把步骤清掉。 */
function paintSetupBanner(mode) {
  const bar = $("#setup-banner");
  if (!bar) return;
  bar.classList.remove("hidden");
  if (mode === "chip") {
    bar.dataset.dismissed = "1";
    bar.innerHTML = `<span class="sb-text">接模型可以稍后做，步骤还在。</span><button type="button" class="ghost-btn" id="sb-resume">继续接模型</button>`;
    bar.querySelector("#sb-resume").onclick = () => {
      delete bar.dataset.dismissed;
      paintSetupBanner("full");
    };
    return;
  }
  delete bar.dataset.dismissed;
  bar.innerHTML = `<ol class="empty-steps sb-steps" aria-hidden="true">
      <li class="empty-step current"><span class="es-n">1</span><span class="es-l">接模型</span></li>
      <li class="empty-step todo"><span class="es-n">2</span><span class="es-l">建 bot</span></li>
      <li class="empty-step todo"><span class="es-n">3</span><span class="es-l">开始聊</span></li>
    </ol>
    <span class="sb-text">还没配置模型，现在走离线回复。接上 API 或本机 CLI 后就能认真聊。</span>
    <button class="primary-btn" id="sb-setup">配置模型</button>
    <button class="ghost-btn" id="sb-dismiss" title="暂时收起">稍后</button>`;
  bar.querySelector("#sb-setup").onclick = () => quickProviderFlow({ continueToBot: false });
  bar.querySelector("#sb-dismiss").onclick = () => paintSetupBanner("chip");
}

/** G14 BusyBar：仅 running/waiting 显示（§8） */
function syncBusyBar() {
  const bar = $("#busy-bar");
  if (!bar) return;
  const bot = currentBot && !currentGroup ? currentBot : null;
  const st = bot ? liveStatus[bot.id] : null;
  const state = st?.state;
  const show = state === "running" || state === "waiting";
  bar.hidden = !show;
  bar.classList.toggle("hidden", !show);
  if (!show) {
    bar.innerHTML = "";
    return;
  }
  const lab = statusLabelOf(st) || statusLabelOf(state);
  const task = st?.currentTask ? ` · ${esc(plainChrome(st.currentTask).slice(0, 48))}` : "";
  const act = state === "waiting"
    ? `<button type="button" class="ghost-btn busy-bar-act" id="busy-bar-inbox">去处理</button>`
    : `<button type="button" class="ghost-btn busy-bar-act" id="busy-bar-stop">停止</button>`;
  bar.dataset.st = state;
  bar.innerHTML = `<span class="busy-bar-dot" aria-hidden="true"></span><span class="busy-bar-text">${esc(bot.name)} · ${esc(lab)}${task}</span>${act}`;
  bar.querySelector("#busy-bar-stop")?.addEventListener("click", () => {
    $("#send-btn")?.click();
  });
  bar.querySelector("#busy-bar-inbox")?.addEventListener("click", () => {
    const toggle = $("#inbox-toggle");
    if (toggle && !toggle.classList.contains("on")) toggle.click();
    else toggle?.focus();
  });
}

function avatarHtml(b, fallback = "🤖") {
  if (b?.avatarPath) return `<img src="${esc(fileUrl(b.avatarPath))}" />`;
  if (validAvatar(b?.avatar)) return blobAvatarSvg(b.avatar, b.id);
  return fallback;
}

/** 群聊里的发言只算群里忙：单聊入口（侧栏、标题、详情）不跟着动 */
function isBusy(botId, inGroup = false) {
  const st = liveStatus[botId];
  if (!st) return !!previews[botId]?.running;
  return st.state === "running" && (inGroup || !st.sessionId?.startsWith("group-"));
}
function isWaiting(botId) {
  return liveStatus[botId]?.state === "waiting";
}
function presenceClass(botId, inGroup = false) {
  if (isBusy(botId, inGroup)) return "busy";
  if (isWaiting(botId)) return "wait";
  return "";
}
/** 侧栏 / 顶栏 / 详情共用的显示态。语音和接管叠在 liveStatus 上，不另建一份状态表。 */
function displayStateOf(botId) {
  const signals = [];
  const live = liveStatus[botId]?.state;
  if (live) signals.push(live);
  if (voiceMode && currentBot?.id === botId && !currentGroup) signals.push("voice");
  if (typeof hostBusyState === "function") {
    const host = hostBusyState(botId);
    if (host) signals.push(host);
  }
  if (typeof mergeDisplayStates === "function") return mergeDisplayStates(signals);
  return live || "idle";
}
/* statusLabelOf / STATUS_LABELS：由 status-dict.js（core/status-dict）安装到 globalThis */
function presencePreview(st, botId) {
  const state = botId ? displayStateOf(botId) : (st?.state || "");
  const label = statusLabelOf(state);
  if (!label || !state || state === "idle") return null;
  const task = (state === "running" || state === "waiting") && st?.currentTask ? ` · ${esc(plainChrome(st.currentTask))}` : "";
  if (state === "running") return `<span class="busy">${label}${task}</span>`;
  if (state === "waiting") return `<span class="wait">${label}${task}</span>`;
  if (state === "error") return `<span class="fail">${label}</span>`;
  if (state === "voice") return `<span class="voice">${label}</span>`;
  if (state === "exclusive") return `<span class="busy">${label}</span>`;
  return `<span class="dim">${label}</span>`;
}

/** bot 在处理任务时，所有显示它头像的地方一起动；U4 状态点 180ms 过渡 */
function syncBusyAvatars() {
  document.querySelectorAll("[data-av-bot]").forEach((el) => {
    const inGroup = "avGroup" in el.dataset;
    const wasBusy = el.classList.contains("busy");
    const wasWait = el.classList.contains("wait");
    const nowBusy = isBusy(el.dataset.avBot, inGroup);
    const nowWait = !nowBusy && isWaiting(el.dataset.avBot);
    el.classList.toggle("busy", nowBusy);
    el.classList.toggle("wait", nowWait);
    // 因果拍：开始跑 / 进入等待
    if (nowBusy && !wasBusy) {
      el.classList.add("st-flash-run");
      setTimeout(() => el.classList.remove("st-flash-run"), 200);
    } else if (nowWait && !wasWait) {
      el.classList.add("st-flash-wait");
      setTimeout(() => el.classList.remove("st-flash-wait"), 200);
      if (typeof announceA11y === "function" && el.dataset.avBot === currentBot?.id) {
        announceA11y(statusLabelOf("waiting"));
      }
    }
  });
  // G14 BusyLabel：侧栏花名册与顶栏/详情用同一词（含 voice / exclusive 叠态）
  document.querySelectorAll("#bot-list .bot-item[data-bot-id]").forEach((el) => {
    const id = el.dataset.botId;
    const b = typeof botById === "function" ? botById(id) : (typeof bots !== "undefined" ? bots.find((x) => x.id === id) : null);
    if (!b) return;
    const stLab = statusLabelOf(displayStateOf(id)) || statusLabelOf("idle");
    el.setAttribute("aria-label", `${b.name}，${stLab}`);
    el.title = `${b.name} · ${stLab}`;
    const preview = el.querySelector(".bot-preview");
    if (!preview) return;
    const st = typeof liveStatus !== "undefined" ? liveStatus[id] : null;
    const html = presencePreview(st, id);
    if (html) preview.innerHTML = html;
    else {
      const pv = typeof previews !== "undefined" ? previews[id] : null;
      preview.textContent = plainChrome(pv?.text) || b.role || "通用助手";
    }
  });
  // G13：对话头状态文案与侧栏同构
  const title = $("#chat-title");
  if (title && currentBot && !currentGroup) {
    let stEl = title.querySelector(".t-status");
    const next = displayStateOf(currentBot.id);
    const lab = statusLabelOf(next) || statusLabelOf("idle");
    const show = !!lab && lab !== statusLabelOf("idle");
    if (!stEl) {
      stEl = document.createElement("span");
      stEl.className = "t-status";
      title.querySelector(".t-name")?.after(stEl);
    }
    const prev = stEl.dataset.st || "";
    stEl.textContent = lab;
    stEl.dataset.st = next;
    stEl.classList.toggle("hidden", !show);
    if (show && prev !== next) {
      stEl.classList.remove("st-flash-run", "st-flash-wait");
      void stEl.offsetWidth;
      stEl.classList.add(next === "waiting" ? "st-flash-wait" : "st-flash-run");
      setTimeout(() => stEl.classList.remove("st-flash-run", "st-flash-wait"), 220);
    }
    const hero = document.querySelector("#details .d-status");
    if (hero) {
      hero.dataset.st = next;
      hero.textContent = lab;
    }
    reflectPetOverlay();
  }
  if (typeof syncBusyBar === "function") syncBusyBar();
}

let lastPetOverlay = "";
function reflectPetOverlay() {
  if (typeof api?.pets?.showStatus !== "function") return;
  const id = currentBot && !currentGroup ? currentBot.id : "";
  const state = id ? displayStateOf(id) : "";
  const overlay = state === "voice" || state === "exclusive" ? state : "";
  const key = `${id}:${overlay}`;
  if (key === lastPetOverlay) return;
  const prevId = lastPetOverlay.split(":")[0];
  lastPetOverlay = key;
  if (prevId && prevId !== id) void api.pets.showStatus(prevId, "");
  if (id) void api.pets.showStatus(id, overlay);
}

/** U5.4：礼貌通知（收件箱 / 等你） */
function announceA11y(msg) {
  const el = document.getElementById("a11y-live");
  if (!el || !msg) return;
  el.textContent = "";
  requestAnimationFrame(() => { el.textContent = String(msg); });
}
window.announceA11y = announceA11y;

/** G13 Cut D：侧栏图标轨 72px */
function setSideRail(on) {
  const app = document.getElementById("app");
  const btn = $("#side-rail-toggle");
  app?.classList.toggle("side-rail", !!on);
  btn?.classList.toggle("on", !!on);
  btn?.setAttribute("aria-pressed", on ? "true" : "false");
  btn?.setAttribute("aria-label", on ? "展开侧栏" : "收成图标轨");
  if (btn) btn.textContent = on ? "›" : "‹";
  try { localStorage.setItem("harness.sideRail", on ? "1" : "0"); } catch { /* */ }
}
window.setSideRail = setSideRail;
$("#side-rail-toggle")?.addEventListener("click", () => {
  setSideRail(!document.getElementById("app")?.classList.contains("side-rail"));
});
try {
  if (localStorage.getItem("harness.sideRail") === "1") setSideRail(true);
} catch { /* */ }

function renderHero() {
  const hero = $("#side-hero");
  const b = bots.find((x) => x.isMaster) ?? currentBot ?? bots[0];
  const pc = b ? presenceClass(b.id) : "";
  hero.innerHTML = b ? `<div class="hero-avatar${pc ? ` ${pc}` : ""}" data-av-bot="${esc(b.id)}" title="${esc(plainChrome(liveStatus[b.id]?.currentTask) || b.role || "")}">${avatarHtml(b)}${b.isMaster ? '<span class="hero-badge" title="主控">★</span>' : ""}</div><div class="hero-name">${esc(b.name)}${b.isMaster ? " · 主控" : ""}</div>` : "";
  hero.classList.toggle("active", !!b && currentBot?.id === b.id);
  hero.onclick = b ? () => selectBot(b) : null;
  hero.draggable = !!b;
  hero.ondragstart = b ? (e) => {
    e.dataTransfer.setData("text/bot-id", b.id);
    e.dataTransfer.effectAllowed = "copyMove";
  } : null;
}

function appendBotItem(list, b) {
  const pv = previews[b.id];
  const st = liveStatus[b.id];
  const pc = presenceClass(b.id);
  const unread = currentBot?.id !== b.id && (pv?.at ?? 0) > (lastSeen[b.id] ?? 0);
  const el = document.createElement("div");
  el.className = "bot-item" + (currentBot?.id === b.id ? " active" : "") + (unread ? " unread" : "") + (b.pinned ? " pinned" : "");
  el.dataset.botId = b.id;
  el.setAttribute("role", "button");
  el.tabIndex = 0;
  const stLab = statusLabelOf(displayStateOf(b.id)) || statusLabelOf("idle");
  el.setAttribute("aria-label", `${b.name}，${stLab}`);
  el.title = `${b.name} · ${stLab}`;
  const preview = presencePreview(st, b.id) || esc(plainChrome(pv?.text) || b.role || "通用助手");
  el.innerHTML = `
    <div class="bot-avatar${pc ? ` ${pc}` : ""}" data-av-bot="${esc(b.id)}" title="${esc(plainChrome(st?.currentTask))}">${avatarHtml(b)}${pc === "busy" ? '<span class="run-dot"></span>' : pc === "wait" ? '<span class="wait-dot"></span>' : ""}</div>
    <div class="bot-meta">
      <div class="bot-name">${b.pinned ? "📌 " : ""}${esc(b.name)} ${b.petEnabled ? '<span class="bot-pet-badge">宠</span>' : ""}${b.isMaster ? '<span class="tag">主控</span>' : ""}</div>
      <div class="bot-preview">${preview}</div>
    </div>${unread ? '<span class="unread-dot"></span>' : ""}`;
  el.onclick = () => selectBot(b);
  el.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectBot(b); }
  };
  el.oncontextmenu = (e) => { e.preventDefault(); botContextMenu(e, b); };
  el.draggable = true;
  el.ondragstart = (e) => { e.dataTransfer.setData("text/bot-id", b.id); e.dataTransfer.effectAllowed = "copyMove"; el.classList.add("dragging"); };
  el.ondragend = () => { el.classList.remove("dragging"); list.querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after")); };
  el.ondragover = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const after = e.offsetY > el.clientHeight / 2;
    el.classList.toggle("drop-after", after);
    el.classList.toggle("drop-before", !after);
  };
  el.ondragleave = () => el.classList.remove("drop-before", "drop-after");
  el.ondrop = (e) => {
    e.preventDefault();
    const dragId = e.dataTransfer.getData("text/bot-id");
    const after = el.classList.contains("drop-after");
    el.classList.remove("drop-before", "drop-after");
    if (dragId && dragId !== b.id) reorderBots(dragId, b.id, after);
  };
  list.appendChild(el);
}

function renderBotList() {
  const list = $("#bot-list");
  list.innerHTML = `<div class="mx-h bot-list-h"><span>Bot</span><button class="list-add" id="bot-list-new" title="新建 bot">＋</button></div>`;
  const addBtn = list.querySelector("#bot-list-new");
  if (addBtn) addBtn.onclick = (e) => { e.stopPropagation(); $("#new-bot-btn")?.click(); };
  const visible = bots.filter((b) => !b.hidden);
  const hidden = bots.filter((b) => b.hidden);
  if (bots.length === 0) {
    const empty = document.createElement("div");
    empty.className = "d-empty";
    empty.style.padding = "8px";
    empty.textContent = "还没有 bot，点上方 ＋ 创建第一个";
    list.appendChild(empty);
    return;
  }
  const sections = [];
  for (const b of visible) {
    const sec = (b.section || "").trim() || "";
    if (!sections.includes(sec)) sections.push(sec);
  }
  for (const sec of sections) {
    if (sec) {
      const head = document.createElement("div");
      head.className = "list-head bot-section";
      const chiefs = visible.filter((x) => ((x.section || "").trim() || "") === sec && x.chiefOfStaff);
      const chiefHint = chiefs.length ? ` · 负责人 ${chiefs.map((c) => c.name).join("/")}` : "";
      head.innerHTML = `<span title="右键改名 / 删除部门">${esc(sec)}${esc(chiefHint)}</span>`;
      head.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        sectionContextMenu(e, sec);
      };
      list.appendChild(head);
    }
    for (const b of visible.filter((x) => ((x.section || "").trim() || "") === sec)) appendBotItem(list, b);
  }
  if (hidden.length) {
    const head = document.createElement("div");
    head.className = "list-head bot-section muted";
    head.innerHTML = `<span>已隐藏 · ${hidden.length}</span><button class="list-add" id="bot-hidden-toggle" title="展开/收起">▾</button>`;
    list.appendChild(head);
    const wrap = document.createElement("div");
    wrap.className = "bot-hidden-list hidden";
    wrap.id = "bot-hidden-list";
    list.appendChild(wrap);
    for (const b of hidden) appendBotItem(wrap, b);
    head.querySelector("#bot-hidden-toggle").onclick = (e) => {
      e.stopPropagation();
      wrap.classList.toggle("hidden");
    };
  }
  renderGroupList(list);
}

function renderGroupList(list) {
  const head = document.createElement("div");
  head.className = "list-head";
  head.innerHTML = `<span>群聊</span><button class="list-add" title="新建 / 管理群聊">＋</button>`;
  head.querySelector(".list-add").onclick = (e) => { e.stopPropagation(); groupsFlow(); };
  list.appendChild(head);
  if (!groupList.length) {
    const tip = document.createElement("div");
    tip.className = "side-empty";
    tip.innerHTML = `<b>还没有群聊</b><span>点 ＋ 把几只 bot 拉进同一个会话。</span>`;
    list.appendChild(tip);
  }
  for (const g of groupList) {
    const members = g.members.map(botById).filter(Boolean);
    const relay = groupRelayOf(g.id);
    const speaking = relay ? members.find((m) => m.name === relay.speaker) : null;
    const shown = speaking ? [speaking, ...members.filter((m) => m !== speaking)] : members;
    const el = document.createElement("div");
    el.className = "bot-item" + (currentGroup?.id === g.id ? " active" : "");
    el.dataset.groupId = g.id;
    const relayLab = relay
      ? (statusLabelOf(relay.state === "paused" ? "held" : "running") || statusLabelOf("running"))
      : statusLabelOf("idle");
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    el.setAttribute("aria-label", `${g.name}，${relayLab}`);
    el.title = `${g.name} · ${relayLab}`;
    el.innerHTML = `
      <div class="group-avatars">${groupAvatarsHtml(shown)}${relay ? '<i class="run-dot"></i>' : ""}</div>
      <div class="bot-meta">
        <div class="bot-name">${esc(g.name)}</div>
        <div class="bot-preview">${relay ? `<span class="busy">${esc(relay.speaker || "成员")} · ${esc(typeof statusLabelOf === "function" ? statusLabelOf(relay.state === "paused" ? "held" : "running") : "工作中")}</span>` : esc(members.map((m) => m.name).join("、") || "还没有成员")}</div>
      </div>`;
    el.onclick = () => selectGroup(g);
    list.appendChild(el);
  }
}

function groupAvatarsHtml(members) {
  return members.slice(0, 3).map((m) => `<span class="${isBusy(m.id, true) ? "busy" : ""}" data-av-bot="${esc(m.id)}" data-av-group>${avatarHtml(m)}</span>`).join("") || "<span>群</span>";
}

/** 群聊顶栏与侧栏用同一忙词：进行中是「工作中」，停住是「搁置」。 */
function paintGroupBusyTitle() {
  if (!currentGroup) return;
  const title = $("#chat-title");
  if (!title) return;
  const relay = groupRelayOf(currentGroup.id);
  const lab = !relay ? "" : statusLabelOf(relay.state === "paused" ? "held" : "running");
  let st = title.querySelector(".t-status");
  if (!lab) { st?.remove(); return; }
  if (!st) {
    st = document.createElement("span");
    st.className = "t-status";
    title.appendChild(st);
  }
  st.dataset.st = relay.state === "paused" ? "held" : "running";
  st.textContent = lab;
}

/** 群里正在进行的接力（侧栏头像、标题跟着动） */
function groupRelayOf(groupId) {
  // relayState 在后面的脚本里。名单先画时还没有它，就当作没人在发言。
  if (typeof relayState === "undefined") return null;
  for (const p of relayState.values()) if (p.groupId === groupId && p.state !== "done") return p;
  return null;
}

async function selectGroup(g, sid) {
  const gen = ++viewGen;
  const sameGroup = currentGroup?.id === g.id;
  if (currentBot && !currentGroup) stashTranscript(currentBot);
  currentGroup = g;
  currentBot = null;
  if (voiceMode) stopVoiceMode();
  document.querySelectorAll(".bot-item").forEach((el) => el.classList.toggle("active", el.dataset.groupId === g.id));
  $("#empty-state").style.display = "none";
  const setupBar = $("#setup-banner");
  if (setupBar) { setupBar.classList.add("hidden"); setupBar.innerHTML = ""; }
  $("#input").placeholder = `发到群聊「${g.name}」，@ 谁谁回；没 @ 由主持人先说`;
  const title = $("#chat-title");
  title.innerHTML = `<span class="group-avatars t-group">${groupAvatarsHtml(g.members.map(botById).filter(Boolean))}</span><span class="t-name">${esc(g.name)}</span>`;
  paintGroupBusyTitle();
  $("#chat-bar").classList.remove("hidden");
  title.onclick = () => toggleDetails(true);
  renderHero();
  const sessP = sid ? null : api.sessions.page({ botId: g.id, limit: 1 }).catch(() => ({ sessions: [] }));
  if (typeof renderComposerTools === "function") renderComposerTools();
  scheduleDetails(g, gen, true);
  if (!sameGroup) clearMessages();
  if (!sid) {
    const { sessions } = await sessP;
    if (gen !== viewGen) return;
    sid = sessions[0]?.id ?? `group-${g.id}`;
  }
  currentSession = sid;
  await loadSessionMessages(currentSession, true);
  if (gen !== viewGen) return;
  api.groups.gaze(g.id, currentSession);
  const held = await api.groups.peek(currentSession).catch(() => null);
  if (held && !relayState.has(currentSession)) {
    relayState.set(currentSession, { sessionId: currentSession, groupId: g.id, state: "paused", turn: held.turns, max: held.max, next: held.next, board: held.board, reason: "接着说" });
  }
  renderRelayBar();
  if (typeof refreshGroupBoard === "function") void refreshGroupBoard();
}

async function reorderBots(dragId, targetId, after) {
  const ids = bots.map((x) => x.id).filter((id) => id !== dragId);
  const at = ids.indexOf(targetId) + (after ? 1 : 0);
  ids.splice(at, 0, dragId);
  await Promise.all(ids.map((id, i) => (botById(id)?.order === i ? null : api.bots.update(id, { order: i }))));
  await refreshBots();
}

function sectionContextMenu(e, sec) {
  document.querySelectorAll(".ctx-menu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "部门");
  menu.style.cssText = "position:fixed;z-index:99;";
  menu.style.left = Math.min(e.clientX, window.innerWidth - 160) + "px";
  menu.style.top = Math.min(e.clientY, window.innerHeight - 100) + "px";
  menu.innerHTML = `
    <div class="ctx-item" role="menuitem" data-act="rename">重命名部门</div>
    <div class="ctx-item danger" role="menuitem" data-act="delete">删除部门（bot 保留）</div>`;
  document.body.appendChild(menu);
  if (typeof focusMenu === "function") focusMenu(menu);
  const close = () => {
    if (typeof restoreMenuFocus === "function") restoreMenuFocus(menu);
    menu.remove();
    document.removeEventListener("click", outside);
  };
  const outside = (ev) => { if (!ev.target.closest(".ctx-menu")) close(); };
  setTimeout(() => document.addEventListener("click", outside), 0);
  menu.querySelectorAll(".ctx-item").forEach((it) => {
    it.onclick = async () => {
      close();
      if (it.dataset.act === "rename") {
        const to = await askInput("部门新名称", "", sec);
        if (!to?.trim() || to.trim() === sec) return;
        try {
          await api.sections.rename(sec, to.trim());
          await refreshBots();
        } catch (err) { inlineAlert(err?.message || String(err)); }
        return;
      }
      if (!confirm(`删除部门「${sec}」？其中的 bot 会留在未分组，会话保留。`)) return;
      try {
        await api.sections.remove(sec);
        await refreshBots();
      } catch (err) { inlineAlert(err?.message || String(err)); }
    };
  });
}

function botContextMenu(e, b) {
  document.querySelectorAll(".ctx-menu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Bot");
  menu.style.cssText = "position:fixed;z-index:99;";
  menu.style.left = Math.min(e.clientX, window.innerWidth - 160) + "px";
  menu.style.top = Math.min(e.clientY, window.innerHeight - 100) + "px";
  menu.innerHTML = `
    <div class="ctx-item" role="menuitem" data-act="detail">详情</div>
    <div class="ctx-item" role="menuitem" data-act="pin">${b.pinned ? "取消钉住" : "钉住"}</div>
    <div class="ctx-item" role="menuitem" data-act="master">${b.isMaster ? "取消主控" : "设为主控"}</div>
    <details class="ctx-more"><summary class="ctx-item">更多</summary>
      <div class="ctx-item" role="menuitem" data-act="section">分区…</div>
      <div class="ctx-item" role="menuitem" data-act="chief">${b.chiefOfStaff ? "取消部门负责人" : "设为部门负责人"}</div>
      <div class="ctx-item" role="menuitem" data-act="managed">额外负责的部门…</div>
      <div class="ctx-item" role="menuitem" data-act="hide">${b.hidden ? "显示在侧栏" : "从侧栏隐藏"}</div>
      <div class="ctx-item" role="menuitem" data-act="dup">创建副本</div>
    </details>
    <div class="ctx-item danger" role="menuitem" data-act="delete">删除 bot</div>`;
  document.body.appendChild(menu);
  if (typeof focusMenu === "function") focusMenu(menu);
  const close = () => {
    if (typeof restoreMenuFocus === "function") restoreMenuFocus(menu);
    menu.remove();
    document.removeEventListener("click", outside);
  };
  const outside = (ev) => { if (!ev.target.closest(".ctx-menu")) close(); };
  setTimeout(() => document.addEventListener("click", outside), 0);
  menu.querySelectorAll(".ctx-item").forEach((it) => {
    it.onclick = async () => {
      if (!it.dataset.act) return;
      close();
      if (it.dataset.act === "detail") return botDetailFlow(b);
      if (it.dataset.act === "master") { await api.bots.update(b.id, { isMaster: !b.isMaster }); return refreshBots(); }
      if (it.dataset.act === "pin") { await api.bots.update(b.id, { pinned: !b.pinned }); return refreshBots(); }
      if (it.dataset.act === "hide") { await api.bots.update(b.id, { hidden: !b.hidden }); return refreshBots(); }
      if (it.dataset.act === "section") {
        const name = await askInput("分区名称", "如：工作 / 个人；留空取消分区", b.section || "");
        if (name == null) return;
        await api.bots.update(b.id, { section: name.trim() || null });
        return refreshBots();
      }
      if (it.dataset.act === "chief") {
        if (!b.section && !b.chiefOfStaff) {
          inlineAlert("先给 bot 设一个分区，再设为该部门负责人。");
          return;
        }
        await api.bots.update(b.id, { chiefOfStaff: !b.chiefOfStaff });
        return refreshBots();
      }
      if (it.dataset.act === "managed") {
        const cur = (b.managedSections || []).join(", ");
        const name = await askInput("额外负责的部门", "逗号分隔；留空清除", cur);
        if (name == null) return;
        const list = name.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        await api.bots.update(b.id, { managedSections: list.length ? list : null });
        return refreshBots();
      }
      if (it.dataset.act === "dup") {
        if (typeof duplicateBot === "function") return duplicateBot(b);
        const copy = await api.bots.duplicate(b.id);
        await refreshBots();
        if (copy) selectBot(bots.find((x) => x.id === copy.id) || copy);
        return;
      }
      if (!confirm(`确定删除「${b.name}」？宠物窗口会一并关闭，会话记录保留。`)) return;
      await api.bots.remove(b.id);
      if (currentBot?.id === b.id) {
        currentBot = null;
        currentSession = null;
        clearMessages();
        $("#chat-bar").classList.add("hidden");
        setPaneHidden($("#details"), true);
        $("#details-mask")?.classList.add("hidden");
        document.body.classList.remove("details-open");
      }
      await refreshBots();
      if (!currentBot && !currentGroup) await renderEmptyState();
    };
  });
}

/** bot 之间的会话 id 是 b2b-<提问方>-<回答方>；返回提问方（当前 bot 是回答方时） */
const isB2b = (sid) => typeof sid === "string" && sid.startsWith("b2b-");
function b2bAsker(sid, selfId) {
  if (!isB2b(sid) || !sid.endsWith(`-${selfId}`)) return null;
  const fromId = sid.slice(4, -(selfId.length + 1));
  return bots.find((x) => x.id === fromId) ?? { id: fromId, name: "另一个 bot" };
}
/** 历史编排阶段、定时任务在后台自动跑出来的会话：能查看，但不当作和用户聊天的会话 */
const BG_SESSIONS = { "plan-": "历史编排", "sched-": "定时任务" };
const bgKind = (sid) => typeof sid === "string" ? Object.entries(BG_SESSIONS).find(([k]) => sid.startsWith(k))?.[1] ?? null : null;
const isOwnSession = (sid) => !isB2b(sid) && !bgKind(sid);
const isForeign = (sid) => !!sid && !isOwnSession(sid);
const sessionTitle = (x, botId) => {
  const asker = b2bAsker(x.id, botId);
  if (asker) return `${esc(asker.name)} 来找它`;
  const bg = bgKind(x.id);
  return bg ? `${bg}：${esc(x.title || "")}` : esc(x.title || "新会话");
};
/** 打开 bot 时：自己的会话和别的 bot 来找它的会话里，哪个最近更新就打开哪个 */
function pickSession(sessions, botId) {
  return sessions.find((x) => isOwnSession(x.id) || b2bAsker(x.id, botId)) ?? null;
}
function b2bBanner(sid) {
  const asker = currentBot && b2bAsker(sid, currentBot.id);
  const bg = currentBot && bgKind(sid);
  if (!asker && !bg) return null;
  const el = document.createElement("div");
  el.className = "b2b-banner";
  const what = asker
    ? `这是 <b>${esc(asker.name)}</b> 来找 <b>${esc(currentBot.name)}</b> 的对话（bot 之间自动进行）`
    : `这是 <b>${esc(currentBot.name)}</b> 在${bg}里自动运行的记录`;
  el.innerHTML = `${what}。在这里发消息会回到你和 ${esc(currentBot.name)} 自己的会话。<button class="ghost-btn">回到我的会话</button>`;
  el.querySelector("button").onclick = () => openOwnSession();
  return el;
}
async function openOwnSession() {
  if (!currentBot) return;
  const { sessions } = await api.sessions.page({ botId: currentBot.id, limit: 30 });
  const own = sessions.find((x) => isOwnSession(x.id));
  currentSession = own?.id ?? null;
  clearMessages();
  if (own) await loadSessionMessages(own.id, true);
  if (detailsTab === "sessions") renderDetails(currentBot);
}

function stashTranscript(bot) {
  if (!bot) return;
  const box = $("#messages");
  if (!box) return;
  transcriptCache.set(bot.id, {
    sid: currentSession,
    nodes: [...box.childNodes],
    scroll: box.scrollTop,
    lastTs: box.dataset.lastTs || "",
    projectId: sessionProject,
  });
  if (currentSession) lastSidByBot.set(bot.id, currentSession);
}

function dropTranscript(sid) {
  if (!sid) return;
  for (const [botId, hit] of transcriptCache) if (hit.sid === sid) transcriptCache.delete(botId);
}

function restoreTranscript(botId) {
  const hit = transcriptCache.get(botId);
  if (!hit) return false;
  transcriptCache.delete(botId);
  const box = $("#messages");
  if (!box) return false;
  currentSession = hit.sid ?? null;
  sessionProject = hit.projectId ?? null;
  if (hit.lastTs) box.dataset.lastTs = hit.lastTs;
  else delete box.dataset.lastTs;
  box.replaceChildren(...(hit.nodes || []));
  const top = hit.scroll || 0;
  box.scrollTop = top;
  requestAnimationFrame(() => {
    if (currentBot?.id === botId && currentSession === hit.sid) box.scrollTop = top;
  });
  return true;
}

/** 屏幕上的消息 id 是否已经是这一页（切回来时不必重画） */
function transcriptMatches(r) {
  const box = $("#messages");
  if (!box || !r) return false;
  const ids = [...box.querySelectorAll(".msg[data-id]")].map((el) => el.dataset.id).filter((id) => id && id !== "undefined");
  const want = [];
  let prev = null;
  const src = typeof foldDelegateTrailMessages === "function"
    ? foldDelegateTrailMessages(r.msgs || [])
    : (r.msgs || []);
  for (const m of src) {
    if (m.kind === "event" && prev?.kind === "event" && prev.content === m.content) continue;
    if (m.id != null) want.push(String(m.id));
    prev = m;
  }
  if (ids.length !== want.length) return false;
  for (let i = 0; i < want.length; i++) if (ids[i] !== want[i]) return false;
  return true;
}

function paintGroupShell(g) {
  const panel = $("#details");
  if (!panel) return;
  const key = `g:${g.id}`;
  if (panel.dataset.forBot === key && panel.querySelector(".d-tabs")) return;
  panel.dataset.forBot = key;
  panel.innerHTML = `
    <button class="icon-btn d-close" title="关闭">✕</button>
    <div class="d-hero"><div class="d-name">${esc(g.name)}</div></div>
    <div class="d-tabs">
      <button class="on" disabled>详情</button>
      <button disabled>会话</button>
    </div>
    <div class="d-sec d-skel"><div class="d-skel-line"></div><div class="d-skel-line short"></div><div class="d-skel-line"></div></div>`;
  const close = panel.querySelector(".d-close");
  if (close) close.onclick = () => { if (typeof toggleDetails === "function") toggleDetails(false); };
}

function paintDetailsShell(b) {
  const panel = $("#details");
  if (!panel) return;
  if (panel.dataset.forBot === b.id && panel.querySelector(".d-tabs")) return;
  panel.dataset.forBot = b.id;
  panel.innerHTML = `
    <button class="icon-btn d-close" title="关闭">✕</button>
    <div class="d-hero">
      <div class="d-avatar${isBusy(b.id) ? " busy" : ""}" data-av-bot="${esc(b.id)}">${avatarHtml(b)}</div>
      <div class="d-name">${esc(b.name)}</div>
      <div class="d-role">${esc(statusLabelOf(liveStatus[b.id]) || b.role || "通用助手")}</div>
    </div>
    <div class="d-tabs">
      <button class="on" disabled>详情</button>
      <button disabled>会话</button>
      <button disabled>产出</button>
      <button disabled>工作区</button>
      <button disabled>记忆</button>
    </div>
    <div class="d-sec"><h4>例行</h4><div class="d-skel"><div class="d-skel-line"></div><div class="d-skel-line short"></div></div></div>
    <div class="d-sec"><h4>技能</h4><div class="d-skel"><div class="d-skel-line"></div><div class="d-skel-line short"></div></div></div>`;
  const close = panel.querySelector(".d-close");
  if (close) close.onclick = () => { if (typeof toggleDetails === "function") toggleDetails(false); };
}

/** 右栏先换上这个 bot 的名字，重数据等对话请求发出去再拉 */
function scheduleDetails(target, gen = viewGen, isGroup = false) {
  const panel = $("#details");
  const pinned = typeof detailsPinned !== "undefined" && detailsPinned && window.innerWidth >= 1100;
  const showing = !!(panel && !panel.classList.contains("hidden"));
  if (panel && (pinned || showing)) {
    if (isGroup) paintGroupShell(target);
    else paintDetailsShell(target);
    setPaneHidden(panel, false);
    document.body.classList.add("details-open");
    $("#details-mask")?.classList.add("hidden");
  }
  setTimeout(() => {
    if (gen !== viewGen) return;
    if (isGroup) {
      if (currentGroup?.id !== target.id) return;
      if (typeof refreshWatchChip === "function") refreshWatchChip();
      if ((pinned || (panel && !panel.classList.contains("hidden"))) && typeof toggleDetails === "function") toggleDetails(true);
      return;
    }
    if (currentBot?.id !== target.id || currentGroup) return;
    if (typeof syncSetupBanner === "function") syncSetupBanner();
    if (typeof refreshWatchChip === "function") refreshWatchChip();
    if ((pinned || (panel && !panel.classList.contains("hidden"))) && typeof renderDetails === "function") renderDetails(target);
  }, 0);
}

async function selectBot(b) {
  if (typeof leaveRealm === "function" && typeof realmPresence !== "undefined" && realmPresence) leaveRealm({ silent: true });
  if (currentGroup) api.groups.gaze(currentGroup.id, null);
  const sameBot = currentBot?.id === b.id && !currentGroup;
  const gen = ++viewGen;
  if (typeof saveCurrentChatDraft === "function") saveCurrentChatDraft();
  if (!sameBot && currentBot && !currentGroup) stashTranscript(currentBot);
  currentBot = b;
  currentGroup = null;
  if (typeof refreshGroupBoard === "function") void refreshGroupBoard();
  if (typeof renderRelayBar === "function") renderRelayBar();
  if (voiceMode && typeof stopVoiceMode === "function") stopVoiceMode();
  markSeen(b.id);
  markActiveBot(b);
  const restored = !sameBot && restoreTranscript(b.id);
  if (!sameBot && !restored) {
    currentSession = null;
    sessionProject = null;
    clearMessages();
  }
  const sidHint = lastSidByBot.get(b.id) || null;
  const sessP = api.sessions.page({ botId: b.id, limit: 30 });
  const prefetch = !sameBot && !!sidHint;
  const msgP = prefetch ? api.messages.page(sidHint, { limit: 40 }).catch(() => null) : null;
  const infoP = prefetch ? api.sessions.get(sidHint).catch(() => null) : null;
  if (typeof renderComposerTools === "function") renderComposerTools();
  scheduleDetails(b, gen, false);
  if (restored && typeof setSending === "function") setSending();
  const { sessions } = await sessP;
  if (gen !== viewGen || currentBot?.id !== b.id) return;
  const latest = pickSession(sessions, b.id);
  if (typeof setSending === "function") setSending();
  if (latest) {
    // 已在同一会话：不要 clear→reload（切回前台 / 重复点侧栏会闪空白）
    if (sameBot && currentSession === latest.id && $("#messages")?.children?.length) {
      if (typeof applyChatDraft === "function") applyChatDraft(latest.id);
      rememberView();
      if (typeof syncCodingTerm === "function") syncCodingTerm();
      if (typeof syncBotBrowser === "function") syncBotBrowser();
      return;
    }
    if (prefetch && latest.id === sidHint) {
      const [r, info] = await Promise.all([msgP, infoP]);
      if (gen !== viewGen || currentBot?.id !== b.id) return;
      if (!r) {
        currentSession = latest.id;
        if (typeof applyChatDraft === "function") applyChatDraft(latest.id);
        await loadSessionMessages(latest.id, true);
      } else if (restored && currentSession === latest.id && transcriptMatches(r)) {
        if (info) sessionProject = info.projectId ?? null;
        if (typeof applyChatDraft === "function") applyChatDraft(latest.id);
        if (typeof renderComposerTools === "function") renderComposerTools();
        lastSidByBot.set(b.id, latest.id);
        rememberView();
        if (typeof setSending === "function") setSending();
        if (typeof syncCodingTerm === "function") syncCodingTerm();
        if (typeof syncBotBrowser === "function") syncBotBrowser();
        return;
      } else {
        currentSession = latest.id;
        if (typeof applyChatDraft === "function") applyChatDraft(latest.id);
        await loadSessionMessages(latest.id, true, { r, info });
      }
    } else {
      currentSession = latest.id;
      if (typeof applyChatDraft === "function") applyChatDraft(latest.id);
      await loadSessionMessages(latest.id, true);
    }
  } else {
    currentSession = null;
    if (typeof applyChatDraft === "function") applyChatDraft(null);
    clearMessages();
    rememberView();
  }
  if (gen !== viewGen) return;
  if (typeof syncCodingTerm === "function") syncCodingTerm();
  if (typeof syncBotBrowser === "function") syncBotBrowser();
}

/** 记住上次打开的 bot / 群聊和会话，重开软件时直接回到那里 */
function rememberView() {
  const view = currentGroup ? { group: currentGroup.id, sid: currentSession } : currentBot ? { bot: currentBot.id, sid: currentSession } : null;
  if (view) localStorage.setItem("harness.lastView", JSON.stringify(view));
  if (currentBot && currentSession && !currentGroup) lastSidByBot.set(currentBot.id, currentSession);
  saveSidebarCache();
}

async function restoreView() {
  let view = null;
  try { view = JSON.parse(localStorage.getItem("harness.lastView") || "null"); } catch {}
  const g = view?.group && groupList.find((x) => x.id === view.group);
  if (g) {
    const s = view.sid && (await api.sessions.get(view.sid).catch(() => null));
    return selectGroup(g, s ? view.sid : undefined);
  }
  const bot = (view?.bot && botById(view.bot)) || bots.find((b) => b.isMaster) || bots[0];
  if (!bot) return renderEmptyState();
  const s = bot.id === view?.bot && view.sid && (await api.sessions.get(view.sid).catch(() => null));
  if (!s) return selectBot(bot);
  await selectBot(bot);
  if (currentBot?.id === bot.id && currentSession !== view.sid) {
    currentSession = view.sid;
    await loadSessionMessages(view.sid, true);
  }
}

/** G1：加载会话消息（分页窗口，tail=最新 N 条；加载更早时 prepend） */
async function loadSessionMessages(sid, initial = false, prefetched = null) {
  const gen = viewGen;
  if (initial) rememberView();
  // 先拉齐数据再建 DOM，避免 clear 后空白一闪（流式结束后「消失再刷回来」）
  const [r, info] = prefetched
    ? [prefetched.r, initial ? prefetched.info : null]
    : await Promise.all([
      api.messages.page(sid, { limit: 40 }),
      initial ? api.sessions.get(sid).catch(() => null) : Promise.resolve(null),
    ]);
  if (gen !== viewGen) return;
  const box = $("#messages");
  const pinBottom = !initial || (typeof messagesNearBottom === "function" ? messagesNearBottom(200) : true);
  const keepScroll = box.scrollTop;

  if (initial) {
    sessionProject = info?.projectId ?? null;
    if (typeof renderComposerTools === "function") renderComposerTools();
    if (typeof refreshThreadChrome === "function") void refreshThreadChrome();
    if (typeof refreshAgentPlanBar === "function") void refreshAgentPlanBar();
  }

  const frag = document.createDocumentFragment();
  let lastTs = 0;
  const pushEl = (el, ts) => {
    const t = Number(ts) || 0;
    if (t && (!lastTs || t - lastTs > 10 * 60_000)) {
      const sep = document.createElement("div");
      sep.className = "time-sep";
      sep.textContent = fmtTime(t);
      frag.appendChild(sep);
    }
    if (t) lastTs = t;
    frag.appendChild(el);
  };

  const banner = initial && b2bBanner(sid);
  if (banner) frag.appendChild(banner);
  if (initial && info?.summary) frag.appendChild(compactNote(info));

  if (r.hasMore) {
    const btn = document.createElement("button");
    btn.className = "load-more-btn";
    btn.dataset.loadmore = sid;
    btn.dataset.before = r.msgs[0]?.id;
    btn.textContent = "↑ 加载更早消息";
    btn.onclick = (ev) => loadOlder(ev, sid);
    frag.appendChild(btn);
  }

  // 相邻且文案完全相同的系统事件（如连点两次相同授权）只留一条，避免刷屏
  const deduped = [];
  for (const m of r.msgs) {
    const prev = deduped.at(-1);
    if (m.kind === "event" && prev?.kind === "event" && prev.content === m.content) continue;
    deduped.push(m);
  }
  // 同目标委派散行合成一张卡（sent → cancelled×N → replied）
  const visible = typeof foldDelegateTrailMessages === "function"
    ? foldDelegateTrailMessages(deduped)
    : deduped;
  // 未答 choice：会话已继续或超 7 天 → 卡片过期，并不再进收件箱
  const dated = typeof annotateChoiceExpiry === "function" ? annotateChoiceExpiry(visible) : visible;
  const els = dated.map((m) => {
    const el = makeMsgEl(m);
    if (initial) pushEl(el, m.createdAt);
    else box.appendChild(el);
    return el;
  });

  // 进行中的流式节点挂回去；乐观上屏的用户气泡若存档里已有同文，跳过，避免「发送一次显示两次」
  const live = pending.get(sid);
  if (initial && live) {
    const storeIds = new Set(visible.map((m) => (m.id != null ? String(m.id) : "")).filter(Boolean));
    const storeUserTexts = new Set(visible.filter((m) => m.from === "user").map((m) => msgText(m).trim()).filter(Boolean));
    for (const n of live.nodes) {
      const id = n.dataset?.id || "";
      if (id && storeIds.has(id)) continue;
      if (n.classList?.contains("user") && !id) {
        const t = (n.querySelector(".bubble")?.textContent || "").trim();
        if (t && storeUserTexts.has(t)) continue;
      }
      frag.appendChild(n);
    }
  }

  if (initial) {
    if (!dated.length && !live && currentBot && !currentGroup) {
      const qs = document.createElement("div");
      qs.className = "quick-starters";
      const starters = [
        { title: "查最新资料", sub: "联网搜索并附来源引用", prompt: "帮我联网查一下最近值得关注的 AI Agent 工程进展，整理成 5 条要点" },
        { title: "分析本机项目", sub: "定位代码结构与潜在问题", prompt: "帮我看一下当前工程目录的结构和主要入口文件" },
        { title: "用浏览器干活", sub: "打开网页、读取或交互", prompt: "打开内置浏览器访问 https://news.ycombinator.com 并帮我汇总今天前 5 条热点" },
        { title: "建一条例行任务", sub: "每天定时自动跑并汇总", prompt: "帮我建一个每天早上 9 点运行的例行简报任务" },
      ];
      qs.innerHTML = starters.map((s, i) => `
        <button type="button" class="qs-card" data-qs="${i}">
          <span class="qs-title">${esc(s.title)}</span>
          <span class="qs-sub">${esc(s.sub)}</span>
        </button>`).join("");
      qs.querySelectorAll("[data-qs]").forEach((btn) => {
        btn.onclick = () => {
          const item = starters[Number(btn.dataset.qs)];
          if (!item) return;
          setComposerInput(item.prompt, { focus: true, caret: "end" });
        };
      });
      frag.appendChild(qs);
    }
    box.replaceChildren(frag);
    if (lastTs) box.dataset.lastTs = String(lastTs);
    else delete box.dataset.lastTs;
  }

  // 用 visible/els 下标，避免相邻重复 event 去重后 r.msgs 下标错位导致建议芯片挂不上
  const lastVis = visible.findLastIndex((m) => m.kind !== "event");
  const last = lastVis >= 0 ? visible[lastVis] : null;
  if (initial && !live && last?.role === "assistant" && last.meta?.suggestions) showSuggestions(els[lastVis], last.meta.suggestions);
  if (initial) box.scrollTop = pinBottom ? box.scrollHeight : keepScroll;
  if (initial && currentBot && !currentGroup) lastSidByBot.set(currentBot.id, sid);
  if (typeof setSending === "function") setSending();
}

async function loadOlder(ev, sid) {
  const btn = ev.currentTarget;
  const before = Number(btn.dataset.before) || (() => {
    const first = box_first();
    return first ? first.dataset.id : undefined;
  })();
  const r = await api.messages.page(sid, { limit: 40, beforeId: before });
  btn.remove();
  const frag = document.createDocumentFragment();
  const older = typeof foldDelegateTrailMessages === "function" ? foldDelegateTrailMessages(r.msgs) : r.msgs;
  older.forEach((m) => frag.appendChild(makeMsgEl(m)));
  const box = $("#messages");
  box.prepend(frag);
  if (r.hasMore) {
    const btn2 = document.createElement("button");
    btn2.className = "load-more-btn";
    btn2.dataset.loadmore = sid;
    btn2.dataset.before = (r.msgs[0]?.id);
    btn2.textContent = "↑ 加载更早消息";
    btn2.onclick = (e) => loadOlder(e, sid);
    box.prepend(btn2);
  }
}

function box_first() {
  const box = $("#messages");
  for (const el of box.children) if (el.dataset?.id) return el;
  return null;
}

/** 选中 bot：左栏高亮和顶栏立刻换。右栏和监听放到 scheduleDetails，免得堵住拉消息 */
function markActiveBot(b) {
  document.querySelectorAll(".bot-item").forEach((el) => {
    const on = !!el.dataset.botId && el.dataset.botId === b.id;
    el.classList.toggle("active", on);
    if (on) {
      el.classList.remove("unread");
      el.querySelector(".unread-dot")?.remove();
    }
  });
  $("#empty-state").style.display = "none";
  $("#input").placeholder = `给 ${b.name} 发消息，输入 @ 让它去找其他 bot`;
  const title = $("#chat-title");
  const shown = displayStateOf(b.id);
  const stLab = statusLabelOf(shown) || statusLabelOf("idle");
  const stHide = !stLab || stLab === statusLabelOf("idle");
  title.innerHTML = `<span class="t-avatar${isBusy(b.id) ? " busy" : isWaiting(b.id) ? " wait" : ""}" data-av-bot="${esc(b.id)}">${avatarHtml(b)}</span><span class="t-name">${esc(b.name)}</span><span class="t-status${stHide ? " hidden" : ""}" data-st="${esc(shown || "idle")}">${esc(stLab)}</span><span class="t-usage" title=""></span>`;
  $("#chat-bar").classList.remove("hidden");
  title.onclick = () => { toggleDetails(true); };
  renderHero();
  void refreshThreadChrome();
}

/** G12 I/K：顶栏模型名 + 用量悬停 */
async function refreshThreadChrome() {
  const title = $("#chat-title");
  if (!title || !currentBot || currentGroup || !currentSession) return;
  const sid = currentSession;
  const usage = await api.sessions.usage?.(sid).catch(() => null);
  if (currentSession !== sid) return;
  const usageEl = title.querySelector(".t-usage");
  if (usageEl && usage) {
    const n = (usage.input || 0) + (usage.output || 0);
    usageEl.textContent = n ? `${n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n} 用量` : "";
    usageEl.title = usage.tip || "";
  }
  const stEl = title.querySelector(".t-status");
  if (stEl && currentBot) {
    const next = displayStateOf(currentBot.id);
    const lab = statusLabelOf(next) || statusLabelOf("idle");
    stEl.textContent = lab;
    stEl.dataset.st = next || "idle";
    stEl.classList.toggle("hidden", !lab || lab === statusLabelOf("idle"));
  }
}

/** G15：系统监听顶栏已移除；保留空函数避免旧调用方炸 */
function refreshWatchChip() {}

/** 会话发生过上下文压缩：顶部提示，点开看发给模型的摘要 */
function compactNote(info) {
  const el = document.createElement("div");
  el.className = "compact-note";
  el.innerHTML = `<div class="cn-head">早期消息已压缩为摘要，模型只看到摘要和最近的对话 <span>查看摘要</span></div><div class="cn-body hidden">${renderMarkdown(esc(info.summary))}</div>`;
  el.querySelector(".cn-head").onclick = () => el.querySelector(".cn-body").classList.toggle("hidden");
  return el;
}

function clearMessages() {
  const box = $("#messages");
  box.innerHTML = "";
  delete box.dataset.lastTs;
}

function botById(id) { return bots.find((b) => b.id === id); }

function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** bot.ask：一条「已发消息给 X」+ 一条「X 的回复」，按发生顺序夹在对话里，点开看原文 */
const askTarget = (call) => {
  const to = String(call.args?.to ?? "");
  return bots.find((x) => x.name === to) ?? bots.find((x) => to && (to.includes(x.name) || x.name.includes(to)));
};
function b2bWho(call) {
  const t = askTarget(call);
  const name = t?.name ?? (String(call.args?.to ?? "") || "bot");
  return `<span class="b2b-av">${avatarHtml(t, "🤖")}</span><a class="ref ref-bot b2b-name" data-ref="bot" data-id="${esc(name)}">${esc(name)}</a>${t?.role && t.role !== t.name ? `<span class="b2b-role">· ${esc(t.role)}</span>` : ""}`;
}
function b2bOutHtml(call) {
  const chev = typeof svgIcon === "function" ? svgIcon("chevronRight") : "›";
  const hasCtx = !!String(call.args?.context || "").trim();
  const body = [
    call.args?.message ? renderMarkdown(esc(call.args.message)) : "",
    hasCtx ? `<div class="b2b-ctx"><b>交接背景：</b>${esc(String(call.args.context).slice(0, 400))}</div>` : "",
  ].join("");
  return `<details class="b2b-msg out"><summary><span class="b2b-dir">委派给</span>${b2bWho(call)}${hasCtx ? `<span class="b2b-badge">含背景</span>` : ""}<span class="b2b-caret">${chev}</span></summary><div class="b2b-body">${body}</div></details>`;
}
function b2bInHtml(call) {
  const name = askTarget(call)?.name ?? String(call.args?.to ?? "");
  const raw = String(call.result ?? "");
  const answer = raw.replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} 回复：`), "");
  // 真正没打通：工具层失败 / 找不到人 / 检测到循环委派
  const unreachable = /^(❌ 询问 |❌ 这一问已经转过|❌ 检测到 Bot 间循环|找不到名为|bot 间通信未启用)/.test(raw) || /^(❌ 询问 |❌ 这一问已经转过|❌ 检测到 Bot 间循环)/.test(answer);
  const peerErr = !unreachable && (/^❌/.test(answer) || /密钥未设置/.test(answer));
  const cls = unreachable ? "err" : peerErr ? "warn" : "";
  const dir = unreachable ? "未送达" : peerErr ? "返回错误" : "收到回复";
  const ms = typeof call.durationMs === "number" && call.durationMs > 0
    ? `<span class="b2b-dur">${call.durationMs < 1000 ? `${Math.round(call.durationMs)}ms` : `${(call.durationMs / 1000).toFixed(1)}s`}</span>`
    : "";
  const chev = typeof svgIcon === "function" ? svgIcon("chevronRight") : "›";
  return `<details class="b2b-msg in ${cls}"><summary><span class="b2b-dir">${dir}</span>${b2bWho(call)}${ms}<span class="b2b-caret">${chev}</span></summary><div class="b2b-body">${renderMarkdown(esc(answer))}</div></details>`;
}
function b2bLiveHtml(call, text) {
  const lab = typeof statusLabelOf === "function" ? statusLabelOf("running") : "协作中";
  return `<div class="b2b-msg in live"><div class="b2b-sum"><span class="b2b-live-dot" aria-hidden="true"></span><span class="b2b-dir">${lab}</span>${b2bWho(call)}<span class="dots"></span></div>${text ? `<div class="b2b-body">${renderMarkdown(esc(text))}</div>` : ""}</div>`;
}

/** 技能引用的文字写成了 key 时换成技能名 */
let skillNameByKey = {};
const loadSkillNames = () => api.skills.list().then((list) => { skillNameByKey = Object.fromEntries(list.map((k) => [k.key, k.name])); }).catch(() => {});
loadSkillNames();
api.onAppChanged((what) => {
  if (what === "skills") loadSkillNames();
  if (what === "groups" || what === "bots") refreshBots();
  if (what === "system-watch") {
    refreshWatchChip();
    if (currentBot && detailsTab === "info" && !$("#details")?.classList.contains("hidden")) renderDetails(currentBot);
  }
});
api.onBotCreated?.(async ({ botId, sessionId }) => {
  await refreshBots();
  const b = bots.find((x) => x.id === botId);
  if (!b) return;
  // 工具创建：跳到新 bot 并打开欢迎会话
  await selectBot(b);
  if (sessionId) {
    currentSession = sessionId;
    await loadSessionMessages(sessionId, true);
  }
});

/** 正文里的 @bot名 → 可点的 bot 引用 */
function mentionLinks(html) {
  html = html.replace(/(<a class="ref ref-skill" data-ref="skill" data-id="([^"]+)"[^>]*><span class="ref-ico">🧩<\/span>)([^<]*)<\/a>/g,
    (m, head, key, label) => label === key && skillNameByKey[key] ? `${head}${esc(skillNameByKey[key])}</a>` : m);
  const names = bots.map((b) => b.name).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!names.length || !html.includes("@")) return html;
  const re = new RegExp(`@(${names.map((n) => esc(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return html.replace(/(<[^>]*>)|([^<]+)/g, (m, tag, text) => tag ? m : text.replace(re, (_, n) => `<a class="ref ref-bot" data-ref="bot" data-id="${n}">@${n}</a>`));
}

function msgText(m) {
  return typeof m.content === "string" ? m.content : (m.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
}

/** 代码块：增强版语法高亮（注释 / 字符串 / 数字 / 关键字 / 函数名 / 类型 / HTML 标签）+ 实时预览 + 复制按钮 */
const CODE_KW = /^(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|implements|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|def|lambda|pass|None|True|False|self|elif|with|as|yield|fn|pub|struct|impl|enum|match|use|mod|mut|func|package|type|interface|go|defer|select|null|undefined|true|false|this|echo|then|fi|done|esac|local|sudo|SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|ON|GROUP|ORDER|BY|LIMIT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|AS|AND|OR|NOT)$/i;
const PREVIEWABLE_LANG = /^(html|htm|svg|md|markdown|csv|mermaid)$/i;

function highlightCode(src, lang = "") {
  const l = String(lang || "").toLowerCase();
  if (l === "html" || l === "htm" || l === "xml" || l === "svg") {
    return src.replace(/(<!--[\s\S]*?-->)|(<\/?[A-Za-z][\w:-]*)|(\s[A-Za-z_:][\w:.-]*)(?==)|("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/g, (m, cm, tag, attr, str) => {
      if (cm) return `<span class="hl-c">${esc(cm)}</span>`;
      if (tag) return `<span class="hl-tag">${esc(tag)}</span>`;
      if (attr) return `<span class="hl-attr">${esc(attr)}</span>`;
      if (str) return `<span class="hl-s">${esc(str)}</span>`;
      return esc(m);
    }).replace(/[<>&](?![a-z#]+;)/g, (ch) => (ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : "&amp;"));
  }
  const re = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Z][A-Za-z0-9_]*)|([A-Za-z_$][\w$]*)/g;
  let out = "", last = 0, mt;
  while ((mt = re.exec(src))) {
    out += esc(src.slice(last, mt.index));
    const [tok, cm, str, num, fnName, typeName, word] = mt;
    if (cm) out += `<span class="hl-c">${esc(tok)}</span>`;
    else if (str) out += `<span class="hl-s">${esc(tok)}</span>`;
    else if (num) out += `<span class="hl-n">${esc(tok)}</span>`;
    else if (fnName) out += CODE_KW.test(fnName) ? `<span class="hl-k">${esc(tok)}</span>` : `<span class="hl-f">${esc(tok)}</span>`;
    else if (typeName) out += CODE_KW.test(typeName) ? `<span class="hl-k">${esc(tok)}</span>` : `<span class="hl-t">${esc(tok)}</span>`;
    else if (word && CODE_KW.test(word)) out += `<span class="hl-k">${esc(tok)}</span>`;
    else out += esc(tok);
    last = re.lastIndex;
  }
  return out + esc(src.slice(last));
}

function decorateCode(root) {
  root.querySelectorAll("pre.code-block").forEach((pre) => {
    if (pre.dataset.decorated) return;
    pre.dataset.decorated = "1";
    const code = pre.querySelector("code");
    const raw = code.textContent;
    const langMatch = (code.className || "").match(/lang-([\w#+.-]+)/i);
    const langRaw = langMatch ? langMatch[1] : "";
    const lang = langRaw ? langRaw.toUpperCase() : "CODE";
    code.innerHTML = highlightCode(raw, langRaw);

    const wrap = document.createElement("div");
    wrap.className = "code-wrap";
    const bar = document.createElement("div");
    bar.className = "code-bar";
    const label = document.createElement("span");
    label.textContent = lang;
    const ops = document.createElement("span");
    ops.className = "code-bar-ops";

    if (PREVIEWABLE_LANG.test(langRaw) && typeof openArtifactInWorkbench === "function") {
      const pv = document.createElement("button");
      pv.className = "code-preview";
      pv.type = "button";
      const spIco = typeof svgIcon === "function" ? svgIcon("sparkle") : "";
      pv.innerHTML = `${spIco}<span>实时预览</span>`;
      pv.onclick = (e) => {
        e.stopPropagation();
        openArtifactInWorkbench({ lang: langRaw.toLowerCase(), code: raw });
      };
      ops.append(pv);
    }

    const btn = document.createElement("button");
    btn.className = "code-copy";
    btn.type = "button";
    const copyIco = typeof svgIcon === "function" ? svgIcon("copy") : "";
    const checkIco = typeof svgIcon === "function" ? svgIcon("check") : "";
    btn.innerHTML = `${copyIco}<span>复制</span>`;
    btn.style.cssText = "position:static;display:inline-flex;align-items:center;gap:4px;opacity:1;";
    btn.onclick = (e) => {
      e.stopPropagation();
      api.system.copy(raw);
      btn.innerHTML = `${checkIco}<span>已复制</span>`;
      if (typeof studioToast === "function") studioToast("代码已复制到剪贴板", "ok");
      setTimeout(() => { btn.innerHTML = `${copyIco}<span>复制</span>`; }, 1400);
    };
    ops.append(btn);
    bar.append(label, ops);
    pre.parentNode?.insertBefore(wrap, pre);
    wrap.append(bar, pre);
  });
}

const REACTION_EMOJIS = ["👍", "👎", "❤️", "😂", "🎉", "👀"];

/** 消息悬浮操作：复制 / 重新生成（仅最后一条 bot 回复）/ 删除；助手消息可反应 */
function attachMsgActions(wrapper, m) {
  if (m.id === undefined || m.id === null) return;
  const bar = document.createElement("div");
  bar.className = "msg-actions";
  const inbound = m.from === "webhook" || m.from === "inbound" || (!!m.meta?.webhook && m.role === "user");
  const mine = m.from === "user" && !inbound;
  const canReact = !mine && !inbound && m.role === "assistant" && m.kind !== "event";
  const ico = (name, fb) => (typeof svgIcon === "function" ? svgIcon(name) : fb);
  const canFork = !currentGroup && !!api.threads?.forkFrom && m.kind !== "event";
  // 统一线性 SVG 图标 + data-tip 悬停全名
  bar.innerHTML = `<button type="button" data-a="copy" data-tip="复制" aria-label="复制">${ico("copy", "⧉")}</button>${mine ? `<button type="button" data-a="edit" data-tip="编辑" aria-label="编辑后重新发送">${ico("edit", "✎")}</button>` : `<button type="button" data-a="speak" data-tip="朗读" aria-label="朗读">${ico("speak", "🔊")}</button><button type="button" data-a="quote" data-tip="引用" aria-label="引用回复">${ico("quote", "↩")}</button>${inbound ? "" : `<button type="button" data-a="regen" data-tip="重新生成" aria-label="重新生成">${ico("regen", "↻")}</button>`}`}${canFork ? `<button type="button" data-a="fork" data-tip="从此处分叉" aria-label="从此处分叉出新分支">${ico("fork", "⑂")}</button>` : ""}${canReact ? `<button type="button" data-a="react" data-tip="反应" aria-label="反应">${ico("smile", "☺")}</button>` : ""}<button type="button" data-a="share" data-tip="分享" aria-label="分享这段问答">${ico("share", "⇪")}</button><button type="button" data-a="del" data-tip="删除" aria-label="删除">${ico("trash", "🗑")}</button>`;
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const buttons = [...bar.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const n = (i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[n].focus();
  });
  bar.onclick = async (e) => {
    const btn = e.target.closest("button");
    const a = btn?.dataset.a;
    if (!a) return;
    if (a === "copy") {
      api.system.copy(msgText(m));
      btn.innerHTML = ico("check", "✓");
      btn.classList.add("copied");
      btn.dataset.tip = "已复制";
      if (typeof studioToast === "function") studioToast("已复制到剪贴板");
      setTimeout(() => { btn.innerHTML = ico("copy", "⧉"); btn.classList.remove("copied"); btn.dataset.tip = "复制"; }, 1200);
    }
    if (a === "del") {
      if (!confirm("删除这条消息？")) return;
      await api.messages.remove(m.sessionId, [m.id]);
      await loadSessionMessages(m.sessionId, true);
    }
    if (a === "regen") regenerate(m);
    if (a === "speak") toggleSpeak(msgText(m), e.target.closest("button"));
    if (a === "share") shareFlow(m);
    if (a === "edit") editAndResend(wrapper, m);
    if (a === "react") toggleReactPicker(wrapper, m);
    if (a === "quote") {
      const q = msgText(m).replace(/```tool[\s\S]*?```/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
      setComposerInput(`> ${q}${q.length >= 80 ? "…" : ""}\n` + $("#input").value, { focus: true, caret: "end" });
    }
    if (a === "fork" && api.threads?.forkFrom) {
      try {
        const forked = await api.threads.forkFrom(m.sessionId, m.id);
        if (forked?.id) {
          currentSession = forked.id;
          await loadSessionMessages(forked.id, true);
          if (currentBot && typeof renderDetails === "function") void renderDetails(currentBot);
          if (typeof studioToast === "function") studioToast(`已分叉到新分支（保留 ${forked.count} 条历史）`, "ok");
        }
      } catch (err) {
        if (typeof studioToast === "function") studioToast(`分叉失败：${err?.message || err}`, "warn");
      }
    }
  };
  wrapper.appendChild(bar);
  if (canReact) renderReactionChip(wrapper, m);
}

function renderReactionChip(wrapper, m) {
  wrapper.querySelector(".msg-react")?.remove();
  if (!m.meta?.reaction) return;
  const chip = document.createElement("button");
  chip.className = "msg-react";
  chip.type = "button";
  chip.textContent = m.meta.reaction;
  chip.title = "再点取消";
  chip.onclick = (e) => { e.stopPropagation(); applyReaction(wrapper, m, m.meta.reaction); };
  wrapper.appendChild(chip);
}

function toggleReactPicker(wrapper, m) {
  const existing = wrapper.querySelector(".react-picker");
  if (existing) { existing.remove(); return; }
  const picker = document.createElement("div");
  picker.className = "react-picker";
  picker.innerHTML = REACTION_EMOJIS.map((em) =>
    `<button type="button" data-em="${em}" class="${m.meta?.reaction === em ? "on" : ""}">${em}</button>`).join("");
  picker.onclick = async (e) => {
    const em = e.target.closest("button")?.dataset.em;
    if (!em) return;
    picker.remove();
    await applyReaction(wrapper, m, em);
  };
  picker.addEventListener("keydown", (e) => {
    const buttons = [...picker.querySelectorAll("button")];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      const n = buttons.length || 1;
      const next = (i < 0 ? 0 : i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
      buttons[next]?.focus();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      picker.remove();
    }
  });
  wrapper.appendChild(picker);
  picker.querySelector("button")?.focus();
}

async function applyReaction(wrapper, m, emoji) {
  if (!api.messages.react) return;
  const r = await api.messages.react(m.sessionId, m.id, emoji);
  if (!r?.ok) return;
  m.meta = { ...(m.meta || {}), reaction: r.reaction };
  if (!r.reaction) delete m.meta.reaction;
  renderReactionChip(wrapper, m);
  // choice 答完后刷新卡片状态
  if (r.sendText || r.queued) {
    await loadSessionMessages(m.sessionId, true);
  }
  if (r.sendText) {
    setComposerInput(r.sendText);
    if (typeof send === "function") send();
    else if (typeof sendAsUser === "function") sendAsUser(r.sendText, m);
  }
}

api.onReactionDeliver?.(async ({ sessionId, text, msgId }) => {
  if (!text) return;
  if (currentSession !== sessionId && typeof openSessionById === "function") {
    await openSessionById(sessionId);
  }
  if (typeof sendAsUser === "function") sendAsUser(text, { sessionId, id: msgId });
  else {
    setComposerInput(text);
    if (typeof send === "function") send();
  }
});

/** 编辑一条用户消息：走出新分支（旧分支保留）；不续旧引擎会话 */
function editAndResend(wrapper, m) {
  const bubble = wrapper.querySelector(".bubble");
  if (!bubble || wrapper.querySelector(".edit-box") || pending.has(m.sessionId)) return;
  const box = document.createElement("div");
  box.className = "edit-box";
  box.innerHTML = `<textarea rows="3"></textarea><div class="edit-ops"><button class="ghost-btn" data-e="cancel">取消</button><button class="primary-btn" data-e="send">分叉发送</button></div>`;
  const ta = box.querySelector("textarea");
  ta.value = msgText(m);
  bubble.replaceWith(box);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  box.querySelector("[data-e=cancel]").onclick = () => box.replaceWith(bubble);
  const go = async () => {
    const text = ta.value.trim();
    if (!text) {
      if (typeof showInlineError === "function") showInlineError(box, "先写一句再发送");
      return;
    }
    if (api.threads?.branch) {
      const branch = await api.threads.branch(m.sessionId, m.id, text);
      (Array.isArray(m.content) ? m.content : []).filter((b) => b.type === "image" || b.type === "file").forEach(addPending);
      if (typeof openSessionById === "function") await openSessionById(branch.id, branch.botId);
      setComposerInput(branch.text || text);
      send();
      return;
    }
    // 旧路径兜底：就地截断重发
    const msgs = await api.messages.list(m.sessionId);
    const idx = msgs.findIndex((x) => x.id === m.id);
    if (idx < 0) return;
    await api.messages.remove(m.sessionId, msgs.slice(idx).map((x) => x.id));
    await loadSessionMessages(m.sessionId, true);
    (Array.isArray(m.content) ? m.content : []).filter((b) => b.type === "image" || b.type === "file").forEach(addPending);
    setComposerInput(text);
    send();
  };
  box.querySelector("[data-e=send]").onclick = go;
  ta.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      box.replaceWith(bubble);
    }
  };
}

/* G13：工具溢出菜单（检查器/电脑/终端/浏览器/工作台） */
(() => {
  const btn = $("#tools-overflow");
  const menu = $("#tools-menu");
  if (!btn || !menu) return;
  const syncOn = () => {
    menu.querySelectorAll("button[id]").forEach((b) => {
      const id = b.id;
      const peer = document.getElementById(id);
      b.classList.toggle("on", !!(peer && peer.classList.contains("on")));
    });
  };
  const hideTools = () => {
    if (typeof setPaneHidden === "function") setPaneHidden(menu, true);
    else menu.classList.add("hidden");
    btn.setAttribute("aria-expanded", "false");
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willHide = !menu.classList.contains("hidden");
    if (typeof setPaneHidden === "function") setPaneHidden(menu, willHide);
    else menu.classList.toggle("hidden");
    btn.setAttribute("aria-expanded", menu.classList.contains("hidden") ? "false" : "true");
    if (!menu.classList.contains("hidden")) {
      syncOn();
      if (typeof focusMenu === "function") focusMenu(menu);
    }
  });
  menu.addEventListener("click", (e) => {
    const item = e.target.closest("button[id]");
    if (!item) return;
    setTimeout(hideTools, 0);
  });
  document.addEventListener("click", (e) => {
    if (menu.classList.contains("hidden")) return;
    if (e.target.closest("#tools-overflow") || e.target.closest("#tools-menu")) return;
    hideTools();
  });
})();

try { hydrateSidebar(); } catch (e) { console.error("[sidebar] 缓存名单没画出来", e); }
botsReadyPromise = refreshBots();
