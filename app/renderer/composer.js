// 输入框：@ 提及、实时消息、语音输入、输入工具条、朗读、连续语音对话
// ---- 输入框：自适应高度、添加图片、回到底部 ----
const inputEl = $("#input");
inputEl.addEventListener("input", () => {
  if (typeof clearInlineError === "function") clearInlineError("dock");
  // 忙时更新按钮 title（有字=停止并插话；空=仅停止）；外观始终 ■
  if (typeof pending !== "undefined" && pending.has(currentSession)) setSending();
  fitComposerInput();
});
$("#attach-btn").onclick = async () => {
  const blocks = await api.files.pick().catch((e) => { inlineAlert(errText(e)); return []; });
  blocks.forEach((b) => pendingAtt.push(b));
  renderPending();
};
const msgBox = $("#messages");
msgBox.addEventListener("scroll", () => {
  const away = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight > 200;
  $("#scroll-down").classList.toggle("hidden", !away);
});
$("#scroll-down").onclick = () => msgBox.scrollTo({ top: msgBox.scrollHeight, behavior: "smooth" });

// ---- 左栏：搜索开关、工具与设置菜单 ----
$("#search-toggle").onclick = () => {
  const box = $("#search-box");
  const show = box.classList.contains("hidden");
  if (typeof setPaneHidden === "function") setPaneHidden(box, !show);
  else box.classList.toggle("hidden");
  if (show) $("#search-input").focus();
};
$("#more-btn").onclick = (e) => {
  e.stopPropagation();
  const menu = $("#more-menu");
  const show = menu.classList.contains("hidden");
  if (typeof setPaneHidden === "function") setPaneHidden(menu, !show);
  else menu.classList.toggle("hidden");
  if (show && typeof focusMenu === "function") focusMenu(menu);
};
$("#more-adv-toggle")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const body = $("#more-adv-body");
  const btn = $("#more-adv-toggle");
  if (!body || !btn) return;
  const open = body.classList.toggle("hidden") === false;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.textContent = open ? "高级 ▴" : "高级 ▾";
});
$("#more-menu").addEventListener("click", (e) => {
  if (e.target.closest(".menu-group-toggle")) return;
  if (e.target.closest("button[role='menuitem'], #about-btn")) {
    if (typeof setPaneHidden === "function") setPaneHidden($("#more-menu"), true);
    else $("#more-menu").classList.add("hidden");
  }
});
document.addEventListener("click", (e) => {
  if (e.target.closest(".side-foot")) return;
  const menu = $("#more-menu");
  if (!menu || menu.classList.contains("hidden")) return;
  if (typeof setPaneHidden === "function") setPaneHidden(menu, true);
  else menu.classList.add("hidden");
});
setInterval(() => { if (!document.hidden && !pending.size) refreshBots(); }, 15_000);

// ---- @ 提及：Bot / 群 / 例行 / Connect ----
const mentionPop = document.createElement("div");
mentionPop.id = "mention-pop";
mentionPop.className = "hidden";
mentionPop.setAttribute("role", "listbox");
mentionPop.setAttribute("aria-label", "提及");
mentionPop.setAttribute("aria-hidden", "true");
$("#composer").appendChild(mentionPop);
let mentionItems = [], mentionIdx = 0;
let mentionCache = { routines: [], at: 0 };

async function refreshMentionCache() {
  if (Date.now() - mentionCache.at < 8_000) return;
  const botId = currentBot?.id;
  const routines = botId ? await api.tasks.list(botId).catch(() => []) : [];
  mentionCache = { routines, at: Date.now() };
}

function setMentionHidden(hidden) {
  if (typeof setPaneHidden === "function") setPaneHidden(mentionPop, !!hidden);
  else mentionPop.classList.toggle("hidden", !!hidden);
}

function mentionQuery() {
  const upto = inputEl.value.slice(0, inputEl.selectionStart);
  const m = upto.match(/(?:^|\s)@([^\s@]*)$/);
  return m ? m[1] : null;
}

function updateMention() {
  const q = mentionQuery();
  if (q === null) return setMentionHidden(true);
  const ql = q.toLowerCase();
  const items = [];
  for (const b of bots) {
    if (b.id === currentBot?.id) continue;
    if (!b.name.toLowerCase().includes(ql)) continue;
    items.push({ kind: "bot", id: b.id, name: b.name, sub: b.role || "bot", insert: `@${b.name} `, icon: avatarHtml(b) });
  }
  for (const g of (typeof groupList !== "undefined" ? groupList : [])) {
    if (!g.name.toLowerCase().includes(ql)) continue;
    items.push({ kind: "group", id: g.id, name: g.name, sub: "群聊", insert: `@群:${g.name} `, icon: "群" });
  }
  for (const t of mentionCache.routines || []) {
    if (!t.name.toLowerCase().includes(ql) && !`例行${t.name}`.includes(ql)) continue;
    items.push({ kind: "routine", id: t.id, name: t.name, sub: `例行 · ${routineWhen(t)}`, icon: "例", insert: `@例行:${t.name} ` });
  }
  const apps = [
    { name: "Connect", sub: "云密钥 / Webhook / MCP", insert: "@Connect ", icon: "连", open: () => vaultFlow() },
    { name: "例行", sub: "定时与试跑", insert: "@例行 ", icon: "例", open: () => tasksFlow() },
    { name: "模板", sub: "本地技能 / bot 模板", insert: "@模板 ", icon: "板", open: () => templatesBrowseFlow(currentBot) },
  ];
  for (const a of apps) {
    if (!a.name.toLowerCase().includes(ql) && !ql.includes(a.name.toLowerCase().slice(0, 2))) continue;
    items.push({ kind: "app", id: a.name, name: a.name, sub: a.sub, insert: a.insert, icon: a.icon, open: a.open });
  }
  mentionItems = items.slice(0, 10);
  if (!mentionItems.length) return setMentionHidden(true);
  mentionIdx = Math.min(mentionIdx, mentionItems.length - 1);
  const head = "Bot · 群 · 例行 · Connect";
  mentionPop.innerHTML = `<div class="mp-head">${head}</div>` + mentionItems.map((it, i) => `
    <div class="mp-item ${i === mentionIdx ? "on" : ""}" role="option" data-i="${i}">
      <span class="bot-avatar" style="width:24px;height:24px;font-size:13px">${it.icon}</span>
      <span class="mp-name">${esc(it.name)}</span><span class="mp-role">${esc(it.sub)}</span>
    </div>`).join("");
  mentionPop.querySelectorAll(".mp-item").forEach((el) => {
    el.onmousedown = (e) => { e.preventDefault(); pickMention(Number(el.dataset.i)); };
  });
  setMentionHidden(false);
  const stale = Date.now() - mentionCache.at >= 8_000;
  if (stale) {
    void refreshMentionCache().then(() => {
      if (mentionQuery() !== null && !mentionPop.classList.contains("hidden")) updateMention();
    });
  }
}

/** 把 @名字 写进输入框。拖 bot 进来和点提及菜单走同一句式 */
function insertBotMention(name) {
  const token = `@${name} `;
  const el = $("#input");
  if (!el || !name) return;
  const value = el.value;
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? start;
  const before = value.slice(0, start);
  const after = value.slice(end);
  const pad = before.length && !/\s$/.test(before) ? " " : "";
  const next = before + pad + token + after;
  setComposerInput(next, { focus: true });
  const caret = before.length + pad.length + token.length;
  el.setSelectionRange(caret, caret);
}

function pickMention(i) {
  const it = mentionItems[i];
  if (!it) return;
  const pos = inputEl.selectionStart;
  const upto = inputEl.value.slice(0, pos).replace(/@([^\s@]*)$/, it.insert);
  setComposerInput(upto + inputEl.value.slice(pos), { focus: true });
  inputEl.selectionStart = inputEl.selectionEnd = upto.length;
  setMentionHidden(true);
  if (it.kind === "app" && typeof it.open === "function") it.open();
  if (it.kind === "routine") {
    const t = mentionCache.routines.find((x) => x.id === it.id);
    if (t && currentBot) routineEditFlow(t, currentBot);
  }
  if (it.kind === "group" && typeof selectGroup === "function") {
    const g = groupList.find((x) => x.id === it.id);
    if (g) selectGroup(g);
  }
}

inputEl.addEventListener("input", () => { mentionIdx = 0; updateMention(); slashIdx = 0; updateSlash(); });
inputEl.addEventListener("click", () => { updateMention(); updateSlash(); });
inputEl.addEventListener("blur", () => setTimeout(() => { setMentionHidden(true); setSlashHidden(true); }, 120));
inputEl.addEventListener("keydown", (e) => {
  if (!slashPop.classList.contains("hidden")) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      slashIdx = (slashIdx + (e.key === "ArrowDown" ? 1 : -1) + slashMatches.length) % slashMatches.length;
      updateSlash();
      return;
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      e.stopImmediatePropagation();
      pickSlash(slashIdx);
      return;
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setSlashHidden(true);
      return;
    }
  }
  if (mentionPop.classList.contains("hidden")) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    mentionIdx = (mentionIdx + (e.key === "ArrowDown" ? 1 : -1) + mentionItems.length) % mentionItems.length;
    updateMention();
  } else if (e.key === "Enter" || e.key === "Tab") {
    e.preventDefault();
    e.stopImmediatePropagation();
    pickMention(mentionIdx);
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    setMentionHidden(true);
  }
}, true);

// ---- / 快捷斜杠指令面板 ----
const slashPop = document.createElement("div");
slashPop.id = "slash-pop";
slashPop.className = "hidden";
slashPop.setAttribute("role", "listbox");
slashPop.setAttribute("aria-label", "快捷指令");
slashPop.setAttribute("aria-hidden", "true");
$("#composer").appendChild(slashPop);
let slashMatches = [], slashIdx = 0;

function setSlashHidden(hidden) {
  if (typeof setPaneHidden === "function") setPaneHidden(slashPop, !!hidden);
  else slashPop.classList.toggle("hidden", !!hidden);
}

function slashQuery() {
  const val = inputEl.value;
  if (!val.startsWith("/")) return null;
  const pos = inputEl.selectionStart ?? val.length;
  const head = val.slice(0, pos);
  if (/\s/.test(head)) return null;
  return head.slice(1).toLowerCase();
}

function getSlashCommands() {
  const toast = (msg, tone) => { if (typeof studioToast === "function") studioToast(msg, tone); };
  const cmds = [
    {
      cmd: "/think",
      label: "深度思考",
      sub: thinkMode ? "当前已开启 · 点击关闭" : "先推理再回答，过程可展开",
      icon: "brain",
      run: () => {
        thinkMode = !thinkMode;
        localStorage.setItem("harness.think", thinkMode ? "1" : "0");
        renderComposerTools();
        toast(thinkMode ? "已开启深度思考" : "已关闭深度思考", "ok");
      },
    },
    {
      cmd: "/auto",
      label: "自动放行安全项",
      sub: "本线程权限设为「自动」",
      icon: "shield",
      run: () => { void setThreadPerm("auto"); },
    },
    {
      cmd: "/ask",
      label: "每次执行前询问",
      sub: "本线程权限设为「询问」",
      icon: "shield",
      run: () => { void setThreadPerm("ask"); },
    },
    {
      cmd: "/always",
      label: "几乎全部放行",
      sub: "本线程权限设为「放行」",
      icon: "shield",
      run: () => { void setThreadPerm("always"); },
    },
    {
      cmd: "/compact",
      label: "压缩当前上下文",
      sub: "把早期对话提炼为摘要，释放上下文窗口",
      icon: "archive",
      run: () => { void runCompactSession(); },
    },
    {
      cmd: "/new",
      label: "新开会话线程",
      sub: "为当前 Bot 开启一条全新对话 (⌘N)",
      icon: "plus",
      run: () => {
        if (typeof newThreadForCurrentBot === "function") {
          void newThreadForCurrentBot();
          toast("已开启新会话线程", "ok");
        }
      },
    },
    {
      cmd: "/browser",
      label: "切换内置浏览器",
      sub: "打开或收起 Bot 浏览器面板",
      icon: "globe",
      run: () => { document.getElementById("bb-toggle")?.click(); },
    },
    {
      cmd: "/kb",
      label: "本地知识库（RAG）",
      sub: "添加或检索本地文档/笔记/代码目录",
      icon: "archive",
      run: () => { if (typeof kbFlow === "function") kbFlow(); },
    },
    {
      cmd: "/meeting",
      label: "会议录音转写与纪要",
      sub: "导入音频自动转写，一键生成结构化会议纪要与待办分派",
      icon: "speak",
      run: () => { void meetingMinutesFlow(); },
    },
    {
      cmd: "/channels",
      label: "远程消息桥接（手机遥控）",
      sub: "接入 Telegram / 飞书 / 企业微信 / Slack 双向收发",
      icon: "radio",
      run: () => { if (typeof channelsFlow === "function") channelsFlow(); },
    },
    {
      cmd: "/models",
      label: "模型与供应商设置",
      sub: "管理模型、Coding CLI 与联网搜索源",
      icon: "sliders",
      run: () => { if (typeof modelsFlow === "function") modelsFlow(); },
    },
    {
      cmd: "/theme",
      label: "切换外观主题",
      sub: "跟随系统 / 暖纸浅色 / 曜石深色 (⌘⇧D)",
      icon: "sun",
      run: () => { if (typeof cycleTheme === "function") cycleTheme(); },
    },
    {
      cmd: "/details",
      label: "切换右侧详情",
      sub: "查看记忆、线程与工具配置 (⌘/)",
      icon: "command",
      run: () => { if (typeof toggleDetails === "function") toggleDetails(); },
    },
  ];
  return cmds;
}

function updateSlash() {
  const q = slashQuery();
  if (q === null) return setSlashHidden(true);
  const all = getSlashCommands();
  slashMatches = all.filter((c) => c.cmd.slice(1).includes(q) || c.label.toLowerCase().includes(q));
  if (!slashMatches.length) return setSlashHidden(true);
  slashIdx = Math.min(slashIdx, slashMatches.length - 1);
  const icoFn = typeof svgIcon === "function" ? svgIcon : () => "/";
  slashPop.innerHTML = `<div class="sp-head">快捷指令 · Enter 执行</div>` + slashMatches.map((c, i) => `
    <div class="sp-item ${i === slashIdx ? "on" : ""}" role="option" data-i="${i}">
      <span class="sp-ico">${icoFn(c.icon)}</span>
      <span class="sp-cmd">${esc(c.cmd)}</span>
      <span class="sp-label">${esc(c.label)}</span>
      <span class="sp-sub">${esc(c.sub)}</span>
    </div>`).join("");
  slashPop.querySelectorAll(".sp-item").forEach((el) => {
    el.onmousedown = (e) => { e.preventDefault(); pickSlash(Number(el.dataset.i)); };
  });
  setMentionHidden(true);
  setSlashHidden(false);
}

function pickSlash(i) {
  const item = slashMatches[i];
  if (!item) return;
  setComposerInput("", { focus: true });
  setSlashHidden(true);
  item.run();
}

// ---- 后台消息实时上屏（定时任务、bot 间问答、被 @ 回复）；进行中的轮次由 send() 结束时整体刷新 ----
let previewTimer = null;
api.onNewMessage((m) => {
  if (typeof dropTranscript === "function") dropTranscript(m.sessionId);
  if (!currentSession && !currentGroup && currentBot && b2bAsker(m.sessionId, currentBot.id)) {
    currentSession = m.sessionId;
    void loadSessionMessages(m.sessionId, true);
    return;
  }
  if (m.sessionId !== currentSession) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshBots, 400);
    return;
  }
  // 流式进行中：把乐观用户气泡对上存档 id，避免随后整页刷新时存档+乐观各画一条
  if (pending.has(m.sessionId)) {
    if (m.from === "user" && m.id != null) {
      const live = pending.get(m.sessionId);
      const text = msgText(m).trim();
      const opt = live?.nodes?.find((n) => n.classList?.contains("user") && !n.dataset.id
        && (n.querySelector(".bubble")?.textContent || "").trim() === text);
      if (opt) opt.dataset.id = String(m.id);
    }
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshBots, 400);
    return;
  }
  const box = $("#messages");
  box?.querySelectorAll(".live-wait").forEach((n) => n.remove());
  const existing = m.id != null ? box?.querySelector(`[data-id="${m.id}"]`) : null;
  if (existing) {
    const fresh = makeMsgEl(m);
    existing.replaceWith(fresh);
    followMessages();
  } else if (m.id === undefined || !existing) {
    appendMsg(m);
  }
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshBots, 400);
  if (typeof refreshContextMeter === "function") void refreshContextMeter();
});

// ---- 成员状态实时更新（主控分派时能看到谁在忙） ----
api.onStatus((st) => {
  liveStatus[st.botId] = st;
  const row = typeof botById === "function" ? botById(st.botId) : null;
  if (!(row && typeof patchBotRow === "function" && patchBotRow(row))) renderBotList();
  syncBusyAvatars();
  if (typeof syncInboundBusy === "function") syncInboundBusy();
});

// ---- 语音输入：录音 → OpenAI 兼容的 /audio/transcriptions → 填进输入框 ----
let recorder = null;
async function voiceConfigFlow() {
  const cur = await api.voice.config();
  const curTts = await api.voice.ttsConfig?.().catch(() => null);
  const voices = speechSynthesis.getVoices()
    .filter((v) => /^(zh|en)/i.test(v.lang) && !NOVELTY_VOICES.test(v.name))
    .sort((a, b) => Number(/^zh/i.test(b.lang)) - Number(/^zh/i.test(a.lang)));
  const savedVoice = localStorage.getItem("harness.ttsVoice") || "";
  const rate = Number(localStorage.getItem("harness.ttsRate") || 1.05);
  const ico = typeof svgIcon === "function" ? svgIcon("speak") : "声";
  const modal = sheet({
    icon: ico,
    title: "语音与会议转写",
    sub: "支持语音识别（STT）、拟真流式朗读（TTS）与会议录音转写；未配云接口时自动回退系统听写与系统语音。",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="d-sec mx-form">
      <h4>语音识别（STT · 麦克风 & 会议录音）
        <button class="ghost-btn" id="v-meeting-go" type="button">会议录音转写 ↗</button>
      </h4>
      <div class="mx-grid">
        <label>识别接口</label><input id="v-url" value="${esc(cur?.baseUrl || "")}" placeholder="https://api.siliconflow.cn/v1 或 OpenAI 兼容地址" />
        <label>识别模型</label><input id="v-model" value="${esc(cur?.model || "")}" placeholder="如 FunAudioLLM/SenseVoiceSmall 或 whisper-1" />
        <label>识别密钥</label><input id="v-key" type="password" placeholder="${cur?.apiKey ? "已保存，留空不修改" : "sk-..."}" />
      </div>
    </div>
    <div class="d-sec mx-form">
      <h4>拟真流式语音合成（TTS · 可选）</h4>
      <div class="mx-grid">
        <label>合成接口</label><input id="vt-url" value="${esc(curTts?.baseUrl || "")}" placeholder="可选：OpenAI / SiliconFlow / 本地 Kokoro / Edge-TTS 兼容 /v1" />
        <label>合成模型</label><input id="vt-model" value="${esc(curTts?.model || "")}" placeholder="tts-1 / FunAudioLLM/CosyVoice2-0.5B" />
        <label>音色名称</label><input id="vt-voice" value="${esc(curTts?.voice || "")}" placeholder="alloy / nova / FunAudioLLM/CosyVoice2-0.5B:alex" />
        <label>合成密钥</label><input id="vt-key" type="password" placeholder="${curTts?.apiKey ? "已保存，留空不修改" : "本地接口可留空"}" />
      </div>
      <div class="hint">留空则无缝使用下方系统语音按句流式播报，随时点击或说话可打断。</div>
    </div>
    <div class="d-sec mx-form">
      <h4>系统兜底朗读</h4>
      <div class="mx-grid">
        <label>系统音色</label><select id="v-voice" class="skin-select"><option value="">自动（按内容选中文 / 英文）</option>${voices.map((v) => `<option value="${esc(v.name)}" ${v.name === savedVoice ? "selected" : ""}>${esc(v.name)} · ${esc(v.lang)}</option>`).join("")}</select>
        <label>朗读语速</label><span class="v-rate"><input id="v-rate" type="range" min="0.7" max="1.8" step="0.05" value="${rate}" /><em>${rate.toFixed(2)}×</em><button class="ghost-btn" id="v-try" type="button">试听</button></span>
      </div>
    </div>
    <div class="actions"><button class="ghost-btn" id="v-cancel" type="button">取消</button><button class="primary-btn" id="v-save" type="button">保存</button></div>`;
  const $m = (s) => modal.querySelector(s);
  $m("#v-meeting-go")?.addEventListener("click", () => { closeModal(); void meetingMinutesFlow(); });
  $m("#v-rate").oninput = () => ($m(".v-rate em").textContent = `${Number($m("#v-rate").value).toFixed(2)}×`);
  $m("#v-try").onclick = () => {
    localStorage.setItem("harness.ttsVoice", $m("#v-voice").value);
    localStorage.setItem("harness.ttsRate", $m("#v-rate").value);
    speak("你好，我是你的助手。这是流式朗读效果试听。");
  };
  return new Promise((resolve) => {
    $m("#v-cancel").onclick = () => { closeModal(); resolve(false); };
    $m("#v-save").onclick = async () => {
      const baseUrl = $m("#v-url").value.trim();
      const model = $m("#v-model").value.trim();
      const key = $m("#v-key").value.trim();
      const wantsRemote = !!(baseUrl || model || key);
      if (wantsRemote && !baseUrl) return inlineAlert("填写识别接口");
      if (wantsRemote && !model) return inlineAlert("填写识别模型");
      if (wantsRemote && !key && !cur?.apiKey) return inlineAlert("填写识别密钥");
      localStorage.setItem("harness.ttsVoice", $m("#v-voice").value);
      localStorage.setItem("harness.ttsRate", $m("#v-rate").value);
      if (wantsRemote) {
        try {
          await api.voice.config({ baseUrl, model, apiKey: key || "__keep__" });
        } catch (e) {
          inlineAlert(errText(e));
          return;
        }
      }
      if (api.voice.ttsConfig) {
        const tUrl = $m("#vt-url").value.trim();
        const tModel = $m("#vt-model").value.trim();
        const tVoice = $m("#vt-voice").value.trim();
        const tKey = $m("#vt-key").value.trim();
        try {
          await api.voice.ttsConfig({ baseUrl: tUrl, model: tModel || "tts-1", voice: tVoice || "alloy", apiKey: tKey || (curTts?.apiKey ? "__keep__" : "") });
        } catch (e) {
          inlineAlert(errText(e));
          return;
        }
      }
      if (typeof studioToast === "function") studioToast("语音与朗读配置已保存", "ok");
      closeModal();
      resolve(!!(key || cur?.apiKey));
    };
  });
}
/** 环境配置：bot 记得的普通配置（明文）和加密密钥（只显示名称） */
async function envFlow() {
  const [entries, secretList] = await Promise.all([api.env.list(), api.secrets.list()]);
  const scopeOf = (e) => (e.botId ? `仅 ${e.botName || "已删除的 bot"}` : "所有 bot 共用");
  const modal = sheet({
    icon: "配",
    title: "环境配置",
    sub: "普通配置会在执行命令时注入。密钥加密留在本机，bot 看不到真值。",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="d-sec"><h4>环境变量</h4>
      ${entries.length ? entries.map((e) => `<div class="d-card"><div class="c-main"><div class="c-title">${esc(e.label || e.key)}</div><div class="c-sub">${esc(e.key)}=${esc(e.value)} · ${esc(scopeOf(e))}${e.note ? ` · ${esc(e.note)}` : ""}</div></div><button class="ghost-btn" type="button" data-env-del="${esc(e.key)}" data-env-bot="${esc(e.botId || "")}">删除</button></div>`).join("") : emptyHtml("还没有环境变量", "添加后，bot 执行命令时会带上这些变量。")}
      <div class="kv">
        <label>变量名</label><input id="env-key" placeholder="如 FEISHU_APP_ID" />
        <label>值</label><input id="env-value" />
        <label>名称</label><input id="env-label" placeholder="可选，如 飞书应用 ID" />
      </div>
      <div class="form-err" id="env-err"></div>
      <div class="actions"><button class="primary-btn" id="env-add" type="button">添加 / 更新（所有 bot 共用）</button></div>
    </div>
    <div class="d-sec"><h4>密钥</h4>
      <div class="hint">账号级保险库：本机所有 bot 都能用，交接不必再传凭据。真值加密，不会进对话。</div>
      ${secretList.length ? secretList.map((x) => {
        const by = x.botName ? ` · ${esc(x.botName)} 收录` : "";
        return `<div class="d-card"><div class="c-main"><div class="c-title">${esc(x.label || x.name)}</div><div class="c-sub">${esc(x.name)} · 全员可用 · ${esc(fmtTime(x.savedAt))}${by}${x.note ? ` · ${esc(x.note)}` : ""}</div></div><button class="ghost-btn" type="button" data-secret-del="${esc(x.name)}">删除</button></div>`;
      }).join("") : emptyHtml("还没有密钥", "bot 需要密码或令牌时，会弹出加密输入框让你填写。")}
    </div>
    <div class="actions"><button class="ghost-btn" id="env-close" type="button">关闭</button></div>`;
  const $m = (s) => modal.querySelector(s);
  $m("#env-close").onclick = closeModal;
  $m("#env-add").onclick = async () => {
    const key = $m("#env-key").value.trim(), value = $m("#env-value").value.trim();
    if (!key) return ($m("#env-err").innerHTML = errorHtml("填写变量名"));
    if (!value) return ($m("#env-err").innerHTML = errorHtml("填写值"));
    try { await api.env.set({ key, value, label: $m("#env-label").value.trim() || undefined }); envFlow(); }
    catch (e) { inlineAlert(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
  };
  modal.querySelectorAll("[data-env-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`删除环境变量 ${b.dataset.envDel}？用到它的命令会少这一项。`)) return;
    await api.env.remove(b.dataset.envDel, b.dataset.envBot || undefined);
    envFlow();
  }));
  modal.querySelectorAll("[data-secret-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`删除密钥 ${b.dataset.secretDel}？所有 bot 将无法再使用。`)) return;
    await api.secrets.remove(b.dataset.secretDel); envFlow();
  }));
}
async function toggleVoice() {
  const btn = $("#mic-btn");
  if (recorder) { recorder.stop(); return; }
  if (!(await api.voice.config())) { if (!(await voiceConfigFlow())) return; }
  if (!(await api.voice.micAccess())) return inlineAlert("没有麦克风权限：系统设置 → 隐私与安全性 → 麦克风，允许 Electron");
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return inlineAlert(`打不开麦克风：${e.message}`); }
  const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/mp4";
  const chunks = [];
  recorder = new MediaRecorder(stream, { mimeType: mime });
  const t0 = Date.now();
  const tick = setInterval(() => (btn.dataset.secs = `${Math.floor((Date.now() - t0) / 1000)}s`), 300);
  btn.classList.add("rec");
  btn.title = "点击结束录音";
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = async () => {
    clearInterval(tick);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    btn.classList.remove("rec");
    btn.classList.add("busy");
    btn.title = "识别中…";
    try {
      const buf = await new Blob(chunks, { type: mime }).arrayBuffer();
      const text = (await api.voice.transcribe(buf, mime.split(";")[0])).trim();
      if (text && typeof realmPresence !== "undefined" && realmPresence && typeof realmSend === "function" && !voiceMode) {
        await realmSend(text);
      } else if (text) {
        const el = $("#input");
        const at = el.selectionStart ?? el.value.length;
        el.value = el.value.slice(0, at) + text + el.value.slice(at);
        el.focus();
        el.dispatchEvent(new Event("input"));
      }
    } catch (e) {
      inlineAlert(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      btn.classList.remove("busy");
      btn.title = "语音输入（右键设置）";
      delete btn.dataset.secs;
    }
  };
  recorder.start();
}
$("#mic-btn").onclick = toggleVoice;
$("#mic-btn").oncontextmenu = (e) => { e.preventDefault(); voiceConfigFlow(); };

// bot 用 app.* / skill.* 改了软件数据：刷新侧栏和详情
api.onAppChanged(async () => {
  await refreshBots();
  if (!$("#details").classList.contains("hidden")) {
    if (currentGroup) renderGroupDetails(currentGroup);
    else if (currentBot) { currentBot = botById(currentBot.id) ?? currentBot; renderDetails(currentBot); }
  }
});

/* ======== 输入框工具条：深度思考 / 项目 / 自动朗读 / 语音对话 ======== */
function chatOpts() {
  return { think: thinkMode, projectId: sessionProject };
}

let threadPermMode = null; // null = 继承 bot
const PERM_LABEL = { ask: "询问 · 每次先问", auto: "自动 · 安全项放行", always: "放行 · 几乎全过" };

const GROUP_MODE_LABEL = { relay: "接力讨论", parallel: "并发头脑风暴", debate: "评审辩论" };

function renderComposerTools() {
  const box = $("#composer-tools");
  if (!box) return;
  const inRealm = typeof realmPresence !== "undefined" && !!realmPresence;
  const single = !!currentBot && !currentGroup && !inRealm;
  const inGroup = !!currentGroup && !inRealm;
  if (!single && !inGroup && !inRealm) { box.innerHTML = ""; return; }
  const proj = projectList.find((p) => p.id === sessionProject);
  const perm = threadPermMode || "ask";
  const gMode = currentGroup?.settings?.mode || "relay";
  box.innerHTML = `
    ${single ? `<button class="ct" data-ct="perm" title="本线程权限：询问 / 自动 / 放行。只改这一条对话，不改 bot 的默认。">${PERM_LABEL[perm] || PERM_LABEL.ask}<span class="ct-caret">▾</span></button>` : ""}
    ${inGroup ? `<button class="ct ${gMode !== "relay" ? "on" : ""}" data-ct="gmode" title="切换群聊协作模式：自由接力 / 并发头脑风暴 / 评审辩论">模式 · ${GROUP_MODE_LABEL[gMode] || GROUP_MODE_LABEL.relay}<span class="ct-caret">▾</span></button>` : ""}
    ${inGroup ? `<button class="ct" data-ct="gboard" title="把一条已定结论钉到本群共识白板，所有成员后续都会遵守">+ 共识</button>` : ""}
    ${single ? `<button class="ct" data-ct="demo" title="教我一遍：录制本机工具轨迹 → 技能 → 可选例行">教我一遍</button>` : ""}
    ${single ? `<button class="ct ${thinkMode ? "on" : ""}" data-ct="think" title="先推理再回答：DeepSeek 等会换用推理模型，思考过程可以展开看">深度思考</button>` : ""}
    ${single ? `<button class="ct ${proj ? "on" : ""}" data-ct="project" title="项目：一组对话共用的指令和资料">${proj ? esc(proj.name) : "项目"}<span class="ct-caret">▾</span></button>` : ""}
    ${inRealm ? "" : `<button class="ct ${autoSpeak ? "on" : ""}" data-ct="speak" title="回复完自动朗读">自动朗读</button>`}
    ${single || inRealm ? `<button class="ct ${voiceMode ? "on" : ""}" data-ct="voice" title="${inRealm ? "灵境语音：说完自动发送，用 TA 的音色回复，说完再听" : "连续语音对话：说完自动发送，回复读出来，读完接着听"}">${inRealm ? "灵境语音" : "语音对话"}</button>` : ""}
    ${single || inGroup ? `<button class="ct ctx-meter hidden" id="ctx-meter" type="button" title="当前会话上下文占用（点击一键压缩 /compact）"><span class="ctx-bar"><i class="ctx-fill"></i></span><span class="ctx-txt"></span></button>` : ""}`;
  box.querySelectorAll("[data-ct]").forEach((btn) => (btn.onclick = (e) => {
    const k = btn.dataset.ct;
    if (k === "demo") startDemoTeach(currentBot);
    if (k === "think") { thinkMode = !thinkMode; localStorage.setItem("harness.think", thinkMode ? "1" : "0"); renderComposerTools(); }
    if (k === "speak") { autoSpeak = !autoSpeak; localStorage.setItem("harness.autoSpeak", autoSpeak ? "1" : "0"); if (!autoSpeak) stopSpeak(); renderComposerTools(); }
    if (k === "voice") voiceMode ? stopVoiceMode() : startVoiceMode();
    if (k === "project") projectMenu(btn, e);
    if (k === "perm") threadPermMenu(btn);
    if (k === "gmode") groupModeMenu(btn);
    if (k === "gboard") { if (typeof promptAddGroupBoard === "function") void promptAddGroupBoard(); }
  }));
  const meter = box.querySelector("#ctx-meter");
  if (meter) meter.onclick = () => { void runCompactSession(); };
  void refreshDemoBanner();
  if (single && currentSession) void hydrateThreadPerm();
  if ((single || inGroup) && currentSession) void refreshContextMeter();
}

function groupModeMenu(anchor) {
  if (!currentGroup || typeof popMenu !== "function") return;
  const cur = currentGroup.settings?.mode || "relay";
  const mark = (m) => (cur === m ? " ✓" : "");
  const pick = async (mode) => {
    const g = currentGroup;
    if (!g) return;
    await api.groups.update(g.id, { settings: { ...(g.settings || {}), mode } });
    g.settings = { ...(g.settings || {}), mode };
    renderComposerTools();
    if (typeof studioToast === "function") studioToast(`群模式已切换为「${GROUP_MODE_LABEL[mode]}」`, "ok");
  };
  popMenu(anchor, [
    { html: `<b>接力讨论</b><span class="pf-sub">按 @ 或【交给】接力发言，适合逐步推进。${mark("relay")}</span>`, run: () => void pick("relay") },
    { html: `<b>并发头脑风暴</b><span class="pf-sub">全员同时独立输出观点再由主持人汇总，速度快 3 倍且不互相带偏。${mark("parallel")}</span>`, run: () => void pick("parallel") },
    { html: `<b>评审辩论</b><span class="pf-sub">鼓励挑刺、排查盲点与风险权衡，再由主持人定案。${mark("debate")}</span>`, run: () => void pick("debate") },
  ]);
}

const fmtCtxTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(Math.max(0, Math.round(n || 0))));

async function refreshContextMeter() {
  const el = document.getElementById("ctx-meter");
  if (!el || !currentSession || !api.sessions?.contextStats) return;
  const sid = currentSession;
  const st = await api.sessions.contextStats(sid).catch(() => null);
  if (!st || currentSession !== sid) return;
  if (!st.totalMessages) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  const pct = Math.min(100, Math.round((st.ratio || 0) * 100));
  el.classList.toggle("warn", pct >= 70 && pct < 90);
  el.classList.toggle("hot", pct >= 90);
  const fill = el.querySelector(".ctx-fill");
  if (fill) fill.style.width = `${Math.max(4, pct)}%`;
  const txt = el.querySelector(".ctx-txt");
  if (txt) txt.textContent = `${fmtCtxTok(st.liveTokens)} / ${fmtCtxTok(st.budgetTokens)}`;
  el.title = `当前未压缩上下文：约 ${st.liveTokens} / ${st.budgetTokens} tokens（${pct}%）· 共 ${st.liveMessages} 条活跃消息${st.compactedMessages ? `（已压缩 ${st.compactedMessages} 条）` : ""}。点击执行 /compact 一键压缩`;
}

async function runCompactSession() {
  if (!currentSession || !api.sessions?.compact) return;
  const toast = (m, t) => { if (typeof studioToast === "function") studioToast(m, t); };
  const meter = document.getElementById("ctx-meter");
  if (meter) meter.disabled = true;
  toast("正在压缩早期对话上下文…");
  try {
    const r = await api.sessions.compact(currentSession);
    if (r?.ok) {
      toast(`已压缩 ${r.compactedMessages} 条早期消息，释放约 ${fmtCtxTok(r.savedTokens)} tokens`, "ok");
      await refreshContextMeter();
    } else {
      toast(r?.reason || "当前消息较少，无需压缩", "warn");
    }
  } catch (err) {
    toast(`压缩失败：${err?.message || err}`, "warn");
  } finally {
    if (meter) meter.disabled = false;
  }
}

async function hydrateThreadPerm() {
  if (!currentSession || !api.sessions.models) return;
  const sid = currentSession;
  const info = await api.sessions.models(sid).catch(() => null);
  if (!info || currentSession !== sid) return;
  threadPermMode = info.permissionMode || info.botPermissionMode || "ask";
  const btn = $("#composer-tools [data-ct=perm]");
  if (btn) btn.innerHTML = `${PERM_LABEL[threadPermMode] || PERM_LABEL.ask}<span class="ct-caret">▾</span>`;
}

function threadPermMenu(anchor) {
  if (!currentSession || typeof popMenu !== "function") return;
  const cur = threadPermMode;
  const mark = (mode) => (cur === mode || (mode === null && (cur == null)) ? " ✓" : "");
  popMenu(anchor, [
    { html: `<b>询问 · 每次先问</b><span class="pf-sub">敏感操作都会先停下来等你。${mark("ask")}</span>`, run: () => setThreadPerm("ask") },
    { html: `<b>自动 · 安全项放行</b><span class="pf-sub">安全的命令可以自己过；危险操作仍会问。${mark("auto")}</span>`, run: () => setThreadPerm("auto") },
    { html: `<b>放行 · 几乎全过</b><span class="pf-sub">几乎都放行。你标过「禁止」或「先问」的仍然生效。${mark("always")}</span>`, run: () => setThreadPerm("always") },
    { html: `<b>用 bot 的默认</b><span class="pf-sub">清掉本线程覆盖${mark(null)}</span>`, run: () => setThreadPerm(null) },
  ]);
}

async function setThreadPerm(mode) {
  if (!currentSession || !api.threads?.patch) return;
  await api.threads.patch(currentSession, { permissionMode: mode });
  threadPermMode = mode;
  renderComposerTools();
  if (typeof refreshThreadChrome === "function") refreshThreadChrome();
  if (typeof studioToast === "function") {
    const label = mode ? (PERM_LABEL[mode] || mode) : "继承 Bot 默认";
    studioToast(`本线程权限已设为「${label}」`, "ok");
  }
}

/** 演示→技能→例行：入口 + 录制条 + 结束向导 */
async function startDemoTeach(bot) {
  if (!bot) return;
  const title = await askInput("演示标题", "例如：发周报 / 整理下载文件夹", "教我一遍");
  if (title == null) return;
  try {
    await api.demo.start(bot.id, { title: title.trim() || "教我一遍", sessionId: currentSession || undefined });
    await refreshDemoBanner();
    setComposerInput(
      `请开始录制演示「${title.trim() || "教我一遍"}」。我会按真实流程让你调用工具；结束后把轨迹存成技能，并可挂例行重跑。`,
      { focus: true, caret: "start" },
    );
  } catch (e) { inlineAlert(errText(e)); }
}

async function refreshDemoBanner() {
  const host = $("#composer");
  if (!host) return;
  const clearBars = () => host.querySelectorAll("#demo-banner").forEach((el) => el.remove());
  if (!currentBot || currentGroup) {
    clearBars();
    return;
  }
  // 先占位，避免 start + onAppChanged + renderComposerTools 并发 await 各插一条
  let bar = host.querySelector("#demo-banner");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "demo-banner";
    bar.hidden = true;
    host.insertBefore(bar, host.firstChild);
  }
  const s = await api.demo.status(currentBot.id).catch(() => null);
  const bars = [...host.querySelectorAll("#demo-banner")];
  bar = bars[0] ?? bar;
  bars.slice(1).forEach((el) => el.remove());
  if (!s) { bar.remove(); return; }
  bar.hidden = false;
  bar.innerHTML = `
    <span class="db-dot"></span>
    <span class="db-text">演示录制中「${esc(s.title || "未命名")}」· ${s.steps.length} 步</span>
    <button class="ghost-btn" data-d="status">状态</button>
    <button class="ghost-btn" data-d="cancel">取消</button>
    <button class="primary-btn" data-d="finish">完成并保存</button>`;
  bar.querySelector('[data-d="status"]').onclick = async () => {
    const cur = await api.demo.status(currentBot.id);
    inlineAlert(cur ? `已录 ${cur.steps.length} 步\n${cur.steps.slice(-8).map((x, i) => `${i + 1}. ${x.tool}`).join("\n") || "（还没有步骤）"}` : "没有进行中的演示");
  };
  bar.querySelector('[data-d="cancel"]').onclick = async () => {
    if (!confirm("取消演示并丢弃已录步骤？")) return;
    await api.demo.cancel(currentBot.id);
    refreshDemoBanner();
  };
  bar.querySelector('[data-d="finish"]').onclick = () => demoFinishWizard(currentBot);
}

async function demoFinishWizard(bot) {
  const s = await api.demo.status(bot.id).catch(() => null);
  if (!s) return inlineAlert("没有进行中的演示");
  if (!s.steps.length) return inlineAlert("还没有录到步骤。先让 bot 用工具走完流程再保存。");
  const modal = sheet({ icon: "演", title: "演示存成技能", sub: `${s.steps.length} 步 · 可挂例行并试跑` });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="mx-form mx-grid">
      <label>技能名</label><input id="df-name" value="${esc(s.title || "")}" placeholder="流程名称" />
      <label>描述</label><textarea id="df-desc" rows="2" placeholder="bot 何时使用这个技能">${esc(`根据演示录制的可复用流程`)}</textarea>
      <label>挂例行</label><span class="mx-row">
        <select id="df-sched" class="skin-select">
          <option value="">先不挂</option>
          <option value="day">每天 09:00</option>
          <option value="work">工作日 09:00</option>
          <option value="in30">30 分钟后试一次</option>
          <option value="cron">自定义 cron</option>
        </select>
        <input id="df-cron" placeholder="0 9 * * 1-5" style="display:none" />
      </span>
      <label></label><label class="chk"><input id="df-hook" type="checkbox" disabled /> 例行开通入站 Webhook（需先选挂例行）</label>
      <label></label><label class="chk"><input id="df-test" type="checkbox" checked /> 保存后立刻试跑一遍</label>
    </div>
    <div class="tk-err"></div>
    <div class="actions"><button class="ghost-btn" id="df-cancel">返回录制</button><button class="primary-btn" id="df-ok">保存</button></div>`;
  const sched = body.querySelector("#df-sched");
  const hook = body.querySelector("#df-hook");
  const syncHook = () => {
    const on = !!sched.value;
    hook.disabled = !on;
    if (!on) hook.checked = false;
    hook.parentElement.classList.toggle("dim", !on);
  };
  sched.onchange = () => {
    body.querySelector("#df-cron").style.display = sched.value === "cron" ? "" : "none";
    syncHook();
  };
  syncHook();
  body.querySelector("#df-cancel").onclick = closeModal;
  body.querySelector("#df-ok").onclick = async () => {
    const err = body.querySelector(".tk-err");
    const name = body.querySelector("#df-name").value.trim();
    if (!name) { showInlineError(err, "填技能名"); return; }
    const v = sched.value;
    if (hook.checked && !v) { showInlineError(err, "开通 Webhook 请先选择挂例行"); return; }
    const opts = {
      name,
      description: body.querySelector("#df-desc").value.trim(),
      webhook: hook.checked && !!v,
      testNow: body.querySelector("#df-test").checked,
      sessionId: currentSession || undefined,
    };
    if (v === "day") opts.cron = "0 9 * * *";
    else if (v === "work") opts.cron = "0 9 * * 1-5";
    else if (v === "in30") opts.in = "30m";
    else if (v === "cron") opts.cron = body.querySelector("#df-cron").value.trim();
    try {
      const r = await api.demo.finish(bot.id, opts);
      closeModal();
      await refreshDemoBanner();
      if (currentBot) renderDetails(currentBot);
      const bits = [`已保存技能「${r.skill.name}」`];
      if (r.task) bits.push(`并挂例行「${r.task.name}」`);
      if (r.webhookReady) bits.push("Webhook 已开通（例行面板点入站复制地址）");
      if (opts.testNow) bits.push("正在试跑");
      inlineAlert(bits.join("，"));
    } catch (e) { showInlineError(err, errText(e)); }
  };
}

api.onAppChanged?.((what) => { if (what === "demo" || !what) void refreshDemoBanner(); });

/** 浮在按钮上方的小菜单 */
function popMenu(anchor, items) {
  document.querySelector(".pop-float")?.remove();
  const menu = document.createElement("div");
  menu.className = "pop-float";
  menu.innerHTML = items.map((it, i) => it === "-" ? `<div class="pf-sep"></div>` : `<button data-i="${i}" class="${it.on ? "on" : ""}${it.disabled ? " disabled" : ""}" ${it.disabled ? "disabled" : ""}>${it.html}</button>`).join("");
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)}px`;
  const above = r.top - menu.offsetHeight - 6;
  menu.style.top = `${above >= 8 ? above : Math.min(r.bottom + 6, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.querySelectorAll("button").forEach((b) => (b.onclick = () => {
    const it = items[Number(b.dataset.i)];
    if (!it || it.disabled || typeof it.run !== "function") return;
    menu.remove();
    it.run();
  }));
  setTimeout(() => document.addEventListener("click", function off(ev) {
    if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener("click", off); }
  }), 0);
}

async function projectMenu(btn) {
  projectList = await api.projects.list().catch(() => []);
  const pick = async (id) => {
    sessionProject = id;
    if (currentSession && (await api.sessions.get(currentSession).catch(() => null))) await api.projects.setForSession(currentSession, id);
    renderComposerTools();
  };
  popMenu(btn, [
    { html: "不使用项目", on: !sessionProject, run: () => pick(null) },
    ...projectList.map((p) => ({ html: `${esc(p.name)}<span class="pf-sub">${p.files.length ? `${p.files.length} 份资料` : ""}</span>`, on: p.id === sessionProject, run: () => pick(p.id) })),
    "-",
    { html: "＋ 新建项目…", run: () => projectsFlow({ create: true }) },
    { html: "管理项目与自定义指令…", run: () => projectsFlow() },
  ]);
}
api.projects.list().then((l) => { projectList = l; renderComposerTools(); }).catch(() => {});

/* ======== 朗读：系统语音（不需要任何 Key） ======== */
let speakToken = 0;
let speakingBtn = null;
function speakableText(text) {
  return String(text ?? "")
    .replace(/```[\s\S]*?(```|$)/g, "（代码略）")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\[\d{1,2}\]/g, "")
    .replace(/^[#>\-*\s|]+/gm, "")
    .replace(/[*_~|]+/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
/** macOS 自带的音效类声音，不适合朗读 */
const NOVELTY_VOICES = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;

function pickVoice(text) {
  const voices = speechSynthesis.getVoices();
  const saved = localStorage.getItem("harness.ttsVoice");
  const zh = /[\u4e00-\u9fa5]/.test(text);
  const fit = (v) => (zh ? /^zh/i.test(v.lang) : /^en/i.test(v.lang));
  const preferred = ["Tingting", "婷婷", "Samantha", "Meijia", "美佳"];
  return voices.find((v) => v.name === saved && fit(v))
    ?? preferred.map((n) => voices.find((v) => fit(v) && v.name.includes(n))).find(Boolean)
    ?? voices.find((v) => fit(v) && /^zh-CN/i.test(v.lang)) ?? voices.find(fit) ?? null;
}
speechSynthesis.getVoices();
let activeTtsAudio = null;
let streamSpeakBuf = "";
let streamSpeakQueue = [];
let streamSpeaking = false;

function stopSpeak() {
  speakToken++;
  speechSynthesis.cancel();
  if (activeTtsAudio) {
    try { activeTtsAudio.pause(); activeTtsAudio.src = ""; } catch { /* ignore */ }
    activeTtsAudio = null;
  }
  streamSpeakBuf = "";
  streamSpeakQueue = [];
  streamSpeaking = false;
  speakingBtn?.classList.remove("on");
  speakingBtn = null;
}

/** 播放单句：优先调用已配置的拟真 TTS 接口（OpenAI / Kokoro / Edge-TTS 兼容），未配置或失败无缝回退系统语音 */
function playSingleSentence(sentence, token, { voice, rate, lang }) {
  return new Promise(async (resolve) => {
    if (token !== speakToken || !sentence) return resolve();
    if (api.voice?.synthesize) {
      const r = await api.voice.synthesize(sentence).catch(() => null);
      if (token !== speakToken) return resolve();
      if (r?.ok && r.dataUrl) {
        const audio = new Audio(r.dataUrl);
        activeTtsAudio = audio;
        audio.playbackRate = Math.min(1.6, Math.max(0.7, rate || 1.0));
        audio.onended = () => { if (activeTtsAudio === audio) activeTtsAudio = null; resolve(); };
        audio.onerror = () => { if (activeTtsAudio === audio) activeTtsAudio = null; resolve(); };
        audio.play().catch(() => resolve());
        return;
      }
    }
    const u = new SpeechSynthesisUtterance(sentence);
    if (voice) u.voice = voice;
    u.lang = lang;
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

/** 按句切开逐句流式播报；支持随时打断（stopSpeak） */
function speak(text, { onEnd, btn } = {}) {
  stopSpeak();
  const clean = speakableText(text);
  if (!clean) { onEnd?.(); return; }
  const token = speakToken;
  const parts = clean.match(/[^。！？!?\n.]+[。！？!?\n.]*/g)?.map((x) => x.trim()).filter(Boolean) ?? [clean];
  const voice = pickVoice(clean);
  const rate = Number(localStorage.getItem("harness.ttsRate") || 1.05);
  const lang = voice?.lang ?? (/[\u4e00-\u9fa5]/.test(clean) ? "zh-CN" : "en-US");
  speakingBtn = btn ?? null;
  btn?.classList.add("on");
  (async () => {
    for (const part of parts) {
      if (token !== speakToken) return;
      await playSingleSentence(part, token, { voice, rate, lang });
    }
    if (token === speakToken) {
      btn?.classList.remove("on");
      if (speakingBtn === btn) speakingBtn = null;
      onEnd?.();
    }
  })();
}

/** 流式回复到达时实时按句入队播报（低延迟首句出声 + 随时打断） */
function streamSpeakPush(delta) {
  if (!autoSpeak && !voiceMode) return;
  if (!delta) return;
  streamSpeakBuf += delta;
  const m = streamSpeakBuf.match(/^([\s\S]*?[。！？!?\n])([\s\S]*)$/);
  if (!m) return;
  const sentence = speakableText(m[1]);
  streamSpeakBuf = m[2] || "";
  if (sentence && sentence.length >= 2) {
    streamSpeakQueue.push(sentence);
    void drainStreamSpeak();
  }
}

async function drainStreamSpeak() {
  if (streamSpeaking || !streamSpeakQueue.length) return;
  streamSpeaking = true;
  const token = speakToken;
  const rate = Number(localStorage.getItem("harness.ttsRate") || 1.05);
  while (streamSpeakQueue.length && token === speakToken) {
    const s = streamSpeakQueue.shift();
    const voice = pickVoice(s);
    const lang = voice?.lang ?? (/[\u4e00-\u9fa5]/.test(s) ? "zh-CN" : "en-US");
    await playSingleSentence(s, token, { voice, rate, lang });
  }
  streamSpeaking = false;
}

/** 会议录音导入 → 自动转写 → 一键生成结构化纪要与待办分派 */
async function meetingMinutesFlow() {
  if (!api.voice?.pickAudio || !api.voice?.transcribeFile) return;
  const ico = typeof svgIcon === "function" ? svgIcon("speak") : "录";
  const modal = sheet({
    icon: ico,
    title: "会议录音转写与纪要",
    sub: "支持 MP3 / M4A / WAV / WEBM / OGG；自动转写后可一键交由当前 Bot 或群聊提炼纪要与待办",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  let transcript = "";
  let fileName = "";
  let statusMsg = "";
  let busy = false;

  const render = () => {
    body.innerHTML = `
      <div class="d-sec">
        <div class="d-card">
          <div class="c-main">
            <div class="c-title">${fileName ? esc(fileName) : "选择会议录音文件"}</div>
            <div class="c-sub">使用已配置的语音识别接口（右键麦克风可配 OpenAI Whisper / SiliconFlow SenseVoice），或自动尝试本机 whisper CLI。</div>
          </div>
          <button type="button" class="primary-btn" id="mt-pick" ${busy ? "disabled" : ""}>${busy ? "转写中…" : "选择音频并转写"}</button>
        </div>
        ${statusMsg ? noticeLine(statusMsg) : ""}
      </div>
      <div class="d-sec">
        <h4>转写文本（可手动微调）</h4>
        <textarea id="mt-text" rows="8" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid var(--border);font:inherit" placeholder="转写后的会议全文会显示在这里，也可以直接粘贴会议速记…">${esc(transcript)}</textarea>
        <div class="actions" style="margin-top:10px">
          <button type="button" class="ghost-btn" id="mt-copy" ${transcript ? "" : "disabled"}>复制转写稿</button>
          <button type="button" class="primary-btn" id="mt-send">生成结构化纪要与待办 ↗</button>
        </div>
      </div>`;
    body.querySelector("#mt-text")?.addEventListener("input", (e) => { transcript = e.target.value; });
    body.querySelector("#mt-pick")?.addEventListener("click", async () => {
      const p = await api.voice.pickAudio();
      if (!p) return;
      fileName = p.split("/").pop() || p;
      busy = true;
      statusMsg = "正在转写录音，请稍候…";
      render();
      try {
        const r = await api.voice.transcribeFile(p);
        transcript = r.text || "";
        statusMsg = `转写完成（引擎：${r.engine}，共 ${transcript.length} 字）`;
      } catch (e) {
        statusMsg = errText(e);
      } finally {
        busy = false;
        render();
      }
    });
    body.querySelector("#mt-copy")?.addEventListener("click", () => {
      api.system?.copy?.(transcript);
      if (typeof studioToast === "function") studioToast("已复制会议转写稿", "ok");
    });
    body.querySelector("#mt-send")?.addEventListener("click", () => {
      const raw = (body.querySelector("#mt-text")?.value || "").trim();
      if (!raw) return inlineAlert("请先转写录音或粘贴会议记录");
      closeModal();
      const prompt = `请根据以下会议转写记录${fileName ? `（${fileName}）` : ""}，输出一份清晰的结构化会议纪要：\n1. **会议核心结论**（3–5 句总结）\n2. **已达成决策**（清单）\n3. **行动项与负责人**（表格：事项 / 负责人 / 截止时间 / 优先级）\n4. **未决问题与风险**\n\n---\n【会议转写全文】\n${raw.slice(0, 18000)}`;
      setComposerInput(prompt, { focus: true });
      send();
    });
  };
  render();
}
function toggleSpeak(text, btn) {
  if (speakingBtn === btn) return stopSpeak();
  speak(text, { btn });
}

/** 一轮回复结束：开了自动朗读或语音对话就读最后一条回复，语音对话读完接着听 */
async function onReplyDone(sid) {
  if (sid !== currentSession || currentGroup || (!autoSpeak && !voiceMode)) return;
  const { msgs } = await api.messages.page(sid, { limit: 6 }).catch(() => ({ msgs: [] }));
  const last = msgs.findLast((m) => m.role === "assistant" && m.kind !== "event");
  const text = last ? msgText(last).replace(/```tool[\s\S]*?```/g, "") : "";
  if (voiceMode) {
    // 半双工：朗读期间不听（listenTurn 只在 onEnd 后开）
    if (vc.rec?.state === "recording") { vc.forceStop = true; try { vc.rec.stop(); } catch { /* */ } }
    noteCallStep("朗读回复");
    setVoiceBar("speaking");
    speak(text, { onEnd: () => voiceMode && listenTurn() });
  } else speak(text);
}

/* ======== 连续语音对话：听 → 自动断句 → 识别 → 发送 → 朗读 → 再听（半双工：bot 说话时麦克风停） ======== */
const vc = { stream: null, rec: null, ctx: null, forceStop: false };
const callLog = { startedAt: 0, connected: false, steps: [], decisions: [] };
function noteCallStep(name) {
  if (!voiceMode || !name) return;
  if (!callLog.steps.includes(name)) callLog.steps.push(name);
}
function noteCallDecision(action, decision, viaVoice) {
  if (!voiceMode) return;
  callLog.decisions.push({ action: String(action || "").slice(0, 60), decision: String(decision || ""), viaVoice: !!viaVoice });
}
function voiceWord() {
  return typeof statusLabelOf === "function" ? (statusLabelOf("voice") || "通话中") : "通话中";
}
function setVoiceBar(state, extra = "") {
  const bar = $("#voice-bar");
  if (!voiceMode) {
    if (typeof setPaneHidden === "function") setPaneHidden(bar, true);
    else bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  const inRealm = typeof realmPresence !== "undefined" && !!realmPresence;
  const word = voiceWord();
  const label = {
    listening: inRealm ? `${word} · 在听 ${realmPresence.name}，说完停一下会发送` : `${word} · 在听，批准只说「是 / 否」`,
    transcribing: `${word} · 识别中`,
    thinking: inRealm ? `${word} · ${realmPresence.name}` : word,
    speaking: inRealm ? `${word} · 正在用 ${realmPresence.name} 的声音说` : `${word} · 正在朗读`,
  }[state] ?? state;
  bar.className = `vb-${state}`;
  bar.setAttribute("aria-hidden", "false");
  bar.innerHTML = `<span class="vb-orb"><i></i></span><span class="vb-label">${esc(label)}</span>${extra}<span class="vb-level"><i></i></span>
    ${state === "listening" ? `<button class="ghost-btn" data-vb="done">说完了</button>` : ""}
    ${state === "speaking" ? `<button class="ghost-btn" data-vb="interrupt">打断</button>` : ""}
    <button class="ghost-btn" data-vb="exit">挂断</button>`;
  bar.querySelectorAll("[data-vb]").forEach((b) => (b.onclick = () => {
    if (b.dataset.vb === "exit") stopVoiceMode();
    if (b.dataset.vb === "done" && vc.rec?.state === "recording") { vc.forceStop = true; vc.rec.stop(); }
    if (b.dataset.vb === "interrupt") {
      stopSpeak();
      if (typeof stopRealmAudio === "function") stopRealmAudio();
      listenTurn();
    }
  }));
}

function voiceBindChoice() {
  return new Promise((resolve) => {
    const modal = sheet({
      icon: "声",
      title: "还没配音色",
      sub: "可以先去绑定。继续的话，这次回复只有文字。",
      body: `<div class="actions"><button type="button" class="ghost-btn" id="vb-text">继续，只要文字</button><button type="button" class="primary-btn" id="vb-bind">去绑定</button></div>`,
    });
    const finish = (bind) => { closeModal(); resolve(bind); };
    modal.querySelector("#vb-text").onclick = () => finish(false);
    modal.querySelector("#vb-bind").onclick = () => finish(true);
    const x = modal.querySelector(".mx-close");
    if (x) x.onclick = () => finish(false);
  });
}

async function startVoiceMode() {
  const inRealm = typeof realmPresence !== "undefined" && !!realmPresence;
  if ((!currentBot || currentGroup) && !inRealm) return;
  if (inRealm && realmPresence.voice?.status !== "ready") {
    const bind = await voiceBindChoice();
    if (bind) return typeof realmVoiceBindFlow === "function" && realmVoiceBindFlow(realmPresence);
  }
  if (!(await api.voice.config())) { if (!(await voiceConfigFlow())) return; }
  if (!(await api.voice.micAccess())) return inlineAlert("没有麦克风权限：系统设置 → 隐私与安全性 → 麦克风，允许 Electron");
  try { vc.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { return inlineAlert(`打不开麦克风：${e.message}`); }
  voiceMode = true;
  if (currentBot && typeof patchBotRow === "function") patchBotRow(currentBot);
  if (typeof syncBusyAvatars === "function") syncBusyAvatars();
  callLog.startedAt = Date.now();
  callLog.connected = true;
  callLog.steps = [];
  callLog.decisions = [];
  renderComposerTools();
  if (typeof realmPresence !== "undefined" && realmPresence && typeof renderRealmHeader === "function") renderRealmHeader();
  listenTurn();
}

async function stopVoiceMode() {
  const wasConnected = callLog.connected;
  const durationMs = callLog.startedAt ? Date.now() - callLog.startedAt : 0;
  const steps = [...callLog.steps];
  const decisions = [...callLog.decisions];
  const sid = currentSession;
  const botId = currentBot?.id;
  voiceMode = false;
  if (botId && typeof botById === "function" && typeof patchBotRow === "function") {
    const row = botById(botId);
    if (row) patchBotRow(row);
  }
  if (typeof syncBusyAvatars === "function") syncBusyAvatars();
  callLog.connected = false;
  stopSpeak();
  if (typeof stopRealmAudio === "function") stopRealmAudio();
  if (vc.rec?.state === "recording") vc.rec.stop();
  vc.ctx?.close().catch(() => {});
  vc.stream?.getTracks().forEach((t) => t.stop());
  Object.assign(vc, { stream: null, rec: null, ctx: null });
  setVoiceBar("");
  renderComposerTools();
  if (typeof realmPresence !== "undefined" && realmPresence && typeof renderRealmHeader === "function") renderRealmHeader();
  if (wasConnected && sid && botId && api.call?.summary) {
    await api.call.summary({ sessionId: sid, botId, durationMs, steps, decisions, connected: true }).catch(() => {});
    if (typeof loadMessages === "function") loadMessages(sid);
  }
}

function listenTurn() {
  if (!voiceMode || !vc.stream) return;
  if (vc.rec?.state === "recording") return;
  setVoiceBar("listening");
  const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/mp4";
  const chunks = [];
  const rec = new MediaRecorder(vc.stream, { mimeType: mime });
  vc.rec = rec;
  vc.forceStop = false;
  vc.ctx?.close().catch(() => {});
  vc.ctx = new AudioContext();
  const analyser = vc.ctx.createAnalyser();
  analyser.fftSize = 1024;
  vc.ctx.createMediaStreamSource(vc.stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  const t0 = Date.now();
  let floor = 0, samples = 0, spoke = false, lastVoice = 0;
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const tick = () => {
    if (rec.state !== "recording") return;
    analyser.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((n, x) => n + x * x, 0) / buf.length);
    const now = Date.now();
    if (now - t0 < 400) { floor = (floor * samples + rms) / ++samples; return setTimeout(tick, 40); }
    const th = Math.max(0.012, floor * 3);
    if (rms > th) { spoke = true; lastVoice = now; }
    const lvl = $("#voice-bar .vb-level i");
    if (lvl) lvl.style.width = `${Math.min(100, (rms / (th * 3)) * 100)}%`;
    if ((spoke && now - lastVoice > 1300) || now - t0 > 60_000 || (!spoke && now - t0 > 15_000)) return rec.stop();
    setTimeout(tick, 40);
  };
  rec.onstop = async () => {
    if (!voiceMode) return;
    if (!spoke && !vc.forceStop) return listenTurn();
    setVoiceBar("transcribing");
    try {
      const audio = await new Blob(chunks, { type: mime }).arrayBuffer();
      const text = (await api.voice.transcribe(audio, mime.split(";")[0])).trim();
      if (!voiceMode) return;
      if (!text) return listenTurn();
      // O2：口头只认明确是/否，由应用判定；卡上标「语音决定」
      if (typeof consents !== "undefined" && consents?.size && api.consent?.parseSpoken) {
        const decision = await api.consent.parseSpoken(text);
        if (decision) {
          const pending = [...consents.values()].find((c) => c.req && !c.req._voiceHandled);
          if (pending?.req?.id) {
            pending.req._voiceHandled = true;
            await api.consent.respond(pending.req.id, decision, { viaVoice: true });
            setVoiceBar("listening", `<span class="vb-said">已语音${decision === "deny" ? "拒绝" : "允许"}</span>`);
            if (voiceMode) setTimeout(() => { if (voiceMode) listenTurn(); }, 400);
            return;
          }
        }
      }
      setVoiceBar("thinking", `<span class="vb-said">“${esc(text.slice(0, 40))}${text.length > 40 ? "…" : ""}”</span>`);
      if (typeof realmPresence !== "undefined" && realmPresence && typeof realmSend === "function") {
        const r = await realmSend(text, { autoPlay: false, quiet: true });
        if (!voiceMode) return;
        if (r?.audioPath && typeof playRealmAudio === "function") {
          setVoiceBar("speaking");
          await playRealmAudio(r.audioPath);
        } else if (r?.text) {
          setVoiceBar("speaking");
          await new Promise((res) => speak(r.text, { onEnd: res }));
        }
        if (voiceMode) listenTurn();
        return;
      }
      noteCallStep("对话");
      setComposerInput(text);
      send();
    } catch (e) {
      // 断线 / 转写失败：同一会话自动重连听一轮，而不是退出连续语音
      setVoiceBar("listening", `<span class="vb-said">转写失败，重连中… ${esc(String(errText(e)).slice(0, 40))}</span>`);
      if (!voiceMode) return;
      setTimeout(() => { if (voiceMode) listenTurn(); }, 800);
    }
  };
  rec.start(250);
  tick();
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !voiceMode) return;
  if (document.querySelector(".modal, .lightbox, .ask-input-mask")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  stopVoiceMode();
});

// 通话中：工具名记入摘要步骤
if (typeof api.onChatStream === "function") {
  api.onChatStream((chunk) => {
    if (!voiceMode || chunk?.type !== "tool_call" || chunk.sessionId !== currentSession) return;
    if (chunk.tool) noteCallStep(chunk.tool);
  });
}
