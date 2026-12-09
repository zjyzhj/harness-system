// 宠物窗口逻辑 — 帧动画 / 情绪 / 富渲染气泡 / 彩蛋交互
const api = window.harness;
const botId = new URLSearchParams(location.search).get("botId");
const petEl = document.getElementById("pet");
const avatarEl = document.getElementById("pet-avatar");
const spriteEl = document.getElementById("pet-sprite");
const nameEl = document.getElementById("pet-name");
const statusEl = document.getElementById("pet-status");
const bubble = document.getElementById("bubble");
const bubbleText = document.getElementById("bubble-text");
const bubbleInput = document.getElementById("bubble-input");
const bubbleSend = document.getElementById("bubble-send");
const bubbleOpen = document.getElementById("bubble-open");
const bubbleClose = document.getElementById("bubble-close");
const bubbleX = document.getElementById("bubble-x");
const bubbleActions = document.getElementById("bubble-actions");
const bubbleChips = document.getElementById("bubble-chips");
const bubbleBotTag = document.getElementById("bubble-bot-tag");
const petLvEl = document.getElementById("pet-lv");
const petFocusBadge = document.getElementById("pet-focus-badge");

function syncPanelOpenClass() {
  const open =
    !bubble.classList.contains("hidden") ||
    !!document.getElementById("pet-hud") ||
    !!document.getElementById("pet-gallery") ||
    !!document.getElementById("pet-panel") ||
    !!document.getElementById("pet-menu");
  document.body.classList.toggle("panel-open", open);
}

// ---- 桌宠外观偏好：缩放 & 透明度持久化 ----
function getPetScale() {
  const v = Number(localStorage.getItem(`harness.petScale.${botId}`));
  return v === 0.8 || v === 1 || v === 1.2 ? v : 1;
}
function setPetScale(v) {
  const n = v === 0.8 || v === 1.2 ? v : 1;
  try { localStorage.setItem(`harness.petScale.${botId}`, String(n)); } catch {}
  document.documentElement.style.setProperty("--pet-scale", String(n));
}
function getPetAlpha() {
  const v = Number(localStorage.getItem(`harness.petAlpha.${botId}`));
  return v === 0.7 || v === 0.85 || v === 1 ? v : 1;
}
function setPetAlpha(v) {
  const n = v === 0.7 || v === 0.85 ? v : 1;
  try { localStorage.setItem(`harness.petAlpha.${botId}`, String(n)); } catch {}
  document.documentElement.style.setProperty("--pet-alpha", String(n));
}

// ---- 番茄专注陪伴倒计时（默认 25 分钟） ----
let focusTimer = null;
let focusEndsAt = 0;
function fmtCountdown(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}
function stopFocusTimer(completed = false) {
  if (focusTimer) { clearInterval(focusTimer); focusTimer = null; }
  focusEndsAt = 0;
  petFocusBadge?.classList.add("hidden");
  document.querySelector('[data-dock="focus"]')?.classList.remove("on");
  if (completed) {
    setAction("celebrate", { hold: 4 });
    setMood("happy", { seconds: 6 });
    playFx({ overlay: "burst", color: "#f5a623", label: "专注完成!", durationMs: 2200 });
    bounce();
    showBubble("25 分钟专注完成啦！起来喝口水、活动下肩颈吧～", { title: "专注完成" });
  } else {
    setAction("idle");
  }
}
function toggleFocusTimer(minutes = 25) {
  if (focusTimer) {
    stopFocusTimer(false);
    showBubble("已结束本次专注，随时可以再来一轮～", { title: "专注陪伴" });
    setTimeout(hideBubble, 2200);
    return;
  }
  focusEndsAt = Date.now() + minutes * 60_000;
  document.querySelector('[data-dock="focus"]')?.classList.add("on");
  setAction("work", { hold: 0 });
  setMood("working");
  const tick = () => {
    const left = focusEndsAt - Date.now();
    if (left <= 0) return stopFocusTimer(true);
    if (petFocusBadge) {
      petFocusBadge.textContent = `🍅 ${fmtCountdown(left)}`;
      petFocusBadge.classList.remove("hidden");
    }
  };
  tick();
  focusTimer = setInterval(tick, 1000);
  playFx({ overlay: "aura", color: "#34a862", label: `专注 ${minutes}m`, durationMs: 1600 });
  showBubble(`开始 ${minutes} 分钟番茄专注！我会安安静静陪着你，到点叫你休息。`, { title: "专注陪伴" });
  setTimeout(hideBubble, 2800);
}

let bot = null;
let saying = false;
let eventQueue = [];
let queueTimer = null;
let mood = "idle";
let moodTimer = null;
let action = "idle";       // 动作：idle/walk/jump/sleep/celebrate/work/think
let actionTimer = null;
let frameIndex = 0;
let lastReplySession = null;
let petSessionId = null;
let renderMode = "emoji";  // live2d | sprite | emoji
let animTimer = null;

function motionReduced() {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** 减少动态：停掉待机帧循环和 Live2D 呼吸/视线，点击和状态仍在 */
function applyMotionPreference() {
  const reduced = motionReduced();
  if (reduced) {
    clearTimeout(animTimer);
    animTimer = null;
    try { l2d.app?.ticker?.stop(); } catch { /* 模型还没起来 */ }
  } else {
    try { l2d.app?.ticker?.start(); } catch { /* */ }
    scheduleNext();
  }
  if (petEl) {
    petEl.dataset.motion = reduced ? "reduce" : "full";
    petEl.dataset.ticker = l2d.app?.ticker ? (l2d.app.ticker.started ? "on" : "off") : "none";
  }
}

const DEFAULT_SKIN_ID = "live2d-hiyori";
// 动作 → 主情绪映射（驱动 data-mood，不再在宠物旁挂 emoji 徽章）
const ACTION_MOOD = { idle: "idle", walk: "idle", jump: "excited", sleep: "sleepy", celebrate: "happy", work: "working", think: "working" };

function currentSkin() {
  return SKINS.find((x) => x.id === (bot?.skinId || DEFAULT_SKIN_ID));
}

const fxEl = document.getElementById("pet-fx");
let fxTimer = null;

/** 叠加特效：只动 #pet-fx，绝不改皮肤资源 */
function playFx(spec = {}) {
  if (!fxEl) return;
  const overlay = spec.overlay || "burst";
  const color = spec.color || "#60a5fa";
  const ms = Math.min(6000, Math.max(400, Number(spec.durationMs) || 1800));
  const dir = spec.dir === "left" ? "left" : "right";
  fxEl.style.setProperty("--fx-color", color);
  fxEl.dataset.dir = dir;
  fxEl.innerHTML = "";
  if (spec.label) {
    const lab = document.createElement("div");
    lab.className = "fx-label";
    lab.textContent = spec.label;
    fxEl.appendChild(lab);
  }
  if (overlay === "beam") {
    const b = document.createElement("div");
    b.className = "fx-beam";
    fxEl.appendChild(b);
  } else if (overlay === "aura") {
    const a = document.createElement("div");
    a.className = "fx-aura";
    fxEl.appendChild(a);
  } else if (overlay === "rings") {
    const wrap = document.createElement("div");
    wrap.className = "fx-rings fx-layer";
    for (let i = 0; i < 3; i++) {
      const ring = document.createElement("i");
      ring.style.animationDelay = `${i * 0.18}s`;
      wrap.appendChild(ring);
    }
    fxEl.appendChild(wrap);
  } else if (overlay === "zzz") {
    const wrap = document.createElement("div");
    wrap.className = "fx-zzz fx-layer";
    ["z", "Z", "zz"].forEach((t, i) => {
      const s = document.createElement("span");
      s.textContent = t;
      s.style.left = `${58 + i * 8}%`;
      s.style.animationDelay = `${i * 0.25}s`;
      wrap.appendChild(s);
    });
    fxEl.appendChild(wrap);
  } else if (overlay === "shake") {
    petEl.classList.add("fx-shake");
    setTimeout(() => petEl.classList.remove("fx-shake"), ms);
  } else {
    const wrap = document.createElement("div");
    wrap.className = `fx-${overlay} fx-layer`;
    const glyph = overlay === "hearts" ? "♥" : overlay === "sweat" ? "💧" : overlay === "spark" ? "✦" : "✦";
    const n = overlay === "burst" ? 8 : 6;
    for (let i = 0; i < n; i++) {
      const s = document.createElement("span");
      s.textContent = glyph;
      const ang = (Math.PI * 2 * i) / n;
      s.style.setProperty("--dx", `${Math.cos(ang) * 54}px`);
      s.style.setProperty("--dy", `${Math.sin(ang) * 54 - 10}px`);
      s.style.color = color;
      s.style.animationDelay = `${i * 0.04}s`;
      wrap.appendChild(s);
    }
    fxEl.appendChild(wrap);
  }
  if (fxTimer) clearTimeout(fxTimer);
  fxTimer = setTimeout(() => { fxEl.innerHTML = ""; delete fxEl.dataset.dir; }, ms + 80);
}

function setAction(a, { hold, motion } = {}) {
  if (action === a && !hold && !motion) return;
  action = a;
  const moodOf = (motion && motion.mood) || ACTION_MOOD[a] || "idle";
  const holdSec = hold ?? (motion && motion.holdSec) ?? undefined;
  setMood(moodOf, { seconds: holdSec });
  if (actionTimer) { clearTimeout(actionTimer); actionTimer = null; }
  if (holdSec) actionTimer = setTimeout(() => setAction("idle"), holdSec * 1000);
  frameIndex = 0;
  if (renderMode === "live2d") live2dOnAction(a, motion);
  else if (renderMode === "sprite") spriteSetRow((motion && motion.spriteRow != null) ? motion.spriteRow : (SPRITE_ACTION_ROW[a] ?? 0));
  refreshFrame();
  scheduleNext();
}

// ---- 精灵图引擎：Codex/petdex atlas（8 列 × 9 行，每行帧数与逐帧时长不同，行尾空格透明） ----
const ATLAS_ROWS = [
  { state: "idle", durations: [280, 110, 110, 140, 140, 320] },
  { state: "running-right", durations: [120, 120, 120, 120, 120, 120, 120, 220] },
  { state: "running-left", durations: [120, 120, 120, 120, 120, 120, 120, 220] },
  { state: "waving", durations: [140, 140, 140, 280] },
  { state: "jumping", durations: [140, 140, 140, 140, 280] },
  { state: "failed", durations: [140, 140, 140, 140, 140, 140, 140, 240] },
  { state: "waiting", durations: [150, 150, 150, 150, 150, 260] },
  { state: "running", durations: [120, 120, 120, 120, 120, 220] },
  { state: "review", durations: [150, 150, 150, 150, 150, 280] },
];
const SPRITE_ACTION_ROW = { idle: 0, walk: 1, jump: 4, sleep: 6, celebrate: 3, work: 7, think: 8 };
const IDLE_VARIANT_ROW = 6;
let spriteRow = 0;
let spriteFrame = 0;
let spriteBgSet = false; // 已设置过 background-image/size（避免每帧重设 url 引起重解码闪烁）

function spriteMeta() {
  const sk = currentSkin();
  return sk?.sprite?.path ? window.__spriteSkin?.[sk.id] : null;
}
/** 某行实际可播帧数：优先用探测到的非空帧数，否则用规格帧数 */
function spriteFrameCount(row) {
  const meta = spriteMeta();
  const probed = meta?.rowFrames?.[row];
  if (probed) return probed;
  return ATLAS_ROWS[row]?.durations.length ?? 1;
}
function spriteFrameDuration() {
  const d = ATLAS_ROWS[spriteRow]?.durations;
  if (!d) return 140;
  const last = spriteFrame >= spriteFrameCount(spriteRow) - 1;
  return last ? d[d.length - 1] : (d[spriteFrame] ?? d[0]);
}
function spriteSetRow(row) {
  spriteRow = row;
  spriteFrame = 0;
}
function spriteAdvance() {
  spriteFrame++;
  if (spriteFrame < spriteFrameCount(spriteRow)) return;
  spriteFrame = 0;
  if (action !== "idle") return;
  // 待机一轮结束后偶尔插播一次「等待」变体，避免机械重复
  if (spriteRow === 0 && Math.random() < 0.2) spriteRow = IDLE_VARIANT_ROW;
  else spriteRow = 0;
}

function scheduleNext() {
  clearTimeout(animTimer);
  animTimer = null;
  if (document.hidden || renderMode === "live2d" || motionReduced()) return;
  const delay = renderMode === "sprite" ? spriteFrameDuration() : 1000 / (currentSkin()?.fps || 2);
  animTimer = setTimeout(() => {
    if (renderMode === "sprite") spriteAdvance(); else frameIndex++;
    refreshFrame();
    scheduleNext();
  }, delay);
}

function refreshFrame() {
  if (document.hidden || renderMode === "live2d") return;
  const sk = currentSkin();
  if (renderMode === "sprite") {
    const meta = spriteMeta();
    const spr = sk.sprite;
    if (!spriteBgSet) {
      spriteEl.innerHTML = "";
      delete spriteEl.dataset.blob;
      spriteEl.className = "sprite-playing";
      // 等比缩放显示完整帧：容器内 max 200px，宽高比保持
      const scale = Math.min(200 / meta.cellW, 200 / meta.cellH, 1);
      const w = Math.round(meta.cellW * scale), h = Math.round(meta.cellH * scale);
      spriteEl.style.backgroundImage = `url("${fileUrl(spr.path)}")`;
      spriteEl.style.backgroundSize = `${w * spr.cols}px ${h * spr.rows}px`;
      spriteEl.style.width = w + "px";
      spriteEl.style.height = h + "px";
      spriteBgSet = true;
    }
    const sw = parseFloat(spriteEl.style.width), sh = parseFloat(spriteEl.style.height);
    spriteEl.style.backgroundPosition = `-${Math.round(spriteFrame * sw)}px -${Math.round(spriteRow * sh)}px`;
    return;
  }
  const frames = skinFramesFor(sk?.id, action);
  const frame = frames[frameIndex % frames.length] || "🙂";
  if (bot?.avatarPath) {
    // 有形象时：头像图常驻（只建一次，避免每帧重建 <img> 闪烁）
    let img = spriteEl.querySelector("img");
    if (!img) {
      spriteEl.innerHTML = "";
      img = document.createElement("img");
      img.alt = bot.name || "";
      spriteEl.appendChild(img);
    }
    const src = fileUrl(bot.avatarPath);
    if (img.getAttribute("src") !== src) img.src = src;
  } else if (validAvatar(bot?.avatar)) {
    const key = `${bot.avatar.shape}|${bot.avatar.color}`;
    if (spriteEl.dataset.blob !== key) {
      spriteEl.innerHTML = blobAvatarSvg(bot.avatar, bot.id);
      spriteEl.dataset.blob = key;
    }
    spriteEl.classList.toggle("busy", action === "work" || action === "think");
  } else {
    delete spriteEl.dataset.blob;
    spriteEl.classList.remove("busy");
    spriteEl.textContent = frame;
  }
}

// ---- Live2D 引擎：pixi-live2d-display（Cubism 4/5）——待机动作随机、眨眼呼吸物理、视线跟随、触摸反应、说话口型 ----
const L2D_W = 260, L2D_H = 340;
const l2d = { app: null, model: null, skinId: null, talkUntil: 0, sleeping: false, offCursor: null };

async function loadLive2D(sk) {
  const canvas = document.getElementById("pet-live2d");
  const { Live2DModel, MotionPriority } = PIXI.live2d;
  if (!l2d.app) {
    Live2DModel.registerTicker(PIXI.Ticker);
    l2d.app = new PIXI.Application({ view: canvas, width: L2D_W, height: L2D_H, backgroundAlpha: 0, antialias: true, resolution: window.devicePixelRatio || 1, autoDensity: true });
    l2d.priority = MotionPriority;
  }
  if (l2d.skinId === sk.id && l2d.model) return;
  if (l2d.model) { l2d.app.stage.removeChild(l2d.model); l2d.model.destroy(); l2d.model = null; }
  const model = await Live2DModel.from(sk.live2d.model, { autoInteract: false });
  const s = Math.min(L2D_W / model.width, L2D_H / model.height) * (sk.live2d.scale || 1);
  model.scale.set(s);
  model.anchor.set(0.5, 1);
  model.position.set(L2D_W / 2, L2D_H);
  l2d.app.stage.addChild(model);
  l2d.model = model;
  l2d.skinId = sk.id;
  model.internalModel.on("beforeModelUpdate", () => {
    const core = model.internalModel.coreModel;
    if (Date.now() < l2d.talkUntil) {
      core.setParameterValueById("ParamMouthOpenY", 0.25 + 0.75 * Math.abs(Math.sin(Date.now() / 90)));
    }
    if (l2d.sleeping) {
      core.setParameterValueById("ParamEyeLOpen", 0);
      core.setParameterValueById("ParamEyeROpen", 0);
    }
  });
  if (!l2d.offCursor) {
    l2d.offCursor = api.onPetCursor((p) => {
      if (!l2d.model || motionReduced()) return;
      const r = canvas.getBoundingClientRect();
      l2d.model.focus(p.x - r.left, p.y - r.top);
    });
  }
  applyMotionPreference();
}

function live2dMotion(group) {
  const m = l2d.model;
  if (!m) return;
  const defs = m.internalModel.motionManager.definitions?.[group];
  if (!defs?.length) return;
  m.motion(group, Math.floor(Math.random() * defs.length), l2d.priority.FORCE);
}
function live2dExpression() {
  const m = l2d.model;
  const exprs = m?.internalModel.motionManager.expressionManager?.definitions;
  if (exprs?.length) m.expression(Math.floor(Math.random() * exprs.length));
}
function live2dOnAction(a, motion) {
  const plan = motion || null;
  l2d.sleeping = plan ? !!plan.sleepEyes : a === "sleep";
  const group = plan?.live2dGroup;
  if (group === "TapBody") live2dMotion("TapBody");
  else if (group === "Idle") live2dMotion("Idle");
  else if (group === "none") { /* 只表情/闭眼 */ }
  else {
    // 无 plan 时的旧映射兜底
    if (a === "celebrate" || a === "jump" || a === "work") live2dMotion("TapBody");
    else if (a === "walk" || a === "idle") live2dMotion("Idle");
  }
  if (plan ? plan.expression : (a === "work" || a === "think" || a === "sleep" || a === "celebrate")) {
    live2dExpression();
  }
}
function live2dTalk(ms) {
  l2d.talkUntil = Math.max(l2d.talkUntil, Date.now() + ms);
}
/** 点击命中区域：头 → 换表情，身体 → 触摸动作 */
function live2dTap(clientX, clientY) {
  const m = l2d.model;
  if (!m) return false;
  const r = document.getElementById("pet-live2d").getBoundingClientRect();
  const hits = m.hitTest(clientX - r.left, clientY - r.top);
  if (hits.includes("Head")) { live2dExpression(); return true; }
  if (hits.includes("Body")) { live2dMotion("TapBody"); return true; }
  return false;
}

let applyToken = 0;
async function applyRenderMode() {
  const token = ++applyToken;
  const sk = currentSkin();
  const canvas = document.getElementById("pet-live2d");
  let mode = "emoji";
  if (sk?.live2d?.model && window.PIXI?.live2d) mode = "live2d";
  else if (sk?.sprite?.path && window.__spriteSkin?.[sk.id]) mode = "sprite";
  if (mode === "live2d") {
    try {
      await loadLive2D(sk);
    } catch (e) {
      console.error("[pet] Live2D 加载失败，降级 emoji", e);
      mode = "emoji";
    }
  }
  if (token !== applyToken) return;
  renderMode = mode;
  spriteBgSet = false;
  petEl.classList.toggle("live2d", mode === "live2d");
  canvas.classList.toggle("hidden", mode !== "live2d");
  spriteEl.classList.toggle("hidden", mode === "live2d");
  if (l2d.app) mode === "live2d" ? l2d.app.start() : l2d.app.stop();
  if (mode !== "sprite") {
    spriteEl.className = mode === "live2d" ? "hidden" : "";
    spriteEl.style.backgroundImage = "";
    spriteEl.style.width = "";
    spriteEl.style.height = "";
    spriteBgSet = false;
  } else {
    spriteSetRow(SPRITE_ACTION_ROW[action] ?? 0);
  }
  // 清空内容时必须清掉 blob 缓存键，否则二次 apply 会跳过重绘 → 透明空壳
  spriteEl.innerHTML = "";
  delete spriteEl.dataset.blob;
  frameIndex = 0;
  refreshFrame();
  scheduleNext();
}

function setMood(m, { seconds } = {}) {
  if (mood === m && !seconds) return;
  mood = m;
  petEl.dataset.mood = m;
  if (moodTimer) { clearTimeout(moodTimer); moodTimer = null; }
  if (seconds) moodTimer = setTimeout(() => setMood("idle"), seconds * 1000);
}

function setStatus(state) {
  // G14：映射主窗显示态词（waiting/running/error/idle）
  const map = { wait: "waiting", busy: "running", fail: "error", ok: "idle" };
  const st = map[state] || state || "idle";
  const wasWaiting = statusEl.classList.contains("status-waiting");
  statusEl.className = "";
  void statusEl.offsetWidth;
  statusEl.classList.add(`status-${st}`);
  statusEl.title = (typeof statusLabelOf === "function" ? statusLabelOf(st) : "") || st;
  statusEl.setAttribute("aria-label", statusEl.title);
  if (st === "running") setAction("work", { hold: 0 });
  else if (st === "waiting") setAction("think", { hold: 0 });
  else if (st === "error") { setMood("tired", { seconds: 6 }); setAction("think", { hold: 6 }); }
  else setAction("idle");
  if (st === "waiting" && !wasWaiting) showNeedsYou();
  else if (st !== "waiting" && bubble?.dataset.needs === "1") {
    delete bubble.dataset.needs;
    if (bubbleOpen) bubbleOpen.textContent = "查看完整会话";
    hideBubble();
  }
}
let petStatus = null;
let petOverlay = "";
function petShownState() {
  const signals = [petStatus?.state, petOverlay].filter(Boolean);
  if (typeof mergeDisplayStates === "function") return mergeDisplayStates(signals);
  return petOverlay || petStatus?.state || "idle";
}
function paintPetStatus() {
  setStatus(petShownState() || "idle");
}
function applyPetStatus(st) {
  if (!st || st.botId !== botId) return;
  if (st.overlay) petOverlay = st.state && st.state !== "idle" ? st.state : "";
  else petStatus = st;
  paintPetStatus();
}
if (typeof api.onStatus === "function") api.onStatus(applyPetStatus);
api.status?.list?.().then((rows) => {
  const mine = (rows || []).find((s) => s.botId === botId);
  if (mine) applyPetStatus(mine);
}).catch(() => { /* 没读到就保持窗上已有的态 */ });
if (statusEl) setStatus(statusEl.className.replace("status-", "") || "idle");

// ---- 富渲染气泡（T3.2 共用渲染器 + T3.5 工具卡） ----
function showNeedsYou() {
  const lab = typeof statusLabelOf === "function" ? statusLabelOf("waiting") : "等你";
  bubbleText.innerHTML = `<div class="bubble-title">${esc(lab)}</div><div class="pet-trust">有一件事等你决定。不点就停着，软件不会自己授权。</div>`;
  bubble.dataset.needs = "1";
  bubbleActions.classList.remove("hidden");
  bubbleOpen.textContent = "去主窗处理";
  bubbleOpen.style.display = "";
  bubbleClose.style.display = "";
  bubble.classList.remove("hidden");
}

function showBubble(text, { title, rich, sessionId, actions, model, xp } = {}) {
  const parts = [];
  const badge = [];
  if (title) badge.push(`<div class="bubble-title">${esc("【" + title + "】")}</div>`);
  if (model) badge.push(`<span class="model-badge">${esc(model)}</span>`);
  if (xp) badge.push(`<span class="xp-badge">+${xp} XP</span>`);
  if (badge.length) parts.push(`<div class="bubble-head">${badge.join("")}</div>`);
  if (rich) parts.push(renderBlocks(rich));
  else if (text) parts.push(renderBlocks([{ type: "text", text }]));
  bubbleText.innerHTML = parts.join("");
  delete bubble.dataset.needs;
  if (bubbleOpen) bubbleOpen.textContent = "查看完整会话";
  bubbleActions.classList.toggle("hidden", !sessionId);
  bubbleOpen.style.display = sessionId ? "" : "none";
  bubbleClose.style.display = sessionId ? "" : "none";
  if (sessionId) lastReplySession = sessionId;
  bubbleChips?.classList.toggle("hidden", !!text || !!rich || !!title);
  bubble.classList.remove("hidden");
  bubble.classList.remove("arrive");
  void bubble.offsetWidth;
  bubble.classList.add("arrive");
  syncPanelOpenClass();
}

function hideBubble() {
  bubble.classList.add("hidden");
  bubbleChips?.classList.add("hidden");
  if (typeof clearInlineError === "function") clearInlineError(bubble);
  syncPanelOpenClass();
}

function bounce() {
  petEl.classList.remove("bounce");
  void petEl.offsetWidth;
  petEl.classList.add("bounce");
}
function pop() {
  petEl.classList.remove("pop");
  void petEl.offsetWidth;
  petEl.classList.add("pop");
}

function petOwnSession(id) {
  return typeof id === "string" && !!id && !/^(plan|sched|group|b2b)-/.test(id);
}

async function latestOwnSession() {
  const listed = await api.sessions.list(bot.id).catch(() => null);
  const rows = Array.isArray(listed) ? listed : [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const id = typeof rows[i] === "string" ? rows[i] : rows[i]?.id;
    if (petOwnSession(id)) return id;
  }
  const one = await api.pets.getLastSession?.(bot.id).catch(() => null);
  return petOwnSession(one) ? one : null;
}

async function petThreadId() {
  if (!petOwnSession(petSessionId)) petSessionId = null;
  if (petSessionId) return petSessionId;
  const remembered = petOwnSession(lastReplySession) ? lastReplySession : null;
  const last = remembered || (await latestOwnSession());
  if (!petOwnSession(last)) return undefined;
  const s = await api.sessions.get(last).catch(() => null);
  if (s && (s.botId === bot.id || s.botId == null)) {
    petSessionId = last;
    return last;
  }
  return undefined;
}

async function send(text) {
  if (saying) return;
  saying = true;
  const wasBusy = petStatus?.state === "running";
  setStatus("running");
  if (typeof clearInlineError === "function") clearInlineError(bubble);
  const lab = wasBusy ? "主窗正在处理上一条，已排队等待" : ((typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中"));
  bubbleText.innerHTML = `<span class="typing-dots">${esc(lab)}</span>`;
  bubble.classList.remove("hidden");
  // 一句话改宠物：命中意图则本地执行，不走整轮闲聊
  try {
    const directed = await api.pet.direct(bot.id, text);
    if (directed?.handled) {
      bubbleText.innerHTML = renderBlocks([{ type: "text", text: directed.message || "好的。" }]);
      bubbleActions.classList.add("hidden");
      setStatus("idle");
      setMood("happy", { seconds: 4 });
      setAction("celebrate", { hold: 2 });
      pop();
      const intents = String(directed.intent || "");
      if (/setSkin|installPetdex|generatePersona|revertSkin/.test(intents)) {
        bot = (await api.bots.list()).find((b) => b.id === bot.id) || bot;
        SKINS = await api.skins.list();
        await updateSkin();
      }
      saying = false;
      return;
    }
  } catch (e) {
    /* 解析失败则走普通对话 */
  }
  let acc = "";
  const off = !wasBusy ? api.onChatStream((chunk) => {
    if (chunk.botId && chunk.botId !== bot.id) return;
    if (chunk.sessionId && petSessionId && chunk.sessionId !== petSessionId) return;
    if (chunk.type === "text" && chunk.text) {
      acc += chunk.text;
      live2dTalk(Math.min(4000, 400 + chunk.text.length * 60));
      bubbleText.innerHTML = renderBlocks([{ type: "text", text: acc }]);
      bubble.classList.add("arrive");
    }
  }) : () => {};
  try {
    const sid = await petThreadId();
    // 桌宠默认走 sendWhenIdle 排队发送：不静默打断主窗正在执行的任务
    const sender = api.chat.sendWhenIdle || api.chat.sendStream;
    const r = await sender(bot.id, text, sid);
    off();
    petSessionId = r.sessionId || petSessionId;
    const content = r.result?.text || acc || "（无回复）";
    const blocks = r.result?.content;
    if (blocks?.length) {
      bubbleText.innerHTML = renderBlocks(blocks);
    } else {
      bubbleText.innerHTML = renderBlocks([{ type: "text", text: content }]);
    }
    bubbleOpen.style.display = "none";
    lastReplySession = r.sessionId || null;
    if (lastReplySession) { bubbleActions.classList.remove("hidden"); bubbleOpen.style.display = ""; }
    setStatus("idle");
    setMood("happy", { seconds: 4 });
    setAction("celebrate", { hold: 3 });
    petEl.classList.add("pop");
    setTimeout(() => petEl.classList.remove("pop"), 350);
  } catch (e) {
    off();
    const msg = typeof errText === "function" ? errText(e) : String(e?.message || e);
    if (typeof showInlineError === "function") showInlineError(bubble, msg);
    else bubbleText.textContent = msg;
    setStatus("error");
  }
  saying = false;
}

// 宠物事件（任务完成/失败/回复/形象更新/主动搭话）
api.onPetEvent(async (ev) => {
  if (ev.botId && ev.botId !== botId) return;
  if (ev.type === "reply") {
    if (petOwnSession(ev.sessionId)) {
      petSessionId = ev.sessionId;
      lastReplySession = ev.sessionId;
    }
    if (saying) {
      const blocks = [{ type: "text", text: ev.text }];
      if (ev.rich) blocks.push(...ev.rich);
      const badge = [];
      if (ev.model) badge.push(`<span class="model-badge">${esc(ev.model)}</span>`);
      if (ev.xp) badge.push(`<span class="xp-badge">+${ev.xp} XP</span>`);
      bubbleText.innerHTML = (badge.length ? `<div class="bubble-head">${badge.join("")}</div>` : "") + renderBlocks(blocks);
      setStatus("idle");
      saying = false;
      maybeEvolve(ev.xp);
    } else {
      eventQueue.push(ev);
      poke();
    }
  } else if (ev.type === "task-done" || ev.type === "task-error") {
    eventQueue.push({ ...ev, rich: ev.rich, sessionId: ev.sessionId, model: ev.model, xp: ev.xp });
    poke();
  } else if (ev.type === "avatar-updated") {
    const list = await api.bots.list();
    const fresh = list.find((b) => b.id === botId);
    if (fresh) { bot = fresh; refreshAppearance(); }
    showBubble(`形象已更新：${ev.text || ""}`, { title: ev.title || "新形象" });
    pop();
  } else if (ev.type === "proactive" || ev.type === "companion" || ev.type === "companion-work" || ev.type === "companion-appear" || ev.type === "say") {
    showBubble(ev.text || "", { title: ev.title || bot?.name || "宠物", sessionId: ev.sessionId });
    setAction(ev.action || (ev.type === "companion-work" ? "work" : "celebrate"), { hold: ev.hold ?? 3 });
    bounce();
  } else if (ev.type === "action") {
    if (ev.action) setAction(ev.action, { hold: ev.hold ?? 3, motion: ev.motion });
    if (ev.action === "jump" || ev.action === "celebrate") { bounce(); pop(); }
  } else if (ev.type === "fx") {
    if (ev.fx) playFx(ev.fx);
    if (ev.action) setAction(ev.action, { hold: ev.hold ?? 2 });
    if (ev.text) showBubble(ev.text, { title: ev.title || "特效" });
    bounce();
    pop();
    setTimeout(hideBubble, Math.min(3500, (ev.fx?.durationMs || 1800) + 800));
  } else if (ev.type === "visit") {
    showBubble(ev.text || "", { title: ev.title || "串门" });
    setAction(ev.action || "celebrate", { hold: ev.hold ?? 4 });
    setMood(ev.role === "guest" ? "excited" : "happy", { seconds: 5 });
    bounce();
    pop();
  } else if (ev.type === "skin-updated") {
    SKINS = await api.skins.list();
    bot = (await api.bots.list()).find((b) => b.id === botId) || bot;
    await updateSkin();
    showBubble(ev.text || "形象已更新");
    setTimeout(hideBubble, 2500);
  }
});

function petEventTitle(ev) {
  if (ev?.title) return ev.title;
  if (ev?.type === "task-error") return (typeof statusLabelOf === "function" ? statusLabelOf("error") : "") || "失败";
  return "完成";
}

function poke() {
  if (queueTimer || saying) return;
  queueTimer = setInterval(() => {
    if (queueTimer && eventQueue.length === 0) {
      clearInterval(queueTimer);
      queueTimer = null;
      return;
    }
    const ev = eventQueue.shift();
    if (ev) {
      showBubble(ev.text || "", { title: petEventTitle(ev), rich: ev.rich, sessionId: ev.sessionId, model: ev.model, xp: ev.xp });
      setStatus(ev.type === "task-error" ? "error" : "idle");
      setAction(ev.type === "task-error" ? "think" : "celebrate", { hold: 3 });
      bounce();
      maybeEvolve(ev.xp);
    }
  }, 4000);
}

// 检查 XP 是否跨级 → 播进化特效（只在等级提升时）
let lastKnownLevel = null;
function paintLevelBadge(xp) {
  if (!petLvEl || xp == null) return;
  const lv = levelFromXp(xp);
  petLvEl.textContent = `Lv.${lv}`;
  petLvEl.classList.remove("hidden");
}
function maybeEvolve(xp) {
  if (xp == null) return;
  paintLevelBadge(xp);
  const lv = levelFromXp(xp);
  if (lastKnownLevel != null && lv > lastKnownLevel) {
    const stage = evoStage(lv);
    celebrateEvo(lv, stage.name);
  }
  lastKnownLevel = lv;
}

// ---- 外观：头像/皮肤联动（T3.6） ----
function refreshAppearance() {
  if (!bot) return;
  nameEl.textContent = bot.name;
  if (bubbleBotTag) bubbleBotTag.textContent = bot.name;
  return updateSkin();
}

let SKINS = [];
// 品牌/主题皮肤帧表（与 core/pet-skin.ts 单一数据源一致；core 是权威，这里保留帧兜底）
const SKINS_FRAMES = {
  idle: ["🙂", "😊", "🙂"],
  walk: ["🚶", "🏃"],
  jump: ["🤸", "🦘"],
  sleep: ["😴", "💤"],
  celebrate: ["🎉", "🥳", "🎉"],
  work: ["🤔", "🧠", "📝"],
  think: ["💭", "🤔", "💭"],
};
const BRAND_FRAMES = {
  deepseek: { idle: ["🐳", "🐋", "🐳"], walk: ["🐳", "🐋"], jump: ["🐳", "💦", "🐳"], sleep: ["😴", "💤"], celebrate: ["🎉", "🐳", "🎉"], work: ["🧠", "📊", "🧠"], think: ["💭", "🐳", "💭"] },
  claude: { idle: ["🟧", "🙂", "🟧"], walk: ["🟧", "🟨"], jump: ["🟧", "⭐"], sleep: ["😴", "🟧"], celebrate: ["🟧", "🎉", "🟧"], work: ["🟧", "🤖", "🟧"], think: ["💭", "🟧", "💭"] },
  doro: { idle: ["🍡", "🌸", "🍡"], walk: ["🍡", "🍡"], jump: ["🍡", "🌸"], sleep: ["😴", "💤"], celebrate: ["🎀", "🍡", "🎀"], work: ["💻", "🍡", "💻"], think: ["💭", "🍡", "💭"] },
  guga: { idle: ["👾", "🐸", "👾"], walk: ["👾", "👾"], jump: ["👾", "💚"], sleep: ["😴", "💤"], celebrate: ["🎉", "👾", "🎉"], work: ["🛠", "👾", "🛠"], think: ["💭", "👾", "💭"] },
  grok: { idle: ["🌌", "🤖", "🌌"], walk: ["🌌", "⭐"], jump: ["🤖", "✨"], sleep: ["😴", "💤"], celebrate: ["🎉", "✨", "🎉"], work: ["🧠", "🔮", "🧠"], think: ["💭", "🤖", "💭"] },
};
function skinFramesFor(id, action) {
  const brand = BRAND_FRAMES[id];
  if (brand && brand[action]) return brand[action];
  return SKINS_FRAMES[action] || SKINS_FRAMES.idle;
}
async function updateSkin() {
  // 主题色：品牌皮肤给头像描边/徽章上色
  const sk = currentSkin();
  petEl.style.setProperty("--pet-color", sk?.color || "#4F46E5");
  if (sk?.sprite?.path && !window.__spriteSkin?.[sk.id]) await probeSpriteSkin(sk.id, sk.sprite);
  await applyRenderMode();
}

// ---- 彩蛋交互（T3.7）：连击摸头 / 双击 ----
let patCombo = 0;
let patResetTimer = null;
function pat() {
  patCombo += 1;
  clearTimeout(patResetTimer);
  patResetTimer = setTimeout(() => { patCombo = 0; }, 4500);
  setAction(patCombo >= 3 ? "jump" : "celebrate", { hold: 2.5 });
  setMood(patCombo >= 2 ? "excited" : "happy", { seconds: 4 });
  if (renderMode === "live2d") live2dExpression();
  bounce();
  pop();
  if (patCombo === 1) {
    playFx({ overlay: "hearts", color: "#fb7185", durationMs: 1400 });
    showBubble("呼噜呼噜～摸头很舒服，再摸摸我嘛", {});
  } else if (patCombo === 2) {
    playFx({ overlay: "hearts", color: "#f472b6", label: "好开心!", durationMs: 1600 });
    showBubble("嘿嘿～元气满满，有什么任务随时交给我！", {});
  } else {
    playFx({ overlay: "burst", color: "#f59e0b", label: `连击 ×${patCombo}`, durationMs: 1800 });
    showBubble(`摸头连击 ×${patCombo}！今天也要一起高能输出 ✨`, {});
  }
  setTimeout(() => {
    if (!saying && bubbleInput && document.activeElement !== bubbleInput) hideBubble();
  }, 2600);
}

async function doubleClickAction() {
  setAction("jump", { hold: 2 });
  pop();
  const mem = await api.memory.retrieve(bot.id, "今天有什么开心或要紧的事");
  if (mem?.length) {
    showBubble(`我记得呢：${mem[0].content.slice(0, 60)}…`, { title: "记忆" });
  } else {
    showBubble("你在叫我吗？双击我可以换个形象哦 🎨", {});
    setTimeout(hideBubble, 3000);
  }
}

// ---- 右键菜单：对话/换形象/换皮肤/打开会话/隐藏/关闭 ----
function buildContextMenu() {
  const menu = document.createElement("div");
  menu.id = "pet-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "宠物");
  const live2dSkins = SKINS.filter((s) => s.live2d);
  const spriteSkins = SKINS.filter((s) => s.sprite);
  const shapeSkins = SKINS.filter((s) => s.shape);
  const activeId = activeSkinId();
  const skinGroup = (list) => list.map((s) => `<div class="menu-item" role="menuitem" data-act="skin" data-skin="${s.id}"><span class="skin-dot" style="background:${s.color || "#888"}"></span> ${s.name}${activeId === s.id ? " ✓" : ""}</div>`).join("");
  // 异步 prefs 稍后再填勾选；先占位
  menu.innerHTML = `
    <div class="menu-item" role="menuitem" data-act="chat">快聊一句</div>
    <div class="menu-item" role="menuitem" data-act="pat">摸摸头</div>
    <div class="menu-item" role="menuitem" data-act="focus">${focusTimer ? "结束番茄专注" : "专注陪伴 25m"}</div>
    <div class="menu-item" role="menuitem" data-act="stats">成长与外观</div>
    <div class="menu-item" role="menuitem" data-act="open">打开主窗会话</div>
    <details class="menu-more">
      <summary>更多设置与形象</summary>
      <div class="menu-item" role="menuitem" data-act="design">一句话设计</div>
      <div class="menu-item" role="menuitem" data-act="gallery">形象库（5000+）</div>
      ${live2dSkins.length ? `<div class="menu-sep">Live2D 形象</div>${skinGroup(live2dSkins)}` : ""}
      ${shapeSkins.length ? `<div class="menu-sep">几何形状</div>${skinGroup(shapeSkins)}` : ""}
      ${spriteSkins.length ? `<div class="menu-sep">已下载皮肤</div>${skinGroup(spriteSkins)}` : ""}
      <div class="menu-item" role="menuitem" data-act="visit">去拜访伙伴</div>
      <div class="menu-item" role="menuitem" data-act="visit-log">拜访记录</div>
      <div class="menu-item" role="menuitem" data-act="evolve-log">进化历史</div>
      <div class="menu-item danger" role="menuitem" data-act="hide">暂时藏起来</div>
    </details>`;
  document.body.appendChild(menu);
  if (typeof focusMenu === "function") focusMenu(menu);
  menu.querySelectorAll(".menu-item").forEach((item) => {
    item.onclick = async () => {
      const act = item.dataset.act;
      menu.remove();
      if (act === "design") {
        const line = await askInput(
          "一句话设计我",
          "换成咕嘎 / 安静一点 / 生成戴耳机的橘猫 / 半小时后提醒我喝水",
          "换成咕嘎，话少一点",
        );
        if (!line?.trim()) return;
        bubble.classList.remove("hidden");
        bubbleInput.value = "";
        await send(line.trim());
      } else if (act === "chat") {
        openQuickChat();
      } else if (act === "pat") {
        pat();
      } else if (act === "focus") {
        toggleFocusTimer(25);
      } else if (act === "open") {
        await openMainSession();
      } else if (act === "visit") {
        const prefs = await api.pet.prefs().catch(() => null);
        if (!prefs?.petVisit) {
          showBubble("多宠互访已关闭。到设置 → 桌面宠物智能里打开后再来。");
          setTimeout(hideBubble, 3500);
          return;
        }
        await openVisitPicker();
      } else if (act === "visit-log") {
        await openVisitHistory();
      } else if (act === "evolve-log") {
        await openEvolveHistory();
      } else if (act === "stats") {
        await showStatsHud();
      } else if (act === "gallery") {
        await openGallery();
      } else if (act === "skin") {
        await applySkin(item.dataset.skin);
        showBubble(`已换上「${SKINS.find((s) => s.id === item.dataset.skin)?.name || ""}」`);
        setTimeout(hideBubble, 2000);
      } else if (act === "hide") {
        // 只藏窗口，不关 petEnabled——托盘「全部显示」即可回来
        await api.pets.hide(bot.id);
      }
    };
  });
  menu.addEventListener("mouseleave", () => menu.remove());
  return menu;
}

function petEmpty(title, sub) {
  return `<div class="g-hint"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
}

async function openVisitPicker() {
  document.getElementById("pet-panel")?.remove();
  let peers = [];
  let failed = "";
  try {
    peers = await api.pets.peers(bot.id);
  } catch (e) {
    failed = e?.message || String(e);
  }
  const box = document.createElement("div");
  box.id = "pet-panel";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "去拜访");
  box.innerHTML = `
    <div class="g-head"><span>去拜访</span><span class="g-close">✕</span></div>
    <div class="g-list">${failed ? "" : peers.length
      ? peers.map((p) => `<div class="g-item" data-id="${esc(p.id)}"><span>${esc(p.name)}</span><span class="g-tag">拜访</span></div>`).join("")
      : petEmpty("还没有其他上台的桌宠", "先给另一个 bot 打开桌面宠物。")}</div>
    <div class="g-hint">点名字就会跑过去串门一会儿</div>`;
  document.body.appendChild(box);
  box.querySelector(".g-close").onclick = () => box.remove();
  if (failed && typeof showInlineError === "function") {
    showInlineError(box.querySelector(".g-list"), failed, { actionLabel: "再试", action: () => openVisitPicker() });
  }
  box.querySelectorAll(".g-item").forEach((el) => {
    el.onclick = async () => {
      box.remove();
      try {
        await api.pets.visit(bot.id, el.dataset.id);
      } catch (e) {
        const msg = "拜访没成：" + (e?.message || e);
        bubble.classList.remove("hidden");
        if (typeof showInlineError === "function") {
          const el = showInlineError(bubble, msg);
          if (el) bubbleInput.before(el);
        } else showBubble(msg);
      }
    };
  });
}

async function openVisitHistory() {
  document.getElementById("pet-panel")?.remove();
  let rows = [];
  let failed = "";
  try {
    rows = await api.pets.visitHistory(bot.id);
  } catch (e) {
    failed = e?.message || String(e);
  }
  const box = document.createElement("div");
  box.id = "pet-panel";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "拜访记录");
  box.innerHTML = `
    <div class="g-head"><span>拜访记录</span><span class="g-close">✕</span></div>
    <div class="g-list">${failed ? "" : rows.length
      ? rows.map((r) => {
          const mine = r.fromId === bot.id;
          const peer = mine ? r.toName : r.fromName;
          const line = mine ? r.lineFrom : r.lineTo;
          const when = new Date(r.at).toLocaleString();
          return `<div class="g-item g-hist">
            <span class="g-left"><span>${mine ? "去找" : "来访"} ${esc(peer)}</span>
            <span class="g-sub">${esc(line)} · ${esc(when)}</span></span>
            <span class="g-tag">${mine ? "出门" : "接待"}</span>
          </div>`;
        }).join("")
      : petEmpty("还没有拜访", "右键「去拜访伙伴」，或等空闲时自动串门。")}</div>`;
  document.body.appendChild(box);
  box.querySelector(".g-close").onclick = () => box.remove();
  if (failed && typeof showInlineError === "function") {
    showInlineError(box.querySelector(".g-list"), failed, { actionLabel: "再试", action: () => openVisitHistory() });
  }
}

async function openEvolveHistory() {
  document.getElementById("pet-panel")?.remove();
  let rows = [];
  let failed = "";
  try {
    rows = await api.pet.evolveHistory(bot.id);
  } catch (e) {
    failed = e?.message || String(e);
  }
  const statusLabel = { pending: "待确认", accepted: "已接受", rejected: "已拒绝" };
  const box = document.createElement("div");
  box.id = "pet-panel";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "进化历史");
  box.innerHTML = `
    <div class="g-head"><span>进化历史</span><span class="g-close">✕</span></div>
    <div class="g-list">${failed ? "" : rows.length
      ? rows.map((r) => `<div class="g-item g-hist" data-id="${esc(r.id)}" data-st="${esc(r.status)}">
          <span class="g-left"><span>${esc(r.title)}</span>
          <span class="g-sub">${esc(r.detail || "").slice(0, 72)}${(r.detail || "").length > 72 ? "…" : ""}</span></span>
          <span class="g-tag ${r.status === "accepted" ? "ok" : ""}">${statusLabel[r.status] || r.status}</span>
        </div>`).join("")
      : petEmpty("还没有进化记录", "多聊、纠正我、或升级后，我会来问你要不要变一点。")}</div>
    <div class="g-hint">待确认的点「好」或「不要」。不点就停着。</div>`;
  document.body.appendChild(box);
  box.querySelector(".g-close").onclick = () => box.remove();
  if (failed && typeof showInlineError === "function") {
    showInlineError(box.querySelector(".g-list"), failed, { actionLabel: "再试", action: () => openEvolveHistory() });
  }
  box.querySelectorAll(".g-hist[data-st=pending]").forEach((el) => {
    el.onclick = () => {
      if (el.querySelector(".evo-acts")) return;
      const acts = document.createElement("div");
      acts.className = "evo-acts";
      acts.innerHTML = `<span class="g-sub">选了才写进对话。</span><button type="button" data-evo="yes">好</button><button type="button" data-evo="no">不要</button>`;
      el.appendChild(acts);
      acts.querySelector("[data-evo=yes]").onclick = async (ev) => {
        ev.stopPropagation();
        box.remove();
        await send("好");
      };
      acts.querySelector("[data-evo=no]").onclick = async (ev) => {
        ev.stopPropagation();
        box.remove();
        await send("不要");
      };
    };
  });
}

function openQuickChat() {
  document.getElementById("pet-hud")?.remove();
  document.getElementById("pet-gallery")?.remove();
  document.getElementById("pet-panel")?.remove();
  bubble.classList.remove("hidden");
  delete bubble.dataset.needs;
  bubbleActions.classList.add("hidden");
  bubbleText.innerHTML = `<span style="color:var(--pet-muted)">你好，我在 👋 直接说任务，或拖文件给我分析。</span>`;
  bubbleChips?.classList.remove("hidden");
  bubble.classList.remove("arrive");
  void bubble.offsetWidth;
  bubble.classList.add("arrive");
  syncPanelOpenClass();
  setTimeout(() => bubbleInput.focus(), 40);
}

// 状态 HUD 卡：成长进度 + KPI + 实时缩放/透明度调节 + 快捷跳转
async function showStatsHud() {
  document.getElementById("pet-hud")?.remove();
  hideBubble();
  const [mem, tasks, pets] = await Promise.all([
    api.memory.list(bot.id).catch(() => []),
    api.tasks.list(bot.id).catch(() => []),
    api.pets.list().catch(() => []),
  ]);
  const card = document.createElement("div");
  card.id = "pet-hud";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "成长与外观");
  const petState = (pets || []).find((x) => x.botId === bot.id);
  const xp = (petState?.xp || 0);
  const level = levelFromXp(xp);
  const stage = evoStage(level);
  const next = evoStageNext(level);
  const barPct = next ? Math.min(100, Math.max(4, ((xp - stage.min) / (next.min - stage.min)) * 100)) : 100;
  const curScale = getPetScale();
  const curAlpha = getPetAlpha();
  card.innerHTML = `
    <div class="hud-head">
      <span class="hud-name">${esc(bot.name)}</span>
      <span class="hud-stage">${stage.name}</span>
    </div>
    <div class="hud-kpis">
      <div class="hud-kpi"><b>Lv.${level}</b><span>当前等级</span></div>
      <div class="hud-kpi"><b>${mem.length}</b><span>长期记忆</span></div>
      <div class="hud-kpi"><b>${tasks.filter((t) => t.enabled).length}</b><span>启用例行</span></div>
    </div>
    <div class="hud-bar"><div class="hud-bar-fill" style="width:${barPct}%"></div></div>
    <div class="hud-row"><span>成长经验</span><b>${xp}${next ? " / " + next.min : "（满级）"}</b></div>
    <div class="hud-row"><span>当前形象</span><b>${esc(SKINS.find((s) => s.id === bot.skinId)?.name || "默认 Live2D")}</b></div>
    <div class="hud-row"><span>运行状态</span><b data-hud="state">${esc(typeof statusLabelOf === "function" ? (statusLabelOf(petShownState()) || statusLabelOf("idle")) : "空闲")}</b></div>
    <div class="hud-ctrl">
      <span style="color:var(--pet-muted);font-size:12px">桌宠大小</span>
      <div class="hud-seg" data-seg="scale">
        <button type="button" data-val="0.8" class="${curScale === 0.8 ? "on" : ""}">小</button>
        <button type="button" data-val="1" class="${curScale === 1 ? "on" : ""}">中</button>
        <button type="button" data-val="1.2" class="${curScale === 1.2 ? "on" : ""}">大</button>
      </div>
    </div>
    <div class="hud-ctrl">
      <span style="color:var(--pet-muted);font-size:12px">透明度</span>
      <div class="hud-seg" data-seg="alpha">
        <button type="button" data-val="1" class="${curAlpha === 1 ? "on" : ""}">100%</button>
        <button type="button" data-val="0.85" class="${curAlpha === 0.85 ? "on" : ""}">85%</button>
        <button type="button" data-val="0.7" class="${curAlpha === 0.7 ? "on" : ""}">70%</button>
      </div>
    </div>
    <div class="hud-actions">
      <button class="hud-btn hud-gallery">换形象</button>
      <button class="hud-btn hud-evolve">进化记录</button>
      <button class="hud-btn hud-close">关闭</button>
    </div>
    <div class="hud-foot">提示：支持直接拖文件到桌宠身上分析 · Esc 关闭</div>`;
  document.body.appendChild(card);
  syncPanelOpenClass();
  const close = () => { card.remove(); syncPanelOpenClass(); };
  card.querySelectorAll('[data-seg="scale"] button').forEach((b) => (b.onclick = () => {
    setPetScale(Number(b.dataset.val));
    card.querySelectorAll('[data-seg="scale"] button').forEach((x) => x.classList.toggle("on", x === b));
  }));
  card.querySelectorAll('[data-seg="alpha"] button').forEach((b) => (b.onclick = () => {
    setPetAlpha(Number(b.dataset.val));
    card.querySelectorAll('[data-seg="alpha"] button').forEach((x) => x.classList.toggle("on", x === b));
  }));
  card.querySelector(".hud-gallery").onclick = () => { close(); openGallery(); };
  card.querySelector(".hud-evolve").onclick = () => { close(); openEvolveHistory(); };
  card.querySelector(".hud-close").onclick = close;
  return card;
}


/** 每行从第 0 列起连续的非空帧数（行尾透明格不播放，否则会闪空帧） */
function countRowFrames(img, rows, cols, cellW, cellH) {
  const c = document.createElement("canvas");
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const out = [];
  for (let r = 0; r < rows; r++) {
    let n = 0;
    for (; n < cols; n++) {
      const data = ctx.getImageData(n * cellW, r * cellH, cellW, cellH).data;
      let opaque = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 8 && ++opaque > 40) break;
      if (opaque <= 40) break;
    }
    out.push(n);
  }
  return out;
}

// 探测 spritesheet 每格尺寸 + 每行真实帧数；尺寸回写持久化
function probeSpriteSkin(id, spr) {
  return new Promise((resolve) => {
    if (!spr?.path) return resolve(false);
    const img = new Image();
    img.onload = () => {
      const cols = spr.cols || 8;
      const cellW = spr.cellW || Math.floor(img.width / cols);
      // 行数按 192×208 格子比例从图片推算（V1 9 行 / V2 带注视方向 11 行），不信任导入时写死的 9
      const rows = spr.cellH ? (spr.rows || 9) : Math.max(1, Math.round(img.height / (cellW * 208 / 192)));
      const cellH = spr.cellH || Math.floor(img.height / rows);
      if (cellW <= 0 || cellH <= 0) return resolve(false);
      spr.rows = rows;
      let rowFrames = null;
      try { rowFrames = countRowFrames(img, rows, cols, cellW, cellH); } catch (e) { console.warn("[pet] 帧探测失败，按规格帧数播放", e); }
      window.__spriteSkin = window.__spriteSkin || {};
      window.__spriteSkin[id] = { cellW, cellH, rowFrames };
      if (!spr.cellH) api.skins.setMeta(id, { cellW, cellH, rows }).catch(() => {});
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = fileUrl(spr.path);
  });
}

async function applySkin(id) {
  await api.bots.setSkin(bot.id, id);
  bot = { ...bot, skinId: id };
  await updateSkin();
}

/** 形象库：推荐（Doro/咕嘎/短视频/AI 娘化）+ 搜索 petdex 全库，点击下载并换上 */
async function openGallery() {
  document.getElementById("pet-gallery")?.remove();
  const box = document.createElement("div");
  box.id = "pet-gallery";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "形象库");
  box.innerHTML = `
    <div class="g-head"><span>形象库</span><span class="g-close">✕</span></div>
    <input placeholder="搜索 petdex 社区 5000+ 形象，如 doro / 咕嘎 / 初音" />
    <div class="g-list"><div class="g-hint">载入中</div></div>
    <div class="g-hint">来自 petdex.dev 社区作品，点选即下载并换上 · 输入关键词搜全库</div>`;
  document.body.appendChild(box);
  const list = box.querySelector(".g-list");
  const thumbStyle = (url) => url
    ? `style="background-image:url('${String(url).replace(/'/g, "%27")}')"`
    : "";
  const item = (slug, id, name, installed, thumb) =>
    `<div class="g-item" data-slug="${esc(slug)}" data-id="${esc(id)}" data-name="${esc(name)}">
      <span class="g-left"><i class="g-thumb" ${thumbStyle(thumb)}></i><span>${esc(name)}</span></span>
      <span class="g-tag ${installed ? "ok" : ""}">${installed ? (activeSkinId() === id ? "使用中" : "已安装") : "下载"}</span>
    </div>`;
  const renderRecommended = async () => {
    const rec = await api.skins.recommended();
    if (!rec.length) {
      list.innerHTML = '<div class="g-hint"><b>推荐列表是空的</b><span>试试搜索 doro 或咕嘎。</span></div>';
      return;
    }
    const groups = {};
    for (const r of rec) (groups[r.group] ||= []).push(r);
    list.innerHTML = Object.entries(groups)
      .map(([g, rs]) => `<div class="g-group">${esc(g)}</div>` + rs.map((r) => item(r.slug, r.id, r.name, r.installed, r.thumb)).join(""))
      .join("");
  };
  let searchTimer = null;
  const input = box.querySelector("input");
  input.addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    searchTimer = setTimeout(async () => {
      if (!q) return renderRecommended();
      list.innerHTML = '<div class="g-hint">载入中</div>';
      try {
        const rs = await api.skins.catalog(q);
        const ids = new Set(SKINS.map((s) => s.id));
        list.innerHTML = rs.length
          ? rs.map((r) => item(r.slug, r.id, r.displayName, ids.has(r.id), r.thumb)).join("")
          : `<div class="g-hint"><b>没找到「${esc(q)}」</b><span>换 doro、miku 或 clawd 试试。</span></div>`;
      } catch (err) {
        list.innerHTML = "";
        const msg = `${err?.message || err}。需要能访问 petdex.dev。`;
        if (typeof showInlineError === "function") showInlineError(list, msg);
        else list.innerHTML = `<div class="g-hint is-error" role="alert"><b>没搜到</b><span>${esc(msg)}</span></div>`;
      }
    }, 300);
  });
  // Enter 立即搜，不等 debounce
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(searchTimer);
      input.dispatchEvent(new Event("input"));
    }
  });
  list.addEventListener("click", async (e) => {
    const it = e.target.closest(".g-item");
    if (!it) return;
    const tag = it.querySelector(".g-tag");
    try {
      if (!SKINS.some((s) => s.id === it.dataset.id)) {
        tag.textContent = "下载中…";
        await api.skins.installPetdex(it.dataset.slug, it.dataset.name);
        SKINS = await api.skins.list();
      }
      await applySkin(it.dataset.id);
      list.querySelectorAll(".g-tag").forEach((t) => { if (t.textContent === "使用中") t.textContent = "已安装"; });
      tag.textContent = "使用中";
      tag.classList.add("ok");
    } catch (err) {
      tag.textContent = "失败";
      showBubble("下载失败：" + (err.message || err));
    }
  });
  box.querySelector(".g-close").onclick = () => box.remove();
  renderRecommended().catch((err) => (list.innerHTML = `<div class="g-hint is-error"><b>推荐没载入</b><span>${esc(err.message || err)}</span></div>`));
  setTimeout(() => input.focus(), 50);
}
function activeSkinId() { return bot?.skinId || DEFAULT_SKIN_ID; }

// 导入社区 spritesheet 皮肤（openpets/petdex 生态）
async function importCommunitySkin(url) {
  const id = "c-" + Date.now().toString(36);
  const name = await askInput("给这个形象起个名字", "如：Claude 橙块", "社区宠物");
  try {
    showBubble(`正在下载社区形象…${name ? "「" + name + "」" : ""}`, {});
    const r = await api.skins.download({ id, name: name || "社区宠物", url, rows: 9, cols: 8 });
    // 下载本地路径已注册，刷新皮肤列表并应用
    SKINS = await api.skins.list();
    await api.bots.setSkin(bot.id, id);
    bot = { ...bot, skinId: id };
    await updateSkin();
    showBubble(`已导入社区形象「${name || "社区宠物"}」！右键可继续切换 🎨`);
    pop();
  } catch (e) {
    showBubble("导入失败：" + (e.message || e), {});
  }
}


// G5.5：宠物成长等级与进化阶段（5 阶段，对齐 AgentPet 进化）
const EVO_STAGES = [
  { level: 1, name: "🥚 蛋生", min: 0 },
  { level: 2, name: "🌱 幼年", min: 200 },
  { level: 3, name: "✨ 成长", min: 500 },
  { level: 4, name: "🔥 成熟", min: 1000 },
  { level: 5, name: "👑 传说", min: 2000 },
];
function levelFromXp(xp) { return Math.floor(Math.sqrt((xp || 0) / 100)) + 1; }
function evoStage(level) {
  let stage = EVO_STAGES[0];
  for (const st of EVO_STAGES) if (level >= st.level) stage = st;
  return stage;
}
function evoStageNext(level) {
  return EVO_STAGES.find((st) => st.level > level) || null;
}

// 升级/进化特效：光环 + 弹跳 + 气泡提示
function celebrateEvo(level, stageName) {
  petEl.classList.remove("evo-ring");
  void petEl.offsetWidth;
  petEl.classList.add("evo-ring");
  setAction("celebrate", { hold: 4 });
  bounce();
  pop();
  showBubble(`✨ 升级进化！Lv.${level} ${stageName}`, { title: "成长升级" });
  setTimeout(hideBubble, 4000);
  // 洒落粒子
  for (let i = 0; i < 8; i++) {
    const p = document.createElement("span");
    p.className = "evo-particle";
    p.textContent = ["⭐", "✨", "🌟", "💫"][i % 4];
    p.style.left = (30 + Math.random() * 140) + "px";
    p.style.animationDuration = (0.8 + Math.random() * 0.6) + "s";
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 1600);
  }
}

async function openMainSession() {
  const remembered = petOwnSession(lastReplySession) ? lastReplySession : null;
  const sid = remembered || (await latestOwnSession());
  await api.window.openSession(sid);
  if (!sid) {
    showBubble("还没有可打开的会话，先聊一句吧～", {});
    setTimeout(hideBubble, 2500);
  }
}

async function init() {
  const [bots, pets, skins] = await Promise.all([api.bots.list(), api.pets.list(), api.skins.list()]);
  bot = bots.find((b) => b.id === botId);
  SKINS = skins;
  if (!bot) return;
  // 初始化外观缩放、透明度与等级徽章
  setPetScale(getPetScale());
  setPetAlpha(getPetAlpha());
  const petInit = pets.find((x) => x.botId === botId);
  if (petInit?.xp != null) {
    lastKnownLevel = levelFromXp(petInit.xp);
    paintLevelBadge(petInit.xp);
  }
  setupLayout();
  await refreshAppearance();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { refreshFrame(); scheduleNext(); }
  });

  // 悬浮快捷动作条按钮绑定
  document.querySelectorAll("#pet-dock .dock-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const act = btn.dataset.dock;
      if (act === "chat") {
        if (bubble.classList.contains("hidden")) openQuickChat();
        else hideBubble();
      } else if (act === "pat") pat();
      else if (act === "focus") toggleFocusTimer(25);
      else if (act === "stats") void showStatsHud();
      else if (act === "open") void openMainSession();
    });
  });
  petFocusBadge?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFocusTimer(25);
  });

  // 气泡快捷提示芯片
  bubbleChips?.querySelectorAll(".b-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (chip.dataset.action === "gallery") { hideBubble(); void openGallery(); return; }
      if (chip.dataset.action === "focus") { hideBubble(); toggleFocusTimer(25); return; }
      const p = chip.dataset.prompt;
      if (p) {
        bubbleInput.value = "";
        bubbleChips.classList.add("hidden");
        void send(p);
      }
    });
  });

  // 文件拖拽直接丢给桌宠分析
  let dragDepth = 0;
  petEl.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepth += 1;
    petEl.classList.add("drop-over");
  });
  petEl.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  petEl.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) petEl.classList.remove("drop-over");
  });
  petEl.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    petEl.classList.remove("drop-over");
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const paths = files
      .map((f) => {
        try {
          return api.files?.pathOf?.(f) || f.path || f.name;
        } catch {
          return f.path || f.name;
        }
      })
      .filter(Boolean);
    playFx({ overlay: "spark", color: "#34a862", label: "收到文件!", durationMs: 1400 });
    bounce();
    openQuickChat();
    bubbleChips?.classList.add("hidden");
    bubbleText.innerHTML = `<div class="bubble-title">已收到 ${paths.length} 个文件</div><div>${paths.map((p) => `<code>${esc(p.split("/").pop() || p)}</code>`).join(" ")}</div>`;
    bubbleInput.value = paths.length === 1 ? `请帮我分析这个文件：${paths[0]}` : `请帮我分析这 ${paths.length} 个文件：\n${paths.join("\n")}`;
    bubbleInput.focus();
  });

  // 单击 / 双击无冲突分流：单击开关快聊气泡，双击触发彩蛋弹跳与记忆回溯
  let clickTimer = null;
  petEl.addEventListener("click", (e) => {
    if (e.target.closest("#pet-dock, #pet-focus-badge")) return;
    if (saying) return;
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
      e.stopPropagation();
      e.preventDefault();
      void doubleClickAction();
      return;
    }
    const cx = e.clientX;
    const cy = e.clientY;
    clickTimer = setTimeout(() => {
      clickTimer = null;
      if (renderMode === "live2d" && live2dTap(cx, cy) && !bubble.classList.contains("hidden")) return;
      if (statusEl.classList.contains("status-waiting")) {
        if (bubble.classList.contains("hidden") || bubble.dataset.needs !== "1") showNeedsYou();
        else hideBubble();
        return;
      }
      if (bubble.classList.contains("hidden")) openQuickChat();
      else hideBubble();
    }, 220);
  });

  bubbleSend.onclick = async () => {
    const text = bubbleInput.value.trim();
    if (!text) {
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, "先写一句再发送");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      bubbleInput.focus();
      return;
    }
    bubbleInput.value = "";
    bubbleInput.style.height = "";
    bubbleChips?.classList.add("hidden");
    await send(text);
  };
  bubbleInput.addEventListener("input", () => {
    if (typeof clearInlineError === "function") clearInlineError(bubble);
    bubbleInput.style.height = "auto";
    bubbleInput.style.height = Math.min(bubbleInput.scrollHeight, 84) + "px";
  });
  bubbleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      bubbleSend.click();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const ask = document.querySelector(".ask-input-mask");
    if (ask) { ask.querySelector(".ask-input-cancel")?.click(); e.preventDefault(); return; }
    const menu = document.getElementById("pet-menu");
    if (menu) {
      if (typeof restoreMenuFocus === "function") restoreMenuFocus(menu);
      menu.remove();
      syncPanelOpenClass();
      e.preventDefault();
      return;
    }
    const hud = document.getElementById("pet-hud");
    if (hud) { hud.remove(); syncPanelOpenClass(); e.preventDefault(); return; }
    const gallery = document.getElementById("pet-gallery");
    if (gallery) { gallery.remove(); syncPanelOpenClass(); e.preventDefault(); return; }
    const panel = document.getElementById("pet-panel");
    if (panel) { panel.remove(); syncPanelOpenClass(); e.preventDefault(); return; }
    if (!bubble.classList.contains("hidden")) { hideBubble(); e.preventDefault(); }
  });
  bubbleOpen.onclick = () => openMainSession();
  bubbleClose.onclick = () => hideBubble();
  bubbleX?.addEventListener("click", () => hideBubble());

  // 右键快捷菜单
  petEl.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const old = document.getElementById("pet-menu");
    if (old) old.remove();
    const menu = buildContextMenu();
    syncPanelOpenClass();
    menu.style.left = Math.min(e.clientX, window.innerWidth - 172) + "px";
    menu.style.top = Math.min(e.clientY, window.innerHeight - 40) + "px";
    const mh = menu.offsetHeight;
    if (mh > 0) menu.style.top = Math.max(4, Math.min(parseFloat(menu.style.top), window.innerHeight - mh - 4)) + "px";
  });

  // 空闲时随机小动作 + 情绪。减少动态时不播。
  const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
  reduceMq.addEventListener?.("change", applyMotionPreference);
  applyMotionPreference();
  setInterval(() => {
    if (saying || document.hidden || motionReduced()) return;
    if (renderMode !== "live2d" && Math.random() < 0.3) {
      if (Math.random() < 0.5) bounce(); else pop();
    }
    const r = Math.random();
    if (r < 0.12) setMood("happy", { seconds: 5 });
    else if (r < 0.2) setMood("tired", { seconds: 6 });
    else if (r < 0.25) { setMood("sleepy", { seconds: 8 }); setAction("sleep", { hold: 8 }); }
    else if (mood !== "working") setMood("idle");
  }, 12000);
}

/**
 * 布局：宠物钉在窗口底部，气泡/HUD 放在宠物上方（--pet-h 跟随宠物实际高度）；
 * 窗口其余透明区域鼠标穿透，不挡桌面。
 */
function setupLayout() {
  const syncPetH = () => document.documentElement.style.setProperty("--pet-h", petEl.offsetHeight + "px");
  new ResizeObserver(syncPetH).observe(petEl);
  syncPetH();
  let ignoring = null;
  const setIgnore = (v) => {
    if (v === ignoring) return;
    ignoring = v;
    api.pets.setIgnoreMouse(v);
  };
  setIgnore(true);
  window.addEventListener("mousemove", (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const solid = el && el !== document.body && el !== document.documentElement;
    setIgnore(!solid);
  });
  window.addEventListener("mouseleave", () => setIgnore(true));
  setupDrag();
}

/** 拖动：按下宠物移动超过阈值即进入拖动（窗口由主进程跟随鼠标），松手落地；拖动后的 click 不触发气泡 */
function setupDrag() {
  let down = null;
  let dragging = false;
  let suppressClick = false;
  petEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    down = { x: e.screenX, y: e.screenY };
    dragging = false;
    petEl.setPointerCapture(e.pointerId);
  });
  petEl.addEventListener("pointermove", (e) => {
    if (!down || dragging) return;
    if (Math.hypot(e.screenX - down.x, e.screenY - down.y) < 4) return;
    dragging = true;
    api.pets.drag("start");
    petEl.classList.add("dragging");
    setAction("walk");
  });
  const end = () => {
    if (!down) return;
    down = null;
    if (!dragging) return;
    dragging = false;
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    api.pets.drag("end");
    petEl.classList.remove("dragging");
    setAction("jump", { hold: 1 });
  };
  petEl.addEventListener("pointerup", end);
  petEl.addEventListener("pointercancel", end);
  window.addEventListener("blur", end);
  window.addEventListener("click", (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
}

init();
