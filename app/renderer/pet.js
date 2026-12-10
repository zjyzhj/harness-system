// 宠物窗口逻辑 — 帧动画 / 情绪 / 富渲染气泡 / 彩蛋交互
const api = window.harness;
const botId = new URLSearchParams(location.search).get("botId");
const initAnchorParam = new URLSearchParams(location.search).get("anchor");
if (initAnchorParam === "top") document.body.dataset.anchor = "top";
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
const bubbleStatusDot = document.getElementById("bubble-status-dot");
const bubbleCtxPill = document.getElementById("bubble-ctx-pill");
const bubblePin = document.getElementById("bubble-pin");
const bubbleClear = document.getElementById("bubble-clear");
const bubbleSlash = document.getElementById("bubble-slash");
const bubbleAttachBar = document.getElementById("bubble-attach-bar");
const bubbleRegionBtn = document.getElementById("bubble-region");
const bubbleShotBtn = document.getElementById("bubble-shot");
const bubbleClipBtn = document.getElementById("bubble-clip");
const bubbleToolsToggle = document.getElementById("bubble-tools-toggle");
const bubbleToolsPop = document.getElementById("bubble-tools-pop");
const bubbleConsent = document.getElementById("bubble-consent");
const bubbleMic = document.getElementById("bubble-mic");
const petLiveLabel = document.getElementById("pet-live-label");
const petLvEl = document.getElementById("pet-lv");
const petXpFill = document.getElementById("pet-xp-fill");
const petFocusBadge = document.getElementById("pet-focus-badge");
const petAccessoryEl = document.getElementById("pet-accessory");
const fxBackCanvas = document.getElementById("pet-fx-back");
const fxFrontCanvas = document.getElementById("pet-fx-front");

let bubbleHideTimer = null;
let bubbleHovered = false;
let bubblePinned = false;
const activeConsents = new Map();

function cancelHideBubble() {
  if (bubbleHideTimer) {
    clearTimeout(bubbleHideTimer);
    bubbleHideTimer = null;
  }
}

function scheduleHideBubble(ms = 2800) {
  cancelHideBubble();
  if (bubblePinned) return;
  bubbleHideTimer = setTimeout(() => {
    bubbleHideTimer = null;
    if (saying || bubblePinned || activeConsents.size > 0 || bubbleHovered) return;
    if (bubbleInput && (document.activeElement === bubbleInput || bubbleInput.value.trim().length > 0)) return;
    hideBubble();
  }, ms);
}

function setBubblePinned(next) {
  bubblePinned = !!next;
  bubble?.classList.toggle("pinned", bubblePinned);
  bubblePin?.classList.toggle("on", bubblePinned);
  if (bubblePinned) cancelHideBubble();
}

bubble?.addEventListener("mouseenter", () => { bubbleHovered = true; cancelHideBubble(); });
bubble?.addEventListener("mouseleave", () => { bubbleHovered = false; });

function syncPanelOpenClass() {
  const open =
    !bubble.classList.contains("hidden") ||
    !!document.getElementById("pet-hud") ||
    !!document.getElementById("pet-gallery") ||
    !!document.getElementById("pet-panel") ||
    !!document.getElementById("pet-menu");
  document.body.classList.toggle("panel-open", open);
}

// ---- 零外部素材 WebAudio 微音景合成器 + 实时语音振幅分析器（驱动真口型） ----
const petAudio = { ctx: null, analyser: null, data: null, activeAudio: null };
function isSoundEnabled() {
  return localStorage.getItem("harness.petSound") !== "0";
}
function setSoundEnabled(on) {
  try { localStorage.setItem("harness.petSound", on ? "1" : "0"); } catch {}
  document.querySelector('[data-dock="sound"]')?.classList.toggle("on", !!on);
}
function ensureAudioCtx() {
  if (!petAudio.ctx && typeof AudioContext !== "undefined") {
    petAudio.ctx = new AudioContext();
    petAudio.analyser = petAudio.ctx.createAnalyser();
    petAudio.analyser.fftSize = 256;
    petAudio.analyser.smoothingTimeConstant = 0.65;
    petAudio.data = new Uint8Array(petAudio.analyser.frequencyBinCount);
    petAudio.analyser.connect(petAudio.ctx.destination);
  }
  if (petAudio.ctx?.state === "suspended") petAudio.ctx.resume().catch(() => {});
  return petAudio.ctx;
}
function playPetTone(kind = "pop") {
  if (!isSoundEnabled() || motionReduced()) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const note = (freq, start, dur, gainVal = 0.04, type = "sine", endFreq = null) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + start);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + start + dur);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    };
    if (kind === "pop") note(520, 0, 0.08, 0.035, "sine", 760);
    else if (kind === "purr") {
      note(330, 0, 0.14, 0.032, "triangle", 420);
      note(495, 0.07, 0.16, 0.028, "sine", 587);
    } else if (kind === "levelup") {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(f, i * 0.07, 0.22, 0.045, "triangle"));
    } else if (kind === "focus") {
      note(587.33, 0, 0.18, 0.038, "sine");
      note(880, 0.09, 0.28, 0.038, "sine");
    } else if (kind === "handoff") {
      note(440, 0, 0.1, 0.035, "sine", 660);
      note(660, 0.08, 0.14, 0.035, "sine", 880);
    }
  } catch { /* 音频受限时静默降级 */ }
}
function stopActiveSpeech() {
  if (petAudio.activeAudio) {
    try { petAudio.activeAudio.pause(); petAudio.activeAudio.currentTime = 0; } catch {}
    petAudio.activeAudio = null;
  }
  if (petAudio.activeSpeakBtn) {
    petAudio.activeSpeakBtn.classList.remove("active");
    petAudio.activeSpeakBtn.textContent = "🔊 朗读";
    petAudio.activeSpeakBtn = null;
  }
}
function playCharacterVoice(srcUrl, opts = {}) {
  if ((!opts.force && (!isSoundEnabled() || motionReduced())) || !srcUrl) return null;
  try {
    const ctx = ensureAudioCtx();
    stopActiveSpeech();
    const audio = new Audio(srcUrl);
    petAudio.activeAudio = audio;
    if (ctx && petAudio.analyser) {
      const src = ctx.createMediaElementSource(audio);
      src.connect(petAudio.analyser);
    }
    audio.onended = () => {
      if (petAudio.activeAudio === audio) petAudio.activeAudio = null;
      opts.onEnd?.();
    };
    audio.onerror = () => {
      if (petAudio.activeAudio === audio) petAudio.activeAudio = null;
      opts.onEnd?.();
    };
    audio.play().catch(() => {
      if (petAudio.activeAudio === audio) petAudio.activeAudio = null;
      opts.onEnd?.();
    });
    return audio;
  } catch { return null; }
}
function stripMarkdownForSpeech(raw) {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, " 代码块 ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}
async function speakBubbleText(rawText, btnEl = null) {
  const clean = stripMarkdownForSpeech(rawText);
  if (!clean) return;
  if (btnEl && petAudio.activeSpeakBtn === btnEl && petAudio.activeAudio) {
    stopActiveSpeech();
    return;
  }
  stopActiveSpeech();
  if (btnEl) {
    petAudio.activeSpeakBtn = btnEl;
    btnEl.classList.add("active");
    btnEl.textContent = "⏳ 合成中";
  }
  try {
    const res = await api.voice?.synthesize?.(clean);
    if (res?.ok && res.dataUrl) {
      if (btnEl) btnEl.textContent = "⏹ 停止";
      playCharacterVoice(res.dataUrl, {
        force: true,
        onEnd: () => {
          if (btnEl) {
            btnEl.classList.remove("active");
            btnEl.textContent = "🔊 朗读";
          }
          if (petAudio.activeSpeakBtn === btnEl) petAudio.activeSpeakBtn = null;
        },
      });
      return;
    }
  } catch { /* 降级浏览器 speechSynthesis */ }
  try {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = "zh-CN";
      live2dTalk(Math.min(12000, 1200 + clean.length * 160));
      if (btnEl) btnEl.textContent = "⏹ 朗读中";
      u.onend = u.onerror = () => {
        l2d.talkUntil = 0;
        if (btnEl) { btnEl.classList.remove("active"); btnEl.textContent = "🔊 朗读"; }
        if (petAudio.activeSpeakBtn === btnEl) petAudio.activeSpeakBtn = null;
      };
      window.speechSynthesis.speak(u);
      return;
    }
  } catch { /* ignore */ }
  if (btnEl) { btnEl.classList.remove("active"); btnEl.textContent = "🔊 朗读"; }
  if (petAudio.activeSpeakBtn === btnEl) petAudio.activeSpeakBtn = null;
}
function sampleAudioMouthOpen() {
  if (!petAudio.activeAudio || petAudio.activeAudio.paused || !petAudio.analyser || !petAudio.data) return null;
  petAudio.analyser.getByteTimeDomainData(petAudio.data);
  let sumSq = 0;
  for (let i = 0; i < petAudio.data.length; i++) {
    const v = (petAudio.data[i] - 128) / 128;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / petAudio.data.length);
  return Math.min(1, Math.max(0, rms * 4.2));
}

// ---- 桌宠外观偏好：缩放 & 透明度 & 头顶挂件 & Live2D 半身/全身构图 & 自动朗读 ----
function getPetScale() {
  const v = Number(localStorage.getItem(`harness.petScale.${botId}`));
  return v === 0.8 || v === 1 || v === 1.2 ? v : 1;
}
function setPetScale(v) {
  const n = v === 0.8 || v === 1.2 ? v : 1;
  try { localStorage.setItem(`harness.petScale.${botId}`, String(n)); } catch {}
  document.documentElement.style.setProperty("--pet-scale", String(n));
  if (botId) api.pets?.setScale?.(botId, n)?.catch?.(() => {});
  setTimeout(() => {
    const visualH = Math.round(petEl?.getBoundingClientRect?.().height || 0);
    if (visualH > 40) api.pets?.reportHeight?.(visualH);
  }, 40);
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
function isAccessoryEnabled() {
  return localStorage.getItem(`harness.petAcc.${botId}`) !== "0";
}
function setAccessoryEnabled(on) {
  try { localStorage.setItem(`harness.petAcc.${botId}`, on ? "1" : "0"); } catch {}
  refreshAccessoryBadge();
}
function getPetFraming() {
  return localStorage.getItem(`harness.petFraming.${botId}`) === "portrait" ? "portrait" : "full";
}
function setPetFraming(mode) {
  const m = mode === "portrait" ? "portrait" : "full";
  try { localStorage.setItem(`harness.petFraming.${botId}`, m); } catch {}
  if (petEl) petEl.dataset.framing = m;
  document.querySelector('[data-dock="framing"]')?.classList.toggle("on", m === "portrait");
  applyLive2DFraming();
}
function isAutoSpeakEnabled() {
  return localStorage.getItem(`harness.petAutoSpeak.${botId}`) === "1";
}
function setAutoSpeakEnabled(on) {
  try { localStorage.setItem(`harness.petAutoSpeak.${botId}`, on ? "1" : "0"); } catch {}
}
function isVoiceAutoSendEnabled() {
  return localStorage.getItem(`harness.petVoiceAutoSend.${botId}`) === "1";
}
function setVoiceAutoSendEnabled(on) {
  try { localStorage.setItem(`harness.petVoiceAutoSend.${botId}`, on ? "1" : "0"); } catch {}
}

let petRoaming = false;
let petFullscreenDodge = true;
let walkDustTimer = null;

function setPetMoving(on, dir) {
  if (dir === "left" || dir === "right") petEl.dataset.dir = dir;
  petEl.classList.toggle("walking-move", !!on);
  if (walkDustTimer) { clearInterval(walkDustTimer); walkDustTimer = null; }
  if (on && !motionReduced()) {
    walkDustTimer = setInterval(() => {
      if (!petEl.classList.contains("walking-move")) {
        clearInterval(walkDustTimer);
        walkDustTimer = null;
        return;
      }
      canvasFx.emit({ overlay: "spark", color: "#93c5fd", durationMs: 420 });
    }, 340);
  }
}

function setPetRoamingUi(on) {
  petRoaming = !!on;
  document.querySelector('[data-dock="roam"]')?.classList.toggle("on", petRoaming);
}

async function togglePetRoam() {
  if (!api.pets?.roam || !bot) return;
  const next = petRoaming ? "off" : "on";
  const r = await api.pets.roam(bot.id, next).catch(() => null);
  if (r?.ok) {
    setPetRoamingUi(!!r.roaming);
    playPetTone("pop");
    showBubble(r.message || (r.roaming ? "开启自由漫游啦～" : "已停下漫游～"), { title: "桌面漫游" });
    scheduleHideBubble(2200);
  }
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
    playPetTone("levelup");
    playFx({ overlay: "burst", color: "#f5a623", label: "专注完成!", durationMs: 2200 });
    bounce();
    showBubble("25 分钟专注完成啦！起来喝口水、活动下肩颈吧～", { title: "专注完成" });
  } else {
    setAction("idle");
  }
  refreshAccessoryBadge();
  syncLiveBadge();
}
function toggleFocusTimer(minutes = 25) {
  if (focusTimer) {
    stopFocusTimer(false);
    showBubble("已结束本次专注，随时可以再来一轮～", { title: "专注陪伴" });
    scheduleHideBubble(2200);
    return;
  }
  focusEndsAt = Date.now() + minutes * 60_000;
  document.querySelector('[data-dock="focus"]')?.classList.add("on");
  setAction("work", { hold: 0 });
  setMood("working");
  refreshAccessoryBadge();
  const tick = () => {
    const left = focusEndsAt - Date.now();
    if (left <= 0) return stopFocusTimer(true);
    if (petFocusBadge) {
      petFocusBadge.textContent = `🍅 ${fmtCountdown(left)}`;
      petFocusBadge.classList.remove("hidden");
    }
    syncLiveBadge();
  };
  tick();
  focusTimer = setInterval(tick, 1000);
  playPetTone("focus");
  playFx({ overlay: "aura", color: "#34a862", label: `专注 ${minutes}m`, durationMs: 1800 });
  showBubble(`开始 ${minutes} 分钟番茄专注！已戴上专注耳机陪你，到点叫你休息。`, { title: "专注陪伴" });
  scheduleHideBubble(2800);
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

// ---- 双层 60fps Canvas 粒子与流体辉光引擎（无特效时自动休眠 0% CPU） ----
const canvasFx = (() => {
  const particles = [];
  const effects = [];
  let rafId = 0;
  let lastTs = 0;

  function ensureLoop() {
    if (rafId || motionReduced()) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(step);
  }

  function clearAll() {
    particles.length = 0;
    effects.length = 0;
    for (const c of [fxBackCanvas, fxFrontCanvas]) {
      c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    }
  }

  function step(now) {
    rafId = 0;
    const dt = Math.min(0.05, Math.max(0.008, (now - lastTs) / 1000));
    lastTs = now;
    const backCtx = fxBackCanvas?.getContext("2d");
    const frontCtx = fxFrontCanvas?.getContext("2d");
    if (backCtx) backCtx.clearRect(0, 0, fxBackCanvas.width, fxBackCanvas.height);
    if (frontCtx) frontCtx.clearRect(0, 0, fxFrontCanvas.width, fxFrontCanvas.height);

    const cx = 160, cy = 170;

    // 持续性场效（光环 / 冲击波环 / 能量激光束 / 眩晕星轨）
    for (let i = effects.length - 1; i >= 0; i--) {
      const ef = effects[i];
      ef.age += dt * 1000;
      const u = Math.min(1, ef.age / ef.durationMs);
      if (u >= 1) { effects.splice(i, 1); continue; }
      if (ef.kind === "aura" && backCtx) {
        const alpha = Math.sin(u * Math.PI) * 0.65;
        const r = 64 + Math.sin(ef.age / 180) * 8;
        const grad = backCtx.createRadialGradient(cx, cy, 12, cx, cy, r + 32);
        grad.addColorStop(0, ef.color + "aa");
        grad.addColorStop(0.55, ef.color + "44");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        backCtx.save();
        backCtx.globalAlpha = alpha;
        backCtx.fillStyle = grad;
        backCtx.beginPath();
        backCtx.arc(cx, cy, r + 32, 0, Math.PI * 2);
        backCtx.fill();
        backCtx.strokeStyle = ef.color;
        backCtx.lineWidth = 1.8;
        backCtx.setLineDash([8, 6]);
        backCtx.beginPath();
        backCtx.arc(cx, cy, r, ef.age / 500, ef.age / 500 + Math.PI * 1.7);
        backCtx.stroke();
        backCtx.restore();
      } else if (ef.kind === "rings" && frontCtx) {
        frontCtx.save();
        for (let k = 0; k < 3; k++) {
          const ku = (u * 1.3 - k * 0.16);
          if (ku <= 0 || ku >= 1) continue;
          frontCtx.globalAlpha = (1 - ku) * 0.85;
          frontCtx.strokeStyle = ef.color;
          frontCtx.lineWidth = 3 * (1 - ku * 0.6);
          frontCtx.shadowColor = ef.color;
          frontCtx.shadowBlur = 12;
          frontCtx.beginPath();
          frontCtx.arc(cx, cy, 18 + ku * 105, 0, Math.PI * 2);
          frontCtx.stroke();
        }
        frontCtx.restore();
      } else if (ef.kind === "beam" && frontCtx) {
        const sign = ef.dir === "left" ? -1 : 1;
        const reach = Math.min(1, u * 3.2) * 145;
        const fade = u > 0.72 ? (1 - u) / 0.28 : 1;
        const sx = cx + sign * 22, sy = cy - 12;
        frontCtx.save();
        frontCtx.globalAlpha = fade;
        frontCtx.shadowColor = ef.color;
        frontCtx.shadowBlur = 20;
        frontCtx.lineCap = "round";
        frontCtx.strokeStyle = ef.color;
        frontCtx.lineWidth = 18 * fade;
        frontCtx.beginPath();
        frontCtx.moveTo(sx, sy);
        frontCtx.lineTo(sx + sign * reach, sy);
        frontCtx.stroke();
        frontCtx.strokeStyle = "#ffffff";
        frontCtx.lineWidth = 7 * fade;
        frontCtx.beginPath();
        frontCtx.moveTo(sx, sy);
        frontCtx.lineTo(sx + sign * reach, sy);
        frontCtx.stroke();
        frontCtx.fillStyle = "#ffffff";
        frontCtx.beginPath();
        frontCtx.arc(sx, sy, 10 * fade, 0, Math.PI * 2);
        frontCtx.fill();
        frontCtx.restore();
      } else if (ef.kind === "dizzy" && frontCtx) {
        frontCtx.save();
        frontCtx.globalAlpha = 1 - u * 0.5;
        for (let k = 0; k < 4; k++) {
          const ang = ef.age / 210 + (k * Math.PI) / 2;
          const px = cx + Math.cos(ang) * 44;
          const py = cy - 66 + Math.sin(ang) * 12;
          frontCtx.fillStyle = "#fde047";
          frontCtx.shadowColor = "#f59e0b";
          frontCtx.shadowBlur = 8;
          drawStar(frontCtx, px, py, 5, 6.5, 3);
        }
        frontCtx.restore();
      }
    }

    // 物理粒子步进
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) { particles.splice(i, 1); continue; }
      const u = p.age / p.life;
      p.vx *= Math.pow(p.drag, dt * 60);
      p.vy = p.vy * Math.pow(p.drag, dt * 60) + p.gravity * dt;
      p.x += p.vx * dt + Math.sin(p.age * 5 + p.phase) * (p.sway || 0) * dt;
      p.y += p.vy * dt;
      const ctx = p.layer === "back" ? backCtx : frontCtx;
      if (!ctx) continue;
      ctx.save();
      ctx.globalAlpha = (1 - u * u) * (p.alpha ?? 1);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = p.glow ?? 10;
      const s = p.size * (p.grow ? 0.7 + u * 0.7 : 1 - u * 0.35);
      if (p.shape === "heart") {
        drawHeart(ctx, p.x, p.y, s);
      } else if (p.shape === "star") {
        drawStar(ctx, p.x, p.y, 4, s, s * 0.42);
      } else if (p.shape === "text") {
        ctx.font = `800 ${Math.round(s)}px -apple-system, sans-serif`;
        ctx.fillText(p.glyph || "Z", p.x, p.y);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, s * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (particles.length > 0 || effects.length > 0) {
      rafId = requestAnimationFrame(step);
    }
  }

  function drawHeart(ctx, x, y, size) {
    const s = size * 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.6);
    ctx.bezierCurveTo(x - s * 1.4, y - s * 0.3, x - s * 0.7, y - s * 1.3, x, y - s * 0.45);
    ctx.bezierCurveTo(x + s * 0.7, y - s * 1.3, x + s * 1.4, y - s * 0.3, x, y + s * 0.6);
    ctx.fill();
  }

  function drawStar(ctx, x, y, spikes, outerR, innerR) {
    let rot = (Math.PI / 2) * 3;
    const stepAng = Math.PI / spikes;
    ctx.beginPath();
    ctx.moveTo(x, y - outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(x + Math.cos(rot) * outerR, y + Math.sin(rot) * outerR);
      rot += stepAng;
      ctx.lineTo(x + Math.cos(rot) * innerR, y + Math.sin(rot) * innerR);
      rot += stepAng;
    }
    ctx.closePath();
    ctx.fill();
  }

  function emit(spec = {}) {
    if (motionReduced()) return;
    const overlay = spec.overlay || "burst";
    const color = /^#[0-9a-fA-F]{6}$/.test(spec.color || "") ? spec.color : "#60a5fa";
    const ms = Math.min(6000, Math.max(500, Number(spec.durationMs) || 1800));
    const cx = 160, cy = 168;

    if (overlay === "aura") {
      effects.push({ kind: "aura", color, age: 0, durationMs: ms });
      for (let i = 0; i < 14; i++) {
        const ang = Math.random() * Math.PI * 2;
        const r = 34 + Math.random() * 28;
        particles.push({
          layer: "back", shape: "dot", color,
          x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r * 0.7,
          vx: (Math.random() - 0.5) * 16, vy: -28 - Math.random() * 34,
          gravity: -10, drag: 0.98, size: 5 + Math.random() * 4,
          age: 0, life: 0.9 + Math.random() * 0.8, phase: i, sway: 18,
        });
      }
    } else if (overlay === "beam") {
      const dir = spec.dir === "left" ? "left" : "right";
      const sign = dir === "left" ? -1 : 1;
      effects.push({ kind: "beam", color, dir, age: 0, durationMs: ms });
      effects.push({ kind: "aura", color, age: 0, durationMs: Math.min(ms, 1400) });
      for (let i = 0; i < 18; i++) {
        particles.push({
          layer: "front", shape: "star", color: i % 3 === 0 ? "#ffffff" : color,
          x: cx + sign * 20, y: cy - 12 + (Math.random() - 0.5) * 20,
          vx: sign * (110 + Math.random() * 160), vy: (Math.random() - 0.5) * 90,
          gravity: 20, drag: 0.94, size: 6 + Math.random() * 5,
          age: 0, life: 0.5 + Math.random() * 0.5, phase: i,
        });
      }
    } else if (overlay === "rings") {
      effects.push({ kind: "rings", color, age: 0, durationMs: ms });
    } else if (overlay === "dizzy") {
      effects.push({ kind: "dizzy", color: "#fde047", age: 0, durationMs: ms });
    } else if (overlay === "hearts") {
      for (let i = 0; i < 10; i++) {
        particles.push({
          layer: "front", shape: "heart", color: i % 2 ? "#fb7185" : color,
          x: cx + (Math.random() - 0.5) * 64, y: cy - 24 + (Math.random() - 0.5) * 24,
          vx: (Math.random() - 0.5) * 26, vy: -52 - Math.random() * 40,
          gravity: -14, drag: 0.98, size: 11 + Math.random() * 6,
          age: 0, life: 0.95 + Math.random() * 0.55, phase: i, sway: 24, grow: true,
        });
      }
    } else if (overlay === "zzz") {
      ["z", "Z", "zZ"].forEach((g, i) => {
        particles.push({
          layer: "front", shape: "text", glyph: g, color: "#cbd5e1",
          x: cx + 22 + i * 10, y: cy - 44 - i * 8,
          vx: 10 + i * 3, vy: -24, gravity: -4, drag: 0.99,
          size: 13 + i * 3, age: -i * 0.28, life: 1.6, phase: i, sway: 12, grow: true,
        });
      });
    } else if (overlay === "sweat") {
      for (let i = 0; i < 6; i++) {
        particles.push({
          layer: "front", shape: "dot", color: "#67e8f9",
          x: cx + 28 + (Math.random() - 0.5) * 24, y: cy - 52 + Math.random() * 14,
          vx: (Math.random() - 0.5) * 14, vy: 28 + Math.random() * 30,
          gravity: 120, drag: 0.98, size: 7 + Math.random() * 3,
          age: 0, life: 0.75 + Math.random() * 0.35, phase: i,
        });
      }
    } else {
      // burst / spark / handoff
      const n = overlay === "burst" ? 22 : 14;
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.3;
        const spd = 75 + Math.random() * 115;
        particles.push({
          layer: i % 4 === 0 ? "back" : "front",
          shape: overlay === "spark" || i % 2 === 0 ? "star" : "dot",
          color: i % 5 === 0 ? "#ffffff" : color,
          x: cx, y: cy - 10,
          vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 26,
          gravity: 135, drag: 0.94, size: 6 + Math.random() * 6,
          age: 0, life: 0.65 + Math.random() * 0.55, phase: i,
        });
      }
    }
    ensureLoop();
  }

  return { emit, clearAll };
})();

/** 叠加特效：双层 Canvas 粒子辉光 + 顶部招式字标，绝不改皮肤资源 */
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
  if (overlay === "shake") {
    petEl.classList.add("fx-shake");
    setTimeout(() => petEl.classList.remove("fx-shake"), ms);
  } else {
    canvasFx.emit({ ...spec, overlay, color, durationMs: ms, dir });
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

// ---- Live2D 引擎：pixi-live2d-display（Cubism 4/5）——全身站姿默认 / 头顶安全半身特写、语义级骨骼表情插值、眨眼呼吸物理、视线跟随、真实音频振幅口型 ----
const L2D_W = 240, L2D_H_PORTRAIT = 248, L2D_H_FULL = 292;
const L2D_EXPR_PRESETS = {
  neutral: { smile: 0, cheek: 0, angleZ: 0, browY: 0, mouthForm: 0.1 },
  joy:     { smile: 0.9, cheek: 0.6, angleZ: 5, browY: 0.25, mouthForm: 0.8 },
  proud:   { smile: 0.55, cheek: 0.25, angleZ: -4, browY: 0.35, mouthForm: 0.5 },
  shy:     { smile: 0.85, cheek: 1.0, angleZ: 9, browY: -0.2, mouthForm: 0.4 },
  focus:   { smile: 0.05, cheek: 0, angleZ: -2, browY: -0.25, mouthForm: -0.1 },
  tired:   { smile: 0, cheek: 0, angleZ: -7, browY: -0.55, mouthForm: -0.45 },
  sleepy:  { smile: 0.2, cheek: 0.2, angleZ: 6, browY: -0.3, mouthForm: 0 },
};
const l2d = {
  app: null, model: null, skinId: null, baseW: 0, baseH: 0, skinScale: 1,
  talkUntil: 0, sleeping: false, offCursor: null,
  exprKind: "neutral",
  pose: { smile: 0, cheek: 0, angleZ: 0, browY: 0, mouthForm: 0.1, mouthOpen: 0 },
};

function applyLive2DFraming() {
  if (!l2d.app || !l2d.model || !l2d.baseW || !l2d.baseH) return;
  const mode = getPetFraming();
  const viewH = mode === "portrait" ? L2D_H_PORTRAIT : L2D_H_FULL;
  try { l2d.app.renderer.resize(L2D_W, viewH); } catch { /* ignore */ }
  if (mode === "portrait") {
    // 半身特写：以头顶中心 (0.5, 0) 为锚点贴顶摆放，确保头部与五官绝不被裁切，腰部以下自然羽化
    const scale = Math.min((L2D_W * 1.35) / l2d.baseW, (L2D_H_PORTRAIT * 1.58) / l2d.baseH) * l2d.skinScale;
    l2d.model.anchor.set(0.5, 0);
    l2d.model.scale.set(scale);
    l2d.model.position.set(L2D_W / 2, 4);
  } else {
    // 全身站姿（默认）：完整适配画布，头顶与双脚均完整呈现，脚底轻贴地面阴影
    const scale = Math.min((L2D_W - 10) / l2d.baseW, (L2D_H_FULL - 12) / l2d.baseH) * l2d.skinScale;
    l2d.model.anchor.set(0.5, 1);
    l2d.model.scale.set(scale);
    l2d.model.position.set(L2D_W / 2, L2D_H_FULL - 4);
  }
}

async function loadLive2D(sk) {
  const canvas = document.getElementById("pet-live2d");
  const { Live2DModel, MotionPriority } = PIXI.live2d;
  const initH = getPetFraming() === "full" ? L2D_H_FULL : L2D_H_PORTRAIT;
  if (!l2d.app) {
    Live2DModel.registerTicker(PIXI.Ticker);
    l2d.app = new PIXI.Application({ view: canvas, width: L2D_W, height: initH, backgroundAlpha: 0, antialias: true, resolution: window.devicePixelRatio || 1, autoDensity: true });
    l2d.priority = MotionPriority;
  }
  if (l2d.skinId === sk.id && l2d.model) {
    applyLive2DFraming();
    return;
  }
  if (l2d.model) { l2d.app.stage.removeChild(l2d.model); l2d.model.destroy(); l2d.model = null; }
  const model = await Live2DModel.from(sk.live2d.model, { autoInteract: false });
  l2d.baseW = model.width || 1;
  l2d.baseH = model.height || 1;
  l2d.skinScale = sk.live2d.scale || 1;
  l2d.app.stage.addChild(model);
  l2d.model = model;
  l2d.skinId = sk.id;
  applyLive2DFraming();
  model.internalModel.on("beforeModelUpdate", () => {
    const core = model.internalModel.coreModel;
    const tgt = L2D_EXPR_PRESETS[l2d.exprKind] || L2D_EXPR_PRESETS.neutral;
    const k = 0.12;
    l2d.pose.smile += (tgt.smile - l2d.pose.smile) * k;
    l2d.pose.cheek += (tgt.cheek - l2d.pose.cheek) * k;
    l2d.pose.angleZ += (tgt.angleZ - l2d.pose.angleZ) * k;
    l2d.pose.browY += (tgt.browY - l2d.pose.browY) * k;
    l2d.pose.mouthForm += (tgt.mouthForm - l2d.pose.mouthForm) * k;

    const audioMouth = sampleAudioMouthOpen();
    const now = Date.now();
    let targetMouth = 0;
    if (audioMouth !== null) {
      targetMouth = audioMouth;
    } else if (now < l2d.talkUntil) {
      // 双频音节包络：比单正弦更接近真实说话抑扬顿挫
      const env = 0.5 + 0.5 * Math.sin(now / 145);
      targetMouth = (0.18 + 0.72 * Math.abs(Math.sin(now / 68))) * (0.45 + 0.55 * env);
    }
    l2d.pose.mouthOpen += (targetMouth - l2d.pose.mouthOpen) * 0.35;
    petEl.classList.toggle("talking", l2d.pose.mouthOpen > 0.08 || now < l2d.talkUntil);

    try {
      if (l2d.pose.mouthOpen > 0.02) core.setParameterValueById("ParamMouthOpenY", l2d.pose.mouthOpen);
      if (Math.abs(l2d.pose.mouthForm) > 0.02) core.setParameterValueById("ParamMouthForm", l2d.pose.mouthForm);
      if (l2d.pose.smile > 0.02) {
        core.setParameterValueById("ParamEyeLSmile", l2d.pose.smile);
        core.setParameterValueById("ParamEyeRSmile", l2d.pose.smile);
      }
      if (l2d.pose.cheek > 0.02) core.setParameterValueById("ParamCheek", l2d.pose.cheek);
      if (Math.abs(l2d.pose.browY) > 0.02) {
        core.setParameterValueById("ParamBrowLY", l2d.pose.browY);
        core.setParameterValueById("ParamBrowRY", l2d.pose.browY);
      }
      if (Math.abs(l2d.pose.angleZ) > 0.2) core.addParameterValueById?.("ParamAngleZ", l2d.pose.angleZ * 0.35);
      if (l2d.sleeping) {
        core.setParameterValueById("ParamEyeLOpen", 0);
        core.setParameterValueById("ParamEyeROpen", 0);
      }
    } catch { /* 个别第三方模型缺参数时静默兼容 */ }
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
function live2dSetSemanticExpr(kind = "neutral") {
  l2d.exprKind = L2D_EXPR_PRESETS[kind] ? kind : "neutral";
}
function live2dExpression(kind) {
  if (kind) live2dSetSemanticExpr(kind);
  const m = l2d.model;
  const exprs = m?.internalModel.motionManager.expressionManager?.definitions;
  if (exprs?.length && (!kind || kind === "joy" || kind === "proud")) {
    m.expression(Math.floor(Math.random() * exprs.length));
  }
}
function live2dOnAction(a, motion) {
  const plan = motion || null;
  l2d.sleeping = plan ? !!plan.sleepEyes : a === "sleep";
  const sem =
    plan?.expressionKind
    || (a === "celebrate" || a === "jump" ? "joy"
      : a === "work" || a === "think" ? "focus"
      : a === "sleep" ? "sleepy"
      : "neutral");
  live2dSetSemanticExpr(sem);
  const group = plan?.live2dGroup;
  if (group === "TapBody") live2dMotion("TapBody");
  else if (group === "Idle") live2dMotion("Idle");
  else if (group === "none") { /* 只语义骨骼表情/闭眼 */ }
  else {
    if (a === "celebrate" || a === "jump" || a === "work") live2dMotion("TapBody");
    else if (a === "walk" || a === "idle") live2dMotion("Idle");
  }
}
let talkResetTimer = null;
function live2dTalk(ms) {
  l2d.talkUntil = Math.max(l2d.talkUntil, Date.now() + ms);
  petEl.classList.add("talking");
  clearTimeout(talkResetTimer);
  talkResetTimer = setTimeout(() => {
    if (Date.now() >= l2d.talkUntil) petEl.classList.remove("talking");
  }, ms + 80);
}
/** 点击命中区域：头 → 眯眼害羞+语音，身体 → 触摸动作+语音 */
function live2dTap(clientX, clientY) {
  const m = l2d.model;
  if (!m) return false;
  const r = document.getElementById("pet-live2d").getBoundingClientRect();
  const hits = m.hitTest(clientX - r.left, clientY - r.top);
  if (hits.includes("Head")) {
    live2dSetSemanticExpr("shy");
    playPetTone("purr");
    playFx({ overlay: "hearts", color: "#fb7185", durationMs: 1100 });
    if (l2d.skinId === "live2d-haru") playCharacterVoice("./live2d/Haru/sounds/haru_normal_6.wav");
    return true;
  }
  if (hits.includes("Body")) {
    live2dSetSemanticExpr("joy");
    live2dMotion("TapBody");
    playPetTone("pop");
    if (l2d.skinId === "live2d-haru") playCharacterVoice("./live2d/Haru/sounds/haru_talk_13.wav");
    return true;
  }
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
  const moodExpr = {
    idle: "neutral", happy: "joy", excited: "joy", working: "focus",
    tired: "tired", sleepy: "sleepy", shy: "shy", dizzy: "tired",
  }[m] || "neutral";
  if (renderMode === "live2d") live2dSetSemanticExpr(moodExpr);
  if (moodTimer) { clearTimeout(moodTimer); moodTimer = null; }
  if (seconds) moodTimer = setTimeout(() => setMood("idle"), seconds * 1000);
}

let currentLiveStatus = "idle";
function syncLiveBadge() {
  if (!petEl) return;
  const activeFocus = Boolean(focusTimer);
  const show = currentLiveStatus === "running" || currentLiveStatus === "waiting" || activeFocus;
  petEl.classList.toggle("has-live-badge", show);
  if (petLiveLabel) {
    if (currentLiveStatus === "waiting") petLiveLabel.textContent = "等你拍板";
    else if (currentLiveStatus === "running") petLiveLabel.textContent = "思考中";
    else petLiveLabel.textContent = "";
  }
}

function setStatus(state) {
  // G14：映射主窗显示态词（waiting/running/error/idle）
  const map = { wait: "waiting", busy: "running", fail: "error", ok: "idle" };
  const st = map[state] || state || "idle";
  currentLiveStatus = st;
  const wasWaiting = statusEl.classList.contains("status-waiting");
  statusEl.className = "";
  void statusEl.offsetWidth;
  statusEl.classList.add(`status-${st}`);
  statusEl.title = (typeof statusLabelOf === "function" ? statusLabelOf(st) : "") || st;
  statusEl.setAttribute("aria-label", statusEl.title);
  if (bubbleStatusDot) bubbleStatusDot.className = `bubble-status-dot status-${st}`;
  syncLiveBadge();
  if (st === "running") setAction("work", { hold: 0 });
  else if (st === "waiting") setAction("think", { hold: 0 });
  else if (st === "error") { setMood("tired", { seconds: 6 }); setAction("think", { hold: 6 }); }
  else setAction("idle");
  if (st === "waiting" && !wasWaiting) showNeedsYou();
  else if (st !== "waiting" && bubble?.dataset.needs === "1") {
    delete bubble.dataset.needs;
    if (bubbleOpen) bubbleOpen.textContent = "主窗 ↗";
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

// ---- 富渲染气泡 + 桌宠气泡内一键工具授权审批卡 ----
function renderActiveConsentCard() {
  if (!bubbleConsent) return false;
  const list = [...activeConsents.values()];
  if (!list.length) {
    bubbleConsent.classList.add("hidden");
    bubbleConsent.innerHTML = "";
    return false;
  }
  const req = list[list.length - 1];
  bubbleConsent.classList.toggle("is-danger", !!req.danger);
  bubbleConsent.innerHTML = `
    <div class="pet-consent-head">
      <span>🔐 ${esc(req.capLabel || req.cap || "需要你的许可")}${list.length > 1 ? `（+${list.length - 1}）` : ""}</span>
      <span>${req.danger ? "高风险" : "待拍板"}</span>
    </div>
    <div class="pet-consent-desc">${esc((req.description || req.command || "请求执行敏感操作").slice(0, 180))}</div>
    <div class="pet-consent-btns">
      <button type="button" class="c-allow" data-cdec="allow-once">允许一次</button>
      <button type="button" class="c-deny" data-cdec="deny">拒绝</button>
      <button type="button" data-cdec="open">主窗详情</button>
    </div>`;
  bubbleConsent.classList.remove("hidden");
  bubbleConsent.querySelectorAll("button[data-cdec]").forEach((btn) => {
    btn.onclick = async () => {
      const dec = btn.dataset.cdec;
      if (dec === "open") {
        await api.window.openSession(req.sessionId || lastReplySession || undefined);
        return;
      }
      btn.disabled = true;
      try {
        await api.consent.respond(req.id, dec);
        activeConsents.delete(req.id);
        playPetTone("pop");
        if (!renderActiveConsentCard()) {
          delete bubble.dataset.needs;
          hideBubble();
        }
      } catch (err) {
        btn.disabled = false;
        const msg = typeof errText === "function" ? errText(err) : String(err?.message || err);
        if (typeof showInlineError === "function") showInlineError(bubble, msg);
      }
    };
  });
  return true;
}

if (typeof api.onConsentRequest === "function") {
  api.onConsentRequest((req) => {
    if (!req || (req.botId && req.botId !== botId)) return;
    activeConsents.set(req.id, req);
    cancelHideBubble();
    showNeedsYou();
  });
}
if (typeof api.onConsentResolved === "function") {
  api.onConsentResolved((ev) => {
    if (!ev?.id || !activeConsents.has(ev.id)) return;
    activeConsents.delete(ev.id);
    if (!renderActiveConsentCard() && bubble.dataset.needs === "1") {
      delete bubble.dataset.needs;
      hideBubble();
    }
  });
}

function showNeedsYou() {
  cancelHideBubble();
  const lab = typeof statusLabelOf === "function" ? statusLabelOf("waiting") : "等你";
  const hasInline = renderActiveConsentCard();
  bubbleText.innerHTML = hasInline
    ? `<div class="bubble-title">${esc(lab)} · 可直接在此拍板</div>`
    : `<div class="bubble-title">${esc(lab)}</div><div class="pet-trust">有一件事等你决定。不点就停着，软件不会自己授权。</div>`;
  bubble.dataset.needs = "1";
  bubble.classList.remove("is-whisper", "is-compact-input");
  bubble.classList.add("is-chat");
  bubbleActions.classList.toggle("hidden", hasInline);
  bubbleOpen.textContent = "去主窗处理";
  bubbleOpen.style.display = hasInline ? "none" : "";
  bubbleClose.style.display = hasInline ? "none" : "";
  bubble.classList.remove("hidden");
  syncPanelOpenClass();
}

const SEND_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
const STOP_ICON_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>';

let bubbleThread = [];
let pendingAttachment = null; // { type: "image", dataUrl, label, appName? }
let activeAppProfile = null;
let cachedBotSkills = null;
let slashMatches = [];
let slashSelIdx = 0;

function setSendBtnBusy(busy) {
  if (!bubbleSend) return;
  bubbleSend.classList.toggle("stopping", !!busy);
  bubbleSend.innerHTML = busy ? STOP_ICON_SVG : SEND_ICON_SVG;
  bubbleSend.title = busy ? "停止生成" : "发送（Enter）";
  bubbleSend.setAttribute("aria-label", busy ? "停止生成" : "发送");
}

function setPendingAttachment(att) {
  pendingAttachment = att || null;
  if (!bubbleAttachBar) return;
  if (!pendingAttachment) {
    bubbleAttachBar.classList.add("hidden");
    bubbleAttachBar.innerHTML = "";
    return;
  }
  bubbleAttachBar.innerHTML = `
    <div class="attach-pill">
      <img src="${pendingAttachment.dataUrl}" alt="${esc(pendingAttachment.label || "截图")}" />
      <span>${esc(pendingAttachment.label || "屏幕截图")}</span>
      <button type="button" class="attach-rm" title="移除附件" aria-label="移除附件">×</button>
    </div>`;
  bubbleAttachBar.classList.remove("hidden");
  bubble.classList.remove("is-compact-input");
  bubbleAttachBar.querySelector(".attach-rm").onclick = () => setPendingAttachment(null);
}

function updateContextHeader(profile) {
  activeAppProfile = profile || activeAppProfile;
  if (bubbleCtxPill) {
    if (activeAppProfile?.badge) {
      bubbleCtxPill.textContent = activeAppProfile.badge;
      bubbleCtxPill.classList.remove("hidden");
    } else {
      bubbleCtxPill.textContent = "Alt+Shift+P";
      bubbleCtxPill.classList.remove("hidden");
    }
  }
  const ctxChip = bubbleChips?.querySelector('[data-slot="context"]');
  if (ctxChip && activeAppProfile?.contextChip) {
    const c = activeAppProfile.contextChip;
    ctxChip.innerHTML = `<span class="chip-ico">${esc(c.icon || "✨")}</span><span>${esc(c.label || "总结今日重点")}</span>`;
    if (c.action) {
      ctxChip.dataset.action = c.action;
      delete ctxChip.dataset.prompt;
      if (c.prompt) ctxChip.dataset.followupPrompt = c.prompt;
      else delete ctxChip.dataset.followupPrompt;
    } else {
      delete ctxChip.dataset.action;
      ctxChip.dataset.prompt = c.prompt || "帮我总结一下今天的重点事项";
    }
  }
  const focusChip = bubbleChips?.querySelector('[data-action="focus"]');
  if (focusChip) {
    focusChip.innerHTML = focusTimer
      ? `<span class="chip-ico">⏹</span><span>结束专注</span>`
      : `<span class="chip-ico">🍅</span><span>专注 25m</span>`;
  }
}

async function refreshActiveAppContext() {
  try {
    const profile = await api.pets?.activeApp?.();
    if (profile) {
      updateContextHeader(profile);
      if (bubbleThread.length === 0 && !saying && !bubble.classList.contains("hidden") && bubble.dataset.needs !== "1" && !bubbleText.querySelector(".bubble-title")) {
        bubbleText.innerHTML = `<span style="color:var(--pet-muted)">${esc(profile.greeting || "你好，我在 👋 直接说任务，或点截屏让我看桌面。")}</span>`;
      }
    }
  } catch { /* ignore */ }
}

function lastBotReplyText() {
  for (let i = bubbleThread.length - 1; i >= 0; i--) {
    if (bubbleThread[i].role === "bot" && bubbleThread[i].text) return bubbleThread[i].text;
  }
  return bubbleText?.textContent?.trim() || "";
}

function renderBubbleThread({ streamingText = null, statusHint = null } = {}) {
  if (!bubbleText) return;
  const turns = bubbleThread.slice(-8);
  const parts = [];
  for (let idx = 0; idx < turns.length; idx++) {
    const t = turns[idx];
    if (t.role === "user") {
      const thumb = t.imageDataUrl ? `<img class="b-msg-thumb" src="${t.imageDataUrl}" alt="${esc(t.imageLabel || "图片")}" />` : "";
      parts.push(`<div class="b-turn user"><div class="b-msg-body">${thumb}${esc(t.text || "")}</div></div>`);
    } else {
      const badges = [];
      if (t.model) badges.push(`<span class="model-badge">${esc(t.model)}</span>`);
      if (t.xpGain) badges.push(`<span class="xp-badge">+${t.xpGain} XP</span>`);
      const headHtml = badges.length ? `<div class="bubble-head">${badges.join("")}</div>` : "";
      const bodyHtml = t.blocks?.length ? renderBlocks(t.blocks) : renderBlocks([{ type: "text", text: t.text || "" }]);
      parts.push(`
        <div class="b-turn bot" data-turn="${idx}">
          <div class="b-msg-body">${headHtml}${bodyHtml}</div>
          <div class="b-msg-tools">
            <button type="button" class="b-tool-btn" data-tact="copy" data-turn="${idx}">📋 复制</button>
            <button type="button" class="b-tool-btn" data-tact="speak" data-turn="${idx}">🔊 朗读</button>
            <button type="button" class="b-tool-btn" data-tact="mem" data-turn="${idx}">🧠 记住</button>
          </div>
        </div>`);
    }
  }
  if (streamingText !== null) {
    const liveHtml = streamingText
      ? renderBlocks([{ type: "text", text: streamingText }])
      : `<span class="b-typing-wrap"><span class="b-typing-dots"><span></span><span></span><span></span></span><span>${esc(statusHint || "正在想…")}</span></span>`;
    parts.push(`<div class="b-turn bot streaming"><div class="b-msg-body">${liveHtml}</div></div>`);
  }
  bubbleText.innerHTML = `<div class="b-thread">${parts.join("")}</div>`;
  bubbleText.scrollTop = bubbleText.scrollHeight;
  bubbleClear?.classList.toggle("hidden", turns.length === 0);
  bubbleText.querySelectorAll(".b-tool-btn").forEach((btn) => {
    btn.onclick = async () => {
      const turn = turns[Number(btn.dataset.turn)];
      if (!turn) return;
      const act = btn.dataset.tact;
      if (act === "copy") {
        try { await navigator.clipboard.writeText(turn.text || ""); } catch { /* ignore */ }
        btn.classList.add("active");
        btn.textContent = "✓ 已复制";
        setTimeout(() => { btn.classList.remove("active"); btn.textContent = "📋 复制"; }, 1400);
      } else if (act === "speak") {
        void speakBubbleText(turn.text || "", btn);
      } else if (act === "mem") {
        btn.disabled = true;
        try {
          await api.memory?.add?.(bot.id, { kind: "fact", content: (turn.text || "").slice(0, 260) });
          playPetTone("pop");
          btn.classList.add("active");
          btn.textContent = "✓ 已记住";
        } catch {
          btn.disabled = false;
          btn.textContent = "记住失败";
        }
      }
    };
  });
}

function clearBubbleThread() {
  stopActiveSpeech();
  bubbleThread = [];
  setPendingAttachment(null);
  bubbleClear?.classList.add("hidden");
  openQuickChat({ reset: true });
}

async function captureScreenForBubble({ autoSendPrompt = null } = {}) {
  if (!api.pets?.captureScreen) return;
  bubbleShotBtn?.classList.add("busy");
  try {
    const res = await api.pets.captureScreen(bot?.id);
    if (!res?.ok || !res.dataUrl) {
      openQuickChat();
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, res?.error || "截屏失败，请检查屏幕录制权限");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      return;
    }
    if (res.profile) updateContextHeader(res.profile);
    const label = res.appName ? `截图 · ${res.appName}` : (res.displayName || "当前屏幕截图");
    const att = { type: "image", dataUrl: res.dataUrl, label, appName: res.appName };
    playPetTone("pop");
    playFx({ overlay: "spark", color: "#38bdf8", label: "已看屏幕!", durationMs: 1200 });
    openQuickChat();
    if (autoSendPrompt) {
      bubbleInput.value = "";
      bubbleChips?.classList.add("hidden");
      await send(autoSendPrompt, { attachment: att });
    } else {
      setPendingAttachment(att);
      if (!bubbleInput.value.trim()) {
        bubbleInput.value = res.appName
          ? `帮我看看 ${res.appName} 当前屏幕上的内容，重点是什么？`
          : "帮我看看当前屏幕上的内容，给我重点分析。";
        bubbleInput.dispatchEvent(new Event("input"));
      }
      bubbleInput.focus();
      bubbleInput.select();
    }
  } finally {
    bubbleShotBtn?.classList.remove("busy");
  }
}

async function readClipboardForBubble() {
  if (!api.pets?.readClipboard) return;
  bubbleClipBtn?.classList.add("busy");
  try {
    const res = await api.pets.readClipboard();
    openQuickChat();
    if (!res?.ok || res.kind === "empty") {
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, "剪贴板里暂时没有文字或图片");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      return;
    }
    playPetTone("pop");
    playFx({ overlay: "spark", color: "#34a862", label: res.label || "已读剪贴板", durationMs: 1200 });
    if (res.imageDataUrl) {
      setPendingAttachment({ type: "image", dataUrl: res.imageDataUrl, label: "剪贴板图片" });
    }
    if (res.suggestedPrompt) {
      bubbleInput.value = res.suggestedPrompt;
      bubbleInput.dispatchEvent(new Event("input"));
    }
    if (bubbleCtxPill && res.label) {
      bubbleCtxPill.textContent = `已读 · ${res.label}`;
      bubbleCtxPill.classList.remove("hidden");
    }
    bubbleInput.focus();
  } finally {
    bubbleClipBtn?.classList.remove("busy");
  }
}

async function captureRegionForBubble() {
  if (!api.pets?.captureRegion) return captureScreenForBubble();
  bubbleRegionBtn?.classList.add("busy");
  try {
    const res = await api.pets.captureRegion(bot?.id);
    if (res?.cancelled) return;
    if (!res?.ok || !res.dataUrl) {
      openQuickChat();
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, res?.error || "框选截屏失败，请检查屏幕录制权限");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      return;
    }
    if (res.profile) updateContextHeader(res.profile);
    const label = res.appName ? `框选 · ${res.appName}` : `框选截图 (${res.width || ""}×${res.height || ""})`;
    const att = { type: "image", dataUrl: res.dataUrl, label, appName: res.appName };
    playPetTone("pop");
    playFx({ overlay: "spark", color: "#34a862", label: "收到选区!", durationMs: 1200 });
    openQuickChat();
    setPendingAttachment(att);
    if (!bubbleInput.value.trim()) {
      bubbleInput.value = "帮我分析这张框选截图里的内容或报错。";
      bubbleInput.dispatchEvent(new Event("input"));
    }
    bubbleInput.focus();
    bubbleInput.select();
  } finally {
    bubbleRegionBtn?.classList.remove("busy");
  }
}

const PET_BUILTIN_SLASH = [
  { cmd: "/region", label: "框选截屏", desc: "拖动框选局部区域发给桌宠（最准）", kind: "builtin" },
  { cmd: "/screen", label: "看我全屏", desc: "截取当前完整桌面发给桌宠", kind: "builtin" },
  { cmd: "/clip", label: "读剪贴板", desc: "智能识别剪贴板报错/代码/英文/图片", kind: "builtin" },
  { cmd: "/roam", label: "自由漫游", desc: "开启或关闭桌宠桌面自主巡逻走动", kind: "builtin" },
  { cmd: "/follow", label: "追我鼠标", desc: "让桌宠追着你的鼠标玩 12 秒", kind: "builtin" },
  { cmd: "/focus", label: "番茄专注 25m", desc: "开启或结束 25 分钟专注陪伴", kind: "builtin" },
  { cmd: "/portrait", label: "半身 / 全身", desc: "切换 Live2D 半身特写与全身站姿", kind: "builtin" },
  { cmd: "/speak", label: "朗读上一条", desc: "真实语音朗读上一条回复（带真口型）", kind: "builtin" },
  { cmd: "/fx", label: "放个大招", desc: "触发桌宠炫酷能量特效", kind: "builtin" },
  { cmd: "/skin", label: "5000+ 形象库", desc: "打开社区形象库一键换装", kind: "builtin" },
  { cmd: "/snooze", label: "演示隐身 10m", desc: "暂时隐身 10 分钟后自动恢复", kind: "builtin" },
  { cmd: "/clear", label: "清空气泡记录", desc: "重置当前桌宠气泡的多轮对话", kind: "builtin" },
];

async function ensureBotSkillsLoaded() {
  if (cachedBotSkills) return cachedBotSkills;
  try {
    const list = (await api.skills?.forBot?.(bot?.id)) || (await api.skills?.list?.()) || [];
    cachedBotSkills = Array.isArray(list) ? list.filter((s) => s && s.key && s.enabled !== false) : [];
  } catch {
    cachedBotSkills = [];
  }
  return cachedBotSkills;
}

function hideSlashMenu() {
  slashMatches = [];
  slashSelIdx = 0;
  bubbleSlash?.classList.add("hidden");
  if (bubbleSlash) bubbleSlash.innerHTML = "";
}

async function updateSlashMenu() {
  if (!bubbleSlash || !bubbleInput) return;
  const val = bubbleInput.value.trimStart();
  if (!val.startsWith("/") || val.includes("\n")) {
    hideSlashMenu();
    return;
  }
  const token = val.slice(1).split(/\s+/)[0].toLowerCase();
  const skills = await ensureBotSkillsLoaded();
  const skillItems = skills.slice(0, 10).map((s) => ({
    cmd: `/${s.key}`,
    label: s.name || s.key,
    desc: (s.description || "调用 Bot 技能").slice(0, 42),
    kind: "skill",
    skillKey: s.key,
  }));
  const all = [...PET_BUILTIN_SLASH, ...skillItems];
  slashMatches = token
    ? all.filter((x) => x.cmd.toLowerCase().includes(token) || x.label.toLowerCase().includes(token) || x.desc.toLowerCase().includes(token)).slice(0, 7)
    : all.slice(0, 7);
  if (!slashMatches.length) {
    hideSlashMenu();
    return;
  }
  slashSelIdx = Math.min(slashSelIdx, slashMatches.length - 1);
  renderSlashMenu();
}

function renderSlashMenu() {
  if (!bubbleSlash || !slashMatches.length) return;
  bubbleSlash.innerHTML = slashMatches
    .map((item, idx) => `
      <button type="button" class="slash-item ${idx === slashSelIdx ? "sel" : ""}" data-sidx="${idx}">
        <span class="slash-left">
          <span class="slash-cmd">${esc(item.cmd)}</span>
          <span class="slash-desc">${esc(item.desc)}</span>
        </span>
        <span class="slash-tag">${item.kind === "skill" ? "技能" : item.label}</span>
      </button>`)
    .join("");
  bubbleSlash.classList.remove("hidden");
  bubble.classList.remove("is-compact-input");
  bubbleSlash.querySelectorAll(".slash-item").forEach((el) => {
    el.onclick = () => void executeSlashItem(slashMatches[Number(el.dataset.sidx)]);
  });
}

async function executeSlashItem(item) {
  if (!item) return;
  hideSlashMenu();
  bubbleInput.value = "";
  bubbleInput.style.height = "";
  if (item.cmd === "/region") { await captureRegionForBubble(); return; }
  if (item.cmd === "/screen") { await captureScreenForBubble(); return; }
  if (item.cmd === "/clip") { await readClipboardForBubble(); return; }
  if (item.cmd === "/roam") { await togglePetRoam(); return; }
  if (item.cmd === "/follow") {
    const r = await api.pets?.roam?.(bot.id, "follow-cursor", 12).catch(() => null);
    if (r?.ok) {
      playPetTone("pop");
      showBubble(r.message || "开始追你鼠标玩啦！", { title: "逗宠模式" });
      scheduleHideBubble(2400);
    }
    return;
  }
  if (item.cmd === "/focus") { toggleFocusTimer(25); return; }
  if (item.cmd === "/portrait") {
    const next = getPetFraming() === "portrait" ? "full" : "portrait";
    setPetFraming(next);
    playPetTone("pop");
    showBubble(next === "portrait" ? "已切到「半身特写」构图，表情和口型更清晰 ✨" : "已切到「全身站姿」构图", { title: "构图切换" });
    scheduleHideBubble(2200);
    return;
  }
  if (item.cmd === "/speak") {
    const txt = lastBotReplyText();
    if (txt) await speakBubbleText(txt);
    else showBubble("还没有可朗读的回复，先聊一句吧～");
    return;
  }
  if (item.cmd === "/fx") {
    await send("放出龟派气功");
    return;
  }
  if (item.cmd === "/skin") { hideBubble(); await openGallery(); return; }
  if (item.cmd === "/snooze") {
    await api.pets?.snooze?.(bot?.id, 10);
    return;
  }
  if (item.cmd === "/clear") { clearBubbleThread(); return; }
  if (item.kind === "skill") {
    bubbleInput.value = `请使用「${item.label}」技能帮我处理：`;
    bubbleInput.dispatchEvent(new Event("input"));
    bubbleInput.focus();
  }
}

function setBubbleToolsOpen(open) {
  const show = !!open;
  bubbleToolsPop?.classList.toggle("hidden", !show);
  bubbleToolsToggle?.classList.toggle("open", show);
  if (show) {
    bubble.classList.remove("is-compact-input");
    if (bubbleThread.length === 0) bubbleChips?.classList.remove("hidden");
  } else if (bubbleThread.length === 0 && !pendingAttachment && bubbleSlash?.classList.contains("hidden")) {
    bubbleChips?.classList.add("hidden");
    if (bubble.classList.contains("is-chat")) bubble.classList.add("is-compact-input");
  }
}

function showBubble(text, { title, rich, sessionId, actions, model, xp, xpGain } = {}) {
  cancelHideBubble();
  const parts = [];
  const badge = [];
  if (title) badge.push(`<div class="bubble-title">${esc(title)}</div>`);
  if (model) badge.push(`<span class="model-badge">${esc(model)}</span>`);
  const delta = xpGain != null ? xpGain : null;
  if (delta) badge.push(`<span class="xp-badge">+${delta} XP</span>`);
  if (badge.length) parts.push(`<div class="bubble-head">${badge.join("")}</div>`);
  if (rich) parts.push(renderBlocks(rich));
  else if (text) parts.push(renderBlocks([{ type: "text", text }]));
  bubbleText.innerHTML = parts.join("");
  delete bubble.dataset.needs;
  bubbleConsent?.classList.add("hidden");
  setBubbleToolsOpen(false);
  if (bubbleOpen) bubbleOpen.textContent = "主窗 ↗";
  bubbleActions.classList.toggle("hidden", !sessionId);
  bubbleOpen.style.display = sessionId ? "" : "none";
  if (bubbleClose) bubbleClose.style.display = "none";
  if (sessionId) lastReplySession = sessionId;
  bubbleChips?.classList.add("hidden");
  // 轻语云朵冒泡态：极简无框，不堆顶栏与输入框
  bubble.classList.remove("is-chat", "is-compact-input");
  bubble.classList.add("is-whisper");
  bubble.classList.remove("hidden");
  bubble.classList.remove("arrive");
  void bubble.offsetWidth;
  bubble.classList.add("arrive");
  syncPanelOpenClass();
}

function hideBubble() {
  cancelHideBubble();
  hideSlashMenu();
  setBubbleToolsOpen(false);
  bubble.classList.add("hidden");
  bubble.classList.remove("is-whisper", "is-chat", "is-compact-input");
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

let pendingTurnMeta = null;
let lastDirectSendDoneAt = 0;

async function send(text, { attachment = null } = {}) {
  if (saying) return;
  const att = attachment || pendingAttachment;
  const cleanText = String(text || "").trim();
  if (!cleanText && !att) return;
  setPendingAttachment(null);
  hideSlashMenu();
  saying = true;
  setSendBtnBusy(true);
  pendingTurnMeta = null;
  cancelHideBubble();
  const wasBusy = petStatus?.state === "running";
  setStatus("running");
  if (typeof clearInlineError === "function") clearInlineError(bubble);
  setBubbleToolsOpen(false);
  bubbleChips?.classList.add("hidden");
  bubble.classList.remove("is-whisper", "is-compact-input");
  bubble.classList.add("is-chat");
  const userText = cleanText || "帮我分析这张图片的内容。";
  bubbleThread.push({
    role: "user",
    text: userText,
    imageDataUrl: att?.dataUrl,
    imageLabel: att?.label,
  });
  if (bubbleThread.length > 16) bubbleThread = bubbleThread.slice(-16);
  const lab = wasBusy ? "主窗正在处理上一条，已排队等待" : ((typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中"));
  renderBubbleThread({ streamingText: "", statusHint: lab });
  bubble.classList.remove("hidden");
  syncPanelOpenClass();
  // 一句话改宠物：无图片附件时命中意图则本地执行，不走整轮闲聊
  if (!att) {
    try {
      const directed = await api.pet.direct(bot.id, userText);
      if (directed?.handled) {
        const replyMsg = directed.message || "好的。";
        bubbleThread.push({ role: "bot", text: replyMsg });
        renderBubbleThread();
        bubbleActions.classList.add("hidden");
        setStatus("idle");
        setMood("happy", { seconds: 4 });
        setAction("celebrate", { hold: 2 });
        playPetTone("pop");
        pop();
        const intents = String(directed.intent || "");
        if (/setSkin|installPetdex|generatePersona|revertSkin/.test(intents)) {
          bot = (await api.bots.list()).find((b) => b.id === bot.id) || bot;
          SKINS = await api.skins.list();
          await updateSkin();
        }
        saying = false;
        setSendBtnBusy(false);
        poke();
        return;
      }
    } catch (e) {
      /* 解析失败则走普通对话 */
    }
  }
  let acc = "";
  const off = !wasBusy ? api.onChatStream((chunk) => {
    if (chunk.botId && chunk.botId !== bot.id) return;
    if (chunk.sessionId && petSessionId && chunk.sessionId !== petSessionId) return;
    if (chunk.type === "text" && chunk.text) {
      acc += chunk.text;
      live2dTalk(Math.min(4000, 400 + chunk.text.length * 60));
      renderBubbleThread({ streamingText: acc });
    }
  }) : () => {};
  try {
    const sid = await petThreadId();
    // 桌宠默认走 sendWhenIdle 排队发送：不静默打断主窗正在执行的任务；有截图/剪贴板图时发多模态 ContentBlock[]
    const sender = api.chat.sendWhenIdle || api.chat.sendStream;
    const payload = att?.dataUrl
      ? [{ type: "text", text: userText }, { type: "image", dataUrl: att.dataUrl, alt: att.label || "桌面截图" }]
      : userText;
    const r = await sender(bot.id, payload, sid);
    off();
    petSessionId = r.sessionId || petSessionId;
    const content = r.result?.text || acc || "（无回复）";
    const blocks = r.result?.content;
    bubbleThread.push({
      role: "bot",
      text: content,
      blocks: blocks?.length ? blocks : undefined,
      model: pendingTurnMeta?.model,
      xpGain: pendingTurnMeta?.xpGain,
    });
    if (bubbleThread.length > 16) bubbleThread = bubbleThread.slice(-16);
    renderBubbleThread();
    if (isAutoSpeakEnabled() && content && content !== "（无回复）") {
      void speakBubbleText(content);
    } else {
      live2dTalk(Math.min(2600, 400 + content.length * 25));
    }
    lastReplySession = r.sessionId || lastReplySession;
    if (lastReplySession) {
      bubbleActions.classList.remove("hidden");
      bubbleOpen.style.display = "";
      if (bubbleClose) bubbleClose.style.display = "none";
    }
    setStatus("idle");
    setMood("happy", { seconds: 4 });
    setAction("celebrate", { hold: 3 });
    playPetTone("pop");
    petEl.classList.add("pop");
    setTimeout(() => petEl.classList.remove("pop"), 350);
  } catch (e) {
    off();
    const msg = typeof errText === "function" ? errText(e) : String(e?.message || e);
    renderBubbleThread();
    if (typeof showInlineError === "function") showInlineError(bubble, msg);
    else bubbleText.textContent = msg;
    setStatus("error");
  } finally {
    lastDirectSendDoneAt = Date.now();
    pendingTurnMeta = null;
    saying = false;
    setSendBtnBusy(false);
    poke();
  }
}

async function handlePetUiCommand(cmd, arg) {
  if (cmd === "region") { await captureRegionForBubble(); return; }
  if (cmd === "screen") { await captureScreenForBubble(); return; }
  if (cmd === "clip") { await readClipboardForBubble(); return; }
  if (cmd === "focus") { toggleFocusTimer(Number(arg) || 25); return; }
  if (cmd === "framing-full") { setPetFraming("full"); playPetTone("pop"); return; }
  if (cmd === "framing-portrait") { setPetFraming("portrait"); playPetTone("pop"); return; }
  if (cmd === "scale-up") {
    const cur = getPetScale();
    setPetScale(cur < 1 ? 1 : 1.2);
    playPetTone("pop");
    return;
  }
  if (cmd === "scale-down") {
    const cur = getPetScale();
    setPetScale(cur > 1 ? 1 : 0.8);
    playPetTone("pop");
    return;
  }
  if (cmd === "alpha-soft") { setPetAlpha(0.7); return; }
  if (cmd === "alpha-full") { setPetAlpha(1); return; }
  if (cmd === "speak") {
    const txt = lastBotReplyText();
    if (txt) await speakBubbleText(txt);
    return;
  }
  if (cmd === "stop-speak") { stopActiveSpeech(); return; }
  if (cmd === "clear") { clearBubbleThread(); return; }
}

// 宠物事件（任务完成/失败/回复/形象更新/主动搭话/边缘探头/多宠委派/全局快捷键唤起/桌面指令/漫游同步）
api.onPetEvent(async (ev) => {
  if (ev.botId && ev.botId !== botId) return;
  if (ev.type === "open-chat") {
    playPetTone("pop");
    bounce();
    openQuickChat();
    return;
  }
  if (ev.type === "roam-state") {
    setPetRoamingUi(!!ev.roaming);
    return;
  }
  if (ev.type === "anchor") {
    if (ev.anchor === "top") document.body.dataset.anchor = "top";
    else delete document.body.dataset.anchor;
    return;
  }
  if (ev.type === "ui-cmd") {
    await handlePetUiCommand(ev.cmd, ev.arg);
    return;
  }
  if (ev.type === "edge-peek") {
    if (ev.edge === "left" || ev.edge === "right") petEl.dataset.edge = ev.edge;
    else delete petEl.dataset.edge;
    return;
  }
  if (ev.type === "b2b-handoff") {
    playPetTone("handoff");
    playFx({ overlay: "spark", color: ev.role === "sender" ? "#38bdf8" : "#34d399", label: ev.role === "sender" ? "派发任务!" : "接单开工!", durationMs: 1800 });
    if (ev.action) setAction(ev.action, { hold: ev.hold ?? 3 });
    showBubble(ev.text || "", { title: ev.title || "协同委派" });
    bounce();
    scheduleHideBubble(3400);
    return;
  }
  if (ev.type === "reply") {
    if (petOwnSession(ev.sessionId)) {
      petSessionId = ev.sessionId;
      lastReplySession = ev.sessionId;
    }
    maybeEvolve(ev.xp);
    if (saying) {
      // 当前正由桌宠气泡自身发起流式回合：仅记录模型与增量 XP，绝不抢改 saying 或用 120 字截断覆盖全文
      pendingTurnMeta = { model: ev.model, xp: ev.xp, xpGain: ev.xpGain };
      return;
    }
    // 刚由本窗 send() 完成的同会话回声事件直接跳过，杜绝 4 秒后二次覆盖
    if (Date.now() - lastDirectSendDoneAt < 1800 && (!ev.sessionId || ev.sessionId === lastReplySession)) {
      return;
    }
    eventQueue.push(ev);
    poke();
  } else if (ev.type === "task-done" || ev.type === "task-error") {
    eventQueue.push({ ...ev, rich: ev.rich, sessionId: ev.sessionId, model: ev.model, xp: ev.xp, xpGain: ev.xpGain });
    poke();
  } else if (ev.type === "avatar-updated") {
    const list = await api.bots.list();
    const fresh = list.find((b) => b.id === botId);
    if (fresh) { bot = fresh; await refreshAppearance(); }
    showBubble(`形象已更新：${ev.text || ""}`, { title: ev.title || "新形象" });
    pop();
  } else if (ev.type === "proactive" || ev.type === "companion" || ev.type === "companion-work" || ev.type === "companion-appear" || ev.type === "say") {
    showBubble(ev.text || "", { title: ev.title || bot?.name || "宠物", sessionId: ev.sessionId });
    live2dTalk(Math.min(2800, 600 + (ev.text || "").length * 45));
    setAction(ev.action || (ev.type === "companion-work" ? "work" : "celebrate"), { hold: ev.hold ?? 3 });
    bounce();
  } else if (ev.type === "action") {
    if (ev.dir === "left" || ev.dir === "right") petEl.dataset.dir = ev.dir;
    else if (ev.action === "idle") delete petEl.dataset.dir;
    if (typeof ev.moving === "boolean") setPetMoving(ev.moving, ev.dir);
    else if (ev.action === "idle") setPetMoving(false);
    if (ev.action) setAction(ev.action, { hold: ev.hold ?? 3, motion: ev.motion });
    if (ev.action === "jump" || ev.action === "celebrate") { bounce(); pop(); }
  } else if (ev.type === "fx") {
    if (ev.fx) playFx(ev.fx);
    if (ev.action) setAction(ev.action, { hold: ev.hold ?? 2 });
    if (ev.text) showBubble(ev.text, { title: ev.title || "特效" });
    playPetTone("pop");
    bounce();
    pop();
    scheduleHideBubble(Math.min(3500, (ev.fx?.durationMs || 1800) + 800));
  } else if (ev.type === "visit") {
    showBubble(ev.text || "", { title: ev.title || "串门" });
    live2dTalk(1800);
    playPetTone("pop");
    playFx({ overlay: ev.role === "guest" ? "spark" : "hearts", color: "#fb7185", durationMs: 1400 });
    setAction(ev.action || "celebrate", { hold: ev.hold ?? 4 });
    setMood(ev.role === "guest" ? "excited" : "happy", { seconds: 5 });
    bounce();
    pop();
    scheduleHideBubble(4600);
  } else if (ev.type === "skin-updated") {
    SKINS = await api.skins.list();
    bot = (await api.bots.list()).find((b) => b.id === botId) || bot;
    await updateSkin();
    showBubble(ev.text || "形象已更新");
    scheduleHideBubble(2500);
  }
});

function petEventTitle(ev) {
  if (ev?.title) return ev.title;
  if (ev?.type === "task-error") return (typeof statusLabelOf === "function" ? statusLabelOf("error") : "") || "失败";
  return "完成";
}

function flushNextQueuedEvent() {
  if (saying) return;
  const ev = eventQueue.shift();
  if (!ev) return;
  showBubble(ev.text || "", { title: petEventTitle(ev), rich: ev.rich, sessionId: ev.sessionId, model: ev.model, xp: ev.xp, xpGain: ev.xpGain });
  live2dTalk(1600);
  setStatus(ev.type === "task-error" ? "error" : "idle");
  setAction(ev.type === "task-error" ? "think" : "celebrate", { hold: 3 });
  bounce();
  maybeEvolve(ev.xp);
}

function poke() {
  if (saying || !eventQueue.length) return;
  if (!queueTimer) {
    // 队列首条事件零延迟立刻冒泡，不再盲等 4 秒；后续事件按 3.5 秒节拍轮播
    flushNextQueuedEvent();
    if (!eventQueue.length) return;
    queueTimer = setInterval(() => {
      if (saying) return;
      if (eventQueue.length === 0) {
        clearInterval(queueTimer);
        queueTimer = null;
        return;
      }
      flushNextQueuedEvent();
    }, 3500);
  }
}

// 检查 XP 是否跨级 → 播进化特效 + 刷新可穿戴头顶挂件
let lastKnownLevel = null;
let lastKnownXp = 0;
function refreshAccessoryBadge() {
  if (!petAccessoryEl) return;
  if (focusTimer) {
    petAccessoryEl.textContent = "🎧";
    petAccessoryEl.classList.remove("hidden");
    return;
  }
  if (!isAccessoryEnabled() || !lastKnownLevel || lastKnownLevel < 2) {
    petAccessoryEl.classList.add("hidden");
    return;
  }
  const st = evoStage(lastKnownLevel);
  petAccessoryEl.textContent = st.accessory || "✨";
  petAccessoryEl.classList.remove("hidden");
}
function paintLevelBadge(xp) {
  if (!petLvEl) return;
  lastKnownXp = Math.max(0, Number(xp) || 0);
  const lv = levelFromXp(lastKnownXp);
  petLvEl.textContent = `Lv.${lv}`;
  petLvEl.classList.remove("hidden");
  if (petXpFill) {
    const curMin = xpForLevel(lv);
    const nextMin = xpForLevel(lv + 1);
    const pct = Math.min(100, Math.max(6, ((lastKnownXp - curMin) / Math.max(1, nextMin - curMin)) * 100));
    petXpFill.style.width = `${pct.toFixed(1)}%`;
  }
  refreshAccessoryBadge();
}
function maybeEvolve(xp) {
  if (xp == null) return;
  const lv = levelFromXp(xp);
  const prev = lastKnownLevel;
  lastKnownLevel = lv;
  paintLevelBadge(xp);
  if (prev != null && lv > prev) {
    const stage = evoStage(lv);
    celebrateEvo(lv, stage.badge);
  }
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
  petEl.style.setProperty("--pet-color", sk?.color || "#2f8f4e");
  if (sk?.sprite?.path && !window.__spriteSkin?.[sk.id]) await probeSpriteSkin(sk.id, sk.sprite);
  await applyRenderMode();
}

// ---- 彩蛋交互（T3.7）：连击摸头 / 头顶顺毛物理 / 双击记忆回溯 ----
let patCombo = 0;
let patResetTimer = null;
function pat(viaRub = false) {
  patCombo += 1;
  clearTimeout(patResetTimer);
  patResetTimer = setTimeout(() => { patCombo = 0; }, 4500);
  setAction(patCombo >= 3 ? "jump" : "celebrate", { hold: 2.5 });
  setMood(viaRub ? "shy" : patCombo >= 2 ? "excited" : "happy", { seconds: 4 });
  if (renderMode === "live2d") live2dExpression(viaRub ? "shy" : "joy");
  playPetTone("purr");
  bounce();
  pop();
  if (patCombo === 1) {
    playFx({ overlay: "hearts", color: "#fb7185", durationMs: 1400 });
    showBubble(viaRub ? "呜～顺毛好舒服，眼睛都要眯起来啦 ♥" : "呼噜呼噜～摸头很舒服，再摸摸我嘛", {});
  } else if (patCombo === 2) {
    playFx({ overlay: "hearts", color: "#f472b6", label: "好开心!", durationMs: 1600 });
    showBubble("嘿嘿～元气满满，有什么任务随时交给我！", {});
  } else {
    playFx({ overlay: "burst", color: "#f59e0b", label: `连击 ×${patCombo}`, durationMs: 1800 });
    showBubble(`摸头连击 ×${patCombo}！今天也要一起高能输出 ✨`, {});
  }
  scheduleHideBubble(2600);
}

async function doubleClickAction() {
  setAction("jump", { hold: 2 });
  playPetTone("pop");
  pop();
  const mem = await api.memory.retrieve(bot.id, "今天有什么开心或要紧的事");
  if (mem?.length) {
    showBubble(`我记得呢：${mem[0].content.slice(0, 60)}…`, { title: "记忆" });
    scheduleHideBubble(4200);
  } else {
    showBubble("你在叫我吗？试试在我头顶左右顺毛，或者右键换 5000+ 社区形象 🎨", {});
    scheduleHideBubble(3200);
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
  const curFraming = getPetFraming();
  const curLv = levelFromXp(lastKnownXp);
  const quickSkins = [...live2dSkins.slice(0, 3), ...spriteSkins.slice(0, 2)].slice(0, 4);
  const skinChipsHtml = quickSkins
    .map((s) => `<button type="button" class="pm-skin-chip ${activeId === s.id ? "on" : ""}" data-act="skin" data-skin="${esc(s.id)}"><span class="skin-dot" style="background:${esc(s.color || "#888")}"></span>${esc(s.name.split(/\s+/)[0])}</button>`)
    .join("");
  menu.innerHTML = `
    <div class="pm-head">
      <div class="pm-who">
        <b>${esc(bot?.name || "桌宠")}</b>
        <span class="pm-lv">Lv.${curLv}</span>
      </div>
      <button type="button" class="pm-frame-pill" data-act="framing" title="切换 Live2D 半身特写与全身站姿">
        ${curFraming === "portrait" ? "🖼️ 半身特写" : "🧍 全身站姿"}
      </button>
    </div>

    <div class="pm-tiles">
      <button type="button" class="pm-tile" data-act="chat"><span class="pm-ico">💬</span><span>快聊一句</span></button>
      <button type="button" class="pm-tile" data-act="region"><span class="pm-ico">✂️</span><span>框选截屏</span></button>
      <button type="button" class="pm-tile" data-act="screen"><span class="pm-ico">📸</span><span>看全屏</span></button>
      <button type="button" class="pm-tile" data-act="clip"><span class="pm-ico">📋</span><span>读剪贴板</span></button>
    </div>

    <div class="pm-sec">
      <div class="pm-label"><span>行动与走位</span><span>Alt+Shift+P</span></div>
      <div class="menu-item" role="menuitem" data-act="roam">
        <span class="mi-l"><span>🚶</span><span>自由漫游（桌面巡逻）</span></span>
        <span class="mi-r ${petRoaming ? "on" : ""}">${petRoaming ? "漫游中" : "已关闭"}</span>
      </div>
      <div class="menu-item" role="menuitem" data-act="follow">
        <span class="mi-l"><span>🎯</span><span>追我鼠标玩一会</span></span>
        <span class="mi-r">12s</span>
      </div>
      <div class="pm-seg-row">
        <button type="button" class="pm-mini" data-act="move" data-to="top-left">↖ 左上</button>
        <button type="button" class="pm-mini" data-act="move" data-to="center">◎ 居中</button>
        <button type="button" class="pm-mini" data-act="move" data-to="bottom-right">↘ 右下</button>
        <button type="button" class="pm-mini" data-act="move" data-to="edge-right">⇥ 贴边</button>
      </div>
      <div class="menu-item" role="menuitem" data-act="focus">
        <span class="mi-l"><span>🍅</span><span>${focusTimer ? "结束番茄专注" : "番茄专注陪伴"}</span></span>
        <span class="mi-r ${focusTimer ? "on" : ""}">${focusTimer ? "进行中" : "25m"}</span>
      </div>
    </div>

    <div class="pm-sec">
      <div class="pm-label"><span>形象与开关</span></div>
      <div class="pm-skins">
        ${skinChipsHtml}
        <button type="button" class="pm-skin-chip" data-act="gallery">🎨 5000+ 库</button>
      </div>
      <div class="pm-seg-row cols-3">
        <button type="button" class="pm-mini ${isAutoSpeakEnabled() ? "on" : ""}" data-act="autospeak">🔊 自动读</button>
        <button type="button" class="pm-mini ${isVoiceAutoSendEnabled() ? "on" : ""}" data-act="voiceauto">🎙️ 直发</button>
        <button type="button" class="pm-mini ${petFullscreenDodge ? "on" : ""}" data-act="fsdodge">🎬 全屏避</button>
      </div>
      <div class="pm-seg-row cols-3">
        <button type="button" class="pm-mini" data-act="stats">✨ 外观HUD</button>
        <button type="button" class="pm-mini" data-act="design">✍️ 改设计</button>
        <button type="button" class="pm-mini" data-act="pat">🫶 摸摸头</button>
      </div>
    </div>

    <div class="pm-sec">
      <div class="pm-label"><span>伙伴与成长</span></div>
      <div class="pm-seg-row cols-3">
        <button type="button" class="pm-mini" data-act="visit">🤝 去串门</button>
        <button type="button" class="pm-mini" data-act="visit-log">📜 拜访录</button>
        <button type="button" class="pm-mini" data-act="evolve-log">🌱 进化史</button>
      </div>
    </div>

    <div class="pm-foot">
      <button type="button" class="pm-mini" data-act="open">↗ 主窗</button>
      <button type="button" class="pm-mini" data-act="snooze">🙈 隐身10m</button>
      <button type="button" class="pm-mini danger" data-act="hide">藏起来</button>
    </div>`;
  document.body.appendChild(menu);
  if (typeof focusMenu === "function") focusMenu(menu);

  const closeMenu = () => {
    document.removeEventListener("pointerdown", onOutsideDown, true);
    menu.remove();
    syncPanelOpenClass();
  };
  const onOutsideDown = (ev) => {
    if (!menu.contains(ev.target)) closeMenu();
  };
  setTimeout(() => document.addEventListener("pointerdown", onOutsideDown, true), 0);

  menu.querySelectorAll("[data-act]").forEach((item) => {
    item.onclick = async (ev) => {
      ev.stopPropagation();
      const act = item.dataset.act;
      const argSkin = item.dataset.skin;
      const argTo = item.dataset.to;
      closeMenu();
      if (act === "design") {
        const line = await askInput(
          "一句话指挥/设计我",
          "去右下角 / 自己溜达 / 换成咕嘎 / 切全身 / 半小时后提醒我喝水",
          "去屏幕右下角待着",
        );
        if (!line?.trim()) return;
        bubble.classList.remove("hidden");
        bubbleInput.value = "";
        await send(line.trim());
      } else if (act === "chat") {
        openQuickChat();
      } else if (act === "region") {
        await captureRegionForBubble();
      } else if (act === "screen") {
        await captureScreenForBubble();
      } else if (act === "clip") {
        await readClipboardForBubble();
      } else if (act === "roam") {
        await togglePetRoam();
      } else if (act === "follow") {
        const r = await api.pets?.roam?.(bot.id, "follow-cursor", 12).catch(() => null);
        if (r?.ok) {
          playPetTone("pop");
          showBubble(r.message || "哈哈，开始追你鼠标啦！", { title: "逗宠模式" });
          scheduleHideBubble(2400);
        }
      } else if (act === "move" && argTo) {
        await api.pets?.move?.(bot.id, argTo).catch(() => null);
        playPetTone("pop");
      } else if (act === "framing") {
        const next = getPetFraming() === "portrait" ? "full" : "portrait";
        setPetFraming(next);
        playPetTone("pop");
        showBubble(next === "portrait" ? "已切到「半身特写」构图 ✨" : "已切到「全身站姿」构图", { title: "构图切换" });
        scheduleHideBubble(2000);
      } else if (act === "autospeak") {
        const next = !isAutoSpeakEnabled();
        setAutoSpeakEnabled(next);
        showBubble(next ? "已开启自动语音朗读（带 Live2D 真口型）" : "已关闭自动语音朗读");
        scheduleHideBubble(2200);
      } else if (act === "voiceauto") {
        const next = !isVoiceAutoSendEnabled();
        setVoiceAutoSendEnabled(next);
        showBubble(next ? "已开启语音转写后自动发送（免手模式）" : "已切回语音转写进输入框确认后再发");
        scheduleHideBubble(2400);
      } else if (act === "fsdodge") {
        const res = await api.pets?.fullscreenDodge?.(!petFullscreenDodge).catch(() => null);
        if (res) petFullscreenDodge = !!res.enabled;
        showBubble(petFullscreenDodge ? "已开启全屏视频/游戏自动淡出避让 🎬" : "已关闭全屏自动避让");
        scheduleHideBubble(2200);
      } else if (act === "pat") {
        pat();
      } else if (act === "focus") {
        toggleFocusTimer(25);
      } else if (act === "open") {
        await openMainSession();
      } else if (act === "visit") {
        const prefs = await api.pet.prefs(bot.id).catch(() => null);
        if (!prefs?.petVisit) {
          showBubble("多宠互访已关闭。到主窗「桌宠舞台」或设置里打开后再来。");
          scheduleHideBubble(3500);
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
      } else if (act === "skin" && argSkin) {
        await applySkin(argSkin);
        showBubble(`已换上「${SKINS.find((s) => s.id === argSkin)?.name || ""}」`);
        scheduleHideBubble(2000);
      } else if (act === "snooze") {
        await api.pets?.snooze?.(bot.id, 10);
      } else if (act === "hide") {
        await api.pets.hide(bot.id);
      }
    };
  });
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

function openQuickChat({ reset = false } = {}) {
  document.getElementById("pet-hud")?.remove();
  document.getElementById("pet-gallery")?.remove();
  document.getElementById("pet-panel")?.remove();
  bubble.classList.remove("hidden", "is-whisper");
  bubble.classList.add("is-chat");
  delete bubble.dataset.needs;
  bubbleConsent?.classList.add("hidden");
  setBubbleToolsOpen(false);
  if (bubbleInput) {
    bubbleInput.placeholder = `和 ${bot?.name || "桌宠"} 聊聊…`;
  }
  if (!reset && bubbleThread.length > 0) {
    bubble.classList.remove("is-compact-input");
    renderBubbleThread();
    bubbleActions.classList.toggle("hidden", !lastReplySession);
    if (bubbleOpen) bubbleOpen.style.display = lastReplySession ? "" : "none";
    if (bubbleClose) bubbleClose.style.display = "none";
    bubbleChips?.classList.add("hidden");
  } else {
    bubbleActions.classList.add("hidden");
    const greeting = activeAppProfile?.greeting || "你好，我在 👋 直接说任务，或点左侧 + 截屏/剪贴板。";
    bubbleText.innerHTML = `<span style="color:var(--pet-muted)">${esc(greeting)}</span>`;
    bubbleChips?.classList.add("hidden");
    bubbleClear?.classList.add("hidden");
    // 初态以极简液态玻璃胶囊呈现，零压迫感；发消息/贴图/点 + 时自然舒展
    bubble.classList.toggle("is-compact-input", !pendingAttachment);
  }
  updateContextHeader(activeAppProfile);
  bubble.classList.remove("arrive");
  void bubble.offsetWidth;
  bubble.classList.add("arrive");
  syncPanelOpenClass();
  void refreshActiveAppContext();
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
  const xp = Math.max(0, Number(petState?.xp) || 0);
  const level = levelFromXp(xp);
  const stage = evoStage(level);
  const curLvMin = xpForLevel(level);
  const nextLvMin = xpForLevel(level + 1);
  const barPct = Math.min(100, Math.max(4, ((xp - curLvMin) / Math.max(1, nextLvMin - curLvMin)) * 100));
  const curScale = getPetScale();
  const curAlpha = getPetAlpha();
  const curFraming = getPetFraming();
  const curSound = isSoundEnabled();
  const curAcc = isAccessoryEnabled();
  const curAutoSpeak = isAutoSpeakEnabled();
  card.innerHTML = `
    <div class="hud-head">
      <span class="hud-name">${esc(bot.name)}</span>
      <span class="hud-stage">${stage.badge}</span>
    </div>
    <div class="hud-kpis">
      <div class="hud-kpi"><b>Lv.${level}</b><span>当前等级</span></div>
      <div class="hud-kpi"><b>${mem.length}</b><span>长期记忆</span></div>
      <div class="hud-kpi"><b>${tasks.filter((t) => t.enabled).length}</b><span>启用例行</span></div>
    </div>
    <div class="hud-bar"><div class="hud-bar-fill" style="width:${barPct}%"></div></div>
    <div class="hud-row"><span>升级进度（→ Lv.${level + 1}）</span><b>${xp} / ${nextLvMin} XP</b></div>
    <div class="hud-row"><span>当前形象</span><b>${esc(SKINS.find((s) => s.id === bot.skinId)?.name || "默认 Live2D")}</b></div>
    <div class="hud-row"><span>运行状态</span><b data-hud="state">${esc(typeof statusLabelOf === "function" ? (statusLabelOf(petShownState()) || statusLabelOf("idle")) : "空闲")}</b></div>
    <div class="hud-ctrl">
      <span style="color:var(--pet-muted);font-size:12px">Live2D 构图</span>
      <div class="hud-seg" data-seg="framing">
        <button type="button" data-val="portrait" class="${curFraming === "portrait" ? "on" : ""}">半身特写</button>
        <button type="button" data-val="full" class="${curFraming === "full" ? "on" : ""}">全身站姿</button>
      </div>
    </div>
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
    <div class="hud-ctrl">
      <span style="color:var(--pet-muted);font-size:12px">声音 & 挂件</span>
      <div class="hud-seg" data-seg="toggles">
        <button type="button" data-toggle="sound" class="${curSound ? "on" : ""}">音效</button>
        <button type="button" data-toggle="autospeak" class="${curAutoSpeak ? "on" : ""}">自动朗读</button>
        <button type="button" data-toggle="acc" class="${curAcc ? "on" : ""}">${stage.accessory}</button>
      </div>
    </div>
    <div class="hud-actions">
      <button class="hud-btn hud-gallery">换形象</button>
      <button class="hud-btn hud-evolve">进化记录</button>
      <button class="hud-btn hud-close">关闭</button>
    </div>
    <div class="hud-foot">全局快捷键 Alt+Shift+P 唤起 · 输入 / 用技能 · 贴屏边探头</div>`;
  document.body.appendChild(card);
  syncPanelOpenClass();
  const close = () => { card.remove(); syncPanelOpenClass(); };
  card.querySelectorAll('[data-seg="framing"] button').forEach((b) => (b.onclick = () => {
    setPetFraming(b.dataset.val);
    card.querySelectorAll('[data-seg="framing"] button').forEach((x) => x.classList.toggle("on", x === b));
  }));
  card.querySelectorAll('[data-seg="scale"] button').forEach((b) => (b.onclick = () => {
    setPetScale(Number(b.dataset.val));
    card.querySelectorAll('[data-seg="scale"] button').forEach((x) => x.classList.toggle("on", x === b));
  }));
  card.querySelectorAll('[data-seg="alpha"] button').forEach((b) => (b.onclick = () => {
    setPetAlpha(Number(b.dataset.val));
    card.querySelectorAll('[data-seg="alpha"] button').forEach((x) => x.classList.toggle("on", x === b));
  }));
  card.querySelector('[data-toggle="sound"]').onclick = (e) => {
    const next = !isSoundEnabled();
    setSoundEnabled(next);
    e.currentTarget.classList.toggle("on", next);
    if (next) playPetTone("pop");
  };
  card.querySelector('[data-toggle="autospeak"]').onclick = (e) => {
    const next = !isAutoSpeakEnabled();
    setAutoSpeakEnabled(next);
    e.currentTarget.classList.toggle("on", next);
  };
  card.querySelector('[data-toggle="acc"]').onclick = (e) => {
    const next = !isAccessoryEnabled();
    setAccessoryEnabled(next);
    e.currentTarget.classList.toggle("on", next);
  };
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


// G5.5 / G7：宠物成长等级与进化阶段（与 core/pet-mind.ts 单一数据源严格对齐：xp = 100 * (level - 1)^2）
const EVO_STAGES = [
  { level: 1, name: "幼年", badge: "🌱 幼年", min: 0, accessory: "🌱" },
  { level: 4, name: "成长", badge: "✨ 成长", min: 900, accessory: "✨" },
  { level: 7, name: "资深", badge: "🔥 资深", min: 3600, accessory: "🕶️" },
  { level: 10, name: "传说", badge: "👑 传说", min: 8100, accessory: "👑" },
];
function levelFromXp(xp) { return Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 100)) + 1; }
function xpForLevel(level) {
  const lv = Math.max(1, Math.trunc(Number(level) || 1));
  return 100 * (lv - 1) * (lv - 1);
}
function evoStage(level) {
  let stage = EVO_STAGES[0];
  for (const st of EVO_STAGES) if (level >= st.level) stage = st;
  return stage;
}
function evoStageNext(level) {
  return EVO_STAGES.find((st) => st.level > level) || null;
}

// 升级/进化特效：Canvas 粒子烟花 + 和弦音效 + 光环 + 气泡提示
function celebrateEvo(level, stageName) {
  petEl.classList.remove("evo-ring");
  void petEl.offsetWidth;
  petEl.classList.add("evo-ring");
  setAction("celebrate", { hold: 4 });
  playPetTone("levelup");
  playFx({ overlay: "burst", color: "#fbbf24", label: `Lv.${level}!`, durationMs: 2400 });
  bounce();
  pop();
  showBubble(`✨ 升级进化！Lv.${level} ${stageName}`, { title: "成长升级" });
  scheduleHideBubble(4000);
}

async function openMainSession() {
  const remembered = petOwnSession(lastReplySession) ? lastReplySession : null;
  const sid = remembered || (await latestOwnSession());
  await api.window.openSession(sid);
  if (!sid) {
    showBubble("还没有可打开的会话，先聊一句吧～", {});
    scheduleHideBubble(2500);
  }
}

async function init() {
  const [bots, pets, skins] = await Promise.all([api.bots.list(), api.pets.list(), api.skins.list()]);
  bot = bots.find((b) => b.id === botId);
  SKINS = skins;
  if (!bot) return;
  // 初始化外观缩放、透明度、构图模式、微音效与等级徽章（0 XP 也常驻 Lv.1 + XP 微光条）
  setPetScale(getPetScale());
  setPetAlpha(getPetAlpha());
  setPetFraming(getPetFraming());
  setSoundEnabled(isSoundEnabled());
  const petInit = pets.find((x) => x.botId === botId);
  const initXp = Math.max(0, Number(petInit?.xp) || 0);
  lastKnownLevel = levelFromXp(initXp);
  paintLevelBadge(initXp);
  setupLayout();
  await refreshAppearance();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { refreshFrame(); scheduleNext(); }
  });

  // 同步宿主漫游与全屏避让状态
  api.pets?.roamStatus?.(bot.id)?.then((st) => {
    if (!st) return;
    setPetRoamingUi(!!st.roaming);
    petFullscreenDodge = st.fullscreenDodge !== false;
  }).catch(() => {});

  // 悬浮快捷动作条按钮绑定
  document.querySelectorAll("#pet-dock .dock-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const act = btn.dataset.dock;
      if (act === "chat") {
        if (bubble.classList.contains("hidden")) openQuickChat();
        else hideBubble();
      } else if (act === "region") void captureRegionForBubble();
      else if (act === "screen") void captureScreenForBubble();
      else if (act === "clip") void readClipboardForBubble();
      else if (act === "roam") void togglePetRoam();
      else if (act === "framing") {
        const next = getPetFraming() === "portrait" ? "full" : "portrait";
        setPetFraming(next);
        playPetTone("pop");
      } else if (act === "pat") pat(false);
      else if (act === "focus") toggleFocusTimer(25);
      else if (act === "stats") void showStatsHud();
      else if (act === "sound") {
        const next = !isSoundEnabled();
        setSoundEnabled(next);
        if (next) playPetTone("pop");
      } else if (act === "open") void openMainSession();
    });
  });
  bubblePin?.addEventListener("click", () => {
    setBubblePinned(!bubblePinned);
    playPetTone("pop");
  });
  bubbleClear?.addEventListener("click", () => clearBubbleThread());
  bubbleToolsToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !bubbleToolsPop?.classList.contains("hidden");
    setBubbleToolsOpen(!isOpen);
    playPetTone("pop");
  });
  bubble?.addEventListener("click", (e) => {
    if (!bubble.classList.contains("is-whisper")) return;
    if (e.target.closest("a, button")) return;
    if (lastReplySession && bubbleActions && !bubbleActions.classList.contains("hidden")) {
      openQuickChat();
    } else {
      hideBubble();
    }
  });
  bubbleRegionBtn?.addEventListener("click", () => { setBubbleToolsOpen(false); void captureRegionForBubble(); });
  bubbleShotBtn?.addEventListener("click", () => { setBubbleToolsOpen(false); void captureScreenForBubble(); });
  bubbleClipBtn?.addEventListener("click", () => { setBubbleToolsOpen(false); void readClipboardForBubble(); });
  petFocusBadge?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFocusTimer(25);
  });

  // 头顶顺毛抚摸物理（不按下鼠标仅在头顶区域往返滑过即可撸宠呼噜）
  let lastRubX = null;
  let lastRubDir = 0;
  let rubSwitches = 0;
  let rubDecayTimer = null;
  avatarEl.addEventListener("pointermove", (e) => {
    if (e.buttons !== 0 || petEl.classList.contains("dragging")) return;
    const rect = avatarEl.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    if (relY > 0.45) { lastRubX = null; return; }
    if (lastRubX !== null) {
      const dx = e.clientX - lastRubX;
      if (Math.abs(dx) >= 12) {
        const dir = dx > 0 ? 1 : -1;
        if (lastRubDir && dir !== lastRubDir) {
          rubSwitches += 1;
          petEl.classList.add("petting");
          clearTimeout(rubDecayTimer);
          rubDecayTimer = setTimeout(() => {
            rubSwitches = 0;
            petEl.classList.remove("petting");
          }, 900);
          if (rubSwitches >= 3) {
            rubSwitches = 0;
            pat(true);
          }
        }
        lastRubDir = dir;
        lastRubX = e.clientX;
      }
    } else {
      lastRubX = e.clientX;
    }
  });

  // 气泡快捷提示芯片（2×2 场景动态网格）
  bubbleChips?.querySelectorAll(".b-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const act = chip.dataset.action;
      if (act === "region") { void captureRegionForBubble(); return; }
      if (act === "screen") {
        const isCtx = chip.dataset.slot === "context";
        void captureScreenForBubble({
          autoSendPrompt: isCtx ? `请结合我当前屏幕截图，帮我${chip.textContent.trim()}，直接给出清晰重点。` : null,
        });
        return;
      }
      if (act === "clip") { void readClipboardForBubble(); return; }
      if (act === "gallery") { hideBubble(); void openGallery(); return; }
      if (act === "focus") { hideBubble(); toggleFocusTimer(25); return; }
      const p = chip.dataset.prompt;
      if (p) {
        bubbleInput.value = "";
        bubbleChips.classList.add("hidden");
        void send(p);
      }
    });
  });

  // 混合语音对讲（优先 MediaRecorder + 主进程本地 Whisper/云端 ASR，降级 Web Speech）
  let speechRec = null;
  let mediaRec = null;
  let mediaStream = null;
  let mediaChunks = [];
  let mediaAutoStop = null;
  const cleanupMediaRec = () => {
    if (mediaAutoStop) { clearTimeout(mediaAutoStop); mediaAutoStop = null; }
    if (mediaStream) {
      try { mediaStream.getTracks().forEach((t) => t.stop()); } catch {}
      mediaStream = null;
    }
    mediaRec = null;
    mediaChunks = [];
    bubbleMic?.classList.remove("recording");
  };
  bubbleMic?.addEventListener("click", async () => {
    if (mediaRec && mediaRec.state !== "inactive") {
      try { mediaRec.stop(); } catch { cleanupMediaRec(); }
      return;
    }
    if (speechRec) {
      try { speechRec.stop(); } catch {}
      speechRec = null;
      bubbleMic.classList.remove("recording");
      return;
    }
    cancelHideBubble();
    // 优先走内置 Whisper / ASR（Electron 下稳定可用）
    if (typeof api.voice?.transcribe === "function" && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined") {
      try {
        const granted = await api.voice.micAccess?.().catch(() => true);
        if (granted === false) throw new Error("麦克风权限未开启");
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStream = stream;
        const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : (MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "");
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mediaRec = rec;
        mediaChunks = [];
        bubbleMic.classList.add("recording");
        playPetTone("pop");
        rec.ondataavailable = (ev) => { if (ev.data?.size) mediaChunks.push(ev.data); };
        rec.onstop = async () => {
          const blob = new Blob(mediaChunks, { type: rec.mimeType || "audio/webm" });
          cleanupMediaRec();
          if (blob.size < 256) return;
          const prevPh = bubbleInput.placeholder;
          bubbleInput.placeholder = "正在转写语音…";
          try {
            const buf = await blob.arrayBuffer();
            const text = String(await api.voice.transcribe(buf, blob.type || "audio/webm") || "").trim();
            if (text) {
              bubbleInput.value = bubbleInput.value ? `${bubbleInput.value} ${text}` : text;
              bubbleInput.dispatchEvent(new Event("input"));
              if (isVoiceAutoSendEnabled()) bubbleSend.click();
              else bubbleInput.focus();
            }
          } catch (err) {
            if (typeof showInlineError === "function") {
              const el = showInlineError(bubble, "语音转写失败：" + (err?.message || err));
              if (el) bubbleInput.closest(".bubble-composer")?.before(el);
            }
          } finally {
            bubbleInput.placeholder = prevPh;
          }
        };
        rec.start();
        mediaAutoStop = setTimeout(() => { if (mediaRec && mediaRec.state !== "inactive") mediaRec.stop(); }, 30_000);
        return;
      } catch {
        cleanupMediaRec();
        /* 麦克风或 MediaRecorder 失败则自动降级 Web Speech */
      }
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, "当前环境无法开启麦克风听写，请检查系统麦克风权限。");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      return;
    }
    const rec = new SR();
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.continuous = false;
    speechRec = rec;
    bubbleMic.classList.add("recording");
    playPetTone("pop");
    const baseVal = bubbleInput.value ? bubbleInput.value + " " : "";
    rec.onresult = (ev) => {
      let transcript = "";
      for (let i = 0; i < ev.results.length; i++) transcript += ev.results[i][0].transcript;
      bubbleInput.value = baseVal + transcript;
      bubbleInput.dispatchEvent(new Event("input"));
    };
    rec.onerror = () => {
      bubbleMic.classList.remove("recording");
      speechRec = null;
    };
    rec.onend = () => {
      bubbleMic.classList.remove("recording");
      speechRec = null;
      if (isVoiceAutoSendEnabled() && bubbleInput.value.trim()) bubbleSend.click();
      else bubbleInput.focus();
    };
    try { rec.start(); } catch { bubbleMic.classList.remove("recording"); speechRec = null; }
  });

  // 文件 / 文本 / 链接拖拽径向动作轮盘
  let dragDepth = 0;
  const hasDroppable = (dt) => dt?.types && (dt.types.includes("Files") || dt.types.includes("text/plain") || dt.types.includes("text/uri-list"));
  const clearDropSlotHighlight = () => document.querySelectorAll(".drop-slot.drop-target").forEach((el) => el.classList.remove("drop-target"));

  petEl.addEventListener("dragenter", (e) => {
    if (!hasDroppable(e.dataTransfer)) return;
    e.preventDefault();
    dragDepth += 1;
    petEl.classList.add("drop-over");
  });
  petEl.addEventListener("dragover", (e) => {
    if (!hasDroppable(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    clearDropSlotHighlight();
    const slot = e.target.closest?.(".drop-slot");
    if (slot) slot.classList.add("drop-target");
  });
  petEl.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      petEl.classList.remove("drop-over");
      clearDropSlotHighlight();
    }
  });
  petEl.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    const pickedAct = e.target.closest?.(".drop-slot")?.dataset?.dropAct || "";
    petEl.classList.remove("drop-over");
    clearDropSlotHighlight();

    const files = Array.from(e.dataTransfer?.files || []);
    const droppedText = !files.length ? (e.dataTransfer?.getData("text/plain") || e.dataTransfer?.getData("text/uri-list") || "").trim() : "";
    if (!files.length && !droppedText) return;

    const paths = files
      .map((f) => {
        try { return api.files?.pathOf?.(f) || f.path || f.name; }
        catch { return f.path || f.name; }
      })
      .filter(Boolean);

    playPetTone("pop");
    playFx({ overlay: "spark", color: "#34a862", label: files.length ? "收到文件!" : "收到内容!", durationMs: 1400 });
    bounce();
    openQuickChat();
    bubbleChips?.classList.add("hidden");

    const targetDesc = paths.length
      ? (paths.length === 1 ? `文件：${paths[0]}` : `以下 ${paths.length} 个文件：\n${paths.join("\n")}`)
      : `以下内容：\n${droppedText.slice(0, 2000)}`;

    const promptByAct = {
      summary: `请帮我快速总结提炼核心重点（结构化要点输出）——${targetDesc}`,
      analyze: `请帮我深度分析并排查潜在问题、风险或可优化点——${targetDesc}`,
      memory: `请提炼其中最值得长期记住的关键结论/事实并记入记忆——${targetDesc}`,
      ask: `关于${targetDesc}\n我想问：`,
    };
    const finalPrompt = promptByAct[pickedAct] || `请帮我分析${targetDesc}`;

    if (pickedAct && pickedAct !== "ask") {
      bubbleInput.value = "";
      void send(finalPrompt);
    } else {
      if (paths.length) {
        bubbleText.innerHTML = `<div class="bubble-title">已收到 ${paths.length} 个文件</div><div>${paths.map((p) => `<code>${esc(p.split("/").pop() || p)}</code>`).join(" ")}</div>`;
      } else {
        bubbleText.innerHTML = `<div class="bubble-title">已收到拖入文本</div><div>${esc(droppedText.slice(0, 80))}${droppedText.length > 80 ? "…" : ""}</div>`;
      }
      bubbleInput.value = finalPrompt;
      bubbleInput.dispatchEvent(new Event("input"));
      bubbleInput.focus();
    }
  });

  // 单击 / 双击直觉分流：单击轻互动（逗宠 + 轻语短冒泡，不弹大框）；双击唤出精致对话冒泡
  let clickTimer = null;
  petEl.addEventListener("click", (e) => {
    if (e.target.closest("#pet-dock, #pet-focus-badge")) return;
    if (saying) return;
    if (clickTimer) {
      clearTimeout(clickTimer);
      clickTimer = null;
      e.stopPropagation();
      e.preventDefault();
      openQuickChat();
      return;
    }
    const cx = e.clientX;
    const cy = e.clientY;
    clickTimer = setTimeout(() => {
      clickTimer = null;
      if (statusEl.classList.contains("status-waiting")) {
        if (bubble.classList.contains("hidden") || bubble.dataset.needs !== "1") showNeedsYou();
        else hideBubble();
        return;
      }
      if (!bubble.classList.contains("hidden") && bubble.classList.contains("is-chat")) {
        hideBubble();
        return;
      }
      if (renderMode === "live2d") live2dTap(cx, cy);
      pat(false);
    }, 220);
  });

  // 切去别的桌面窗口时，若只是空态未钉住的胶囊输入框，轻盈自动收起
  window.addEventListener("blur", () => {
    if (
      !bubble.classList.contains("hidden") &&
      bubble.classList.contains("is-compact-input") &&
      !bubblePinned &&
      !saying &&
      activeConsents.size === 0 &&
      !pendingAttachment &&
      !bubbleInput?.value.trim()
    ) {
      hideBubble();
    }
  });

  bubbleSend.onclick = async () => {
    if (saying) {
      if (petSessionId && api.chat?.cancel) {
        try { await api.chat.cancel(petSessionId); } catch { /* ignore */ }
      }
      stopActiveSpeech();
      return;
    }
    const text = bubbleInput.value.trim();
    if (!text && !pendingAttachment) {
      if (typeof showInlineError === "function") {
        const el = showInlineError(bubble, "先写一句、截屏或贴图再发送");
        if (el) bubbleInput.closest(".bubble-composer")?.before(el);
      }
      bubbleInput.focus();
      return;
    }
    // 完整输入了内建斜杠指令时直接执行
    if (text.startsWith("/") && !pendingAttachment) {
      const exact = PET_BUILTIN_SLASH.find((x) => x.cmd === text.toLowerCase());
      if (exact) {
        await executeSlashItem(exact);
        return;
      }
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
    void updateSlashMenu();
  });
  bubbleInput.addEventListener("paste", (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type && it.type.startsWith("image/"));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPendingAttachment({ type: "image", dataUrl: reader.result, label: file.name || "粘贴的图片" });
        playPetTone("pop");
      }
    };
    reader.readAsDataURL(file);
  });
  bubbleInput.addEventListener("keydown", (e) => {
    if (slashMatches.length > 0 && !bubbleSlash?.classList.contains("hidden")) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        slashSelIdx = (slashSelIdx + 1) % slashMatches.length;
        renderSlashMenu();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        slashSelIdx = (slashSelIdx - 1 + slashMatches.length) % slashMatches.length;
        renderSlashMenu();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void executeSlashItem(slashMatches[slashSelIdx]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        hideSlashMenu();
        return;
      }
    }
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

  // 右键控制中心指令菜单（智能贴边钳位，点击外部或 Esc 关闭，告别 mouseleave 误关）
  petEl.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const old = document.getElementById("pet-menu");
    if (old) old.remove();
    const menu = buildContextMenu();
    syncPanelOpenClass();
    const mw = menu.offsetWidth || 272;
    const mh = menu.offsetHeight || 380;
    const left = Math.max(6, Math.min(e.clientX - mw / 2, window.innerWidth - mw - 6));
    const isTopAnchor = document.body.dataset.anchor === "top";
    const rawTop = isTopAnchor ? e.clientY + 8 : e.clientY - mh + 20;
    const top = Math.max(6, Math.min(rawTop, window.innerHeight - mh - 6));
    menu.style.left = Math.round(left) + "px";
    menu.style.top = Math.round(top) + "px";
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
  const syncPetH = () => {
    const h = petEl.offsetHeight;
    document.documentElement.style.setProperty("--pet-h", h + "px");
    const visualH = Math.round(petEl.getBoundingClientRect().height || h);
    if (visualH > 40) api.pets?.reportHeight?.(visualH);
  };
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

/** 拖动：按下宠物移动超过阈值即进入拖动（窗口由主进程跟随鼠标 + 摇晃眩晕物理），松手落地；拖动后的 click 不触发气泡 */
function setupDrag() {
  let down = null;
  let dragging = false;
  let suppressClick = false;
  let lastShakeX = 0;
  let lastShakeDir = 0;
  let shakeFlips = 0;
  let shakeWindowStart = 0;

  petEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("#pet-dock, #pet-focus-badge, .drop-slot")) return;
    down = { x: e.screenX, y: e.screenY };
    dragging = false;
    shakeFlips = 0;
    lastShakeX = e.screenX;
    lastShakeDir = 0;
    shakeWindowStart = Date.now();
    petEl.setPointerCapture(e.pointerId);
  });
  petEl.addEventListener("pointermove", (e) => {
    if (!down) return;
    if (!dragging) {
      if (Math.hypot(e.screenX - down.x, e.screenY - down.y) < 4) return;
      dragging = true;
      delete petEl.dataset.edge;
      api.pets.drag("start");
      petEl.classList.add("dragging");
      setAction("walk");
    } else {
      const dx = e.screenX - lastShakeX;
      if (Math.abs(dx) > 32) {
        const dir = dx > 0 ? 1 : -1;
        const now = Date.now();
        if (now - shakeWindowStart > 900) {
          shakeFlips = 0;
          shakeWindowStart = now;
        }
        if (lastShakeDir && dir !== lastShakeDir) shakeFlips += 1;
        lastShakeDir = dir;
        lastShakeX = e.screenX;
      }
    }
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
    if (shakeFlips >= 5) {
      shakeFlips = 0;
      setMood("dizzy", { seconds: 3.5 });
      playFx({ overlay: "dizzy", durationMs: 2600, label: "晕乎乎 @" });
      showBubble("呜哇～摇得眼冒金星啦 @﹏@", {});
      scheduleHideBubble(2600);
    } else {
      playPetTone("pop");
      setAction("jump", { hold: 1 });
    }
  };
  petEl.addEventListener("pointerup", end);
  petEl.addEventListener("pointercancel", end);
  window.addEventListener("blur", end);
  window.addEventListener("click", (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
}

init();
