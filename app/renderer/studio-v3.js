/**
 * Harness Bot — Studio v3 Workspace Controller
 * 1. Activity Rail 一级导航 + Full-Page Studio Hub（告别 18 项居中弹窗）
 * 2. 顶栏直出式分段舞台切换 + 右侧协作舞台互斥与分屏比例预设
 * 3. Composer 忙时双语义（排队等待 vs 立即插话）+ 待发队列可视化条
 * 4. 内置浏览器 AI 驾驶状态感 + 一键「操作完成，继续」接力按钮
 */
(() => {
  const HUB_SPACES = {
    automation: {
      title: "自动化",
      desc: "定时例行、远程消息桥接与会议纪要",
      items: [
        { id: "tasks", label: "例行定时任务", icon: "clock", run: () => typeof tasksFlow === "function" && tasksFlow() },
        { id: "channels", label: "远程消息桥接", icon: "radio", run: () => typeof channelsFlow === "function" && channelsFlow() },
        { id: "meeting", label: "会议录音纪要", icon: "speak", run: () => typeof meetingMinutesFlow === "function" && meetingMinutesFlow() },
      ],
    },
    assets: {
      title: "资产库",
      desc: "本地知识库、长期记忆、项目与群组",
      items: [
        { id: "kb", label: "本地知识库", icon: "archive", run: () => typeof kbFlow === "function" && kbFlow() },
        { id: "memory", label: "记忆中心", icon: "brain", run: () => typeof memoryFlow === "function" && memoryFlow() },
        { id: "projects", label: "项目与指令", icon: "file", run: () => typeof projectsFlow === "function" && projectsFlow() },
        { id: "groups", label: "群组管理", icon: "globe", run: () => typeof groupsFlow === "function" && groupsFlow() },
      ],
    },
    capabilities: {
      title: "能力商店",
      desc: "技能插件、MCP 协议与本地模板",
      items: [
        { id: "skills", label: "技能管理", icon: "sparkle", run: () => typeof skillsFlow === "function" && skillsFlow() },
        { id: "mcp", label: "MCP 生态", icon: "plug", run: () => typeof mcpFlow === "function" && mcpFlow() },
        { id: "templates", label: "本地模板", icon: "code", run: () => typeof templatesBrowseFlow === "function" && templatesBrowseFlow(typeof currentBot !== "undefined" ? currentBot : null) },
        { id: "import", label: "导入 Bot", icon: "plus", run: () => typeof importBotFlow === "function" && importBotFlow() },
      ],
    },
    settings: {
      title: "设置中心",
      desc: "模型、密钥、环境、权限与系统偏好",
      items: [
        { id: "models", label: "模型与供应商", icon: "sliders", run: () => typeof settingsFlow === "function" && settingsFlow() },
        { id: "vault", label: "Connect 云密钥", icon: "link", run: () => typeof vaultFlow === "function" && vaultFlow() },
        { id: "env", label: "环境变量", icon: "key", run: () => typeof envFlow === "function" && envFlow() },
        { id: "sysaccess", label: "系统授权与规则", icon: "shield", run: () => typeof sysaccessFlow === "function" && sysaccessFlow() },
        { id: "petsmart", label: "桌面宠物智能", icon: "smile", run: () => typeof petSmartFlow === "function" && petSmartFlow() },
        { id: "migrate", label: "数据迁移", icon: "fork", run: () => typeof migrateFlow === "function" && migrateFlow() },
        { id: "about", label: "关于与开源声明", icon: "alert", run: () => typeof aboutFlow === "function" && aboutFlow() },
      ],
    },
  };

  let activeSpace = "chat";
  const lastSectionBySpace = {};

  function ico(name) {
    return typeof svgIcon === "function" ? svgIcon(name) : "";
  }

  function syncRailButtons(space) {
    document.querySelectorAll("#activity-rail .rail-btn[data-space]").forEach((btn) => {
      const on = btn.dataset.space === space;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderHubNav(spaceId, sectionId) {
    const nav = document.getElementById("studio-hub-nav");
    const spec = HUB_SPACES[spaceId];
    if (!nav || !spec) return;
    nav.innerHTML = `
      <div class="hub-nav-head">
        <div class="hub-nav-title">${spec.title}</div>
        <div class="hub-nav-sub">${spec.desc}</div>
      </div>
      <div class="hub-nav-list" role="tablist" aria-orientation="vertical">
        ${spec.items.map((it) => `
          <button type="button" class="hub-nav-item${it.id === sectionId ? " on" : ""}" data-sec="${it.id}" role="tab" aria-selected="${it.id === sectionId ? "true" : "false"}">
            <span class="hub-nav-ico">${ico(it.icon)}</span>
            <span class="hub-nav-lbl">${it.label}</span>
          </button>`).join("")}
      </div>
      <div class="hub-nav-foot">
        <button type="button" class="hub-back-link" id="hub-back-chat">
          <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          <span>返回对话</span>
          <kbd>Esc</kbd>
        </button>
      </div>`;
    nav.querySelectorAll(".hub-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => openHub(spaceId, btn.dataset.sec));
    });
    nav.querySelector("#hub-back-chat")?.addEventListener("click", () => closeHub());
  }

  function openHub(spaceId, sectionId) {
    const spec = HUB_SPACES[spaceId];
    const hub = document.getElementById("studio-hub");
    const canvas = document.getElementById("studio-hub-canvas");
    if (!spec || !hub || !canvas) return;
    const sec = spec.items.find((x) => x.id === sectionId)
      || spec.items.find((x) => x.id === lastSectionBySpace[spaceId])
      || spec.items[0];
    if (!sec) return;
    activeSpace = spaceId;
    lastSectionBySpace[spaceId] = sec.id;
    syncRailButtons(spaceId);
    hub.classList.remove("hidden");
    hub.setAttribute("aria-hidden", "false");
    document.body.classList.add("hub-open");
    renderHubNav(spaceId, sec.id);
    if (typeof updateBrowserOcclusion === "function") updateBrowserOcclusion();
    // 挂载目标业务流到全页画布；若 flow 内部异步调用 sheet，通过短暂窗口兜底
    canvas.innerHTML = `<div class="hub-loading">正在加载 ${sec.label}…</div>`;
    window.__studioHubMounting = true;
    try {
      const ret = sec.run();
      if (ret && typeof ret.finally === "function") {
        ret.finally(() => { window.__studioHubMounting = false; });
      }
    } catch (e) {
      window.__studioHubMounting = false;
      console.error("[studio-hub] mount error:", e);
    }
    // 兜底释放：防止同步不调用 sheet 的流锁死标志
    setTimeout(() => { window.__studioHubMounting = false; }, 350);
  }

  function closeHub() {
    const hub = document.getElementById("studio-hub");
    const canvas = document.getElementById("studio-hub-canvas");
    window.__studioHubMounting = false;
    activeSpace = "chat";
    syncRailButtons("chat");
    if (hub) {
      hub.classList.add("hidden");
      hub.setAttribute("aria-hidden", "true");
    }
    if (canvas) canvas.innerHTML = "";
    document.body.classList.remove("hub-open");
    if (typeof exitRealm === "function" && typeof realmPresence !== "undefined" && realmPresence) {
      // 仅在主动切回对话时由外层控制
    }
    if (typeof updateBrowserOcclusion === "function") updateBrowserOcclusion();
    if (typeof scheduleBrowserBounds === "function") scheduleBrowserBounds();
  }

  window.StudioHub = {
    open: openHub,
    close: closeHub,
    isOpen: () => activeSpace !== "chat",
    currentSpace: () => activeSpace,
  };

  /* ---------- 右侧协作舞台协调（检查器 / 浏览器 / 工作台 / 电脑） ---------- */
  let stageLayoutMode = localStorage.getItem("harness.stageLayout") === "wide" ? "wide" : "balanced";
  let stageCoordinating = false;

  function applyStageLayout() {
    document.body.classList.toggle("stage-wide", stageLayoutMode === "wide");
    const btn = document.getElementById("stage-layout-btn");
    if (btn) {
      const anyOpen = isAnyStageOpen();
      btn.classList.toggle("hidden", !anyOpen);
      btn.classList.toggle("on", stageLayoutMode === "wide");
      btn.title = stageLayoutMode === "wide" ? "当前：宽屏舞台（点击切回均衡分屏）" : "当前：均衡分屏（点击切到宽屏舞台）";
    }
    if (typeof scheduleBrowserBounds === "function") scheduleBrowserBounds();
  }

  function isAnyStageOpen() {
    const d = document.getElementById("details");
    const b = document.getElementById("bot-browser");
    const w = document.getElementById("workbench");
    return (d && !d.classList.contains("hidden"))
      || (b && !b.classList.contains("hidden"))
      || (w && !w.classList.contains("hidden"));
  }

  function syncStageHeaderState() {
    const d = document.getElementById("details");
    const dBtn = document.getElementById("details-toggle");
    if (dBtn && d) {
      const on = !d.classList.contains("hidden");
      dBtn.classList.toggle("on", on);
      dBtn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    applyStageLayout();
  }

  function enforceStageExclusivity(openedId) {
    if (stageCoordinating) return;
    // 超宽屏（>= 1640px）允许并排多开；常规桌面屏保持单一右侧舞台，保证对话阅读宽敞
    if (window.innerWidth >= 1640) return;
    stageCoordinating = true;
    try {
      if (openedId !== "details") {
        const d = document.getElementById("details");
        if (d && !d.classList.contains("hidden") && typeof toggleDetails === "function") toggleDetails(false);
      }
      if (openedId !== "bot-browser") {
        const b = document.getElementById("bot-browser");
        if (b && !b.classList.contains("hidden") && typeof showBotBrowser === "function") showBotBrowser(false);
      }
      if (openedId !== "workbench") {
        const w = document.getElementById("workbench");
        if (w && !w.classList.contains("hidden") && typeof showWorkbench === "function") showWorkbench(false);
      }
    } finally {
      stageCoordinating = false;
      syncStageHeaderState();
    }
  }

  /* ---------- Composer 忙时排队发送（不打断当前轮） + 待发队列可视化 ---------- */
  let lastQueueSig = "";
  let lastQueueBtnShow = null;

  function renderQueueStrip() {
    const strip = document.getElementById("queue-strip");
    if (!strip) return;
    const sid = typeof currentSession !== "undefined" ? currentSession : null;
    const q = (sid && typeof sendQueue !== "undefined" && sendQueue.get(sid)) || [];
    const sig = q.length ? q.map((x) => x.text || "[att]").join("\u001f") : "";
    if (sig === lastQueueSig) return;
    lastQueueSig = sig;
    if (!q.length) {
      if (!strip.classList.contains("hidden")) strip.classList.add("hidden");
      if (strip.innerHTML) strip.innerHTML = "";
      return;
    }
    const escH = typeof esc === "function" ? esc : (s) => String(s || "");
    strip.classList.remove("hidden");
    strip.innerHTML = q.map((item, idx) => `
      <div class="q-item" data-qi="${idx}">
        <span class="q-dot" aria-hidden="true"></span>
        <span class="q-badge">排队 #${idx + 1}</span>
        <span class="q-text">${escH((item.text || "[附件]").slice(0, 80))}</span>
        <button type="button" class="q-act q-now" data-q-now="${idx}" title="立刻打断当前生成并发送这条">立即插话</button>
        <button type="button" class="q-act q-rm" data-q-rm="${idx}" title="移出队列" aria-label="移出队列">✕</button>
      </div>`).join("");
    strip.querySelectorAll("[data-q-rm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.qRm);
        const list = sendQueue.get(sid) || [];
        list.splice(i, 1);
        if (!list.length) sendQueue.delete(sid);
        else sendQueue.set(sid, list);
        renderQueueStrip();
      });
    });
    strip.querySelectorAll("[data-q-now]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.qNow);
        const list = sendQueue.get(sid) || [];
        const [picked] = list.splice(i, 1);
        if (picked) list.unshift(picked);
        sendQueue.set(sid, list);
        void window.harness?.chat?.cancel?.(sid);
        renderQueueStrip();
      });
    });
  }

  function syncQueueButton() {
    const qBtn = document.getElementById("queue-send-btn");
    const inp = document.getElementById("input");
    if (!qBtn || !inp) return;
    const busy = (typeof pending !== "undefined" && typeof currentSession !== "undefined" && pending.has(currentSession))
      || (typeof sessionRunningHere === "function" && sessionRunningHere());
    const typed = !!inp.value.trim() || (typeof pendingAtt !== "undefined" && pendingAtt.length > 0);
    const show = !!busy && typed && !(typeof currentGroup !== "undefined" && currentGroup);
    if (show !== lastQueueBtnShow) {
      lastQueueBtnShow = show;
      qBtn.classList.toggle("hidden", !show);
    }
    renderQueueStrip();
  }

  function enqueueCurrentInput() {
    const inp = document.getElementById("input");
    if (!inp) return;
    const text = inp.value.trim();
    const hasAtt = typeof pendingAtt !== "undefined" && pendingAtt.length > 0;
    if (!text && !hasAtt) return;
    const sid = typeof currentSession !== "undefined" ? currentSession : null;
    const bot = typeof currentBot !== "undefined" ? currentBot : null;
    if (!sid || !bot || typeof sendQueue === "undefined") return;
    inp.value = "";
    inp.style.height = "auto";
    if (typeof clearChatDraft === "function") clearChatDraft(sid);
    const rich = hasAtt ? [{ type: "text", text }, ...pendingAtt] : text;
    if (typeof clearPending === "function") clearPending();
    const list = sendQueue.get(sid) || [];
    list.push({ text, rich, replyBot: bot });
    sendQueue.set(sid, list);
    renderQueueStrip();
    syncQueueButton();
    if (typeof studioToast === "function") studioToast("已加入待发队列，当前回复结束后自动发送", "ok");
  }

  /* ---------- 内置浏览器交互增强：AI 驾驶脉冲 + 一键「我操作好了，继续」 ---------- */
  function enhanceBrowserHint() {
    const hint = document.getElementById("bb-hint");
    if (!hint || hint.querySelector(".bb-continue-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "bb-continue-btn";
    btn.textContent = "操作好了，继续 →";
    btn.title = "告诉当前 Bot 你已完成登录或验证，请继续执行";
    btn.addEventListener("click", () => {
      const inp = document.getElementById("input");
      if (!inp) return;
      inp.value = "我已经在浏览器里完成登录/验证了，请继续刚才的操作。";
      if (typeof send === "function") void send();
    });
    hint.appendChild(btn);
  }

  /* ---------- 初始化与监听 ---------- */
  function initStudioV3() {
    // 1. 绑定一级导航轨
    document.querySelectorAll("#activity-rail .rail-btn[data-space]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const space = btn.dataset.space;
        if (space === "chat") {
          closeHub();
          if (typeof realmPresence !== "undefined" && realmPresence && typeof exitRealm === "function") {
            exitRealm();
          }
          return;
        }
        if (space === "realm") {
          closeHub();
          syncRailButtons("realm");
          document.getElementById("realm-btn")?.click();
          return;
        }
        if (activeSpace === space) {
          closeHub();
        } else {
          openHub(space);
        }
      });
    });

    // 2. 顶栏直出检查器按钮 + 分屏比例预设按钮
    document.getElementById("details-toggle")?.addEventListener("click", () => {
      if (typeof toggleDetails === "function") toggleDetails();
    });
    document.getElementById("stage-layout-btn")?.addEventListener("click", () => {
      stageLayoutMode = stageLayoutMode === "wide" ? "balanced" : "wide";
      try { localStorage.setItem("harness.stageLayout", stageLayoutMode); } catch { /* ignore */ }
      applyStageLayout();
      if (typeof studioToast === "function") {
        studioToast(stageLayoutMode === "wide" ? "已切换为宽屏舞台布局" : "已切回均衡分屏布局");
      }
    });

    // 3. 监听右侧三面板显示变化，做互斥与状态同步
    ["details", "bot-browser", "workbench"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      let wasHidden = el.classList.contains("hidden");
      const mo = new MutationObserver(() => {
        const isHidden = el.classList.contains("hidden");
        if (wasHidden && !isHidden) {
          enforceStageExclusivity(id);
        }
        wasHidden = isHidden;
        syncStageHeaderState();
      });
      mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    });

    // 4. 排队发送按钮 & 输入联动
    document.getElementById("queue-send-btn")?.addEventListener("click", enqueueCurrentInput);
    document.getElementById("input")?.addEventListener("input", syncQueueButton);
    // 定期轻量同步队列条与 AI 浏览器驾驶状态（仅在状态变化时写 DOM）
    setInterval(() => {
      syncQueueButton();
      const bb = document.getElementById("bot-browser");
      if (bb && !bb.classList.contains("hidden")) {
        const running = !!(typeof currentBot !== "undefined" && currentBot && typeof liveStatus !== "undefined" && liveStatus[currentBot.id]?.state === "running");
        if (bb.classList.contains("ai-driving") !== running) bb.classList.toggle("ai-driving", running);
      }
    }, 500);

    // 5. 浏览器一键继续按钮
    enhanceBrowserHint();

    // 6. 快捷键：⌘1~4 切一级空间，⌘, 打开设置中心，Esc 退出 Hub
    document.addEventListener("keydown", (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === "1") { e.preventDefault(); closeHub(); return; }
        if (e.key === "2") { e.preventDefault(); openHub("automation"); return; }
        if (e.key === "3") { e.preventDefault(); openHub("assets"); return; }
        if (e.key === "4") { e.preventDefault(); openHub("capabilities"); return; }
        if (e.key === ",") { e.preventDefault(); openHub("settings", "models"); return; }
      }
      if (e.key === "Escape" && activeSpace !== "chat") {
        const modal = document.getElementById("modal-root");
        const cmd = document.getElementById("cmd-palette-mask");
        if ((!modal || modal.childElementCount === 0) && !cmd) {
          e.preventDefault();
          closeHub();
        }
      }
    });

    // 7. 监听外部关闭模态框时若处于 Hub 且触发了跳转工作台，自动回对话
    const wb = document.getElementById("workbench");
    if (wb) {
      new MutationObserver(() => {
        if (!wb.classList.contains("hidden") && activeSpace !== "chat") closeHub();
      }).observe(wb, { attributes: true, attributeFilter: ["class"] });
    }

    syncStageHeaderState();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initStudioV3);
  } else {
    initStudioV3();
  }
})();
