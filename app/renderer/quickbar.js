/**
 * Harness Bot — 全局 ⌥Space 悬浮快问条（Quick Bar）
 * 支持：macOS 框选局部截屏 / 全屏截图 / 剪贴板历史（近 20 条） / 划词一键预设动作模板
 */
(function () {
  const api = window.harness;
  const botSel = document.getElementById("qb-bot");
  const input = document.getElementById("qb-input");
  const sendBtn = document.getElementById("qb-send");
  const regionBtn = document.getElementById("qb-region");
  const clipBtn = document.getElementById("qb-clip");
  const shotBtn = document.getElementById("qb-shot");
  const histBtn = document.getElementById("qb-hist-btn");
  const histEl = document.getElementById("qb-hist");
  const attachBar = document.getElementById("qb-attach");
  const bodyEl = document.getElementById("qb-body");
  const footEl = document.getElementById("qb-foot");
  const statusEl = document.getElementById("qb-status");
  const copyBtn = document.getElementById("qb-copy");
  const openMainBtn = document.getElementById("qb-open-main");

  const PRESETS = {
    translate: {
      label: "翻译",
      prompt: "请将以下内容自然准确地进行中英互译（中文译英文、英文或外语译为地道流畅的中文），保留专有名词与原有语气，直接输出译文：",
    },
    polish: {
      label: "润色",
      prompt: "请润色以下文字，使其更清晰、精炼、专业且自然，保持原意不变；先直接给出润色后的成稿，再用一句简述关键优化点：",
    },
    explain_err: {
      label: "解释报错",
      prompt: "请分析以下报错或异常信息（含截图）：1) 根本原因是什么；2) 最直接的修复步骤/命令或代码改法。直击要点不要啰嗦：",
    },
    reply: {
      label: "写回复",
      prompt: "请根据以下收到的消息/邮件内容，草拟 2 版可直接发送的得体回复（简洁版 + 细致礼貌版）：",
    },
    summarize: {
      label: "总结要点",
      prompt: "请提炼以下内容的核心要点：用 3–5 条精炼项目符号总结关键信息、结论及下一步行动建议：",
    },
  };

  let bots = [];
  let activeSid = null;
  let activeBotId = null;
  let attachedText = "";
  let attachedImage = null; // { path, dataUrl, label? }
  let streamingText = "";
  let busy = false;
  let histOpen = false;

  function syncHeight() {
    const hasReply = !bodyEl.classList.contains("hidden");
    const hasAttach = !attachBar.classList.contains("hidden");
    let h = 158;
    if (hasAttach) h += 36;
    if (histOpen) h += 210;
    if (hasReply) h = Math.max(h, 490);
    api.quickbar?.resize?.(h);
  }

  function relTime(ts) {
    const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (sec < 60) return "刚刚";
    if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
    return `${Math.floor(sec / 3600)} 小时前`;
  }

  function renderAttach() {
    if (!attachedText && !attachedImage) {
      attachBar.classList.add("hidden");
      attachBar.innerHTML = "";
      clipBtn.classList.remove("on");
      shotBtn.classList.remove("on");
      regionBtn.classList.remove("on");
      syncHeight();
      return;
    }
    attachBar.classList.remove("hidden");
    const parts = [];
    if (attachedImage) {
      parts.push(`<img class="qb-attach-thumb" src="${esc(attachedImage.dataUrl)}" alt="截屏" /><span>${esc(attachedImage.label || "已附带屏幕截图")}</span>`);
    }
    if (attachedText) {
      const preview = attachedText.replace(/\s+/g, " ").slice(0, 62);
      parts.push(`<span>剪贴板：${esc(preview)}${attachedText.length > 62 ? "…" : ""}</span>`);
    }
    parts.push(`<button id="qb-clear-attach" class="qb-btn" style="margin-left:auto;padding:2px 8px" type="button">清除</button>`);
    attachBar.innerHTML = parts.join("");
    attachBar.querySelector("#qb-clear-attach").onclick = () => {
      attachedText = "";
      attachedImage = null;
      renderAttach();
    };
    clipBtn.classList.toggle("on", !!attachedText);
    shotBtn.classList.toggle("on", !!attachedImage && attachedImage.kind === "full");
    regionBtn.classList.toggle("on", !!attachedImage && attachedImage.kind === "region");
    syncHeight();
  }

  async function renderHistory() {
    if (!histOpen) {
      histEl.classList.add("hidden");
      histBtn.classList.remove("on");
      syncHeight();
      return;
    }
    histBtn.classList.add("on");
    histEl.classList.remove("hidden");
    const list = (await api.quickbar?.clipboardHistory?.().catch(() => [])) || [];
    histEl.innerHTML = `
      <div class="qb-hist-head">
        <span>最近复制的剪贴板历史（${list.length}/20）</span>
        ${list.length ? `<button type="button" class="qb-btn" id="qb-hist-clear" style="padding:1px 7px;font-size:11px">清空历史</button>` : ""}
      </div>
      ${list.length ? list.map((it, idx) => `
        <button type="button" class="qb-hist-item" data-hi="${idx}" title="${esc(it.text.slice(0, 300))}">
          <span class="qb-hist-txt">${esc(it.text.replace(/\s+/g, " ").slice(0, 96))}</span>
          <span class="qb-hist-time">${esc(relTime(it.at))}</span>
        </button>`).join("") : `<div style="padding:12px;text-align:center;color:var(--dim);font-size:12px">还没有剪贴板历史，复制文字后会自动记录</div>`}`;
    histEl.querySelector("#qb-hist-clear")?.addEventListener("click", async () => {
      await api.quickbar?.clearClipboardHistory?.();
      void renderHistory();
    });
    histEl.querySelectorAll("[data-hi]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hit = list[Number(btn.dataset.hi)];
        if (!hit) return;
        attachedText = hit.text;
        histOpen = false;
        void renderHistory();
        renderAttach();
        input.focus();
      });
    });
    syncHeight();
  }

  async function loadBots() {
    bots = (await api.bots.list().catch(() => [])) || [];
    const visible = bots.filter((b) => !b.hidden);
    const list = visible.length ? visible : bots;
    const def = list.find((b) => b.isMaster) || list[0];
    botSel.innerHTML = list.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("");
    if (def) {
      botSel.value = def.id;
      activeBotId = def.id;
    }
  }

  async function send(overridePrompt) {
    if (busy) return;
    const q = (overridePrompt !== undefined ? overridePrompt : input.value).trim();
    if (!q && !attachedText && !attachedImage) return;
    const botId = botSel.value || activeBotId;
    if (!botId) return;

    histOpen = false;
    histEl.classList.add("hidden");
    histBtn.classList.remove("on");

    busy = true;
    activeBotId = botId;
    streamingText = "";
    sendBtn.disabled = true;
    bodyEl.classList.remove("hidden");
    footEl.classList.remove("hidden");
    statusEl.textContent = "思考中…";
    bodyEl.innerHTML = `<div class="stream-live"></div>`;
    syncHeight();

    const payloadText = [
      q,
      attachedText ? `\n\n【剪贴板 / 划词内容】\n${attachedText.slice(0, 6000)}` : "",
    ].join("").trim() || "请分析附带内容。";

    const imgPath = attachedImage?.path || null;
    const contentPayload = imgPath
      ? [{ type: "image", path: imgPath }, { type: "text", text: payloadText }]
      : payloadText;
    if (overridePrompt === undefined) input.value = "";
    attachedText = "";
    attachedImage = null;
    renderAttach();

    try {
      const sid = activeSid || `qb-${botId}-${Date.now().toString(36)}`;
      activeSid = sid;
      const r = api.chat.sendStream
        ? await api.chat.sendStream(botId, contentPayload, sid, { think: false })
        : await api.chat.send(botId, payloadText, sid);
      const finalText = r?.result?.text || r?.reply || r?.text || streamingText || "（已完成）";
      streamingText = finalText;
      bodyEl.innerHTML = `<div class="bubble">${renderMarkdown(esc(finalText))}</div>`;
      statusEl.textContent = "已完成";
    } catch (e) {
      statusEl.textContent = "出错了";
      bodyEl.innerHTML = `<div style="color:var(--danger)">${esc(e?.message || String(e))}</div>`;
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  api.onChatStream?.((chunk) => {
    if (!activeSid || chunk.sessionId !== activeSid) return;
    if (chunk.type === "text" && chunk.text) {
      streamingText += chunk.text;
      bodyEl.innerHTML = `<div class="stream-live">${esc(streamingText).replace(/\n/g, "<br/>")}</div>`;
      bodyEl.scrollTop = bodyEl.scrollHeight;
      statusEl.textContent = "回复中…";
    }
  });

  // 框选局部截屏（类似微信截图，macOS 原生交互式拉框）
  regionBtn.onclick = async () => {
    regionBtn.disabled = true;
    try {
      const shot = await api.quickbar?.captureRegion?.();
      if (shot?.path && shot?.dataUrl) {
        attachedImage = { ...shot, kind: "region", label: "已附带框选局部截图" };
        renderAttach();
      } else if (shot && !shot.cancelled && typeof studioToast === "function") {
        studioToast("未能框选截图（请检查屏幕录制权限）", "warn");
      }
    } finally {
      regionBtn.disabled = false;
      input.focus();
    }
  };

  shotBtn.onclick = async () => {
    shotBtn.disabled = true;
    try {
      const shot = await api.quickbar?.captureScreen?.();
      if (shot?.path && shot?.dataUrl) {
        attachedImage = { ...shot, kind: "full", label: "已附带全屏截图" };
        renderAttach();
      } else if (typeof studioToast === "function") {
        studioToast("未能截取屏幕（请检查屏幕录制权限）", "warn");
      }
    } finally {
      shotBtn.disabled = false;
      input.focus();
    }
  };

  clipBtn.onclick = async () => {
    const text = await api.quickbar?.clipboard?.().catch(() => "");
    if (!text) {
      if (typeof studioToast === "function") studioToast("剪贴板里暂时没有文本", "warn");
      return;
    }
    attachedText = text;
    renderAttach();
    input.focus();
  };

  histBtn.onclick = () => {
    histOpen = !histOpen;
    void renderHistory();
  };

  // 划词预设动作：有输入/附件直接执行；否则自动抓取当前剪贴板一键执行
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (busy) return;
      const preset = PRESETS[btn.dataset.preset];
      if (!preset) return;
      const typed = input.value.trim();
      if (!typed && !attachedText && !attachedImage) {
        const clip = (await api.quickbar?.clipboard?.().catch(() => "")) || "";
        if (!clip.trim()) {
          if (typeof studioToast === "function") studioToast("请先 ⌘C 复制要处理的文字，或框选一张截图", "warn");
          input.focus();
          return;
        }
        attachedText = clip.trim();
        renderAttach();
      }
      const prompt = typed ? `${preset.prompt}\n${typed}` : preset.prompt;
      input.value = "";
      void send(prompt);
    });
  });

  sendBtn.onclick = () => void send();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (histOpen) { histOpen = false; void renderHistory(); }
      else api.quickbar?.hide?.();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (histOpen) { histOpen = false; void renderHistory(); }
      else api.quickbar?.hide?.();
    }
  });

  copyBtn.onclick = () => {
    if (!streamingText) return;
    api.system?.copy?.(streamingText);
    copyBtn.textContent = "已复制";
    setTimeout(() => { copyBtn.textContent = "复制回答"; }, 1200);
  };

  openMainBtn.onclick = () => {
    api.quickbar?.openInMain?.(activeBotId || botSel.value, activeSid);
  };

  window.addEventListener("focus", () => {
    void loadBots();
    input.focus();
  });

  void loadBots();
})();
