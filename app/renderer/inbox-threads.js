/**
 * G12：侧栏收件箱 + bot 下线程列表
 * 依赖 renderer.js 暴露的 api / $ / esc / selectBot / openSessionById / currentBot / currentSession
 */
(() => {
  const api = window.harness;
  if (!api?.inbox || !api?.threads) return;

  let inboxTab = "needs";
  let inboxData = { needs: [], info: [], done: [] };
  let inboxError = "";
  let inboxOpen = false;
  const expandedBots = new Set();
  const threadCache = new Map();

  function ensureInboxRow() {
    const list = $("#bot-list");
    if (!list || $("#inbox-row")) return;
    const row = document.createElement("div");
    row.id = "inbox-row";
    row.className = "inbox-row";
    const inboxSvg = '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>';
    row.innerHTML = `<button type="button" class="inbox-btn" id="inbox-toggle" title="收件箱" aria-label="收件箱"><span class="inbox-ico" aria-hidden="true">${inboxSvg}</span><span class="inbox-label">收件箱</span><span class="inbox-badge hidden" id="inbox-badge">0</span></button>`;
    const head = list.querySelector(".bot-list-h");
    if (head) list.insertBefore(row, head.nextSibling);
    else list.prepend(row);
    $("#inbox-toggle").onclick = () => {
      // 图标轨下先展开侧栏再打开收件箱
      if (document.getElementById("app")?.classList.contains("side-rail") && typeof setSideRail === "function") {
        setSideRail(false);
      }
      inboxOpen = !inboxOpen;
      renderInboxPanel();
    };
  }

  let lastBadge = -1;
  function setBadge(n) {
    const el = $("#inbox-badge");
    if (!el) return;
    const shown = n > 99 ? "99+" : String(n);
    const changed = lastBadge >= 0 && lastBadge !== n;
    el.textContent = shown;
    el.classList.toggle("hidden", !n);
    el.classList.toggle("badge-pop", false);
    if (changed && n > 0) {
      // U4.2：角标数字变化
      void el.offsetWidth;
      el.classList.add("badge-pop");
      setTimeout(() => el.classList.remove("badge-pop"), 420);
    }
    if (changed && typeof announceA11y === "function") {
      if (n > lastBadge) announceA11y(`收件箱有 ${n} 条待处理`);
      else if (n === 0) announceA11y("收件箱已清空");
    }
    lastBadge = n;
  }

  async function refreshInbox() {
    try {
      inboxData = await api.inbox.list();
      inboxError = "";
    } catch (e) {
      inboxError = typeof errText === "function" ? errText(e) : "收件箱暂时读不到";
    }
    setBadge(inboxData.needs?.length ?? 0);
    if (inboxOpen) renderInboxPanel();
  }

  function renderInboxPanel() {
    const list = $("#bot-list");
    let panel = $("#inbox-panel");
    list?.classList.toggle("inbox-open", inboxOpen);
    $("#inbox-toggle")?.classList.toggle("on", inboxOpen);
    $("#inbox-toggle")?.setAttribute("aria-expanded", inboxOpen ? "true" : "false");
    if (!inboxOpen) {
      panel?.remove();
      return;
    }
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "inbox-panel";
      panel.className = "inbox-panel";
      panel.setAttribute("role", "region");
      panel.setAttribute("aria-label", "收件箱");
      const row = $("#inbox-row");
      row?.after(panel);
    }
    const waitLab = typeof statusLabelOf === "function" ? statusLabelOf("waiting") : "等你";
    const tabs = [
      ["needs", waitLab, inboxData.needs],
      ["info", "通知", inboxData.info],
      ["done", "完成", inboxData.done],
    ];
    const items = tabs.find((t) => t[0] === inboxTab)?.[2] ?? [];
    const listHtml = inboxError
      ? (typeof errorHtml === "function" ? errorHtml(`收件箱读不到：${inboxError}`) : `<div class="inline-error" role="alert"><span class="ie-text">收件箱读不到</span></div>`)
      : (items.length ? items.map((it) => inboxItemHtml(it)).join("") : (typeof emptyHtml === "function" ? emptyHtml(inboxTab === "needs" ? "没有等你的事" : "这一页是空的", "Bot 列表仍在下面。") : `<div class="d-empty" style="padding:10px">这一页是空的</div>`));
    panel.innerHTML = `
      <div class="inbox-tabs">${tabs.map(([id, label, arr]) =>
        `<button type="button" class="inbox-tab${inboxTab === id ? " on" : ""}" data-tab="${id}">${label}${arr.length ? ` ${arr.length}` : ""}</button>`).join("")}</div>
      <div class="inbox-list">${listHtml}</div>`;
    panel.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => { inboxTab = btn.dataset.tab; renderInboxPanel(); };
    });
    panel.querySelectorAll("[data-inbox-id]").forEach((el) => {
      const id = el.dataset.inboxId;
      const it = items.find((x) => x.id === id);
      if (!it) return;
      el.querySelector("[data-act=open]")?.addEventListener("click", () => openInboxItem(it));
      el.querySelector("[data-act=allow]")?.addEventListener("click", () => decideConsent(it, "allow-once"));
      el.querySelector("[data-act=deny]")?.addEventListener("click", () => decideConsent(it, "deny"));
      el.querySelector("[data-act=done]")?.addEventListener("click", async () => {
        inboxData = await api.inbox.markDone(it.id);
        setBadge(inboxData.needs?.length ?? 0);
        renderInboxPanel();
      });
      el.querySelectorAll("[data-choice-ans]").forEach((btn) => {
        btn.addEventListener("click", () => void answerChoice(it, btn.dataset.choiceAns, btn.dataset.sendText || ""));
      });
      el.querySelector("[data-act=dismiss]")?.addEventListener("click", () => void answerChoice(it, "（已忽略）", "", false));
    });
  }

  function inboxShownTitle(raw) {
    const cleaned = typeof plainChrome === "function" ? plainChrome(raw) : String(raw || "").trim();
    if (cleaned) return cleaned;
    return typeof statusLabelOf === "function" ? (statusLabelOf("waiting") || "等你") : "等你";
  }

  function inboxShownPreview(raw) {
    const s = String(raw || "");
    const lab = typeof statusLabelOf === "function" ? (statusLabelOf("waiting") || "等你") : "等你";
    if (s === "运行等你处理") return lab;
    const m = /^(.*) 在等你$/.exec(s);
    if (m) return m[1] ? `${m[1]} · ${lab}` : lab;
    return s;
  }

  function inboxItemHtml(it) {
    let actions = "";
    if (it.kind === "consent") {
      actions = `<button type="button" class="ghost-btn inbox-act" data-act="allow">允许一次</button><button type="button" class="ghost-btn inbox-act" data-act="deny">拒绝</button>`;
    } else if (it.tab === "info") {
      actions = `<button type="button" class="ghost-btn inbox-act" data-act="done">标完成</button>`;
    } else if ((it.kind === "choice" || it.kind === "confirm") && it.choiceId && it.msgId != null) {
      if (it.mode === "confirm" || it.kind === "confirm") {
        actions = `
          <button type="button" class="ghost-btn inbox-act" data-choice-ans="确认" data-send-text="确认，执行吧">确认</button>
          <button type="button" class="ghost-btn inbox-act" data-choice-ans="取消" data-send-text="取消，先不要执行">取消</button>
          <button type="button" class="ghost-btn inbox-act" data-act="dismiss">忽略</button>`;
      } else {
        const opts = (it.options || []).slice(0, 4);
        actions = opts.map((o, i) => {
          const key = String.fromCharCode(65 + i);
          const v = `${key}. ${o}`;
          return `<button type="button" class="ghost-btn inbox-act inbox-opt" data-choice-ans="${esc(v)}" data-send-text="选 ${esc(v)}" title="${esc(o)}">${esc(key)}</button>`;
        }).join("") + `<button type="button" class="ghost-btn inbox-act" data-act="dismiss">忽略</button>`;
      }
    }
    const optHint = (it.options || []).length
      ? `<div class="inbox-item-opts">${(it.options || []).slice(0, 4).map((o, i) =>
        `<span><b>${String.fromCharCode(65 + i)}</b> ${esc(String(o).slice(0, 36))}</span>`).join("")}</div>`
      : "";
    const title = inboxShownTitle(it.title);
    const preview = inboxShownPreview(it.preview);
    return `<div class="inbox-item" data-inbox-id="${esc(it.id)}">
      <div class="inbox-item-title">${esc(title)}</div>
      ${optHint || (preview ? `<div class="inbox-item-preview">${esc(preview)}</div>` : "")}
      <div class="inbox-item-acts"><button type="button" class="ghost-btn inbox-act" data-act="open">打开</button>${actions}</div>
    </div>`;
  }

  async function answerChoice(it, value, sendText, sendIt = true) {
    if (!it.choiceId || it.msgId == null || !it.sessionId) return;
    await api.messages.answer(it.sessionId, it.msgId, it.choiceId, value);
    if (sendIt && sendText) {
      await openInboxItem(it);
      // 打开会话后若可发则补一句（与原卡点选同路径）
      if (typeof setComposerInput === "function" && typeof send === "function") {
        const other = (typeof bots !== "undefined" ? bots : []).find((b) => b.id === it.botId);
        setComposerInput(other ? `@${other.name} ${sendText}` : sendText);
        // 不自动 send：避免收件箱批量误触模型；用户可回车
      }
    }
    await refreshInbox();
  }

  async function openInboxItem(it) {
    if (it.sessionId && typeof openSessionById === "function") {
      await openSessionById(it.sessionId, it.botId);
    } else if (it.botId) {
      const b = (typeof bots !== "undefined" ? bots : []).find((x) => x.id === it.botId);
      if (b && typeof selectBot === "function") await selectBot(b);
    }
  }

  async function decideConsent(it, decision) {
    if (!it.consentId) return;
    await api.consent.respond(it.consentId, decision);
    await refreshInbox();
  }

  async function loadThreads(botId) {
    try {
      const data = await api.threads.list(botId);
      threadCache.set(botId, data);
      return data;
    } catch (e) {
      return { threads: [], folders: [], liveCount: 0, error: e?.message || String(e) };
    }
  }

  async function toggleBotThreads(botId, hostEl) {
    if (expandedBots.has(botId)) {
      expandedBots.delete(botId);
      hostEl.querySelector(".thread-list")?.remove();
      return;
    }
    expandedBots.add(botId);
    await renderThreadList(botId, hostEl);
  }

  async function renderThreadList(botId, hostEl) {
    hostEl.querySelector(".thread-list")?.remove();
    const data = await loadThreads(botId);
    const box = document.createElement("div");
    box.className = "thread-list";
    const threads = data.threads || [];
    const folders = data.folders || [];
    const byFolder = new Map();
    for (const f of folders) byFolder.set(f.id, []);
    const unfiled = [];
    for (const t of threads) {
      if (t.folderId && byFolder.has(t.folderId)) byFolder.get(t.folderId).push(t);
      else unfiled.push(t);
    }
    const threadEmpty = (title, sub) => (typeof emptyHtml === "function"
      ? emptyHtml(title, sub)
      : `<div class="d-empty"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`);
    if (data.error) {
      box.innerHTML = "";
      hostEl.appendChild(box);
      if (typeof showInlineError === "function") {
        showInlineError(box, `线程读不到：${data.error}`, { actionLabel: "再试", action: () => renderThreadList(botId, hostEl) });
      }
      return;
    }
    const threadBtn = (t) => {
      const on = typeof currentSession !== "undefined" && currentSession === t.id ? " on" : "";
      const runKey = t.runState === "running" ? "running" : t.runState === "waiting" ? "waiting" : "idle";
      const runLab = typeof statusLabelOf === "function" ? (statusLabelOf(runKey) || "") : "";
      const mark = runKey === "running" ? "●" : runKey === "waiting" ? "◐" : "○";
      const name = t.title || "新对话";
      return `<div class="thread-row">
        <button type="button" class="thread-item${on}" data-sid="${esc(t.id)}" data-bot="${esc(botId)}" data-st-lab="${esc(runLab)}" aria-label="${esc(runLab ? `${name}，${runLab}` : name)}" title="${esc(name)}"><span class="thread-st" data-st="${esc(runKey)}">${mark}</span><span class="thread-title">${esc(name)}</span></button>
        <select class="thread-move" data-sid="${esc(t.id)}" title="移到文件夹" aria-label="移到文件夹">
          <option value="">未分组</option>
          ${folders.map((f) => `<option value="${esc(f.id)}"${t.folderId === f.id ? " selected" : ""}>${esc(f.name)}</option>`).join("")}
        </select>
      </div>`;
    };
    const folderBlock = (f, list) => `
      <div class="thread-folder" data-fid="${esc(f.id)}">
        <div class="thread-folder-h">
          <span class="thread-folder-name">${esc(f.name)}</span>
          <em>${list.length}</em>
          <button type="button" class="thread-folder-act" data-frename="${esc(f.id)}" title="重命名">✎</button>
          <button type="button" class="thread-folder-act" data-fdel="${esc(f.id)}" title="删除文件夹（不删线程）">×</button>
        </div>
        ${list.length ? list.map(threadBtn).join("") : threadEmpty("空文件夹", "线程还在未分组，或还没放进来。")}
      </div>`;
    box.innerHTML = `
      <div class="thread-toolbar">
        <button type="button" class="thread-new" data-new="${esc(botId)}">＋ 新线程</button>
        <button type="button" class="thread-new-folder" data-new-folder="${esc(botId)}">＋ 文件夹</button>
      </div>
      ${folders.map((f) => folderBlock(f, byFolder.get(f.id) || [])).join("")}
      ${unfiled.length || !threads.length ? `<div class="thread-folder thread-unfiled">
        ${folders.length ? `<div class="thread-folder-h"><span class="thread-folder-name">未分组</span><em>${unfiled.length}</em></div>` : ""}
        ${unfiled.length ? unfiled.map(threadBtn).join("") : threadEmpty("还没有线程", "点上面的新线程，才会出现在这里。")}
      </div>` : ""}`;
    hostEl.appendChild(box);
    box.querySelector("[data-new]")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const s = await api.threads.create(botId, { title: "新对话" });
      if (typeof openSessionById === "function") await openSessionById(s.id, botId);
      await renderThreadList(botId, hostEl);
    });
    box.querySelector("[data-new-folder]")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      const name = await askInput("文件夹名称", "", "工作");
      if (!name) return;
      await api.threads.createFolder(botId, name.trim());
      await renderThreadList(botId, hostEl);
    });
    box.querySelectorAll("[data-frename]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const f = folders.find((x) => x.id === btn.dataset.frename);
        const name = await askInput("重命名文件夹", "", f?.name || "");
        if (!name) return;
        await api.threads.renameFolder(btn.dataset.frename, name.trim());
        await renderThreadList(botId, hostEl);
      });
    });
    box.querySelectorAll("[data-fdel]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!confirm("删除此文件夹？线程会回到未分组，历史不删。")) return;
        await api.threads.deleteFolder(btn.dataset.fdel);
        await renderThreadList(botId, hostEl);
      });
    });
    box.querySelectorAll("[data-sid]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (typeof openSessionById === "function") await openSessionById(btn.dataset.sid, btn.dataset.bot);
      });
    });
    box.querySelectorAll(".thread-move").forEach((sel) => {
      sel.addEventListener("click", (e) => e.stopPropagation());
      sel.addEventListener("change", async (e) => {
        e.stopPropagation();
        const folderId = sel.value || null;
        await api.threads.patch(sel.dataset.sid, { folderId });
        await renderThreadList(botId, hostEl);
      });
    });
  }

  /** 在 bot 行上挂展开钮；由 renderBotList 之后调用 */
  function decorateBotRows() {
    ensureInboxRow();
    document.querySelectorAll("#bot-list .bot-item[data-bot-id]").forEach((el) => {
      const botId = el.dataset.botId;
      if (!botId || el.querySelector(".thread-toggle")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "thread-toggle" + (expandedBots.has(botId) ? " open" : "");
      btn.title = expandedBots.has(botId) ? "收起线程" : "展开线程";
      btn.setAttribute("aria-label", btn.title);
      btn.setAttribute("aria-expanded", expandedBots.has(botId) ? "true" : "false");
      btn.innerHTML = typeof svgIcon === "function" ? svgIcon("chevronRight") : "›";
      btn.onclick = async (e) => {
        e.stopPropagation();
        await toggleBotThreads(botId, el);
        const isOpen = expandedBots.has(botId);
        btn.classList.toggle("open", isOpen);
        btn.title = isOpen ? "收起线程" : "展开线程";
        btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
      };
      el.appendChild(btn);
      if (expandedBots.has(botId)) void renderThreadList(botId, el);
    });
  }

  const botListObs = new MutationObserver(() => queueMicrotask(decorateBotRows));
  const startObs = () => {
    const list = $("#bot-list");
    if (list) botListObs.observe(list, { childList: true, subtree: false });
  };

  api.onInboxChanged?.((p) => {
    if (typeof p?.needs === "number") setBadge(p.needs);
    void refreshInbox();
  });
  function openInboxNeeds() {
    if (document.getElementById("app")?.classList.contains("side-rail") && typeof setSideRail === "function") {
      setSideRail(false);
    }
    inboxTab = "needs";
    inboxOpen = true;
    void refreshInbox().then(() => renderInboxPanel());
  }
  window.openInboxNeeds = openInboxNeeds;
  api.onInboxOpenNeeds?.(openInboxNeeds);
  api.onThreadsChanged?.((p) => {
    if (p?.botId && expandedBots.has(p.botId)) {
      const el = document.querySelector(`#bot-list .bot-item[data-bot-id="${CSS.escape(p.botId)}"]`);
      if (el) void renderThreadList(p.botId, el);
    }
  });
  api.onConsentResolved?.(() => void refreshInbox());

  window.refreshInboxPanel = () => void refreshInbox();

  const boot = () => {
    startObs();
    ensureInboxRow();
    decorateBotRows();
    void refreshInbox();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
