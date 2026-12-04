/**
 * 会话草稿持久化与浮层焦点栈（Esc 逐层关闭浮层，不释放独占）。
 */
(() => {
  let draftBoundSid = null;
  let suppressDraftWrite = false;

  function chatDraftKey(sid) {
    return `harness.draft:chat:${sid || "_none"}`;
  }

  function readChatDraft(sid) {
    try { return localStorage.getItem(chatDraftKey(sid)) || ""; } catch { return ""; }
  }

  function writeChatDraft(sid, text) {
    if (!sid) return;
    try {
      const v = String(text ?? "");
      if (v) localStorage.setItem(chatDraftKey(sid), v);
      else localStorage.removeItem(chatDraftKey(sid));
    } catch { /* */ }
  }

  function saveCurrentChatDraft() {
    const sid = typeof currentSession !== "undefined" ? currentSession : draftBoundSid;
    const el = $("#input");
    if (!sid || !el || suppressDraftWrite) return;
    writeChatDraft(sid, el.value);
  }

  /** 切 session / 进对话视图时换草稿键 */
  function applyChatDraft(sid) {
    const el = $("#input");
    if (!el) return;
    if (draftBoundSid && draftBoundSid !== sid) writeChatDraft(draftBoundSid, el.value);
    draftBoundSid = sid || null;
    const next = sid ? readChatDraft(sid) : "";
    suppressDraftWrite = true;
    if (el.value !== next) {
      el.value = next;
      if (typeof fitComposerInput === "function") fitComposerInput();
      else {
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
      }
    }
    suppressDraftWrite = false;
  }

  function clearChatDraft(sid) {
    const id = sid || (typeof currentSession !== "undefined" ? currentSession : null);
    if (!id) return;
    writeChatDraft(id, "");
    const el = $("#input");
    if (el && currentSession === id) {
      suppressDraftWrite = true;
      el.value = "";
      if (typeof fitComposerInput === "function") fitComposerInput();
      suppressDraftWrite = false;
    }
  }

  function snapshotPanelStack() {
    const bbBox = $("#bot-browser");
    const hpBox = $("#host-panel");
    const stack = {
      host: !!(typeof hostPanelOpen !== "undefined" ? hostPanelOpen : window.hostPanelOpen),
      browser: !!(typeof botBrowserOpen !== "undefined" ? botBrowserOpen : false) || !!(bbBox && !bbBox.classList.contains("hidden")),
      workbench: !!($("#workbench") && !$("#workbench").classList.contains("hidden")),
      bbHeight: typeof bbHeight !== "undefined" ? bbHeight : (bbBox ? Math.round(bbBox.getBoundingClientRect().height) : undefined),
      hostHeight: hpBox ? Math.round(hpBox.getBoundingClientRect().height) || undefined : undefined,
    };
    try { localStorage.setItem("harness.panelStack", JSON.stringify(stack)); } catch { /* */ }
    return stack;
  }

  function readPanelStack() {
    try {
      const raw = localStorage.getItem("harness.panelStack");
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function restorePanelStackOnce() {
    const stack = readPanelStack();
    if (!stack) return;
    const bb = $("#bot-browser");
    if (typeof bbHeight !== "undefined" && stack.bbHeight) {
      try { bbHeight = stack.bbHeight; } catch { /* */ }
    }
    if (bb && stack.bbHeight) bb.style.height = `${stack.bbHeight}px`;
  }

  // 输入时写草稿
  document.getElementById("input")?.addEventListener("input", () => {
    if (suppressDraftWrite) return;
    const sid = typeof currentSession !== "undefined" ? currentSession : null;
    if (!sid) return;
    draftBoundSid = sid;
    writeChatDraft(sid, $("#input")?.value || "");
  });

  // 面板开关键时记账
  const bumpStack = () => { try { snapshotPanelStack(); } catch { /* */ } };
  document.addEventListener("click", (e) => {
    if (e.target?.closest?.("#hp-toggle, #hp-close, #bb-toggle, #bb-hide, #wb-toggle, [data-wb=close]")) {
      setTimeout(bumpStack, 50);
    }
  });

  window.saveCurrentChatDraft = saveCurrentChatDraft;
  window.applyChatDraft = applyChatDraft;
  window.clearChatDraft = clearChatDraft;
  window.snapshotPanelStack = snapshotPanelStack;
  window.readPanelStack = readPanelStack;

  // G14 §3.4：Esc 只关最上层浮层，不释放独占
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (document.querySelector(".lightbox")) return;
    const ask = document.querySelector(".ask-input-mask");
    if (ask) {
      ask.querySelector(".ask-input-cancel")?.click();
      e.preventDefault();
      return;
    }
    const mention = document.getElementById("mention-pop");
    if (mention && !mention.classList.contains("hidden")) {
      if (typeof setPaneHidden === "function") setPaneHidden(mention, true);
      else mention.classList.add("hidden");
      e.preventDefault();
      return;
    }
    const menu = document.querySelector(".ctx-menu");
    if (menu) {
      if (typeof restoreMenuFocus === "function") restoreMenuFocus(menu);
      menu.remove();
      e.preventDefault();
      return;
    }
    const pop = document.querySelector(".pop-float");
    if (pop) {
      pop.remove();
      e.preventDefault();
      return;
    }
    const react = document.querySelector(".react-picker");
    if (react) {
      react.remove();
      e.preventDefault();
      return;
    }
    const modal = document.querySelector("#modal-root .modal");
    if (modal) {
      if (typeof closeModal === "function") closeModal();
      e.preventDefault();
      return;
    }
    const more = document.getElementById("more-menu");
    if (more && !more.classList.contains("hidden")) {
      if (typeof restoreMenuFocus === "function") restoreMenuFocus(more);
      if (typeof setPaneHidden === "function") setPaneHidden(more, true);
      else more.classList.add("hidden");
      e.preventDefault();
      return;
    }
    const tools = document.getElementById("tools-menu");
    if (tools && !tools.classList.contains("hidden")) {
      if (typeof restoreMenuFocus === "function") restoreMenuFocus(tools);
      if (typeof setPaneHidden === "function") setPaneHidden(tools, true);
      else tools.classList.add("hidden");
      document.getElementById("tools-overflow")?.setAttribute("aria-expanded", "false");
      e.preventDefault();
      return;
    }
    const search = document.getElementById("search-box");
    if (search && !search.classList.contains("hidden")) {
      if (typeof setPaneHidden === "function") setPaneHidden(search, true);
      else search.classList.add("hidden");
      e.preventDefault();
      return;
    }
    if (typeof hostPanelOpen !== "undefined" && hostPanelOpen && typeof showHostPanel === "function") {
      showHostPanel(false);
      e.preventDefault();
      return;
    }
    const browser = document.getElementById("bot-browser");
    if (browser && !browser.classList.contains("hidden") && typeof showBotBrowser === "function") {
      showBotBrowser(false);
      e.preventDefault();
      return;
    }
    const workbench = document.getElementById("workbench");
    if (workbench && !workbench.classList.contains("hidden") && typeof showWorkbench === "function") {
      showWorkbench(false);
      e.preventDefault();
      return;
    }
    const edit = document.querySelector("#messages .edit-box");
    if (edit) {
      edit.querySelector("[data-e=cancel]")?.click();
      e.preventDefault();
      return;
    }
    const inbox = document.getElementById("inbox-panel");
    if (inbox) {
      document.getElementById("inbox-toggle")?.click();
      e.preventDefault();
      return;
    }
    const details = document.getElementById("details");
    if (details && !details.classList.contains("hidden") && typeof toggleDetails === "function") {
      toggleDetails(false);
      e.preventDefault();
    }
  });

  // 启动后恢复高度偏好
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(restorePanelStackOnce, 0));
  } else {
    setTimeout(restorePanelStackOnce, 0);
  }
})();
