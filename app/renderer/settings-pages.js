// 工具菜单与设置页：模型、图片、用量、语义回想、迁移、记忆、技能、定时任务、MCP、群组、系统授权
/* ---------- 工具菜单：统一外观的面板 ---------- */
function sheet({ icon, title, sub = "", body = "", wide = false }) {
  const closeIco = typeof svgIcon === "function" ? svgIcon("close") : "✕";
  // Studio v3：如果当前是从一级导航轨进入全页 Workspace Hub，则直接挂载到右侧全页画布，不再套居中弹窗
  if (window.__studioHubMounting) {
    window.__studioHubMounting = false;
    const canvas = document.getElementById("studio-hub-canvas");
    if (canvas) {
      canvas.innerHTML = `<div class="hub-page mx${wide ? " wide" : ""}">
        <div class="mx-head hub-page-head">
          <span class="mx-icon">${icon}</span>
          <div class="mx-title"><b>${esc(title)}</b>${sub ? `<span class="hint">${esc(sub)}</span>` : ""}</div>
          <button type="button" class="ghost-btn hub-back-btn mx-close" title="返回对话（Esc）">返回对话</button>
        </div>
        <div class="mx-body hub-page-body">${body}</div>
      </div>`;
      const page = canvas.querySelector(".hub-page");
      page.querySelector(".mx-close").onclick = () => {
        if (window.StudioHub?.close) window.StudioHub.close();
      };
      return page;
    }
  }
  const modal = openModal(`
    <div class="mx-head"><span class="mx-icon">${icon}</span><div class="mx-title"><b>${esc(title)}</b>${sub ? `<span class="hint">${esc(sub)}</span>` : ""}</div><button class="icon-btn mx-close" title="关闭" aria-label="关闭">${closeIco}</button></div>
    <div class="mx-body">${body}</div>`);
  modal.classList.add("mx");
  if (wide) modal.classList.add("wide");
  modal.querySelector(".mx-close").onclick = closeModal;
  return modal;
}
const botOptions = (selected) => bots.map((b) => `<option value="${esc(b.id)}" ${b.id === selected ? "selected" : ""}>${esc(b.name)}</option>`).join("");
const emptyLine = (title, sub = "", cta = "") =>
  (typeof emptyHtml === "function" ? emptyHtml(title, sub, cta) : `<div class="hs-empty"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</div>`);
const errorLine = (title, detail = "") => {
  const text = detail ? `${title}：${detail}` : title;
  return typeof errorHtml === "function" ? errorHtml(text) : `<div class="hs-error" role="alert">${esc(text)}</div>`;
};
/** 设置页结果条：成功/进行中用说明色，失败用 InlineError。 */
const noticeLine = (raw, tone) => {
  const text = String(raw || "").trim();
  if (!text) return "";
  const kind = tone || (/^(已|正在|连通正常|授权链接)/.test(text) ? "info" : "error");
  if (kind === "error") return errorLine(text);
  return `<div class="inline-error ie-${kind}" role="status"><span class="ie-text">${esc(text)}</span></div>`;
};

const PERM_MODE_HINT = {
  ask: "逐次问。敏感操作都会先停下来等你。",
  auto: "安全的命令可以自己过；危险操作和你标过「先问」的仍会问。",
  always: "几乎都放行，包括危险命令。你标过「禁止」或「先问」的仍然生效。",
};

function codingTrustDirs(termPaths = [], cliPaths = []) {
  const seen = new Set();
  const out = [];
  for (const p of [...termPaths, ...cliPaths]) {
    const prefix = typeof p === "string" ? p : p?.prefix;
    if (!prefix || seen.has(prefix)) continue;
    seen.add(prefix);
    out.push(typeof p === "string" ? { prefix } : p);
  }
  return out;
}

async function revokeCodingDir(botId, prefix) {
  await Promise.all([
    api.consent.revokeTermPath?.(botId, prefix),
    api.consent.revokeCliPath(botId, prefix),
  ]);
}

/** 单个 bot 的权限区：Ask / Auto / Always + 能力批准 + 目录信任 */
function botPermSection(botId, grants, caps, mode = "ask", { linkSys = true, cliPaths = [], termPaths = [] } = {}) {
  const label = (id) => caps.find((c) => c.id === id)?.label || id;
  const m = mode === "auto" || mode === "always" ? mode : "ask";
  const dirs = codingTrustDirs(termPaths, cliPaths);
  const bits = [
    m === "always" ? "几乎全放行" : m === "auto" ? "安全自动过" : "逐次问",
    grants.length ? `${grants.length} 项能力` : "无单独能力",
    dirs.length ? `${dirs.length} 个信任目录` : "",
  ].filter(Boolean);
  return `
    <div class="d-sec bot-perm" data-bot="${esc(botId)}">
      <h4>权限 <button class="ghost-btn bp-overview" type="button" title="能力 / 命令 / 目录 / Webhook">总览</button></h4>
      <div class="trust-strip">档位只决定默认要不要问你。预览、批准和点控是三件事，软件不会偷偷替你授权。</div>
      <div class="d-card bp-summary bp-stack">
        <div class="c-main">
          <div class="c-title">当前授权</div>
          <div class="c-sub">${esc(bits.join(" · "))}</div>
        </div>
        <button class="ghost-btn bp-overview" type="button">看详情</button>
      </div>
      <div class="d-card bp-mode-card bp-stack">
        <div class="c-main">
          <div class="c-title">权限模式</div>
          <div class="c-sub">${esc(PERM_MODE_HINT[m])}</div>
        </div>
        <select class="skin-select bp-mode" title="权限模式">
          <option value="ask" ${m === "ask" ? "selected" : ""}>询问 · 每次先问</option>
          <option value="auto" ${m === "auto" ? "selected" : ""}>自动 · 安全项放行</option>
          <option value="always" ${m === "always" ? "selected" : ""}>放行 · 几乎全过</option>
        </select>
      </div>
      ${grants.map((g) => `
        <div class="d-card bp-stack"><div class="c-main"><div class="c-title">${esc(label(g.cap))}</div>
          <div class="c-sub">${g.once ? "仅一次" : g.expiresAt ? `到 ${esc(fmtTime(g.expiresAt))}` : "长期"}${g.grantedAt ? ` · ${esc(fmtTime(g.grantedAt))}` : ""}</div></div>
          <button class="ghost-btn danger-text" data-revoke="${esc(g.cap)}">撤销</button></div>`).join("") || emptyLine("还没有单独批准", "档位只决定默认要不要问。要给这一只单独放行，用下面的批准。")}
      ${dirs.length ? `<div class="hint" style="margin-top:8px">信任目录（开终端、打字、派 Coding CLI）</div>${dirs.map((p) => `
        <div class="d-card bp-stack"><div class="c-main"><div class="c-title" title="${esc(p.prefix)}">${esc(p.prefix)}</div>
          <div class="c-sub">开终端、打字、派工${p.createdAt ? ` · ${esc(fmtTime(p.createdAt))}` : ""}</div></div>
          <button class="ghost-btn danger-text" data-revoke-codingpath="${esc(p.prefix)}">撤销</button></div>`).join("")}` : ""}
      <div class="mx-inline sa-grant bot-perm-grant">
        <select class="skin-select bp-cap">${caps.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("")}</select>
        <select class="skin-select bp-ttl"><option value="0">长期</option><option value="3600000">1 小时</option><option value="86400000">1 天</option><option value="once">仅一次</option></select>
        <button class="ghost-btn bp-grant">批准</button>
      </div>
      ${linkSys ? `<button class="ghost-btn bp-sysaccess" style="margin-top:4px">命令规则与操作记录…</button>` : ""}
    </div>`;
}

function bindBotPerm(root, botId, onChange) {
  const sec = root.querySelector?.(".bot-perm") || root;
  sec.querySelectorAll("[data-revoke]").forEach((btn) => (btn.onclick = async () => {
    await api.consent.revoke(botId, btn.dataset.revoke);
    onChange?.();
  }));
  sec.querySelectorAll("[data-revoke-codingpath], [data-revoke-clipath], [data-revoke-termpath]").forEach((btn) => (btn.onclick = async () => {
    const prefix = btn.dataset.revokeCodingpath || btn.dataset.revokeClipath || btn.dataset.revokeTermpath;
    await revokeCodingDir(botId, prefix);
    onChange?.();
  }));
  const grantBtn = sec.querySelector(".bp-grant");
  if (grantBtn) grantBtn.onclick = async () => {
    const ttl = sec.querySelector(".bp-ttl")?.value || "0";
    const cap = sec.querySelector(".bp-cap")?.value;
    if (!cap) return;
    await api.consent.grant(botId, cap, ttl === "once" ? { once: true } : Number(ttl) ? { ttlMs: Number(ttl) } : undefined);
    onChange?.();
  };
  const modeSel = sec.querySelector(".bp-mode");
  if (modeSel) modeSel.onchange = async () => {
    const next = modeSel.value === "auto" || modeSel.value === "always" ? modeSel.value : "ask";
    const prev = modeSel.dataset.prev || "ask";
    if (next === "always" && !confirm(`几乎全放行后，${botById(botId)?.name || "这个 bot"} 将可直接执行危险命令（sudo、删目录等），禁止规则仍生效。确定吗？`)) {
      modeSel.value = prev;
      return;
    }
    if (next === "auto" && prev === "ask" && !confirm(`安全自动过后，${botById(botId)?.name || "这个 bot"} 的命令行、开终端和派工不再逐个询问（危险命令除外）。确定吗？`)) {
      modeSel.value = prev;
      return;
    }
    await api.consent.setMode(botId, next);
    modeSel.dataset.prev = next;
    onChange?.();
  };
  if (modeSel) modeSel.dataset.prev = modeSel.value;
  const sys = sec.querySelector(".bp-sysaccess");
  if (sys) sys.onclick = () => { closeModal(); sysaccessFlow(); };
  sec.querySelectorAll(".bp-overview").forEach((btn) => (btn.onclick = () => botAccessFlow(botId)));
}

/** 「这个 bot 还能干什么」一页总览：模式 / 能力 / 命令 / 目录 / 例行 URL / 网关 */
async function botAccessFlow(botId) {
  const bot = botById(botId);
  if (!bot) return;
  const modal = sheet({
    icon: "授",
    title: `${bot.name} · 授权总览`,
    sub: "累计授权、命令规则、工程目录与例行能力 URL",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  const render = async () => {
    const ov = await api.consent.overview(botId).catch((e) => ({ error: errText(e) }));
    if (ov?.error) {
      body.innerHTML = errorLine("读不到总览", ov.error);
      return;
    }
    const modeName = ov.mode === "always" ? "几乎全放行" : ov.mode === "auto" ? "安全自动过" : "逐次问";
    const hooks = (ov.routines || []).filter((r) => r.hasWebhook);
    body.innerHTML = `
      ${ov.warnings?.length ? `<div class="notify-hint">${ov.warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join("")}</div>` : ""}
      <div class="d-sec"><h4>还能干什么</h4>
        <ul class="ba-list">${(ov.canDo || []).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
      </div>
      <div class="d-sec"><h4>权限模式</h4>
        <div class="d-card"><div class="c-main"><div class="c-title">${esc(modeName)}</div>
          <div class="c-sub">${esc(ov.modeHint || "")}</div></div>
          <button class="ghost-btn" id="ba-edit-perm">改权限</button></div>
      </div>
      <div class="d-sec"><h4>已批准能力 · ${(ov.grants || []).length}</h4>
        ${(ov.grants || []).map((g) => `
          <div class="d-card"><div class="c-main"><div class="c-title">${esc(g.label)}</div>
            <div class="c-sub">${g.once ? "仅一次" : g.expiresAt ? `到 ${esc(fmtTime(g.expiresAt))}` : "长期"} · ${esc(fmtTime(g.grantedAt))}</div></div>
            <button class="ghost-btn danger-text" data-ba-revoke="${esc(g.cap)}">撤销</button></div>`).join("")
          || emptyLine("还没有单独批准", "档位决定默认要不要问。要给这一只单独放行，点「改权限」。")}
      </div>
      <div class="d-sec"><h4>命令规则</h4>
        ${(ov.allowCommands || []).length ? `<div class="hint">允许：${esc(ov.allowCommands.join("、"))}</div>` : ""}
        ${(ov.denyCommands || []).length ? `<div class="hint">禁止：${esc(ov.denyCommands.join("、"))}</div>` : ""}
        ${!(ov.allowCommands || []).length && !(ov.denyCommands || []).length ? emptyLine("还没有命令规则", "允许和禁止的命令会列在这里。") : ""}
        <button class="ghost-btn" id="ba-rules" style="margin-top:6px">管理命令规则…</button>
      </div>
      <div class="d-sec"><h4>信任目录</h4>
        ${codingTrustDirs(ov.termPaths || [], ov.cliPaths || []).map((p) => `
          <div class="d-card"><div class="c-main"><div class="c-title" title="${esc(p.prefix)}">${esc(p.prefix)}</div><div class="c-sub">开终端、打字、派工</div></div>
            <button class="ghost-btn danger-text" data-ba-coding="${esc(p.prefix)}">撤销</button></div>`).join("")
          || emptyLine("还没有信任目录", "放行过的目录里，开终端和派工不再逐次询问。")}
      </div>
      <div class="d-sec"><h4>例行能力 URL · ${hooks.length}</h4>
        <div class="hint">POST 即可触发；优先用云服务公网链接（例行里的入站）。本机网关仅备用：${ov.gateway?.enabled
          ? (ov.gateway.loopback ? "本机回环可用" : `监听 ${esc(ov.gateway.host)}`)
          : ov.gateway?.remoteBlocked
            ? "未允许远程（Connect → 本机网关）"
            : "未开启"}。</div>
        ${hooks.map((r) => `
          <div class="d-card"><div class="c-main"><div class="c-title">${esc(r.name)}${r.enabled ? "" : " · 已暂停"}</div>
            <div class="c-sub" style="word-break:break-all">${esc(r.capabilityUrl || r.webhookToken || "")}</div></div>
            <button class="ghost-btn" data-ba-copy="${esc(r.capabilityUrl || r.webhookToken || "")}">复制</button></div>`).join("")
          || emptyLine("还没有例行链接", "在例行上开通 Webhook 之后，地址会出现在这里。")}
      </div>
      <div class="d-sec"><h4>最近操作</h4>
        ${(ov.recentAudit || []).map((e) => `
          <div class="hint">${esc(fmtTime(e.at))} · ${e.ok ? "✓" : "✕"} ${esc(e.action)}${e.cap ? ` · ${esc(e.cap)}` : ""}${e.detail ? ` · ${esc(e.detail)}` : ""}</div>`).join("")
          || emptyLine("还没有操作记录", "批准或拒绝之后，最近的操作会留在这里。")}
      </div>`;
    body.querySelector("#ba-edit-perm")?.addEventListener("click", () => {
      closeModal();
      if (currentBot?.id === botId) toggleDetails(true);
      else selectBot(bot).then(() => toggleDetails(true));
    });
    body.querySelector("#ba-rules")?.addEventListener("click", () => { closeModal(); sysaccessFlow(); });
    body.querySelectorAll("[data-ba-revoke]").forEach((btn) => (btn.onclick = async () => {
      await api.consent.revoke(botId, btn.dataset.baRevoke);
      render();
      if (currentBot?.id === botId) renderDetails(currentBot);
    }));
    body.querySelectorAll("[data-ba-coding], [data-ba-term], [data-ba-cli]").forEach((btn) => (btn.onclick = async () => {
      const prefix = btn.dataset.baCoding || btn.dataset.baTerm || btn.dataset.baCli;
      await revokeCodingDir(botId, prefix);
      render();
      if (currentBot?.id === botId) renderDetails(currentBot);
    }));
    body.querySelectorAll("[data-ba-copy]").forEach((btn) => (btn.onclick = async () => {
      const t = btn.dataset.baCopy;
      if (!t) return;
      try {
        await navigator.clipboard.writeText(t);
        btn.textContent = "已复制";
        setTimeout(() => (btn.textContent = "复制"), 1200);
      } catch { inlineAlert(t); }
    }));
  };
  await render();
}

/** 首启 / 顶条：单独配一个模型，不钻进完整设置页 */
async function quickProviderFlow(opts = {}) {
  const providers = await api.providers.list().catch(() => []);
  const modal = sheet({
    icon: "模",
    title: "接上模型",
    sub: "填一个 OpenAI 兼容接口，或选本机已登录的 CLI。",
    wide: true,
  });
  modal.querySelector(".mx-body").innerHTML = providerForm({});
  bindProviderForm(modal, {}, providers, async () => {
    closeModal();
    const bar = $("#setup-banner");
    if (bar) delete bar.dataset.dismissed;
    if (currentBot) await syncSetupBanner();
    else await renderEmptyState();
    if (opts.continueToBot && bots.length === 0 && typeof createBotFlow === "function") createBotFlow();
  }, closeModal);
}

/* ---- 模型设置 ---- */
async function settingsFlow() {
  const modal = sheet({ icon: "模", title: "模型设置", sub: "先接上。本机探测、图片和用量在「高级」。", wide: true });
  const body = modal.querySelector(".mx-body");
  let editing = null; // null = 不在编辑；{} = 新建；provider = 编辑
  let advOpen = false;
  const caps = await api.providers.capabilities().catch(() => ({}));
  const render = async () => {
    const keepAdv = body.querySelector("#model-adv");
    if (keepAdv) advOpen = keepAdv.open;
    const providers = await api.providers.list();
    const usage = (p) => bots.filter((b) => effectiveProvider(b, providers)?.id === p.id).length;
    const cold = providers.length === 0;
    body.innerHTML = `
      <div class="d-sec"><h4>模型 <button class="primary-btn" id="pv-new" type="button">接上</button></h4>
        <div class="hint">${cold ? "先接一个 OpenAI 兼容接口，或本机已登录的 CLI。保存后就能认真对话。" : "没单独指定时用「默认」。每个 bot 也可在右侧详情里另选。"}</div>
        ${providers.map((p) => `
          <div class="d-card" data-id="${esc(p.id)}">
            <div class="c-main"><div class="c-title">${esc(p.name)} ${isDefaultProvider(p, providers) ? '<span class="tag on">默认</span>' : ""}</div>
              <div class="c-sub">${p.kind === "cli" ? `CLI · ${esc(p.cliName ?? "")}` : `API · ${esc(p.baseUrl ?? "")}`}${p.model ? ` · ${esc(p.model)}` : ""} · ${usage(p)} 个 bot 在用</div>
              <div class="pv-test c-sub"></div></div>
            <span class="mx-ops">
              <button class="ghost-btn" data-op="test">测试</button>
              <button class="ghost-btn" data-op="edit">编辑</button>
              ${isDefaultProvider(p, providers) ? "" : `<button class="ghost-btn" data-op="def">设为默认</button>`}
              <button class="ghost-btn danger-text" data-op="del">删除</button>
            </span>
          </div>`).join("")}
      </div>
      ${editing ? providerForm(editing) : ""}
      <details class="model-adv" id="model-adv"${advOpen ? " open" : ""}>
        <summary>高级</summary>
        <div class="model-adv-body${advOpen ? "" : " is-collapsed"}">
        <div class="d-sec"><h4>外观主题</h4>
          <div class="theme-seg" role="radiogroup" aria-label="外观主题">
            ${[
              ["auto", "跟随系统", "monitor"],
              ["light", "暖纸浅色", "sun"],
              ["dark", "曜石深色", "moon"],
            ].map(([m, label, ico]) => {
              const cur = typeof getThemeMode === "function" ? getThemeMode() : "auto";
              const svg = typeof svgIcon === "function" ? svgIcon(ico) : "";
              return `<button type="button" class="theme-seg-btn${cur === m ? " on" : ""}" data-theme-pick="${m}" role="radio" aria-checked="${cur === m}">${svg}<span>${label}</span></button>`;
            }).join("")}
          </div>
          <div class="hint">快捷键 ⌘⇧D 或输入框 /theme 可随时切换。</div>
        </div>
        <div class="d-sec"><h4>本机 CLI <button class="ghost-btn" id="cli-refresh" type="button" title="重新探测">刷新</button></h4>
          <div class="mx-chips">${Object.keys(caps).length ? Object.entries(caps).map(([c, info]) => `<span class="mx-chip ${info?.ready ? "ok" : info?.installed ? "" : ""}" title="${esc(info?.bin || c)}">${info?.ready ? "✓" : info?.installed ? "○" : "✕"} ${esc(c)}${info?.ready ? " · 可派工" : info?.installed ? " · 未就绪" : ""}${info?.version ? ` · ${esc(String(info.version).split(" ")[0])}` : ""}${info?.account ? ` · ${esc(info.account)}` : ""}</span>`).join("") : ["agy", "claude", "codex", "cursor"].map((c) => `<span class="mx-chip">… ${c}</span>`).join("")}</div>
          <div class="hint">名单来自本机探测。对话里的本地 CLI 是聊天；改工程另走派工。</div>
        </div>
        <div class="d-sec"><h4>联网搜索引擎</h4>
          <div class="d-card">
            <div class="c-main">
              <div class="c-title">多引擎自动路由</div>
              <div class="c-sub">优先使用环境变量里的 <code>TAVILY_API_KEY</code> / <code>BRAVE_API_KEY</code> / <code>EXA_API_KEY</code> / <code>SEARXNG_URL</code>，未配置时自动回退至 DuckDuckGo。</div>
            </div>
            <button class="ghost-btn" id="ws-env-go" type="button">环境配置</button>
          </div>
        </div>
        <div id="ig-sec"></div>
        <div id="em-sec"></div>
        <div id="us-sec"></div>
        </div>
      </details>`;
    renderImageGen(body.querySelector("#ig-sec"));
    renderEmbedding(body.querySelector("#em-sec"));
    renderUsage(body.querySelector("#us-sec"));
    body.querySelectorAll("[data-theme-pick]").forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.dataset.themePick;
        if (typeof setThemeMode === "function") setThemeMode(mode);
        body.querySelectorAll("[data-theme-pick]").forEach((b) => {
          const on = b.dataset.themePick === mode;
          b.classList.toggle("on", on);
          b.setAttribute("aria-checked", String(on));
        });
      };
    });
    body.querySelector("#ws-env-go")?.addEventListener("click", () => {
      if (typeof envFlow === "function") envFlow();
    });
    body.querySelector("#model-adv")?.addEventListener("toggle", (e) => {
      advOpen = e.currentTarget.open;
      e.currentTarget.querySelector(".model-adv-body")?.classList.toggle("is-collapsed", !advOpen);
    });
    body.querySelector("#cli-refresh")?.addEventListener("click", async () => {
      Object.assign(caps, await api.providers.capabilities(true).catch(() => caps));
      render();
    });
    body.querySelector("#pv-new").onclick = () => { editing = {}; render(); };
    body.querySelectorAll(".d-card[data-id]").forEach((card) => (card.onclick = async (e) => {
      const op = e.target.closest("button")?.dataset.op;
      const p = providers.find((x) => x.id === card.dataset.id);
      if (!op || !p) return;
      if (op === "edit") { editing = p; return render(); }
      if (op === "def") { await api.providers.setDefault(p.id); if (currentBot) renderDetails(currentBot); return render(); }
      if (op === "del") {
        const n = usage(p);
        if (!confirm(`删除「${p.name}」？${n ? `\n有 ${n} 个 bot 在用它，删除后会改用默认模型。` : ""}`)) return;
        await api.providers.remove(p.id);
        return render();
      }
      if (op === "test") {
        const el = card.querySelector(".pv-test");
        el.className = "pv-test c-sub";
        el.textContent = "测试中…";
        const r = await api.providers.test(p.id).catch((err) => ({ ok: false, detail: errText(err) }));
        if (r.ok) {
          el.className = "pv-test c-sub ok";
          el.textContent = `✓ 连接成功${r.detail ? `：${r.detail}` : ""}`;
        } else {
          el.className = "pv-test";
          el.innerHTML = errorLine(r.detail ? `连接失败：${r.detail}` : "连接失败");
        }
      }
    }));
    if (editing) bindProviderForm(body, editing, providers, async () => { editing = null; await render(); if (currentBot) renderDetails(currentBot); }, () => { editing = null; render(); });
  };
  render();
}

/* ---- 图片生成接口（image.generate / image.edit 用） ---- */
const IMAGE_PRESETS = {
  custom: { name: "自定义", baseUrl: "", model: "", editModel: "" },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-image-1", editModel: "gpt-image-1" },
  siliconflow_cn: { name: "SiliconFlow 国内", baseUrl: "https://api.siliconflow.cn/v1", model: "Kwai-Kolors/Kolors", editModel: "Qwen/Qwen-Image-Edit-2509" },
  siliconflow: { name: "SiliconFlow 国际", baseUrl: "https://api.siliconflow.com/v1", model: "Tongyi-MAI/Z-Image-Turbo", editModel: "Qwen/Qwen-Image-Edit" },
};
async function renderImageGen(box, editing = false) {
  const cfg = await api.config.get("imageGen");
  if (!editing) {
    box.innerHTML = `<div class="d-sec"><h4>图片生成</h4>
      <div class="d-card"><span class="ws-dot ${cfg?.baseUrl ? "ok" : ""}"></span>
        <div class="c-main"><div class="c-title">${cfg?.baseUrl ? esc(cfg.model) : "未配置"}</div>
          <div class="c-sub">${cfg?.baseUrl ? `${esc(cfg.baseUrl)}${cfg.editModel ? ` · 改图 ${esc(cfg.editModel)}` : ""}` : "任意 OpenAI 兼容 /images/generations；预设只是快捷填充"}</div></div>
        <button class="ghost-btn" id="ig-edit">${cfg?.baseUrl ? "编辑" : "配置"}</button>
      </div></div>`;
    box.querySelector("#ig-edit").onclick = () => renderImageGen(box, true);
    return;
  }
  box.innerHTML = `<div class="d-sec mx-form"><h4>图片生成接口</h4>
    <div class="hint">不限供应商：填该服务的接口地址、密钥、模型名即可（协议兼容 OpenAI <code>/images/generations</code>；改图另可走 <code>/images/edits</code>）。下面预设仅快捷填表。</div>
    <div class="mx-seg">${Object.entries(IMAGE_PRESETS).map(([k, v]) => `<button data-preset="${k}">${v.name}</button>`).join("")}</div>
    <div class="mx-grid">
      <label>接口地址</label><input id="ig-url" value="${esc(cfg?.baseUrl ?? "")}" placeholder="https://你的中转或官方/v1" />
      <label>密钥</label><input id="ig-key" type="password" placeholder="${cfg?.apiKey ? "已保存，留空不修改" : "sk-..."}" />
      <label>生成模型</label><input id="ig-model" value="${esc(cfg?.model ?? "")}" placeholder="供应商提供的模型 id" />
      <label>改图模型</label><input id="ig-edit-model" value="${esc(cfg?.editModel ?? "")}" placeholder="可选，不填用生成模型" />
      <label>尺寸</label><input id="ig-size" value="${esc(cfg?.size ?? "")}" placeholder="默认 1024x1024" />
    </div>
    <div class="form-err" id="ig-err"></div>
    <div class="actions">${cfg?.baseUrl ? `<button class="ghost-btn danger-text" id="ig-clear">清除</button>` : ""}<button class="ghost-btn" id="ig-cancel">取消</button><button class="primary-btn" id="ig-save">保存</button></div>
  </div>`;
  const $b = (s) => box.querySelector(s);
  box.querySelectorAll("[data-preset]").forEach((btn) => (btn.onclick = () => {
    const p = IMAGE_PRESETS[btn.dataset.preset];
    $b("#ig-url").value = p.baseUrl; $b("#ig-model").value = p.model; $b("#ig-edit-model").value = p.editModel;
    box.querySelectorAll("[data-preset]").forEach((x) => x.classList.toggle("on", x === btn));
  }));
  $b("#ig-cancel").onclick = () => renderImageGen(box);
  if ($b("#ig-clear")) $b("#ig-clear").onclick = async () => {
    const btn = $b("#ig-clear");
    if (btn.dataset.armed !== "1") {
      btn.dataset.armed = "1";
      btn.textContent = "再点清除";
      return;
    }
    await api.config.set("imageGen", null);
    renderImageGen(box);
  };
  $b("#ig-save").onclick = async () => {
    const baseUrl = $b("#ig-url").value.trim(), model = $b("#ig-model").value.trim(), key = $b("#ig-key").value.trim();
    const fail = (text) => { $b("#ig-err").innerHTML = errorLine(text); };
    if (!baseUrl || !model) return fail("填接口地址和生成模型");
    if (!key && !cfg?.apiKey) return fail("填密钥");
    await api.config.set("imageGen", { baseUrl, model, editModel: $b("#ig-edit-model").value.trim() || undefined, size: $b("#ig-size").value.trim() || undefined, apiKey: key || "__keep__" });
    renderImageGen(box);
  };
  box.scrollIntoView({ block: "nearest" });
}

/* ---- 模型用量（每轮所有调用合计：工具轮、推理预想、自检、压缩） ---- */
function fmtTok(n) { return n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n); }
async function renderUsage(box) {
  const u = await api.usage.summary().catch(() => null);
  const card = (title, rows) => {
    const list = Object.entries(rows ?? {});
    const tot = list.reduce((a, [, r]) => ({ input: a.input + r.input, output: a.output + r.output, calls: a.calls + r.calls, turns: a.turns + r.turns, cached: a.cached + (r.cached ?? 0) }), { input: 0, output: 0, calls: 0, turns: 0, cached: 0 });
    const hit = tot.cached && tot.input ? `（${Math.round((tot.cached / tot.input) * 100)}% 命中缓存，这部分按约 1/10 计费）` : "";
    return `<div class="d-card"><div class="c-main"><div class="c-title">${title}：${fmtTok(tot.input + tot.output)} 用量</div>
      <div class="c-sub">${tot.turns} 轮回复 · ${tot.calls} 次模型调用 · 输入 ${fmtTok(tot.input)}${hit} / 输出 ${fmtTok(tot.output)}${list.length > 1 ? `<br>${list.map(([k, r]) => `${esc(k)}：${fmtTok(r.input + r.output)}`).join("<br>")}` : ""}</div></div></div>`;
  };
  box.innerHTML = `<div class="d-sec"><h4>用量</h4>${u ? card("今天", u.today) + card("本月", u.month) : emptyLine("还没有用量", "开始对话后，这里会显示今天和本月的统计。")}</div>`;
}

/* ---- 语义回想（记忆 + 过往对话的向量检索） ---- */
const EMBED_PRESETS = {
  custom: { name: "自定义", baseUrl: "", model: "" },
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "text-embedding-3-small" },
  siliconflow_cn: { name: "SiliconFlow 国内", baseUrl: "https://api.siliconflow.cn/v1", model: "BAAI/bge-m3" },
  siliconflow: { name: "SiliconFlow 国际", baseUrl: "https://api.siliconflow.com/v1", model: "BAAI/bge-m3" },
};
async function renderEmbedding(box, editing = false) {
  const cfg = await api.embedding.get().catch(() => ({ mode: "local" }));
  const st = cfg.status;
  const stateText = cfg.mode === "off" ? "已关闭，只按关键词找记忆"
    : st?.error ? `出错：${st.error}`
    : st ? `已建索引 ${st.indexed} / ${st.total} 条${st.indexed < st.total ? "（后台进行中）" : ""}` : "准备中";
  const modeName = { local: "本地模型 · multilingual-e5-small", api: `在线接口 · ${cfg.model ?? ""}`, off: "关闭" }[cfg.mode] ?? cfg.mode;
  if (!editing) {
    box.innerHTML = `<div class="d-sec"><h4>语义回想</h4>
      <div class="d-card"><span class="ws-dot ${cfg.mode === "off" || st?.error ? "" : st && st.indexed < st.total ? "on" : "ok"}"></span>
        <div class="c-main"><div class="c-title">${esc(modeName)}</div>
          <div class="c-sub">${esc(stateText)}。bot 会按意思想起相关的记忆和过往对话${cfg.mode === "local" ? "；首次使用自动下载约 120MB 模型，之后离线" : cfg.mode === "api" && cfg.baseUrl ? ` · ${esc(cfg.baseUrl)}` : ""}。在线模式任意 OpenAI 兼容 /embeddings</div></div>
        <button class="ghost-btn" id="em-edit">修改</button>
      </div></div>`;
    box.querySelector("#em-edit").onclick = () => renderEmbedding(box, true);
    return;
  }
  box.innerHTML = `<div class="d-sec mx-form"><h4>语义回想</h4>
    <div class="mx-seg" id="em-mode">${[["local", "本地模型"], ["api", "在线接口"], ["off", "关闭"]].map(([v, l]) => `<button data-mode="${v}" class="${cfg.mode === v ? "on" : ""}">${l}</button>`).join("")}</div>
    <div id="em-api" style="display:${cfg.mode === "api" ? "block" : "none"}">
      <div class="hint">不限供应商：填该服务的接口地址、密钥、向量模型即可（协议兼容 OpenAI <code>/embeddings</code>）。下面预设仅快捷填表。</div>
      <div class="mx-seg">${Object.entries(EMBED_PRESETS).map(([k, v]) => `<button data-preset="${k}">${v.name}</button>`).join("")}</div>
      <div class="mx-grid">
        <label>接口地址</label><input id="em-url" value="${esc(cfg.baseUrl ?? "")}" placeholder="https://你的中转或官方/v1" />
        <label>密钥</label><input id="em-key" type="password" placeholder="${cfg.apiKey ? "已保存，留空不修改" : "sk-..."}" />
        <label>向量模型</label><input id="em-model" value="${esc(cfg.model ?? "")}" placeholder="供应商提供的 embedding 模型 id" />
      </div>
      <div class="hint">保存时会先测试一次连接；换模型后会在后台重建索引。</div>
    </div>
    <div class="pf-result" id="em-result"></div>
    <div class="actions"><button class="ghost-btn" id="em-cancel">取消</button><button class="primary-btn" id="em-save">保存</button></div>
  </div>`;
  const $b = (s) => box.querySelector(s);
  let mode = cfg.mode;
  box.querySelectorAll("[data-mode]").forEach((btn) => (btn.onclick = () => {
    mode = btn.dataset.mode;
    box.querySelectorAll("[data-mode]").forEach((x) => x.classList.toggle("on", x === btn));
    $b("#em-api").style.display = mode === "api" ? "block" : "none";
  }));
  box.querySelectorAll("[data-preset]").forEach((btn) => (btn.onclick = () => {
    const p = EMBED_PRESETS[btn.dataset.preset];
    $b("#em-url").value = p.baseUrl; $b("#em-model").value = p.model;
    box.querySelectorAll("[data-preset]").forEach((x) => x.classList.toggle("on", x === btn));
  }));
  $b("#em-cancel").onclick = () => renderEmbedding(box);
  $b("#em-save").onclick = async () => {
    const key = $b("#em-key").value.trim();
    const res = $b("#em-result");
    if (mode === "api") {
      const baseUrl = $b("#em-url").value.trim(), model = $b("#em-model").value.trim();
      if (!baseUrl || !model) {
        res.className = "";
        res.innerHTML = errorLine("填接口地址和向量模型");
        return;
      }
      if (!key && !cfg.apiKey) {
        res.className = "";
        res.innerHTML = errorLine("填密钥");
        return;
      }
    }
    res.textContent = mode === "api" ? "测试连接中…" : "保存中…";
    try {
      await api.embedding.set({ mode, baseUrl: $b("#em-url").value.trim(), model: $b("#em-model").value.trim(), apiKey: key || (cfg.apiKey ? "__keep__" : "") });
      renderEmbedding(box);
    } catch (err) {
      res.className = "";
      res.innerHTML = errorLine(errText(err));
    }
  };
  box.scrollIntoView({ block: "nearest" });
}

function providerForm(p) {
  const isNew = !p.id;
  const isCli = p.kind === "cli";
  return `
    <div class="d-sec mx-form" id="pv-form">
      <h4>${isNew ? "接上模型" : `编辑「${esc(p.name)}」`}</h4>
      <div class="mx-grid">
        <label>类型</label><select id="pf-kind" class="skin-select" ${isNew ? "" : "disabled"}><option value="openai-compat" ${isCli ? "" : "selected"}>OpenAI 兼容 API</option><option value="cli" ${isCli ? "selected" : ""}>本机 CLI（agy / claude / codex / cursor）</option></select>
        <label class="pf-cli">CLI</label><select id="pf-cli" class="skin-select pf-cli" ${isNew ? "" : "disabled"}>${["agy", "claude", "codex", "cursor"].map((c) => `<option ${p.cliName === c ? "selected" : ""}>${c}</option>`).join("")}</select>
        <label>名称</label><input id="pf-name" value="${esc(p.name ?? "")}" placeholder="例如 DeepSeek" />
        <label>接口地址</label><input id="pf-url" value="${esc(p.baseUrl ?? "")}" placeholder="https://api.deepseek.com/v1" />
        <label>密钥</label><input id="pf-key" type="password" placeholder="${p.apiKey ? "已保存，留空不修改" : "sk-..."}" />
        <label>模型</label><input id="pf-model" value="${esc(p.model ?? "")}" placeholder="deepseek-chat" />
        <label class="pf-api">深度思考模型</label><input id="pf-think" class="pf-api" value="${esc(p.thinkModel ?? "")}" placeholder="可选。开「深度思考」时换用的推理模型；DeepSeek 不填自动用 deepseek-reasoner" />
      </div>
      <div class="pf-result"></div>
      <div class="actions"><button class="ghost-btn" id="pf-cancel" type="button">取消</button><button class="ghost-btn" id="pf-test" type="button">测试连接</button><button class="primary-btn" id="pf-save" type="button">${isNew ? "添加" : "保存"}</button></div>
    </div>`;
}

function bindProviderForm(root, p, providers, onSaved, onCancel) {
  const $f = (s) => root.querySelector(s);
  const sync = () => {
    const cli = $f("#pf-kind").value === "cli";
    root.querySelectorAll(".pf-cli").forEach((el) => (el.style.display = cli ? "" : "none"));
    root.querySelectorAll(".pf-api").forEach((el) => (el.style.display = cli ? "none" : ""));
    $f("#pf-url").placeholder = cli ? "留空 = 用 CLI 本地配置" : "https://api.deepseek.com/v1";
    $f("#pf-model").placeholder = cli ? "留空 = 用 CLI 默认模型" : "deepseek-chat";
    if (!p.id && !$f("#pf-name").value) $f("#pf-name").value = cli ? `本地 ${$f("#pf-cli").value}` : "";
  };
  sync();
  $f("#pf-kind").onchange = () => { $f("#pf-name").value = ""; sync(); };
  $f("#pf-cli").onchange = () => { if (/^本地 /.test($f("#pf-name").value) || !$f("#pf-name").value) $f("#pf-name").value = `本地 ${$f("#pf-cli").value}`; };
  const read = () => {
    const kind = $f("#pf-kind").value;
    return {
      kind,
      name: $f("#pf-name").value.trim() || "未命名",
      baseUrl: $f("#pf-url").value.trim() || undefined,
      apiKey: $f("#pf-key").value.trim() || undefined,
      model: $f("#pf-model").value.trim() || undefined,
      thinkModel: kind === "cli" ? undefined : $f("#pf-think").value.trim() || undefined,
      cliName: kind === "cli" ? $f("#pf-cli").value : undefined,
    };
  };
  const result = $f(".pf-result");
  $f("#pf-cancel").onclick = onCancel;
  $f("#pf-test").onclick = async () => {
    const cfg = read();
    if (cfg.kind === "openai-compat" && !cfg.baseUrl) {
      result.className = "pf-result";
      result.innerHTML = errorLine("请填写接口地址");
      return;
    }
    result.className = "pf-result test-result";
    result.textContent = "测试中…";
    const r = await api.providers.testConfig({ ...cfg, apiKey: cfg.apiKey ?? p.apiKey }).catch((e) => ({ ok: false, detail: errText(e) }));
    if (r.ok) {
      result.className = "pf-result test-result ok";
      result.textContent = `✓ 连接成功${r.detail ? `：${r.detail}` : ""}`;
    } else {
      result.className = "pf-result";
      result.innerHTML = errorLine(r.detail ? `连接失败：${r.detail}` : "连接失败");
    }
  };
  $f("#pf-save").onclick = async () => {
    const cfg = read();
    if (cfg.kind === "openai-compat" && !cfg.baseUrl) { result.className = "pf-result"; result.innerHTML = errorLine("请填写接口地址"); return; }
    try {
      if (p.id) await api.providers.update(p.id, { name: cfg.name, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, thinkModel: cfg.thinkModel });
      else {
        if (cfg.kind === "cli" && providers.some((x) => x.id === `cli-${cfg.cliName}`) && !confirm(`已经有 ${cfg.cliName} 的 CLI provider，覆盖它？`)) return;
        await api.providers.add({ ...cfg, isDefault: providers.length === 0 });
      }
      onSaved();
    } catch (e) {
      result.className = "pf-result";
      result.innerHTML = errorLine(errText(e));
    }
  };
  root.querySelector("#pv-form").scrollIntoView({ block: "nearest" });
}

/* ---- 迁移 ---- */
async function migrateFlow() {
  const modal = sheet({ icon: "迁", title: "迁移", sub: "把 bot、模型配置和形象打包成一个文件，换电脑时导入即可" });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="d-card"><div class="c-main"><div class="c-title">导出</div><div class="c-sub">包含 bot、模型配置、形象和皮肤</div></div>
      <label class="chk"><input type="checkbox" id="mg-keys" /> 包含密钥</label><button class="primary-btn" id="mg-export">导出…</button></div>
    <div class="d-card"><div class="c-main"><div class="c-title">导入</div><div class="c-sub">同名 bot 会被覆盖，形象文件会一并复制</div></div>
      <button class="ghost-btn" id="mg-import">选择文件…</button></div>
    <div class="mg-result"></div>`;
  const result = body.querySelector(".mg-result");
  body.querySelector("#mg-export").onclick = async () => {
    const path = await api.system.pickFile({ save: true, title: "导出到", defaultPath: `harness-export-${new Date().toISOString().slice(0, 10)}.json` });
    if (!path) return;
    const keys = body.querySelector("#mg-keys").checked;
    try {
      await api.migration.export(path, !keys);
      result.className = "mg-result test-result ok";
      result.innerHTML = `✓ 已导出${keys ? "（含密钥，注意保管）" : "（密钥已脱敏）"} <a href="#" id="mg-reveal">在访达中显示</a>`;
      result.querySelector("#mg-reveal").onclick = (e) => { e.preventDefault(); api.system.reveal(path); };
    } catch (e) { result.className = "mg-result"; result.innerHTML = errorLine(errText(e)); }
  };
  body.querySelector("#mg-import").onclick = async () => {
    const path = await api.system.pickFile({ title: "选择导出文件" });
    if (!path || !confirm(`从 ${path.split("/").pop()} 导入？同名 bot 会被覆盖。`)) return;
    try {
      const r = await api.migration.import(path);
      result.className = "mg-result test-result ok";
      result.textContent = `✓ 导入完成：${r.importedBots} 个 bot、${r.importedProviders} 个 provider、${r.importedPets} 个宠物、${r.importedSkins ?? 0} 个皮肤、${r.importedEnv ?? 0} 项配置、${r.importedProjects ?? 0} 个项目、${r.importedRules ?? 0} 条命令规则` +
        (r.skippedPlans > 0 ? `；另跳过 ${r.skippedPlans} 条旧编排（已下线，未导入）` : "") +
        (r.secretsToReenter?.length ? `。密钥绑定原电脑的钥匙串带不过来，需要重新填写：${r.secretsToReenter.map((x) => `${x.label || x.name}${x.bot ? `（${x.bot}）` : ""}`).join("、")}（bot 用到时会弹加密框）` : "");
      await refreshBots();
    } catch (e) { result.className = "mg-result"; result.innerHTML = errorLine(errText(e)); }
  };
}

async function botDetailFlow(b) {
  const reload = () => {
    closeModal();
    botDetailFlow(bots.find((x) => x.id === b.id) || b);
  };
  const [mem, stats, skills, tasks, stList, skins, grants, caps, cmd, cliPaths, termPaths] = await Promise.all([
    api.memory.list(b.id),
    api.memory.stats(b.id),
    api.skills.list(),
    api.tasks.list(b.id),
    api.status.list().catch(() => []),
    api.skins.list(),
    api.consent.list(b.id).catch(() => []),
    api.consent.caps().catch(() => []),
    api.consent.rules().catch(() => ({ rules: [], trusted: [] })),
    api.consent.cliPaths(b.id).catch(() => []),
    api.consent.termPaths ? api.consent.termPaths(b.id).catch(() => []) : Promise.resolve([]),
  ]);
  const st = stList.find((x) => x.botId === b.id) || { state: "idle" };
  const card = b.personaCard;
  const permMode = cmd.modes?.[b.id] || (cmd.trusted?.includes(b.id) ? "auto" : "ask");
  const stLab = typeof statusLabelOf === "function" ? (statusLabelOf(st) || statusLabelOf("idle")) : "空闲";
  const modal = sheet({
    icon: "设",
    title: "Bot 设置",
    sub: stLab,
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="bd-id">
      <span class="gd-name" id="bd-name" title="点击改名">${esc(b.name)} <span class="gd-edit">✎</span></span>
      ${b.petEnabled ? '<span class="tag">宠物</span>' : ""}
      <span class="status-dot st-${esc(st.state || "idle")}" title="${esc(stLab)}"></span>
    </div>
    <div class="kv">
      <label>角色</label><span class="gd-name" id="bd-role" title="点击修改">${esc(b.role || "通用助手")} <span class="gd-edit">✎</span></span>
      <label>人设</label><span class="gd-name" id="bd-persona-edit" title="点击修改">${esc(b.persona || "—")} <span class="gd-edit">✎</span></span>
      ${card ? `<label>性格</label><span>${esc(card.traits?.join("、") || "—")}</span>
      ${card.catchphrase ? `<label>口头禅</label><span>${esc(card.catchphrase)}</span>` : ""}
      ${card.background ? `<label>背景</label><span>${esc(card.background)}</span>` : ""}` : ""}
      <label>状态</label><span id="bd-status">${esc(stLab)}${st.currentTask ? " · " + esc(typeof plainChrome === "function" ? plainChrome(st.currentTask) : st.currentTask) : ""}</span>
      <label>部门</label><span>${esc(b.section || "未分组")}${b.chiefOfStaff ? " · 负责人" : ""}${(b.managedSections || []).length ? ` · 额外负责 ${(b.managedSections || []).join("、")}` : ""}</span>
      <label>记忆</label><span>${Object.entries(stats || {}).map(([k, v]) => `${k}:${v}`).join("、") || "无"}</span>
      <label>技能</label><span>${skills.filter((x) => x.enabled).map((x) => esc(x.name)).join("、") || "无"}</span>
      <label>定时</label><span>${tasks.length ? tasks.map((t) => esc(t.name) + "(" + esc(t.cron) + ")").join("、") : "无"}</span>
      <label>宠物皮肤</label>
      <span><select id="bd-skin" class="skin-select">${skins.map((s) => `<option value="${esc(s.id)}"${b.skinId === s.id ? " selected" : ""}>${esc(s.name)}${s.desc ? " — " + esc(s.desc) : ""}</option>`).join("")}</select></span>
    </div>
    ${b.chiefOfStaff ? `<div class="d-sec" id="bd-chief-box"><h4>部门故障</h4><div class="hint">载入中</div></div>` : ""}
    ${botPermSection(b.id, grants, caps, permMode, { cliPaths, termPaths })}
    <div class="actions">
      <button class="ghost-btn" id="bd-persona" type="button">生成形象</button>
      <button class="primary-btn" id="bd-chat" type="button">去对话</button>
      <button class="ghost-btn" id="bd-close" type="button">关闭</button>
    </div>
    <div class="hint" id="bd-tip"></div>`;
  bindBotPerm(modal, b.id, reload);
  const tip = () => modal.querySelector("#bd-tip");
  if (b.chiefOfStaff && api.chief?.faults) {
    const box = modal.querySelector("#bd-chief-box");
    api.chief.faults(b.id).then((r) => {
      if (!box) return;
      const faults = r?.faults || [];
      box.innerHTML = `<h4>部门故障 · 负责 ${(r?.managed || []).map(esc).join("、") || "—"}</h4>
        ${faults.map((f) => `<div class="d-card" data-sid="${esc(f.sessionId)}" data-bot="${esc(f.botId)}"><div class="c-main"><div class="c-title">${esc(f.title || f.sessionId)}</div>
          <div class="c-sub">${esc(f.state || "")} · ${esc(botById(f.botId)?.name || f.botId)}</div></div>
          <button class="ghost-btn" data-op="retry">重试</button></div>`).join("") || emptyLine("本部门没有故障线程", "出错的线程会出现在这里，可以重试。")}`;
      box.querySelectorAll("[data-sid]").forEach((card) => {
        card.querySelector('[data-op="retry"]')?.addEventListener("click", async () => {
          try {
            const out = await api.chief.retryThread(b.id, card.dataset.sid);
            tip().innerHTML = out?.ok ? noticeLine("已标记可重试，打开该线程再发即可") : errorLine("失败");
            if (out?.sessionId) {
              const target = bots.find((x) => x.id === (out.botId || card.dataset.bot));
              if (target) {
                lastSidByBot.set(target.id, out.sessionId);
                closeModal();
                await selectBot(target);
                if (currentBot?.id === target.id && currentSession !== out.sessionId) {
                  currentSession = out.sessionId;
                  await loadSessionMessages(out.sessionId, true);
                }
              }
            }
          } catch (e) { tip().innerHTML = errorLine(errText(e)); }
        });
      });
    }).catch((e) => { if (box) box.innerHTML = noticeLine(errText(e)); });
  }
  modal.querySelector("#bd-skin").onchange = async (e) => {
    await api.bots.setSkin(b.id, e.target.value);
    tip().textContent = "✅ 已切换皮肤，桌面宠物会立即换上";
    setTimeout(() => (tip().textContent = ""), 2500);
  };
  modal.querySelector("#bd-name").onclick = async () => {
    const name = await askInput("Bot 名称", "", b.name);
    if (!name || name.trim() === b.name) return;
    try {
      await api.bots.update(b.id, { name: name.trim() });
      await refreshBots();
      reload();
    } catch (err) { tip().innerHTML = errorLine(err?.message || String(err)); }
  };
  modal.querySelector("#bd-role").onclick = async () => {
    const role = await askInput("角色", "如：通用助手", b.role || "通用助手");
    if (role == null || role.trim() === (b.role || "")) return;
    await api.bots.update(b.id, { role: role.trim() });
    await refreshBots();
    reload();
  };
  modal.querySelector("#bd-persona-edit").onclick = async () => {
    const persona = await askInput("人设", "一两句话描述性格", b.persona || "");
    if (persona == null || persona.trim() === (b.persona || "")) return;
    await api.bots.update(b.id, { persona: persona.trim() });
    await refreshBots();
    reload();
  };
  modal.querySelector("#bd-persona").onclick = async () => {
    const desc = await askInput("一句话描述形象", "如：一只蓝色狐狸，可爱", "一只蓝色狐狸，可爱");
    if (desc) {
      closeModal();
      await api.persona.generate(b.id, desc);
      await refreshBots();
    }
  };
  modal.querySelector("#bd-chat").onclick = () => { closeModal(); selectBot(b); };
  modal.querySelector("#bd-close").onclick = closeModal;
}

/* ---- 记忆 ---- */
let memoryNs = null;
function nsLabel(ns) {
  if (ns === "global") return "全局共享";
  if (ns.startsWith("bot:")) return botById(ns.slice(4))?.name ?? "已删除的 bot";
  if (ns.startsWith("group:")) return `群：${groupList.find((g) => g.id === ns.slice(6))?.name ?? ns.slice(6, 14)}`;
  return ns;
}
const MEMORY_KIND = { rule: "规范", fact: "事实/偏好", summary: "摘要", note: "笔记", event: "事件" };
const MEMORY_SOURCE = { user: "用户说的", bot: "bot 记下", manual: "手动添加", auto: "自动", "auto-summarize": "自动摘要", "bot-runtime": "bot 记下" };
/** opts.ns 打开指定命名空间；opts.kind 只看某一类（rule / fact / event） */
async function memoryFlow(opts = {}) {
  const modal = sheet({ icon: "记", title: "记忆", sub: "优先在对话里说「记住 / 忘掉」。面板用于浏览与从其它助手导入。主控 bot 的记忆是你的默认入口。", wide: true });
  const body = modal.querySelector(".mx-body");
  let filter = "";
  let kindFilter = opts.kind ?? "";
  if (opts.ns) memoryNs = opts.ns;
  const render = async () => {
    const known = await api.memory.namespaces().catch(() => []);
    const all = [...new Set([...bots.map((b) => `bot:${b.id}`), ...known.filter((n) => n.startsWith("group:")), "global"])];
    if (!memoryNs || !all.includes(memoryNs)) memoryNs = currentBot ? `bot:${currentBot.id}` : all[0];
    const [entries, memo] = await Promise.all([api.memory.list(memoryNs).catch(() => []), api.memory.memo(memoryNs).catch(() => "")]);
    const count = (k) => entries.filter((e) => (k === "event" ? !["rule", "fact"].includes(e.kind) : e.kind === k)).length;
    const shown = entries
      .filter((e) => !kindFilter || (kindFilter === "event" ? !["rule", "fact"].includes(e.kind) : e.kind === kindFilter))
      .filter((e) => !filter || e.content.toLowerCase().includes(filter.toLowerCase())).slice().reverse();
    const kindTabs = [["", `全部 ${entries.length}`], ["rule", `规范 ${count("rule")}`], ["fact", `事实 ${count("fact")}`], ["event", `其他 ${count("event")}`]];
    const primary = bots.find((b) => b.isMaster);
    body.innerHTML = `
      <div class="mx-split">
        <div class="mx-nav">${all.map((n) => `<button data-ns="${esc(n)}" class="${n === memoryNs ? "on" : ""}">${esc(nsLabel(n))}${n.startsWith("bot:") && primary && n === `bot:${primary.id}` ? " · 主控" : ""}</button>`).join("")}</div>
        <div class="mx-main">
          <div class="hint">也可直接对 bot 说「你还记得什么」「忘掉…」。下面可从 ChatGPT / Claude 等粘贴导出文本批量导入。</div>
          <div class="mx-inline"><select id="mm-kind" class="skin-select"><option value="rule" ${kindFilter !== "fact" ? "selected" : ""}>规范</option><option value="fact" ${kindFilter === "fact" ? "selected" : ""}>事实/偏好</option></select><input id="mm-add" placeholder="记一条：例如「回答先给结论再展开」" /><button class="primary-btn" id="mm-add-btn">记住</button><button class="ghost-btn" id="mm-import" title="从其它助手导入">导入</button></div>
          <div class="mm-err"></div>
          <div class="mm-kinds">${kindTabs.map(([k, label]) => `<button data-kind="${k}" class="${k === kindFilter ? "on" : ""}">${label}</button>`).join("")}</div>
          <div class="mx-inline"><input id="mm-filter" placeholder="搜索 ${entries.length} 条记忆" value="${esc(filter)}" /></div>
          <div class="mm-list">${shown.map((e) => `
            <div class="d-card"><div class="c-main"><div class="c-title wrap">${esc(e.content)}</div><div class="c-sub">${esc(MEMORY_KIND[e.kind] || e.kind)}${e.source ? ` · ${esc(MEMORY_SOURCE[e.source] || e.source)}` : ""}${e.createdAt ? ` · ${esc(fmtTime(e.createdAt))}` : ""}</div></div>
              <button class="icon-btn" data-del="${esc(e.id)}" title="删除">✕</button></div>`).join("") || emptyLine(filter ? "没有匹配的记忆" : "还没有记忆", filter ? "换个词，或清空搜索。" : "对 bot 说「记住：…」，或在上面手动添加。")}</div>
          <h4 class="mx-h">记忆摘要 <span><button class="ghost-btn" id="mm-rewrite">用模型重写</button><button class="ghost-btn" id="mm-merge">合并重复</button></span></h4>
          <textarea id="mm-memo" rows="7" placeholder="还没有总结">${esc(memo)}</textarea>
          <div class="actions"><button class="primary-btn" id="mm-save" disabled>保存总结</button></div>
        </div>
      </div>`;
    body.querySelectorAll("[data-ns]").forEach((b) => (b.onclick = () => { memoryNs = b.dataset.ns; filter = ""; render(); }));
    body.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { kindFilter = b.dataset.kind; render(); }));
    const add = async () => {
      const v = body.querySelector("#mm-add").value.trim();
      const err = body.querySelector(".mm-err");
      if (!v) { if (err) err.innerHTML = errorLine("写一条要记住的内容"); return; }
      const owner = memoryNs.startsWith("bot:") ? memoryNs.slice(4) : currentBot?.id ?? bots[0]?.id ?? "user";
      await api.memory.add(owner, { kind: body.querySelector("#mm-kind").value, content: v, tags: ["手动"], source: "manual", namespace: memoryNs });
      render();
    };
    body.querySelector("#mm-add-btn").onclick = add;
    body.querySelector("#mm-add").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) add(); };
    body.querySelector("#mm-import").onclick = async () => {
      const text = await askInput("导入记忆", "粘贴其它助手导出的要点（每行一条），或 JSON 数组 [{kind,content}]", "");
      if (!text?.trim()) return;
      const owner = memoryNs.startsWith("bot:") ? memoryNs.slice(4) : currentBot?.id ?? bots.find((b) => b.isMaster)?.id ?? bots[0]?.id;
      if (!owner) { inlineAlert("没有可写入的 bot"); return; }
      try {
        const r = await api.memory.import(owner, text, { namespace: memoryNs });
        inlineAlert(`已导入 ${r.count} 条`);
        render();
      } catch (e) { inlineAlert(errText(e)); }
    };
    const f = body.querySelector("#mm-filter");
    f.oninput = () => { filter = f.value; render().then(() => { const x = body.querySelector("#mm-filter"); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }); };
    body.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      if (b.dataset.armed !== "1") {
        b.dataset.armed = "1";
        b.textContent = "再删";
        b.title = "再点一次才删除这条记忆";
        return;
      }
      await api.memory.remove(memoryNs, b.dataset.del);
      render();
    }));
    const memoEl = body.querySelector("#mm-memo");
    const save = body.querySelector("#mm-save");
    memoEl.oninput = () => (save.disabled = false);
    save.onclick = async () => { await api.memory.setMemo(memoryNs, memoEl.value); save.textContent = "已保存"; save.disabled = true; };
    body.querySelector("#mm-rewrite").onclick = async (e) => {
      const btn = e.currentTarget;
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "再点重写";
        btn.title = "再点一次才用模型重写摘要";
        return;
      }
      btn.textContent = "生成中…";
      btn.disabled = true;
      try { await api.memory.rewriteMemo(memoryNs); } catch (err) { inlineAlert(errText(err)); }
      render();
    };
    body.querySelector("#mm-merge").onclick = async (e) => {
      const btn = e.currentTarget;
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "再点合并";
        btn.title = "再点一次才合并重复记忆";
        return;
      }
      await api.memory.merge(memoryNs);
      render();
    };
  };
  render();
}

/* ---- 技能 ---- */
async function skillsFlow() {
  const modal = sheet({ icon: "技", title: "技能", sub: "技能是一份说明书：何时使用 · 输入与权限 · 步骤 · 验收 · 交回什么 · 需要批准", wide: true });
  const body = modal.querySelector(".mx-body");
  const render = async () => {
    const all = await api.skills.list();
    body.innerHTML = `
      <div class="mx-inline"><input id="ms-create" placeholder="一句话描述技能，AI 帮你写：例如「周报，每周五总结本周工作」" /><button class="ghost-btn" id="ms-create-btn">AI 生成</button><button class="primary-btn" id="ms-new">＋ 手动新建</button></div>
      <div class="ms-err"></div>
      ${all.map((k) => `
        <div class="d-card skill-card" data-key="${esc(k.key)}">
          <div class="c-main"><div class="c-title">${esc(k.name)} <span class="tag">${k.owner ? `仅 ${esc(botById(k.owner)?.name ?? "某个 bot")}` : "共享"}</span></div><div class="c-sub" title="${esc(k.description)}">${esc(k.description)}</div></div>
          <label class="switch" title="启用"><input type="checkbox" data-on="${esc(k.key)}" ${k.enabled ? "checked" : ""}/><span></span></label>
        </div>`).join("") || emptyLine("还没有技能", "技能是 bot 可复用的做法。点上方添加，或从目录安装。")}`;
    const editorBot = currentBot ?? bots[0];
    body.querySelector("#ms-new").onclick = () => skillEditor(null, editorBot, skillsFlow);
    body.querySelectorAll(".skill-card").forEach((card) => (card.onclick = (e) => {
      if (e.target.closest(".switch")) return;
      const k = all.find((x) => x.key === card.dataset.key);
      if (k) skillEditor(k, botById(k.owner) ?? editorBot, skillsFlow);
    }));
    body.querySelectorAll("[data-on]").forEach((inp) => (inp.onchange = () => api.skills.setEnabled(inp.dataset.on, inp.checked)));
    const create = async () => {
      const input = body.querySelector("#ms-create");
      const v = input.value.trim();
      if (!v) {
        body.querySelector(".ms-err").innerHTML = errorLine("先在输入框里写一句话，例如：周报，每周五总结本周工作");
        input.focus();
        return;
      }
      body.querySelector(".ms-err").textContent = "";
      const btn = body.querySelector("#ms-create-btn");
      btn.textContent = "AI 生成中…";
      btn.disabled = true;
      try {
        const k = await api.skills.create(v);
        await render();
        skillEditor(k, botById(k.owner) ?? editorBot, skillsFlow);
      } catch (e) { body.querySelector(".ms-err").innerHTML = errorLine(`创建失败：${errText(e)}`); btn.textContent = "AI 生成"; btn.disabled = false; }
    };
    body.querySelector("#ms-create-btn").onclick = create;
    body.querySelector("#ms-create").onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) create(); };
  };
  render();
}

/* ---- 例行（定时 / Webhook / 试跑） ---- */
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

/** 入站 Webhook：复制 / 换新 / 关闭 */
/** Grok 同款默认指令：从 body.message 取任务，写回当前对话 */
const DEFAULT_HOOK_PROMPT =
  "当收到 Webhook 请求时：从请求体 JSON 取出 message 字段。message 的内容是用户这次交给你的任务：把它当作用户本人在本对话里提出的请求去完成，再把结果写给用户。仍遵守平时的安全规则：不要擅自对外发邮件或消息、不要付款、不要在用户确认前删除。如果没有 message 字段或请求体不是 JSON，简短告诉用户本次请求没有可执行的 message。把结果发到本对话里给用户。";

/** 对齐 Grok：指令 + 何时跑 + POST/密钥/请求头 + 暂停/编辑/删除 */
async function manageRoutineWebhook(id) {
  const tasks = await api.tasks.list().catch(() => []);
  const task = tasks.find((x) => x.id === id);
  if (!task) return inlineAlert("找不到这条例行");
  const bot = botById(task.botId);
  const modal = sheet({
    icon: "网",
    title: task.name || "Webhook 例行",
    sub: bot?.name || "",
  });
  const body = modal.querySelector(".mx-body");
  let showKey = false;
  let showHdr = false;
  let msg = "";

  const resolveUrl = async (t, bridge, gw) => {
    if (!t?.webhookToken) return { url: "", kind: "none" };
    if (bridge?.configured && bridge.base) {
      return { url: `${String(bridge.base).replace(/\/$/, "")}/w/${t.webhookToken}`, kind: "cloud" };
    }
    if ((gw?.enabled || gw?.running) && gw.routinesBase) {
      return { url: `${gw.routinesBase}/${t.webhookToken}`, kind: "local" };
    }
    return { url: "", kind: "need-cloud" };
  };

  const render = async () => {
    if (!modal.isConnected) return;
    const [list, bridge, gw] = await Promise.all([
      api.tasks.list().catch(() => []),
      api.connect.shareBridge
        ? api.connect.shareBridge().catch(() => ({ configured: false }))
        : Promise.resolve({ configured: false }),
      api.connect.gateway().catch(() => ({ enabled: false })),
    ]);
    const t = list.find((x) => x.id === id) || task;
    // 未开通：先征得同意，绝不在点开时偷偷 ensureWebhook（定时例行保持无 Webhook）
    if (!t.webhookToken) {
      body.innerHTML = `
        <div class="d-sec wh-sheet">
          <div class="hint" style="line-height:1.6">这条例行目前是<strong>纯定时</strong>，没有入站 Webhook。定时和入站是两件事。<br/>
            开通后才会生成 POST 链接；外部系统才能触发。定时调度可继续保留，也可改成「仅 Webhook」。</div>
          ${noticeLine(msg)}
          <div class="actions" style="margin-top:12px">
            <button type="button" class="ghost-btn" id="wh-cancel">取消</button>
            <button type="button" class="ghost-btn" id="wh-enable-keep">开通并保留定时</button>
            <button type="button" class="primary-btn" id="wh-enable-only">开通为仅 Webhook</button>
          </div>
        </div>`;
      body.querySelector("#wh-cancel")?.addEventListener("click", () => closeModal());
      const enable = async (schedule) => {
        try {
          Object.assign(t, await api.tasks.ensureWebhook(id));
          if (schedule === false) await api.tasks.update(id, { schedule: false });
          // 若指令仍是普通定时文案，换成 Webhook 默认指令
          const p = (t.prompt || "").trim();
          if (!p || (p.length < 40 && !/message/i.test(p))) {
            await api.tasks.update(id, { prompt: DEFAULT_HOOK_PROMPT });
          }
          msg = schedule === false ? "已开通：仅 Webhook 触发" : "已开通 Webhook（定时仍有效）";
          if (currentBot) renderDetails(currentBot);
          render();
        } catch (e) { msg = errText(e); render(); }
      };
      body.querySelector("#wh-enable-keep")?.addEventListener("click", () => enable(true));
      body.querySelector("#wh-enable-only")?.addEventListener("click", () => enable(false));
      return;
    }
    const { url, kind } = await resolveUrl(t, bridge, gw);
    const key = t.webhookToken || "";
    const header = `Authorization: Bearer ${key}`;
    const mask = (s) => "•".repeat(Math.min(28, Math.max(10, String(s).length)));
    const instr = (t.prompt || "").trim() || DEFAULT_HOOK_PROMPT;
    const whenLine = t.schedule === false
      ? "当 Webhook 触发时（无定时）"
      : kind === "local"
        ? "当 Webhook 触发时（兼定时；本机局域网）"
        : "当 Webhook 触发时" + (t.schedule === false ? "" : "（兼定时）");
    body.innerHTML = `
      <div class="d-sec wh-sheet">
        <div class="wh-instr">${esc(instr)}</div>
        <div class="wh-when">${esc(whenLine)}</div>
        ${kind === "need-cloud" ? `
          <div class="d-card bp-stack" style="border-color:var(--acc)">
            <div class="c-main">
              <div class="c-title">还没有公网地址</div>
              <div class="c-sub">粘贴 Cloudflare API Token，点生成。软件会返回你的 <code>*.workers.dev</code>，并给出这条 Webhook 的 POST 链接。</div>
            </div>
          </div>
          <div class="mx-form" style="margin-top:10px">
            <div class="mx-grid">
              <label>接口令牌</label><input id="wh-cf-token" type="password" placeholder="粘贴 Cloudflare 接口令牌" autocomplete="off" />
            </div>
            <div class="actions">
              <button type="button" class="ghost-btn" id="wh-open-cloud">打开云服务页</button>
              <button type="button" class="primary-btn" id="wh-provision">生成公网链接</button>
            </div>
          </div>` : `
          <div class="wh-fields">
            <div class="wh-row">
              <span class="wh-lab">POST 到</span>
              <code class="wh-val" title="${esc(url)}">${esc(url)}</code>
              <button type="button" class="ghost-btn" data-copy="url" title="复制">复制</button>
            </div>
            <div class="wh-row">
              <span class="wh-lab">密钥</span>
              <code class="wh-val">${showKey ? esc(key) : esc(mask(key))}</code>
              <button type="button" class="ghost-btn" data-toggle-key>${showKey ? "隐藏" : "显示"}</button>
              <button type="button" class="ghost-btn" data-copy="key">复制</button>
            </div>
            <div class="wh-row">
              <span class="wh-lab">请求头</span>
              <code class="wh-val">${showHdr ? esc(header) : esc(mask(header))}</code>
              <button type="button" class="ghost-btn" data-toggle-hdr>${showHdr ? "隐藏" : "显示"}</button>
              <button type="button" class="ghost-btn" data-copy="hdr">复制</button>
            </div>
          </div>
          <div class="hint">公网链接本身就是密钥，POST JSON 即可，例如 <code>{"message":"要做的事"}</code>。电脑在线时几秒内进对话；紧急可加 <code>"priority":"urgent"</code>。
            ${kind === "local" ? "<br/>当前是本机地址；要公网链接请先在上面粘贴 Cloudflare Token 生成。" : ""}</div>
        `}
        ${noticeLine(msg)}
        <div class="wh-foot">
          <button type="button" class="ghost-btn" id="wh-pause">${t.enabled ? "暂停" : "启用"}</button>
          <button type="button" class="ghost-btn" id="wh-edit">编辑</button>
          <button type="button" class="ghost-btn" id="wh-rotate" title="旧链接立刻失效">换新密钥</button>
          <button type="button" class="ghost-btn danger-text" id="wh-del" title="删除例行">删除</button>
        </div>
      </div>`;

    const copy = async (text, ok) => {
      try {
        await navigator.clipboard.writeText(text);
        msg = ok;
        render();
      } catch { inlineAlert("复制失败"); }
    };
    body.querySelector('[data-copy="url"]')?.addEventListener("click", () => copy(url, "已复制 POST 链接"));
    body.querySelector('[data-copy="key"]')?.addEventListener("click", () => copy(key, "已复制密钥"));
    body.querySelector('[data-copy="hdr"]')?.addEventListener("click", () => copy(header, "已复制请求头"));
    body.querySelector("[data-toggle-key]")?.addEventListener("click", () => { showKey = !showKey; render(); });
    body.querySelector("[data-toggle-hdr]")?.addEventListener("click", () => { showHdr = !showHdr; render(); });
    body.querySelector("#wh-open-cloud")?.addEventListener("click", () => {
      closeModal();
      vaultFlow("share");
    });
    body.querySelector("#wh-provision")?.addEventListener("click", async () => {
      const apiToken = body.querySelector("#wh-cf-token")?.value.trim();
      if (!apiToken) { msg = "请先粘贴 Cloudflare 接口令牌"; render(); return; }
      const btn = body.querySelector("#wh-provision");
      if (btn) { btn.disabled = true; btn.textContent = "生成中…"; }
      msg = "正在用 Token 生成公网地址…";
      try {
        const r = await api.connect.provisionShareBridge({ apiToken });
        if (!r.ok) { msg = [r.error || "生成失败", r.hint].filter(Boolean).join("\n"); render(); return; }
        const base = String(r.base || "").replace(/\/$/, "");
        const post = base && t.webhookToken ? `${base}/w/${t.webhookToken}` : base;
        if (post) await navigator.clipboard.writeText(post).catch(() => {});
        msg = post ? `已生成并复制：${post}` : "已生成公网地址";
        render();
      } catch (e) { msg = errText(e); render(); }
    });
    body.querySelector("#wh-pause")?.addEventListener("click", async () => {
      await api.tasks.setEnabled(id, !t.enabled);
      msg = t.enabled ? "已暂停" : "已启用";
      if (currentBot) renderDetails(currentBot);
      render();
    });
    body.querySelector("#wh-edit")?.addEventListener("click", () => {
      closeModal();
      routineEditFlow(t, bot);
    });
    body.querySelector("#wh-rotate")?.addEventListener("click", async () => {
      if (!confirm("换新后旧链接与密钥立刻失效，确定？")) return;
      try {
        await api.tasks.rotateWebhook(id);
        msg = "已换新密钥";
        showKey = false;
        showHdr = false;
        render();
      } catch (e) { inlineAlert(errText(e)); }
    });
    body.querySelector("#wh-del")?.addEventListener("click", async () => {
      if (!confirm("删除这条例行？")) return;
      await api.tasks.remove(id);
      closeModal();
      if (currentBot) renderDetails(currentBot);
    });
  };
  await render();
}

const ROUTINE_FREQ_OPTS = [["every", "每隔几分钟"], ["hour", "每小时"], ["day", "每天"], ["work", "工作日"], ["week", "每周"], ["month", "每月"], ["cron", "其他"]];
function scheduleFieldsHtml(id, schedule) {
  const s = schedule || { freq: "day", time: "09:00" };
  const freq = s.freq || "day";
  const every = ROUTINE_EVERY_MINUTES.includes(Number(s.every)) ? Number(s.every) : 5;
  return `<span>
    <span class="mx-row">
      <select id="${id}-freq" class="skin-select">${ROUTINE_FREQ_OPTS.map(([v, l]) => `<option value="${v}" ${v === freq ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select id="${id}-every" class="skin-select">${ROUTINE_EVERY_MINUTES.map((n) => `<option value="${n}" ${n === every ? "selected" : ""}>${n} 分钟</option>`).join("")}</select>
      <select id="${id}-wd" class="skin-select">${WEEK.map((w, i) => `<option value="${i}" ${i === Number(s.wd ?? 1) ? "selected" : ""}>周${w}</option>`).join("")}</select>
      <input id="${id}-md" type="number" min="1" max="28" value="${esc(String(s.md || 1))}" class="mx-num" title="几号" />
      <input id="${id}-time" type="time" value="${esc(s.time || "09:00")}" />
      <input id="${id}-min" type="number" min="0" max="59" value="${esc(String(Number.isInteger(s.minute) ? s.minute : 0))}" class="mx-num" title="第几分" />
      <input id="${id}-cron" value="${esc(s.cron || "")}" placeholder="只有上面没有的写法才填这里" />
    </span>
    <div class="hint" id="${id}-hint"></div>
  </span>`;
}
function bindScheduleFields(body, id) {
  const q = (suf) => body.querySelector(`#${id}-${suf}`);
  const sync = () => {
    const v = q("freq")?.value;
    const show = (suf, on) => { const el = q(suf); if (el) el.style.display = on ? "" : "none"; };
    show("every", v === "every");
    show("wd", v === "week");
    show("md", v === "month");
    show("time", v === "day" || v === "work" || v === "week" || v === "month");
    show("min", v === "hour");
    show("cron", v === "cron");
    const hint = q("hint");
    if (!hint) return;
    if (v === "hour") hint.textContent = `每小时的第 ${Number(q("min").value) || 0} 分`;
    else if (v === "cron") hint.textContent = typeof cronFieldHint === "function" ? cronFieldHint(q("cron").value) : "";
    else hint.textContent = "";
  };
  ["freq", "every", "wd", "md", "time", "min", "cron"].forEach((suf) => {
    const el = q(suf);
    if (!el) return;
    el.addEventListener("input", sync);
    el.addEventListener("change", sync);
  });
  sync();
  return () => routineScheduleToCron({
    freq: q("freq").value,
    every: Number(q("every").value),
    minute: Number(q("min").value),
    time: q("time").value,
    wd: Number(q("wd").value),
    md: Number(q("md").value),
    cron: q("cron").value,
  });
}

async function routineCreateFlow(bot) {
  if (!bot) return;
  const modal = sheet({ icon: "例", title: `新建例行 · ${bot.name}`, sub: "到点或 Webhook 唤醒它做事" });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="mx-form mx-grid">
      <label>名称</label><input id="rc-name" placeholder="每日早报" />
      <label>频率</label>${scheduleFieldsHtml("rc", { freq: "day", time: "09:00" })}
      <label>时区</label>${timezoneSelectHtml("rc-tz", "")}
      <label>要做什么</label><textarea id="rc-prompt" rows="3" placeholder="生成今日早报…"></textarea>
    </div>
    <div class="hint">这是<strong>定时</strong>例行，默认不开 Webhook。需要入站链接请到例行页选「Webhook」页签单独创建。</div>
    <div class="tk-err"></div>
    <div class="actions"><button class="ghost-btn" id="rc-cancel">取消</button><button class="primary-btn" id="rc-ok">创建定时</button></div>`;
  const readSchedule = bindScheduleFields(body, "rc");
  body.querySelector("#rc-cancel").onclick = closeModal;
  body.querySelector("#rc-ok").onclick = async () => {
    const err = body.querySelector(".tk-err");
    const prompt = body.querySelector("#rc-prompt").value.trim();
    if (!prompt) { err.className = "tk-err"; err.innerHTML = errorLine("写一下要做什么"); return; }
    let cron = "";
    try { cron = readSchedule(); } catch (e) { err.className = "tk-err"; err.innerHTML = errorLine(errText(e)); return; }
    try {
      await api.tasks.create({
        botId: bot.id,
        name: body.querySelector("#rc-name").value.trim() || prompt.slice(0, 16),
        cron, prompt, source: "manual",
        timezone: body.querySelector("#rc-tz")?.value || undefined,
      });
      closeModal();
      if (currentBot) renderDetails(currentBot);
    } catch (e) { err.className = "tk-err"; err.innerHTML = errorLine(errText(e)); }
  };
}
async function routineEditFlow(t, bot) {
  const modal = sheet({ icon: "例", title: `编辑例行 · ${t.name}`, sub: bot?.name || "" });
  const body = modal.querySelector(".mx-body");
  const once = t.kind === "once";
  const schedule = once ? null : parseRoutineSchedule(t.cron);
  body.innerHTML = `
    <div class="mx-form mx-grid">
      <label>名称</label><input id="re-name" value="${esc(t.name)}" />
      <label>频率</label>${once
        ? `<span class="hint">到点提醒一次${t.nextRunAt && typeof fmtTime === "function" ? ` · ${esc(fmtTime(t.nextRunAt))}` : ""}</span>`
        : scheduleFieldsHtml("re", schedule)}
      <label>时区</label>${timezoneSelectHtml("re-tz", t.timezone || "")}
      <label>指令</label><textarea id="re-prompt" rows="4">${esc(t.prompt || "")}</textarea>
    </div>
    <div class="tk-err"></div>
    <div class="actions"><button class="ghost-btn" id="re-cancel">取消</button><button class="primary-btn" id="re-ok">保存</button></div>`;
  const readSchedule = once ? null : bindScheduleFields(body, "re");
  body.querySelector("#re-cancel").onclick = closeModal;
  body.querySelector("#re-ok").onclick = async () => {
    const err = body.querySelector(".tk-err");
    try {
      const patch = {
        name: body.querySelector("#re-name").value.trim(),
        prompt: body.querySelector("#re-prompt").value,
        timezone: body.querySelector("#re-tz")?.value || "",
      };
      if (readSchedule) patch.cron = readSchedule();
      await api.tasks.update(t.id, patch);
      closeModal();
      if (currentBot) renderDetails(currentBot);
    } catch (e) { err.className = "tk-err"; err.innerHTML = errorLine(errText(e)); }
  };
}
/** 日历上的忙闲词跟主窗同一张表；完成、错过、排队仍是例行自己的结果。 */
function calStatusText(e) {
  if (e?.status === "running" || e?.status === "waiting") {
    const lab = typeof statusLabelOf === "function" ? statusLabelOf(e.status) : "";
    if (lab) return lab;
  }
  return e?.statusLabel || "";
}

async function tasksFlow() {
  const modal = sheet({ icon: "例", title: "例行", sub: "到点或 Webhook 唤醒 bot；可试跑、暂停、查看历史与日历", wide: true });
  const body = modal.querySelector(".mx-body");
  let mode = "repeat"; // repeat | once | webhook | calendar | brief
  let calView = "day"; // day | three | week
  let calBot = ""; // "" = 全部
  let briefOnlyErr = false;
  const stop = () => offTasks?.();
  const render = async () => {
    if (!modal.isConnected) return stop();
    const tasks = await api.tasks.list();
    const sel = currentBot?.id ?? bots[0]?.id;
    if (mode === "brief") {
      const cutoff = Date.now() - 24 * 3600_000;
      const runs = [];
      for (const t of tasks) {
        const botName = botById(t.botId)?.name ?? "已删除的 bot";
        for (const h of (t.history || [])) {
          if ((h.ranAt || 0) >= cutoff) {
            runs.push({ task: t, botName, ...h });
          }
        }
      }
      runs.sort((a, b) => (b.ranAt || 0) - (a.ranAt || 0));
      const okRuns = runs.filter((r) => r.result !== "error").length;
      const errRuns = runs.filter((r) => r.result === "error").length;
      const rate = runs.length ? `${Math.round((okRuns / runs.length) * 100)}%` : "—";
      const avgMs = runs.length ? Math.round(runs.reduce((n, r) => n + (Number(r.durationMs) || 0), 0) / runs.length) : 0;
      const shown = briefOnlyErr ? runs.filter((r) => r.result === "error") : runs;
      const enabledCount = tasks.filter((t) => t.enabled !== false).length;
      body.innerHTML = `${notifyBlocked ? NOTIFY_HINT() : ""}
        <div class="d-sec mx-form">
          <div class="mx-seg">
            <button data-mode="repeat">定时</button>
            <button data-mode="once">一次性</button>
            <button data-mode="webhook">Webhook</button>
            <button data-mode="calendar">日历</button>
            <button data-mode="brief" class="on">24h 简报</button>
          </div>
          <div class="brief-kpis">
            <div class="bk-card"><span class="bk-v">${enabledCount}/${tasks.length}</span><span class="bk-l">启用例行</span></div>
            <div class="bk-card"><span class="bk-v">${runs.length}</span><span class="bk-l">24h 运行</span></div>
            <div class="bk-card"><span class="bk-v ok">${rate}</span><span class="bk-l">成功率</span></div>
            <div class="bk-card"><span class="bk-v${errRuns ? " err" : ""}">${errRuns}</span><span class="bk-l">异常告警</span></div>
            <div class="bk-card"><span class="bk-v">${avgMs ? (avgMs < 1000 ? `${avgMs}ms` : `${(avgMs / 1000).toFixed(1)}s`) : "—"}</span><span class="bk-l">平均耗时</span></div>
          </div>
        </div>
        <div class="d-sec">
          <h4>过去 24 小时执行时间线
            <span class="mx-ops">
              <button type="button" class="ghost-btn" id="br-filter">${briefOnlyErr ? "显示全部运行" : `仅看异常 (${errRuns})`}</button>
            </span>
          </h4>
          <div class="brief-tl">${shown.length ? shown.map((r) => {
            const isErr = r.result === "error";
            const dur = r.durationMs ? (r.durationMs < 1000 ? `${r.durationMs}ms` : `${(r.durationMs / 1000).toFixed(1)}s`) : "";
            return `<div class="bt-row${isErr ? " err" : ""}">
              <span class="bt-dot" aria-hidden="true"></span>
              <div class="bt-main">
                <div class="bt-top"><b>${esc(r.task.name)}</b><span class="tag">${esc(r.botName)}</span><span class="bt-time">${esc(fmtTime(r.ranAt))}${dur ? ` · ${esc(dur)}` : ""}</span></div>
                <div class="bt-sub">${esc(routineHistLabel(r))}${r.error ? ` · ${esc(String(r.error).slice(0, 140))}` : ""}</div>
              </div>
              <button type="button" class="ghost-btn" data-br-rerun="${esc(r.task.id)}">重跑</button>
            </div>`;
          }).join("") : emptyLine(briefOnlyErr ? "过去 24 小时无异常运行" : "过去 24 小时还没有例行执行记录", "定时任务或 Webhook 运行后会自动汇聚到这里。")}</div>
        </div>`;
      body.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { mode = b.dataset.mode; render(); }));
      body.querySelector("#br-filter")?.addEventListener("click", () => { briefOnlyErr = !briefOnlyErr; render(); });
      body.querySelectorAll("[data-br-rerun]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          btn.textContent = "运行中…";
          try {
            await api.tasks.runNow(btn.dataset.brRerun);
            if (typeof studioToast === "function") studioToast("已触发例行重跑", "ok");
            render();
          } catch (e) {
            btn.disabled = false;
            btn.textContent = "重跑";
            inlineAlert(errText(e));
          }
        });
      });
      return;
    }
    if (mode === "calendar") {
      const cal = await api.tasks.calendar?.({ view: calView, botId: calBot || null }).catch(() => ({ events: [], start: Date.now() }));
      const byDay = new Map();
      for (const e of cal?.events || []) {
        const d = new Date(e.at);
        const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
        if (!byDay.has(key)) byDay.set(key, []);
        byDay.get(key).push(e);
      }
      body.innerHTML = `
        <div class="d-sec mx-form">
          <div class="mx-seg">
            <button data-mode="repeat">定时</button>
            <button data-mode="once">一次性</button>
            <button data-mode="webhook">Webhook</button>
            <button data-mode="calendar" class="on">日历</button>
            <button data-mode="brief">24h 简报</button>
          </div>
          <div class="mx-seg" style="margin-top:8px">
            <button data-cal="day" class="${calView === "day" ? "on" : ""}">日</button>
            <button data-cal="three" class="${calView === "three" ? "on" : ""}">三日</button>
            <button data-cal="week" class="${calView === "week" ? "on" : ""}">周</button>
          </div>
          <label style="margin-top:10px;display:block">按 bot</label>
          <select id="cal-bot" class="skin-select"><option value="">全部</option>${botOptions(calBot || "")}</select>
        </div>
        <div class="d-sec"><h4>例行日历</h4>
          ${[...byDay.entries()].map(([day, rows]) => `
            <div class="cal-day"><div class="cal-day-h">${esc(day)}</div>
              ${rows.map((e) => `
                <button class="cal-ev" data-task="${esc(e.taskId)}" type="button">
                  <span class="cal-t">${esc(fmtTime(e.at))}</span>
                  <span class="cal-n">${esc(e.name)}</span>
                  <span class="tag">${esc(botById(e.botId)?.name || "")}</span>
                  <span class="tag cal-st-${esc(e.status)}">${esc(calStatusText(e))}</span>
                </button>`).join("")}
            </div>`).join("") || emptyLine("这段时间没有例行", "换一天或一周看看，或新建一个定时任务。")}
        </div>`;
      body.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { mode = b.dataset.mode; render(); }));
      body.querySelectorAll("[data-cal]").forEach((b) => (b.onclick = () => { calView = b.dataset.cal; render(); }));
      body.querySelector("#cal-bot").onchange = (e) => { calBot = e.target.value; render(); };
      body.querySelectorAll(".cal-ev").forEach((btn) => (btn.onclick = () => {
        mode = "repeat";
        render().then(() => {
          const card = body.querySelector(`.d-card[data-id="${btn.dataset.task}"]`);
          card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          card?.classList.add("flash-hit");
          setTimeout(() => card?.classList.remove("flash-hit"), 1600);
        });
      }));
      return;
    }
    body.innerHTML = `${notifyBlocked ? NOTIFY_HINT() : ""}
      <div class="d-sec mx-form">
        <div class="mx-seg">
          <button data-mode="repeat" class="${mode === "repeat" ? "on" : ""}">定时</button>
          <button data-mode="once" class="${mode === "once" ? "on" : ""}">一次性</button>
          <button data-mode="webhook" class="${mode === "webhook" ? "on" : ""}">Webhook</button>
          <button data-mode="calendar" class="${mode === "calendar" ? "on" : ""}">日历</button>
          <button data-mode="brief" class="${mode === "brief" ? "on" : ""}">24h 简报</button>
        </div>
        <div class="mx-grid">
          <label>交给</label><select id="tk-bot" class="skin-select">${botOptions(sel)}</select>
          ${mode === "repeat" ? `
          <label>频率</label><span class="mx-row">
            <select id="tk-freq" class="skin-select"><option value="day">每天</option><option value="work">工作日</option><option value="week">每周</option><option value="month">每月</option><option value="hour">每小时</option><option value="every">每隔几分钟</option><option value="cron">自定义 cron</option></select>
            <select id="tk-wd" class="skin-select">${WEEK.map((w, i) => `<option value="${i}" ${i === 1 ? "selected" : ""}>周${w}</option>`).join("")}</select>
            <input id="tk-md" type="number" min="1" max="28" value="1" class="mx-num" title="几号" />
            <input id="tk-time" type="time" value="09:00" />
            <input id="tk-min" type="number" min="5" max="59" value="30" class="mx-num" title="每隔几分钟（至少 5）" />
            <input id="tk-cron" placeholder="0 9 * * *" />
          </span>
          <label>任务名</label><input id="tk-name" placeholder="每日早报" />
          <label>要做什么</label><textarea id="tk-prompt" rows="2" placeholder="生成今日早报：国内外要闻 5 条，各一句话"></textarea>
          <label></label><label class="chk"><input id="tk-catchup" type="checkbox" /> 启动时补跑一次（错过超过 12 小时）</label>
          <label></label><label class="chk"><input id="tk-remember" type="checkbox" /> 记住上次结论（下次附带前 2000 字）</label>` : mode === "webhook" ? `
          <label>名称</label><input id="tk-name" placeholder="Webhook 执行 message 任务" value="Webhook 执行 message 任务" />
          <label>指令</label><textarea id="tk-prompt" rows="4">${esc(DEFAULT_HOOK_PROMPT)}</textarea>
          <label></label><div class="hint">只在收到 Webhook 时跑，不会按点执行。创建后可复制 POST / 密钥。</div>` : `
          <label>多久后</label><span class="mx-row"><input id="tk-after" type="number" min="1" value="15" class="mx-num" /> 分钟</span>
          <label>提醒内容</label><input id="tk-text" placeholder="喝水、起来活动一下" />
          <label></label><label class="chk"><input id="tk-pet" type="checkbox" checked /> 让宠物冒气泡提醒</label>`}
        </div>
        <div class="tk-err"></div>
        <div class="actions"><button class="primary-btn" id="tk-add">${mode === "repeat" ? "添加定时" : mode === "webhook" ? "创建 Webhook 例行" : "添加提醒"}</button></div>
      </div>
      <div class="d-sec"><h4>全部例行 · ${tasks.length}</h4>
        <div class="hint" style="margin-bottom:8px"><b>定时</b>和 <b>Webhook</b> 分开建。定时默认没有入站链接；Webhook 页签才生成。<br/>
          试跑 · 记录（成功 / 失败）· 入站仅已开通时显示 · 开关＝整条例行暂停<br/>
          每个 bot 最多 50 条。定时至少隔 5 分钟。每小时单条 200 次、全部合计 300 次，超了这次不做、也不自动重试。离开超过 14 天会先暂停，打开开关即可继续。</div>
        ${tasks.map((t) => {
          const hist = (t.history || []).slice(-20).reverse();
          const lastLabel = routineResultLabel(t);
          const kindTag = t.webhookToken
            ? (t.schedule === false ? "仅 Webhook" : "定时+Webhook")
            : "定时";
          return `
          <div class="d-card" data-id="${esc(t.id)}" style="flex-wrap:wrap">
            <div class="c-main"><div class="c-title">${esc(t.name)} <span class="tag">${esc(botById(t.botId)?.name ?? "已删除的 bot")}</span> <span class="tag">${esc(kindTag)}</span>${t.source === "demo" ? ' <span class="tag">演示</span>' : ""}${t.catchUpOnStart ? ' <span class="tag">启动补跑</span>' : ""}${t.rememberLast ? ' <span class="tag">记结论</span>' : ""}</div>
              <div class="c-sub">${esc(routineWhen(t))} · 已运行 ${t.runCount ?? 0} 次${lastLabel ? ` · ${lastLabel}` : ""}</div></div>
            <button class="ghost-btn" data-op="run" title="立刻试跑一次（不等到点；后台执行）" ${t.lastResult === "running" ? "disabled" : ""}>试跑</button>
            <button class="ghost-btn" data-op="hist" title="查看最近运行记录">记录</button>
            ${t.webhookToken
              ? `<button class="ghost-btn" data-op="hook" title="查看 Webhook">入站</button>`
              : `<button class="ghost-btn" data-op="hook" title="可选：为此例行开通 Webhook">开通</button>`}
            <button class="ghost-btn danger-text" data-op="del" title="删除这条例行">删除</button>
            <label class="switch" title="${t.enabled ? "暂停整条例行" : "启用"}"><input type="checkbox" data-op="toggle" ${t.enabled ? "checked" : ""}/><span></span></label>
            ${t.kind !== "once" && t.schedule !== false ? `<div class="routine-opts" style="width:100%;margin-top:6px;display:flex;gap:12px;flex-wrap:wrap">
              <label class="chk"><input type="checkbox" data-op="catchup" ${t.catchUpOnStart ? "checked" : ""}/> 启动补跑</label>
              <label class="chk"><input type="checkbox" data-op="remember" ${t.rememberLast ? "checked" : ""}/> 记住上次结论</label>
            </div>` : ""}
            <div class="routine-hist hidden" data-hist="${esc(t.id)}">${hist.length
              ? hist.map((h) => `<div class="hint">${esc(fmtTime(h.ranAt))} · ${esc(routineHistLabel(h))}</div>`).join("")
              : `<div class="hint">还没有运行记录</div>`}</div>
          </div>`;
        }).join("") || emptyLine("还没有例行", "点上方新建，或直接对 bot 说「每天早上 9 点给我发早报」。")}
      </div>`;
    body.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { mode = b.dataset.mode; render(); }));
    const freq = body.querySelector("#tk-freq");
    const syncFreq = () => {
      if (!freq) return;
      const v = freq.value;
      const show = (id, on) => (body.querySelector(id).style.display = on ? "" : "none");
      show("#tk-wd", v === "week"); show("#tk-md", v === "month"); show("#tk-time", ["day", "work", "week", "month"].includes(v));
      show("#tk-min", v === "every" || v === "hour"); show("#tk-cron", v === "cron");
      const minEl = body.querySelector("#tk-min");
      minEl.title = v === "hour" ? "每小时的第几分" : "每隔几分钟（至少 5）";
      minEl.min = v === "every" ? "5" : "0";
    };
    if (freq) { freq.onchange = syncFreq; syncFreq(); }
    const err = body.querySelector(".tk-err");
    body.querySelector("#tk-add").onclick = async () => {
      const botId = body.querySelector("#tk-bot").value;
      try {
        if (mode === "repeat") {
          const [hh, mm] = body.querySelector("#tk-time").value.split(":").map(Number);
          const rawMin = Number(body.querySelector("#tk-min").value);
          const m = freq.value === "every" ? Math.max(5, rawMin || 30) : (Number.isFinite(rawMin) ? rawMin : 30);
          const cron = { day: `${mm} ${hh} * * *`, work: `${mm} ${hh} * * 1-5`, week: `${mm} ${hh} * * ${body.querySelector("#tk-wd").value}`, month: `${mm} ${hh} ${body.querySelector("#tk-md").value} * *`, hour: `${((m % 60) + 60) % 60} * * * *`, every: `*/${m} * * * *`, cron: body.querySelector("#tk-cron").value.trim() }[freq.value];
          const prompt = body.querySelector("#tk-prompt").value.trim();
          if (!prompt) { err.className = "tk-err"; err.innerHTML = errorLine("写一下要做什么"); return; }
          // 纯定时：绝不带 webhook
          await api.tasks.create({
            botId,
            name: body.querySelector("#tk-name").value.trim() || prompt.slice(0, 16),
            cron,
            prompt,
            catchUpOnStart: !!body.querySelector("#tk-catchup")?.checked,
            rememberLast: !!body.querySelector("#tk-remember")?.checked,
          });
        } else if (mode === "webhook") {
          const prompt = body.querySelector("#tk-prompt").value.trim() || DEFAULT_HOOK_PROMPT;
          const name = body.querySelector("#tk-name").value.trim() || "Webhook 执行 message 任务";
          // 仅 Webhook：开通令牌 + 关闭到点调度
          const t = await api.tasks.create({
            botId, name, prompt, cron: "0 0 1 1 *", webhook: true, schedule: false, source: "manual",
          });
          render();
          if (currentBot) renderDetails(currentBot);
          if (t?.id) await manageRoutineWebhook(t.id);
          return;
        } else {
          const text = body.querySelector("#tk-text").value.trim() || "时间到了";
          await api.tasks.create({ botId, name: text, cron: "* * * * *", prompt: text, kind: "once", alarmAt: Date.now() + Math.max(1, Number(body.querySelector("#tk-after").value) || 15) * 60_000, notifyPet: body.querySelector("#tk-pet").checked });
        }
        render();
        if (currentBot) renderDetails(currentBot);
      } catch (e) { err.className = "tk-err"; err.innerHTML = errorLine(errText(e)); }
    };
    body.querySelectorAll(".d-card[data-id]").forEach((card) => {
      const id = card.dataset.id;
      card.querySelector('[data-op="run"]').onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "…";
        try { await api.tasks.runNow(id); } catch (err) { inlineAlert(errText(err)); }
        render();
      };
      card.querySelector('[data-op="hist"]').onclick = () => card.querySelector(`[data-hist="${id}"]`)?.classList.toggle("hidden");
      card.querySelector('[data-op="hook"]').onclick = async () => {
        await manageRoutineWebhook(id);
        render();
        if (currentBot) renderDetails(currentBot);
      };
      card.querySelector('[data-op="del"]').onclick = async () => {
        if (!confirm("删除这个例行？")) return;
        await api.tasks.remove(id);
        render();
        if (currentBot) renderDetails(currentBot);
      };
      card.querySelector('[data-op="toggle"]').onchange = (e) => api.tasks.setEnabled(id, e.target.checked);
      card.querySelector('[data-op="catchup"]')?.addEventListener("change", (e) => api.tasks.update(id, { catchUpOnStart: !!e.target.checked }));
      card.querySelector('[data-op="remember"]')?.addEventListener("change", (e) => api.tasks.update(id, { rememberLast: !!e.target.checked }));
    });
  };
  const offTasks = api.onAppChanged?.((what) => {
    if (what === "tasks" || !what) render();
  });
  const closeBtn = modal.querySelector(".mx-close");
  if (closeBtn) {
    const prev = closeBtn.onclick;
    closeBtn.onclick = () => { stop(); prev?.(); };
  }
  render();
}

/* ---- MCP 一键商店预设目录 ---- */
const MCP_STORE_CATALOG = [
  { id: "github", name: "GitHub", cat: "开发", desc: "读写仓库、Issue、PR、提交记录与代码搜索", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], env: { GITHUB_PERSONAL_ACCESS_TOKEN: "{{secret:GITHUB_TOKEN}}" }, needsForm: true },
  { id: "playwright", name: "Playwright", cat: "自动化", desc: "专业级浏览器自动化、抓图与端到端页面操作（免密钥）", command: "npx", args: ["-y", "@playwright/mcp@latest"], needsForm: false },
  { id: "chrome-devtools", name: "Chrome DevTools", cat: "自动化", desc: "直接操控本机 Chrome，读取控制台、网络、性能与 DOM（免密钥）", command: "npx", args: ["-y", "chrome-devtools-mcp@latest"], needsForm: false },
  { id: "feishu", name: "飞书 / Lark", cat: "协作", desc: "读写飞书云文档、多维表格、群消息与审批", command: "npx", args: ["-y", "@larksuiteoapi/lark-mcp", "mcp", "-a", "{{secret:FEISHU_APP_ID}}", "-s", "{{secret:FEISHU_APP_SECRET}}"], needsForm: true },
  { id: "obsidian", name: "Obsidian", cat: "知识", desc: "直接读写与搜索你的本地 Obsidian Vault 笔记库", command: "npx", args: ["-y", "mcp-obsidian", "~/Documents/Obsidian"], needsForm: true },
  { id: "notion", name: "Notion", cat: "知识", desc: "搜索、创建与更新 Notion 页面和数据库", command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], env: { NOTION_TOKEN: "{{secret:NOTION_TOKEN}}" }, needsForm: true },
  { id: "sqlite", name: "SQLite", cat: "数据", desc: "查询、建表与分析本地 SQLite 数据库文件", command: "npx", args: ["-y", "@modelcontextprotocol/server-sqlite", "--db-path", "~/data.db"], needsForm: true },
  { id: "brave-search", name: "Brave Search", cat: "搜索", desc: "独立隐私网页与实时新闻搜索接口", command: "npx", args: ["-y", "@modelcontextprotocol/server-brave-search"], env: { BRAVE_API_KEY: "{{secret:BRAVE_API_KEY}}" }, needsForm: true },
  { id: "linear", name: "Linear", cat: "协作", desc: "管理 Linear Issue、Sprint 与项目路线图（OAuth）", command: "npx", args: ["-y", "mcp-remote", "https://mcp.linear.app/sse"], needsForm: false },
  { id: "filesystem", name: "Filesystem", cat: "本机", desc: "额外挂载指定目录供 MCP 工具读写", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"], needsForm: true },
];

/* ---- MCP ---- */
async function mcpFlow() {
  const ico = typeof svgIcon === "function" ? svgIcon("plug") : "具";
  const modal = sheet({ icon: ico, title: "MCP 工具商店与管理", sub: "电脑操控一键开关；常用生态 MCP 可在下方商店一键安装", wide: true });
  const body = modal.querySelector(".mx-body");
  let servers = await (api.mcp.serversAll?.() || api.mcp.servers()).catch(() => []);
  let tools = await api.mcp.list().catch(() => []);
  let cu = await api.computerUse.status().catch(() => null);
  let editing = null;
  let busy = false;
  let cuBusy = false;
  let cuProgress = "";
  const refresh = async () => {
    if (!modal.isConnected) return stop();
    if (busy || editing || cuBusy) return;
    servers = await (api.mcp.serversAll?.() || api.mcp.servers()).catch(() => servers);
    tools = await api.mcp.list().catch(() => tools);
    cu = await api.computerUse.status().catch(() => cu);
    render();
  };
  const off = api.onAppChanged((what) => { if (what === "mcp") refresh(); });
  const offProg = api.computerUse.onProgress?.((msg) => { cuProgress = msg; if (cuBusy) render(); });
  function stop() { off?.(); offProg?.(); }
  const save = async (next) => {
    busy = true; render();
    servers = await api.mcp.saveServers(next.map(({ tools: _t, error: _e, connected: _c, ...s }) => s)).catch((e) => { inlineAlert(errText(e)); return servers; });
    servers = await (api.mcp.serversAll?.() || api.mcp.servers()).catch(() => servers);
    tools = await api.mcp.list().catch(() => []);
    busy = false; editing = null; render();
  };
  const toggleCu = async (on) => {
    cuBusy = true; cuProgress = on ? "正在配置…" : "正在关闭…"; render();
    try {
      cu = await api.computerUse.setEnabled(on);
      tools = await api.mcp.list().catch(() => tools);
      servers = await (api.mcp.serversAll?.() || api.mcp.servers()).catch(() => servers);
    } catch (e) {
      inlineAlert(`电脑操控配置失败：${errText(e)}`);
      cu = await api.computerUse.status().catch(() => cu);
    }
    cuBusy = false; cuProgress = ""; render();
  };
  const render = () => {
    const others = servers.filter((s) => s.id !== "computer");
    const steps = cu?.steps?.length
      ? `<div class="cu-steps">${cu.steps.map((s) => `<div class="cu-step ${s.ok ? "ok" : ""}"><span class="cu-dot">${s.ok ? "✓" : "·"}</span><div><b>${esc(s.label)}</b><em>${esc(s.detail || "")}</em></div></div>`).join("")}</div>`
      : "";
    body.innerHTML = `
      <div class="d-sec">
        <div class="d-card" style="align-items:flex-start">
          <div class="c-main"><div class="c-title">电脑操控 <span class="tag">内置</span></div>
            <div class="c-sub">看屏幕、点按钮、打字（辅助功能树，不抢鼠标）。打开开关会自动装好运行时、自检，并引导开权限。</div>
            ${cuBusy ? `<div class="hint">${esc(cuProgress || "处理中…")}</div>` : steps}
            ${cu?.enabled && !cu.permissions?.accessibility ? `<div class="hint">辅助功能未生效：系统里勾的「Electron」常是另一份签名。请点「开辅助功能」让当前进程登记，完全退出后再开；若仍不行，把 Electron.app 拖进辅助功能列表。电脑操控点控还会走 Python 运行时，必要时也要给它授权。</div>` : ""}
            ${cu?.doctor && cu.enabled ? `<div class="hint" title="${esc(cu.doctor)}">自检：${esc(cu.doctor.slice(0, 120))}${cu.doctor.length > 120 ? "…" : ""}</div>` : ""}
            ${cu?.error && cu.enabled ? errorLine(cu.error) : ""}
          </div>
          <label class="switch" title="电脑操控"><input type="checkbox" id="cu-on" ${cu?.enabled ? "checked" : ""} ${cuBusy ? "disabled" : ""}/><span></span></label>
        </div>
        ${cu?.enabled ? `<div class="actions" style="margin-top:8px">${!cu.permissions?.accessibility ? `<button class="ghost-btn" id="cu-acc">开辅助功能</button>` : ""}${!cu.permissions?.screen ? `<button class="ghost-btn" id="cu-screen">开屏幕录制</button>` : ""}<button class="ghost-btn" id="cu-recheck">重新检测</button></div>` : ""}
      </div>
      <div class="d-sec"><h4>已安装 MCP 服务 <button class="list-add" id="mc-new" title="自定义添加">＋</button></h4>
        ${busy ? `<div class="hint">载入中</div>` : ""}
        ${others.map((s, i) => {
          const idx = servers.indexOf(s);
          return `
          <div class="d-card mc-card" data-i="${idx}">
            <span class="ws-dot ${s.error ? "" : s.tools ? "on" : ""}"></span>
            <div class="c-main"><div class="c-title">${esc(s.name)} <span class="tag">${s.url ? "HTTP" : "本地命令"}</span></div>
              <div class="c-sub">${s.enabled === false ? "已关闭" : s.error ? `✕ ${esc(s.error)}` : `${s.tools} 个工具`} · ${esc(s.url ?? [s.command, ...(s.args ?? [])].join(" "))}</div></div>
            <button class="ghost-btn" data-op="tools">工具</button><button class="ghost-btn" data-op="edit">编辑</button><button class="ghost-btn danger-text" data-op="del">删除</button>
          </div>
          <div class="mc-tools hidden" data-tools="${idx}">${tools.filter((t) => t.serverId === s.id).map((t) => `<div class="mc-tool"><b>${esc(t.name)}</b><span>${esc(t.description || "")}</span></div>`).join("") || emptyLine("这个服务没有工具", "连上之后，工具名会列在这里。")}</div>`;
        }).join("") || (busy ? "" : emptyLine("还没有安装外部 MCP", "直接在下方商店一键安装常用生态服务，或点右上角 ＋ 自定义。"))}
      </div>
      <div class="d-sec"><h4>MCP 一键商店</h4>
        <div class="mcp-store-grid">${MCP_STORE_CATALOG.map((item) => {
          const installed = servers.some((s) => s.id === item.id || String(s.name || "").toLowerCase() === item.name.toLowerCase());
          return `
            <div class="mcp-store-card${installed ? " installed" : ""}">
              <div class="ms-top"><b class="ms-name">${esc(item.name)}</b><span class="tag">${esc(item.cat)}</span></div>
              <div class="ms-desc">${esc(item.desc)}</div>
              <div class="ms-foot">
                ${installed
                  ? `<span class="ms-done">✓ 已安装</span>`
                  : `<button type="button" class="${item.needsForm ? "ghost-btn" : "primary-btn"} ms-install" data-mcp-preset="${esc(item.id)}">${item.needsForm ? "配置并安装" : "一键安装"}</button>`}
              </div>
            </div>`;
        }).join("")}</div>
      </div>
      ${editing ? `
      <div class="d-sec mx-form">
        <h4>${editing.id ? `编辑「${esc(editing.name)}」` : "添加 MCP 服务"}</h4>
        <div class="mx-seg"><button data-t="cmd" class="${editing.url === undefined ? "on" : ""}">本地命令</button><button data-t="url" class="${editing.url !== undefined ? "on" : ""}">HTTP 地址</button></div>
        <div class="mx-grid">
          <label>名称</label><input id="mc-name" value="${esc(editing.name ?? "")}" placeholder="filesystem" />
          ${editing.url !== undefined ? `<label>地址</label><input id="mc-url" value="${esc(editing.url)}" placeholder="http://localhost:3000/mcp" />
          <label>请求头</label><input id="mc-headers" value="${esc(Object.entries(editing.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join("; "))}" placeholder="Authorization: Bearer {{secret:GITHUB_TOKEN}}（可选，多个用 ; 隔开）" />`
          : `<label>命令</label><input id="mc-cmd" value="${esc([editing.command, ...(editing.args ?? [])].filter(Boolean).join(" "))}" placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents" />
          <label>环境变量</label><input id="mc-env" value="${esc(Object.entries(editing.env ?? {}).map(([k, v]) => `${k}=${v}`).join("; "))}" placeholder="GITHUB_TOKEN={{secret:GITHUB_TOKEN}}（可选，多个用 ; 隔开）" />`}
        </div>
        <div class="hint">Token 不要明文填：先在环境配置里让 bot 用加密框保存，这里写 {{secret:名字}}，连接时才解密，配置里只存占位。</div>
        <div class="mc-err"></div>
        <div class="actions"><button class="ghost-btn" id="mc-cancel">取消</button><button class="primary-btn" id="mc-save">保存并连接</button></div>
      </div>` : ""}`;
    body.querySelector("#cu-on")?.addEventListener("change", (e) => { void toggleCu(e.target.checked); });
    body.querySelector("#cu-acc")?.addEventListener("click", () => api.system.openPrefs("accessibility"));
    body.querySelector("#cu-screen")?.addEventListener("click", () => api.system.openPrefs("screen"));
    body.querySelector("#cu-recheck")?.addEventListener("click", async () => {
      cuBusy = true; cuProgress = "正在检测…"; render();
      cu = await (api.computerUse.doctor?.() || api.computerUse.status()).catch(() => api.computerUse.status());
      cuBusy = false; cuProgress = ""; render();
    });
    body.querySelector("#mc-new").onclick = () => { editing = { name: "" }; render(); };
    body.querySelectorAll("[data-mcp-preset]").forEach((btn) => {
      btn.onclick = () => {
        const preset = MCP_STORE_CATALOG.find((x) => x.id === btn.dataset.mcpPreset);
        if (!preset) return;
        const entry = { id: preset.id, name: preset.name, command: preset.command, args: [...preset.args], ...(preset.env ? { env: { ...preset.env } } : {}) };
        if (!preset.needsForm) {
          void save([...servers.filter((x) => x.id !== entry.id), entry]);
          if (typeof studioToast === "function") studioToast(`正在连接 MCP：${preset.name}…`);
        } else {
          editing = entry;
          render();
          body.querySelector(".mx-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      };
    });
    body.querySelectorAll(".mc-card").forEach((card) => (card.onclick = (e) => {
      const i = Number(card.dataset.i);
      const op = e.target.closest("button")?.dataset.op;
      if (op === "tools") body.querySelector(`[data-tools="${i}"]`).classList.toggle("hidden");
      if (op === "edit") { editing = { ...servers[i] }; render(); }
      if (op === "del" && confirm(`删除 MCP 服务「${servers[i].name}」？`)) save(servers.filter((_, k) => k !== i));
    }));
    if (!editing) return;
    body.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
      editing.name = body.querySelector("#mc-name").value;
      if (b.dataset.t === "url") editing.url = editing.url ?? ""; else delete editing.url;
      render();
    }));
    body.querySelector("#mc-cancel").onclick = () => { editing = null; render(); };
    body.querySelector("#mc-save").onclick = () => {
      const fail = (text) => {
        const err = body.querySelector(".mc-err");
        if (err) {
          err.innerHTML = errorLine(text);
          err.scrollIntoView({ block: "nearest" });
          return;
        }
        inlineAlert(text);
      };
      const name = body.querySelector("#mc-name").value.trim();
      if (!name) return fail("填一个名称");
      const s = { id: editing.id ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `mcp-${Date.now()}`), name };
      if (editing.url !== undefined) {
        s.url = body.querySelector("#mc-url").value.trim();
        if (!s.url) return fail("填地址");
        const headers = Object.fromEntries(body.querySelector("#mc-headers").value.split(";").map((x) => x.split(":")).filter((p) => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join(":").trim()]));
        if (Object.keys(headers).length) s.headers = headers;
      } else {
        const parts = body.querySelector("#mc-cmd").value.trim().match(/"[^"]*"|'[^']*'|\S+/g)?.map((x) => x.replace(/^["']|["']$/g, "")) ?? [];
        if (!parts.length) return fail("填启动命令");
        s.command = parts[0];
        s.args = parts.slice(1);
        const env = Object.fromEntries(body.querySelector("#mc-env").value.split(";").map((x) => x.split("=")).filter((p) => p.length >= 2 && p[0].trim()).map(([k, ...v]) => [k.trim(), v.join("=").trim()]));
        if (Object.keys(env).length) s.env = env;
      }
      const next = editing.id ? servers.map((x) => (x.id === editing.id ? s : x)) : [...servers.filter((x) => x.id !== s.id), s];
      save(next);
    };
  };
  render();
}

/* ---- 群组 ---- */
/** 组队模板（与 core/group-onboard.ts 同步；UI 侧不 import core） */
const GROUP_STARTERS_UI = [
  { id: "research-write", name: "调研写作组", blurb: "一人挖资料，一人成文；用 @ 交接。", goal: "先调研再成文：明确主题与受众 → 收集要点与来源 → 提纲确认后写完整稿。成员用 @ 交接，不要假装并行。", roleHints: ["调研", "研究", "搜索", "写作", "文案", "编辑", "报告"] },
  { id: "triage", name: "分诊评审组", blurb: "复述需求 → 谁合适 → 定下一步。", goal: "分诊用户需求：复述约束 → 候选负责人与理由 → 简单任务 bot.ask，多人同场用 @ 交接 → 回执谁负责、下一步、何时更新。", roleHints: ["产品", "工程", "开发", "风险", "评审", "主控", "助手"] },
  { id: "daily-review", name: "日报复盘组", blurb: "主持串场，成员补完成/风险/明日。", goal: "日报复盘：主持人串场收集今日完成、进行中、风险阻塞、明日计划；结构输出 Markdown，不编造未确认事项。", roleHints: ["主持", "记录", "秘书", "助理", "主控", "助手"] },
];

function pickGroupMembersUI(starter, fallbackIds = []) {
  const scored = bots.map((b) => {
    const blob = `${b.name} ${b.role || ""}`.toLowerCase();
    const hits = starter.roleHints.filter((h) => blob.includes(h.toLowerCase())).length;
    return { id: b.id, hits };
  }).filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits);
  const out = [];
  for (const x of scored) { if (out.length >= 4) break; if (!out.includes(x.id)) out.push(x.id); }
  for (const id of fallbackIds) { if (out.length >= 2) break; if (!out.includes(id)) out.push(id); }
  for (const b of bots) { if (out.length >= 2) break; if (!out.includes(b.id)) out.push(b.id); }
  return out;
}

async function openCreatedGroup(g) {
  await refreshBots();
  const ng = groupList.find((x) => x.id === g.id) ?? g;
  await selectGroup(ng, g.welcomeSessionId || undefined);
}

async function groupsFlow(opts = {}) {
  const GROUP_MAX_MEMBERS = 6;
  if (bots.length < 2) {
    inlineAlert("至少需要 2 个 bot 才能建群。先去新建几个 bot。");
    if (typeof createBotFlow === "function") createBotFlow();
    return;
  }
  const modal = sheet({ icon: "群", title: "群聊", sub: "组队做事：选模板或自建；@ 谁谁回，没 @ 由主持人先说（每群最多 6 人）" });
  const body = modal.querySelector(".mx-body");
  const picked = new Set(opts.memberIds?.length ? opts.memberIds : (currentBot ? [currentBot.id] : []));
  let starterId = opts.starterId || "";
  let goalDraft = opts.goal || "";
  const render = async () => {
    const gs = await api.groups.list();
    const starter = GROUP_STARTERS_UI.find((s) => s.id === starterId);
    body.innerHTML = `
      <div class="d-sec"><h4>组队模板</h4>
        <div class="gf-starters">${GROUP_STARTERS_UI.map((s) => `
          <button type="button" class="gf-starter ${starterId === s.id ? "on" : ""}" data-sid="${esc(s.id)}">
            <b>${esc(s.name)}</b><span>${esc(s.blurb)}</span>
          </button>`).join("")}</div>
        <div class="hint">点模板会预填群名、目标，并按角色关键词建议成员；仍可改。</div>
      </div>
      <div class="d-sec mx-form"><h4>新建群聊</h4>
        <input id="gf-name" placeholder="群名，例如「产品组」" value="${esc(starter?.name || "")}" />
        <textarea id="gf-goal" rows="2" placeholder="群目标（可选，会注入每位成员的提示）">${esc(goalDraft || starter?.goal || "")}</textarea>
        <div class="gf-members">${bots.map((b) => `<button class="gf-m ${picked.has(b.id) ? "on" : ""}" data-id="${esc(b.id)}"><span class="bot-avatar">${avatarHtml(b)}</span>${esc(b.name)}</button>`).join("")}</div>
        <div class="gf-err"></div>
        <div class="actions"><button class="primary-btn" id="gf-add">创建（已选 ${picked.size}/${GROUP_MAX_MEMBERS}）</button></div>
      </div>
      <div class="d-sec"><h4>已有群聊 · ${gs.length}</h4>
        ${gs.map((g) => `
          <div class="d-card gf-card" data-id="${esc(g.id)}" style="cursor:pointer">
            <div class="group-avatars">${g.members.map(botById).filter(Boolean).slice(0, 3).map((m) => `<span>${avatarHtml(m)}</span>`).join("") || "<span>群</span>"}</div>
            <div class="c-main"><div class="c-title">${esc(g.name)}</div><div class="c-sub">${g.settings?.goal ? esc(g.settings.goal.slice(0, 48)) + (g.settings.goal.length > 48 ? "…" : "") : g.members.map((m) => esc(botById(m)?.name || "?")).join("、")}</div></div>
            <button class="ghost-btn danger-text" data-del>解散</button>
          </div>`).join("") || emptyLine("还没有群聊", "用上面的模板组队最快。")}
      </div>`;
    const nameEl = body.querySelector("#gf-name");
    const goalEl = body.querySelector("#gf-goal");
    body.querySelectorAll(".gf-starter").forEach((btn) => (btn.onclick = () => {
      starterId = btn.dataset.sid;
      const s = GROUP_STARTERS_UI.find((x) => x.id === starterId);
      if (s) {
        goalDraft = s.goal;
        picked.clear();
        for (const id of pickGroupMembersUI(s, currentBot ? [currentBot.id] : [])) picked.add(id);
      }
      render();
    }));
    body.querySelectorAll(".gf-m").forEach((b) => (b.onclick = () => {
      if (!picked.has(b.dataset.id) && picked.size >= GROUP_MAX_MEMBERS) {
        body.querySelector(".gf-err").innerHTML = errorLine(`一个群最多 ${GROUP_MAX_MEMBERS} 个成员`);
        return;
      }
      picked.has(b.dataset.id) ? picked.delete(b.dataset.id) : picked.add(b.dataset.id);
      goalDraft = goalEl.value;
      const v = nameEl.value;
      const sid = starterId;
      render().then(() => {
        body.querySelector("#gf-name").value = v;
        starterId = sid;
      });
    }));
    body.querySelector("#gf-add").onclick = async () => {
      const name = body.querySelector("#gf-name").value.trim();
      const goal = body.querySelector("#gf-goal").value.trim();
      const err = body.querySelector(".gf-err");
      if (!name) { err.innerHTML = errorLine("起个群名"); return; }
      if (picked.size < 2) { err.innerHTML = errorLine("至少选 2 个成员"); return; }
      if (picked.size > GROUP_MAX_MEMBERS) { err.innerHTML = errorLine(`一个群最多 ${GROUP_MAX_MEMBERS} 个成员`); return; }
      const members = bots.map((b) => b.id).filter((id) => picked.has(id));
      let g;
      try {
        g = await api.groups.create(name, members, {
          settings: goal ? { goal, relay: true } : { relay: true },
          starterId: starterId || undefined,
        });
      } catch (e) { err.innerHTML = errorLine(e?.message || String(e)); return; }
      closeModal();
      await openCreatedGroup(g);
    };
    body.querySelectorAll(".gf-card").forEach((card) => (card.onclick = async (e) => {
      const id = card.dataset.id;
      if (e.target.closest("[data-del]")) {
        if (!confirm("解散这个群聊？（聊天记录保留）")) return;
        await api.groups.remove(id);
        if (currentGroup?.id === id) {
          currentGroup = null;
          currentSession = null;
          renderRelayBar();
          clearMessages();
          $("#chat-bar").classList.add("hidden");
        }
        await refreshBots();
        if (!currentBot && !currentGroup) await renderEmptyState();
        return render();
      }
      closeModal();
      await refreshBots();
      const g = groupList.find((x) => x.id === id);
      if (g) selectGroup(g);
    }));
  };
  if (opts.starterId) {
    const s = GROUP_STARTERS_UI.find((x) => x.id === opts.starterId);
    if (s && picked.size < 2) {
      for (const id of pickGroupMembersUI(s, [...picked])) picked.add(id);
    }
  }
  render();
}

function soLogo(id, size = 28) {
  const brand = id?.brand || "unknown";
  const mark = esc(id?.mark || "·");
  const label = esc(id?.label || "");
  if (id?.iconDataUrl) {
    return `<span class="so-logo so-logo-${size}" title="${label}"><img src="${esc(id.iconDataUrl)}" alt="${label}" /></span>`;
  }
  return `<span class="so-logo so-logo-${size} so-brand-${esc(brand)}" title="${label}" aria-label="${label}"><span class="so-mark">${mark}</span></span>`;
}

function soKindTag(kind) {
  const map = { app: "软件", cli: "命令行", system: "系统盘", unknown: "进程", data: "数据盘", external: "外置", network: "网络", other: "卷" };
  return map[kind] || kind || "";
}

/** G15：系统能力仪表盘已移除；权限仍走「系统授权」。 */
async function systemManageFlow() {
  if (typeof sysaccessFlow === "function") return sysaccessFlow();
}

/* ---- 系统授权 ---- */
async function sysaccessFlow() {
  const modal = sheet({ icon: "授", title: "系统授权", sub: "bot 默认不能动你的电脑；要用时会在会话里请你批准，所有操作都有记录", wide: true });
  const body = modal.querySelector(".mx-body");
  let auditBot = "";
  const render = async () => {
    const [tcc, grants, caps, events, cmd, actionRules] = await Promise.all([
      api.system.tcc().catch(() => ({})), api.consent.list(), api.consent.caps(), api.audit.list({ limit: 200 }).catch(() => []),
      api.consent.rules().catch(() => ({ rules: [], trusted: [] })),
      api.consent.actionRules?.().catch(() => []) ?? Promise.resolve([]),
    ]);
    const ruleBot = (id) => (id === "*" ? "所有 bot" : botById(id)?.name || id);
    const capLabel = (id) => caps.find((c) => c.id === id)?.label || id;
    const shown = events.filter((ev) => !auditBot || ev.botId === auditBot).slice(0, 60);
    body.innerHTML = `
      <div class="trust-strip">预览、批准和点控是三件事。档位只决定默认要不要问你，软件不会偷偷替你授权。</div>
      <div class="d-sec"><h4>Bot 浏览器</h4>
        <div class="hint">每个 bot 有一块内部浏览器（顶栏的浏览器），登录态按 bot 隔离。网页登录、填表用它；电脑操控只留给本机 App，不要去点你的 Chrome。</div>
      </div>
      <div class="d-sec"><h4>电脑操控</h4>
        <div class="d-card"><div class="c-main"><div class="c-title">一键启用</div><div class="c-sub">自动安装运行时并连接；再到下面勾系统权限即可</div></div>
          <button class="primary-btn" id="sa-cu">去打开电脑操控</button></div>
      </div>
      <div class="d-sec"><h4>macOS 权限</h4>
        <div class="d-card"><div class="c-main"><div class="c-title">辅助功能</div><div class="c-sub">bot 操作其他 App（点击、输入）需要${tcc.accessibility ? "" : " · 列表里同名 Electron 开着也可能不是当前这份"}</div></div>
          ${tcc.accessibility ? '<span class="tag on">已授权</span>' : '<span class="mx-row"><button class="ghost-btn" data-pref="accessibility">去授权</button><button class="ghost-btn" id="sa-reveal-e">显示 Electron.app</button></span>'}</div>
        ${!tcc.accessibility && tcc.hint ? `<div class="hint">${esc(tcc.hint)}</div>` : ""}
        <div class="d-card"><div class="c-main"><div class="c-title">屏幕录制</div><div class="c-sub">bot 截屏看屏幕需要</div></div>
          ${tcc.screen ? '<span class="tag on">已授权</span>' : '<button class="ghost-btn" data-pref="screen">去授权</button>'}</div>
      </div>
      <div class="d-sec"><h4>已批准的能力 · ${grants.length}</h4>
        ${grants.map((g) => `
          <div class="d-card"><div class="c-main"><div class="c-title">${esc(botById(g.botId)?.name || g.botId)} · ${esc(capLabel(g.cap))}</div>
            <div class="c-sub">${g.once ? "仅一次" : g.expiresAt ? `到 ${esc(fmtTime(g.expiresAt))}` : "长期"}${g.grantedAt ? ` · 批准于 ${esc(fmtTime(g.grantedAt))}` : ""}</div></div>
            <button class="ghost-btn danger-text" data-revoke="${esc(g.botId)}" data-cap="${esc(g.cap)}">撤销</button></div>`).join("") || emptyLine("还没有批准过任何能力", "在下面选 bot 和能力，可以预先放行。")}
        <div class="mx-inline sa-grant">
          <select id="sa-bot" class="skin-select">${botOptions(currentBot?.id)}</select>
          <select id="sa-cap" class="skin-select">${caps.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("")}</select>
          <select id="sa-ttl" class="skin-select"><option value="0">长期</option><option value="3600000">1 小时</option><option value="86400000">1 天</option><option value="once">仅一次</option></select>
          <button class="ghost-btn" id="sa-grant">预先批准</button>
        </div>
      </div>
      <div class="d-sec"><h4>自定义规则 · ${(actionRules || []).length}</h4>
        <div class="hint">用一句话描述动作。先问：命中就停下来问你。允许：命中后可以跳过常规询问，危险操作仍问。先问优先于允许，各最多 20 条。</div>
        ${(actionRules || []).map((r) => `
          <div class="d-card"><div class="c-main"><div class="c-title">${esc(r.text)} <span class="tag ${r.decision === "allow" ? "on" : ""}">${r.decision === "ask_first" ? "先问" : "允许"}</span></div>
            <div class="c-sub">${esc(fmtTime(r.createdAt))}</div></div>
            <button class="ghost-btn danger-text" data-ar-del="${esc(r.id)}">删除</button></div>`).join("") || emptyLine("还没有自定义规则", "用一句话描述动作。例如「发外部邮件」设为先问。")}
        <div class="mx-inline sa-grant">
          <input id="sa-ar-text" placeholder="例如：发外部邮件 / webhook / 删除文件" style="flex:1" />
          <select id="sa-ar-dec" class="skin-select"><option value="ask_first">先问</option><option value="allow">允许</option></select>
          <button class="ghost-btn" id="sa-ar-add">添加</button>
        </div>
        <div class="ms-err" id="sa-ar-err"></div>
      </div>
      <div class="d-sec"><h4>命令规则 · ${cmd.rules.length}</h4>
        <div class="hint">「总是允许」的命令不再弹卡片；「禁止」的命令直接拦下。逐次问和安全自动过时，危险命令仍每次确认；几乎全放行时，危险命令也会直接跑，除非这里禁止。</div>
        ${cmd.rules.map((r) => `
          <div class="d-card"><div class="c-main"><div class="c-title"><code>${esc(r.command)}</code> <span class="tag ${r.decision === "allow" ? "on" : ""}">${r.decision === "allow" ? "总是允许" : "禁止"}</span></div>
            <div class="c-sub">${esc(ruleBot(r.botId))} · ${esc(fmtTime(r.createdAt))}</div></div>
            <button class="ghost-btn danger-text" data-rule-bot="${esc(r.botId)}" data-rule-cmd="${esc(r.command)}">删除</button></div>`).join("") || emptyLine("还没有命令规则", "bot 请求执行命令时点「总是允许」，规则会出现在这里。")}
        <div class="mx-inline sa-grant">
          <select id="sa-rule-bot" class="skin-select"><option value="*">所有 bot</option>${botOptions(currentBot?.id)}</select>
          <input id="sa-rule-cmd" placeholder="命令名，例如 cursor" />
          <select id="sa-rule-dec" class="skin-select"><option value="allow">总是允许</option><option value="deny">禁止</option></select>
          <button class="ghost-btn" id="sa-rule-add">添加</button>
        </div>
        <div class="ms-err" id="sa-rule-err"></div>
      </div>
      <div class="d-sec"><h4>权限模式</h4>
        <div class="hint">逐次问会都问。安全自动过只放行安全项，危险仍问。几乎全放行基本都过。禁止规则始终生效，操作照常记录。</div>
        ${bots.map((b) => {
          const m = cmd.modes?.[b.id] || (cmd.trusted?.includes(b.id) ? "auto" : "ask");
          return `
          <div class="d-card"><div class="c-main"><div class="c-title">${esc(b.name)}</div><div class="c-sub">${esc(PERM_MODE_HINT[m] || PERM_MODE_HINT.ask)}</div></div>
            <select class="skin-select" data-mode="${esc(b.id)}" data-prev="${esc(m)}">
              <option value="ask" ${m === "ask" ? "selected" : ""}>询问 · 每次先问</option>
              <option value="auto" ${m === "auto" ? "selected" : ""}>自动 · 安全项放行</option>
              <option value="always" ${m === "always" ? "selected" : ""}>放行 · 几乎全过</option>
            </select></div>`;
        }).join("")}
      </div>
      <div class="d-sec"><h4>操作记录 <span><select id="sa-filter" class="skin-select"><option value="">全部 bot</option>${botOptions(auditBot)}</select><button class="ghost-btn" id="sa-export">导出…</button></span></h4>
        <div class="sa-audit">${shown.map((ev) => `
          <div class="sa-ev ${ev.granted ? "" : "deny"}"><span class="sa-t">${esc(fmtTime(ev.at))}</span><span class="sa-b">${esc(botById(ev.botId)?.name || ev.botId)}</span><span class="sa-c">${esc(capLabel(ev.cap))}</span><span class="sa-a" title="${esc(ev.args || "")}">${esc(ev.action)}${ev.args ? ` · ${esc(String(ev.args).slice(0, 60))}` : ""}</span><span class="sa-r">${ev.granted ? (ev.ok === false ? "失败" : "✓") : "已拒绝"}</span></div>`).join("") || emptyLine("还没有记录", "批准或拒绝之后，操作会留在这里。")}</div>
      </div>`;
    body.querySelector("#sa-cu")?.addEventListener("click", () => { closeModal(); mcpFlow(); });
    body.querySelectorAll("[data-pref]").forEach((b) => (b.onclick = () => api.system.openPrefs(b.dataset.pref)));
    body.querySelector("#sa-reveal-e")?.addEventListener("click", () => api.system.revealElectronApp?.());
    body.querySelectorAll("[data-revoke]").forEach((b) => (b.onclick = async () => { await api.consent.revoke(b.dataset.revoke, b.dataset.cap); render(); }));
    body.querySelectorAll("[data-rule-cmd]").forEach((b) => (b.onclick = async () => { await api.consent.removeRule(b.dataset.ruleBot, b.dataset.ruleCmd); render(); }));
    body.querySelectorAll("[data-ar-del]").forEach((b) => (b.onclick = async () => { await api.consent.removeActionRule?.(b.dataset.arDel); render(); }));
    body.querySelector("#sa-ar-add")?.addEventListener("click", async () => {
      const text = body.querySelector("#sa-ar-text").value.trim();
      const err = body.querySelector("#sa-ar-err");
      if (text.length < 2) { err.innerHTML = errorLine("规则至少两个字"); return; }
      try {
        await api.consent.addActionRule(text, body.querySelector("#sa-ar-dec").value);
        render();
      } catch (e) { err.innerHTML = errorLine(errText(e)); }
    });
    body.querySelector("#sa-rule-add").onclick = async () => {
      const command = body.querySelector("#sa-rule-cmd").value.trim();
      const err = body.querySelector("#sa-rule-err");
      if (!command || /\s/.test(command)) { err.innerHTML = errorLine("命令名不能为空，也不能带参数"); return; }
      try {
        await api.consent.setRule(body.querySelector("#sa-rule-bot").value, command, body.querySelector("#sa-rule-dec").value);
        render();
      } catch (e) { err.innerHTML = errorLine(errText(e)); }
    };
    body.querySelectorAll("[data-mode]").forEach((el) => (el.onchange = async () => {
      const next = el.value === "auto" || el.value === "always" ? el.value : "ask";
      const prev = el.dataset.prev || "ask";
      const name = botById(el.dataset.mode)?.name || "这个 bot";
      if (next === "always" && !confirm(`几乎全放行后，${name} 将可直接执行危险命令。确定吗？`)) { el.value = prev; return; }
      if (next === "auto" && prev === "ask" && !confirm(`安全自动过后，${name} 的命令行、终端和派工不再逐个询问（危险除外）。确定吗？`)) { el.value = prev; return; }
      await api.consent.setMode(el.dataset.mode, next);
      el.dataset.prev = next;
      render();
    }));
    body.querySelector("#sa-grant").onclick = async () => {
      const ttl = body.querySelector("#sa-ttl").value;
      await api.consent.grant(body.querySelector("#sa-bot").value, body.querySelector("#sa-cap").value, ttl === "once" ? { once: true } : Number(ttl) ? { ttlMs: Number(ttl) } : undefined);
      render();
    };
    body.querySelector("#sa-filter").onchange = (e) => { auditBot = e.target.value; render(); };
    body.querySelector("#sa-export").onclick = async () => {
      const path = await api.system.pickFile({ save: true, title: "导出操作记录", defaultPath: `harness-audit-${new Date().toISOString().slice(0, 10)}.json` });
      if (!path) return;
      const n = await api.audit.export(path);
      body.querySelector("#sa-export").textContent = `已导出 ${n} 条`;
      api.system.reveal(path);
    };
  };
  render();
}

/* ---- 桌面宠物智能：用户掌舵的自主开关 ---- */
async function petSmartFlow() {
  const modal = sheet({
    icon: "宠",
    title: "桌面宠物智能",
    sub: "桌宠是娱乐层，不干扰 bot 干活。进阶能力按需打开；打开后模型带着记忆表演，规则只兜底。",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  const viaLabel = (v) => (v === "model" ? "模型" : v === "rule" ? "规则" : v === "user" ? "你" : "系统");
  const render = async () => {
    const [p, activity] = await Promise.all([
      api.pet.prefs(),
      api.pet.activity(undefined, 12).catch(() => []),
    ]);
    const actHtml = activity.length
      ? activity.map((a) => {
          const t = new Date(a.at).toLocaleString();
          const block = a.blocked ? " · 未执行" : "";
          return `<div class="hud-row" style="font-size:12px;margin:4px 0"><span>${t} · ${viaLabel(a.via)} · ${a.kind}${block}</span><b style="font-weight:500;max-width:55%;text-align:right">${esc(a.note || "")}</b></div>`;
        }).join("")
      : `<div class="hint">还没有自主行动记录。打开开关后点「立即试跑」，或等空闲触发。</div>`;
    body.innerHTML = `
      <div class="d-sec"><h4>进阶能力（默认全关）</h4>
        <div class="hint">开了会读人设/记忆/最近对话再行动；同宠间隔≈「空闲多久」分钟，不再干等数小时。基础：上台、气泡、任务提醒、手动换装、XP 始终可用。</div>
        <div class="d-card"><div class="c-main"><div class="c-title">空闲搭话</div><div class="c-sub">闲着时按记忆主动说一句（模型优先）</div></div>
          <label class="switch"><input type="checkbox" data-k="companionChat" ${p.companionChat ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">主动跟进</div><div class="c-sub">悬而未决的事轻推一句（会打模型）</div></div>
          <label class="switch"><input type="checkbox" data-k="proactiveFollowup" ${p.proactiveFollowup ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">空闲做事</div><div class="c-sub">只读观察未完成事项并汇报（模型 + 心智）</div></div>
          <label class="switch"><input type="checkbox" data-k="idleWork" ${p.idleWork ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">自动换装</div><div class="c-sub">按话题与心智从候选选形象；可说「换回去」</div></div>
          <label class="switch"><input type="checkbox" data-k="autoAppearance" ${p.autoAppearance ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">允许召唤/创建桌宠</div><div class="c-sub">权限闸门：对话里可「把某某叫出来 / 再做一个伙伴」</div></div>
          <label class="switch"><input type="checkbox" data-k="agentMaySpawn" ${p.agentMaySpawn ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">自进化提议</div><div class="c-sub">观察聊天后提议改习惯/人设；回「好」才变</div></div>
          <label class="switch"><input type="checkbox" data-k="selfEvolve" ${p.selfEvolve ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">自动接受进化</div><div class="c-sub">需先开「自进化提议」；开了则提议自动生效</div></div>
          <label class="switch"><input type="checkbox" data-k="autoEvolve" ${p.autoEvolve ? "checked" : ""}/><span></span></label></div>
        <div class="d-card"><div class="c-main"><div class="c-title">多宠互访</div><div class="c-sub">按亲密度选伴，台词带人设与共同记忆</div></div>
          <label class="switch"><input type="checkbox" data-k="petVisit" ${p.petVisit ? "checked" : ""}/><span></span></label></div>
      </div>
      <div class="d-sec"><h4>立即试跑</h4>
        <div class="hint">跳过「空闲多久」等待，用当前已开开关立刻跑一轮，方便验证聪不聪明。</div>
        <div class="actions" style="flex-wrap:wrap;gap:8px">
          <button class="primary-btn" id="pp-trial">按已开开关试跑</button>
          <button class="ghost-btn" id="pp-trial-visit" ${p.petVisit ? "" : "disabled"}>试互访</button>
          <button class="ghost-btn" id="pp-trial-evolve" ${p.selfEvolve ? "" : "disabled"}>试进化提议</button>
        </div>
        <div class="hint" id="pp-trial-msg"></div>
      </div>
      <div class="d-sec mx-form"><h4>节奏</h4>
        <div class="mx-grid">
          <label>空闲多久才开口（分钟）</label><input id="pp-idle" type="number" min="5" max="1440" value="${p.idleMinutes}" />
          <label>每天最多搭话</label><input id="pp-chat" type="number" min="0" max="48" value="${p.maxChatPerDay}" />
          <label>每天最多做事</label><input id="pp-work" type="number" min="0" max="24" value="${p.maxWorkPerDay}" />
          <label>每周最多自动换装</label><input id="pp-appear" type="number" min="0" max="7" value="${p.maxAppearPerWeek}" />
        </div>
        <div class="actions"><button class="primary-btn" id="pp-save">保存节奏</button></div>
      </div>
      <div class="d-sec"><h4>最近自主行动</h4>
        ${actHtml}
        <div class="actions" style="margin-top:8px"><button class="ghost-btn" id="pp-refresh-act">刷新</button></div>
      </div>
      <div class="hint">气泡里可说：换成咕嘎 / 安静一点 / 半小时后提醒我喝水 / 画个球</div>`;
    body.querySelectorAll("input[data-k]").forEach((el) => {
      el.onchange = async () => {
        await api.config.set("prefs", { pet: { [el.dataset.k]: el.checked } });
        await render();
      };
    });
    const runTrial = async (kind) => {
      const msg = body.querySelector("#pp-trial-msg");
      msg.textContent = "试跑中…";
      try {
        const r = await api.pet.trial(kind);
        msg.textContent = r.ok ? `✓ ${r.message}` : `✗ ${r.message}`;
        setTimeout(() => render(), 600);
      } catch (e) {
        msg.textContent = "✗ " + (e.message || e);
      }
    };
    body.querySelector("#pp-trial").onclick = () => runTrial("auto");
    body.querySelector("#pp-trial-visit").onclick = () => runTrial("visit");
    body.querySelector("#pp-trial-evolve").onclick = () => runTrial("evolve");
    body.querySelector("#pp-refresh-act").onclick = () => render();
    body.querySelector("#pp-save").onclick = async () => {
      await api.config.set("prefs", {
        pet: {
          idleMinutes: Number(body.querySelector("#pp-idle").value),
          maxChatPerDay: Number(body.querySelector("#pp-chat").value),
          maxWorkPerDay: Number(body.querySelector("#pp-work").value),
          maxAppearPerWeek: Number(body.querySelector("#pp-appear").value),
        },
      });
      const tip = document.createElement("div");
      tip.className = "hint";
      tip.textContent = "已保存";
      body.querySelector("#pp-save").after(tip);
      setTimeout(() => tip.remove(), 1500);
    };
  };
  await render();
}

const GITHUB_REPO = "https://github.com/zjyzhj/harness-system";

/** 关于：GitHub 链接、开源与第三方声明 */
async function aboutFlow() {
  const info = await api.system.appInfo?.().catch(() => ({ version: "?", channel: "stable", schema: "?", update: { message: "" } }));
  const channel = info.channel === "beta" ? "测试" : "稳定";
  const modal = sheet({
    icon: "关",
    title: "关于 Harness Bot",
    sub: `版本 ${info.version} · ${channel} · 数据版本 ${info.schema} · 本地优先`,
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div class="d-sec about-hero">
      <p>一句话创建 bot、主控统一对话；bot 可变成桌面宠物（Live2D / 精灵），多 bot 可协作，统一接入 OpenAI 兼容 API 与主流 CLI。</p>
      <div class="about-actions">
        <a class="primary-btn about-ext" href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">打开 GitHub 仓库</a>
        <a class="ghost-btn about-ext" href="${GITHUB_REPO}/issues" target="_blank" rel="noopener noreferrer">反馈 Issue</a>
        <button type="button" class="ghost-btn" id="about-copy">复制仓库链接</button>
        <button type="button" class="ghost-btn" id="about-update">检查更新</button>
      </div>
      <p class="hint about-url"><code>${esc(GITHUB_REPO)}</code></p>
      <div id="about-update-msg"></div>
    </div>
    <div class="d-sec">
      <h4>声明</h4>
      <ul class="about-list">
        <li>本项目<strong>开源</strong>（<a class="about-ext" href="${GITHUB_REPO}/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a>），欢迎 Fork、提 PR 与下载使用；源码与更新以 GitHub 仓库为准。</li>
        <li><strong>本地优先</strong>：会话、密钥与配置默认保存在本机；不会把你的密钥上传到本项目服务器（本项目无云端账号体系）。</li>
        <li>界面风格参考 xAI Grok Bot 桌面端体验，<strong>非</strong> xAI / Grok 官方产品，亦无隶属或背书关系。</li>
        <li>调用第三方模型、CLI 或 MCP 时，请遵守对应服务商的条款与用量规定；风险与费用由你自行承担。</li>
        <li>经你授权后，bot 可能访问通知、剪贴板、文件、截屏等系统能力——请在「系统授权」中按需批准与撤销。</li>
      </ul>
    </div>
    <div class="d-sec">
      <h4>第三方与样本资源</h4>
      <ul class="about-list">
        <li><strong>Live2D</strong>：内置 Cubism 样本模型（Haru / Hiyori / Mao 等）及运行时，遵循 Live2D 开放软件许可 / 专有软件许可；企业用途请自行确认
          <a class="about-ext" href="https://www.live2d.com/eula/live2d-open-software-license-agreement_cn.html" target="_blank" rel="noopener noreferrer">开放软件许可</a>
          与
          <a class="about-ext" href="https://www.live2d.com/zh-CHS/download/cubism-sdk/release-license/" target="_blank" rel="noopener noreferrer">发行许可</a>。
          详情见仓库 <code>app/renderer/live2d/LICENSE-samples.md</code>。</li>
        <li>运行时还可能用到 Electron、PixiJS、Hugging Face Transformers、xterm.js 等依赖，各自遵循其许可证。</li>
      </ul>
    </div>
    <div class="d-sec">
      <h4>参与</h4>
      <p class="hint">提交代码前请跑通 <code>bun test</code>；流程见仓库 <code>CONTRIBUTING.md</code>；大功能建议先阅读 <code>docs/goals/</code> 中对应 Goal 的边界说明。</p>
    </div>`;
  body.querySelector("#about-copy").onclick = async () => {
    try {
      await api.system.copy(GITHUB_REPO);
      const tip = document.createElement("span");
      tip.className = "hint";
      tip.textContent = " 已复制";
      body.querySelector("#about-copy").after(tip);
      setTimeout(() => tip.remove(), 1500);
    } catch (e) { inlineAlert(errText(e)); }
  };
  body.querySelector("#about-update").onclick = async () => {
    const msg = body.querySelector("#about-update-msg");
    msg.className = "hint";
    msg.textContent = "检查中…";
    try {
      const r = await api.system.checkUpdate();
      msg.className = "hint";
      msg.textContent = r.message || (r.available ? "有新版本" : "已是最新");
    } catch (e) { paintAboutUpdateError(msg, errText(e)); }
  };
}

function paintAboutUpdateError(msg, text) {
  if (!msg) return;
  msg.className = "";
  msg.innerHTML = errorLine(text || "暂时查不到更新");
}

// ---- bind ----
$("#new-bot-btn").onclick = createBotFlow;
$("#settings-btn").onclick = settingsFlow;
$("#migrate-btn").onclick = migrateFlow;
$("#memory-btn").onclick = memoryFlow;
$("#skills-btn").onclick = skillsFlow;
$("#tasks-btn").onclick = tasksFlow;
$("#groups-btn").onclick = groupsFlow;
$("#sysaccess-btn").onclick = sysaccessFlow;
$("#env-btn").onclick = () => envFlow();
$("#vault-btn").onclick = () => vaultFlow();
$("#import-bot-btn")?.addEventListener("click", () => importBotFlow());
$("#templates-btn")?.addEventListener("click", () => templatesBrowseFlow(currentBot));
$("#mcp-btn").onclick = mcpFlow;

/** 本地模板库：内置技能模板 + 导入 harnessbot */
async function templatesBrowseFlow(bot) {
  const modal = sheet({ icon: "板", title: "本地模板", sub: "内置技能模板 · 导入别人分享的 bot（无云端商店）", wide: true });
  const body = modal.querySelector(".mx-body");
  const render = async () => {
    const templates = await api.skills.templates().catch(() => []);
    body.innerHTML = `
      <div class="d-sec"><h4>技能模板</h4>
        ${templates.map((t) => `
          <div class="d-card" data-tk="${esc(t.key)}">
            <div class="c-main"><div class="c-title">${esc(t.name)} ${t.installed ? '<span class="tag">已有</span>' : ""}</div>
              <div class="c-sub">${esc(t.description)}</div></div>
            <button class="ghost-btn" data-op="install">${t.installed ? "再装私有" : "安装"}</button>
            ${bot ? `<button class="ghost-btn" data-op="routine" title="安装并为当前 bot 挂例行">＋例行</button>` : ""}
          </div>`).join("") || emptyLine("没有模板", "内置技能模板会列在这里。也可以导入别人分享的 bot。")}
      </div>
      <div class="d-sec"><h4>Bot 模板</h4>
        <div class="hint">别人分享的 harnessbot:// 链接或 .harnessbot 文件，导入后得到同样设定的 bot。</div>
        <div class="actions"><button class="primary-btn" id="tb-import">导入 bot 模板…</button></div>
      </div>`;
    body.querySelector("#tb-import").onclick = () => { closeModal(); importBotFlow(); };
    body.querySelectorAll("[data-tk]").forEach((card) => {
      const key = card.dataset.tk;
      card.querySelector('[data-op="install"]').onclick = async () => {
        try {
          await api.skills.installTemplate(key, bot?.id);
          inlineAlert("已安装");
          render();
          if (currentBot) renderDetails(currentBot);
        } catch (e) { inlineAlert(errText(e)); }
      };
      const rbtn = card.querySelector('[data-op="routine"]');
      if (rbtn) rbtn.onclick = async () => {
        if (!bot) return;
        try {
          const skill = await api.skills.installTemplate(key, bot.id);
          await api.tasks.create({
            botId: bot.id,
            name: `例行：${skill.name}`,
            cron: "0 9 * * 1-5",
            prompt: `请按技能 [${skill.name}](app:skill/${skill.key}) 执行一遍，按当前环境调整后汇报。`,
            skillKey: skill.key,
            source: "template",
          });
          inlineAlert(`已为 ${bot.name} 安装技能并挂工作日 09:00 例行`);
          closeModal();
          if (currentBot) renderDetails(currentBot);
        } catch (e) { inlineAlert(errText(e)); }
      };
    });
  };
  render();
}

/* ---- Connect 应用（本机目录；无 OAuth / 支付 / 云邮箱） ---- */
async function vaultFlow(initialTab) {
  const modal = sheet({ icon: "连", title: "Connect", sub: "首配三步：应用 → Composio → 手机配对；云服务 / 网关 / MCP 在「高级」", wide: true });
  const body = modal.querySelector(".mx-body");
  const allowed = new Set(["apps", "overview", "logins", "contacts", "webhooks", "gateway", "share", "mcp", "composio", "pair"]);
  let tab = allowed.has(initialTab) ? initialTab : "apps";
  let composio = await api.composio?.status?.().catch(() => null);
  let pairs = await api.pair?.list?.().catch(() => []) ?? [];
  let pairStatus = await api.pair?.status?.().catch(() => ({ port: 0, active: 0 })) ?? { port: 0, active: 0 };
  let composioMsg = "";
  let pairMsg = "";
  let catalog = await api.vault.catalog().catch(() => ({ secrets: 0, env: 0, contacts: 0, logins: 0, webhooks: 0, mcp: [], cli: [] }));
  let contactList = await api.contacts.list().catch(() => []);
  let loginList = await api.logins?.list?.().catch(() => []) ?? [];
  let editingLogin = null;
  let hooks = await api.connectors.listWebhooks().catch(() => []);
  let cards = await api.connect.cards().catch(() => []);
  let gw = await api.connect.gateway().catch(() => ({ enabled: false, running: false, port: 8787, host: "127.0.0.1" }));
  let bridge = await api.connect.shareBridge?.().catch(() => ({ configured: false, base: "", hasKey: false, keyHint: "", path: "" }))
    ?? { configured: false, base: "", hasKey: false, keyHint: "", path: "" };
  let bridgeMsg = "";
  let bridgeProvisionSteps = [];
  let gwMsg = "";
  let shareEdit = true; // 配置区默认展开，避免用户找不到密钥/地址
  let shareLinks = { items: [], truncated: false, ttlDays: 90, error: "" };
  let inboundHooks = [];
  let editingContact = null;
  let editingHook = null;
  const loadShareLinks = async () => {
    if (!bridge.configured || !api.connect.listShareLinks) {
      shareLinks = { items: [], truncated: false, ttlDays: 90, error: "" };
      return;
    }
    try {
      const r = await api.connect.listShareLinks();
      shareLinks = { items: r.items || [], truncated: !!r.truncated, ttlDays: r.ttlDays || 90, error: "" };
    } catch (e) {
      shareLinks = { items: [], truncated: false, ttlDays: 90, error: errText(e) };
    }
  };
  const loadInboundHooks = async () => {
    const tasks = await api.tasks.list().catch(() => []);
    const base = String(bridge.base || "").replace(/\/$/, "");
    inboundHooks = (tasks || []).filter((t) => t.webhookToken).map((t) => ({
      id: t.id,
      name: t.name || "Webhook",
      enabled: t.enabled !== false,
      url: base ? `${base}/w/${t.webhookToken}` : "",
    }));
  };
  const refresh = async () => {
    catalog = await api.vault.catalog().catch(() => catalog);
    contactList = await api.contacts.list().catch(() => contactList);
    loginList = await api.logins?.list?.().catch(() => loginList) ?? loginList;
    hooks = await api.connectors.listWebhooks().catch(() => hooks);
    cards = await api.connect.cards().catch(() => cards);
    gw = await api.connect.gateway().catch(() => gw);
    bridge = await api.connect.shareBridge?.().catch(() => bridge) ?? bridge;
    composio = await api.composio?.status?.().catch(() => composio);
    pairs = await api.pair?.list?.().catch(() => pairs) ?? pairs;
    pairStatus = await api.pair?.status?.().catch(() => pairStatus) ?? pairStatus;
    if (tab === "share") {
      await loadShareLinks();
      await loadInboundHooks();
    }
    render();
  };
  const installCard = async (card) => {
    if (card.kind === "computer") { closeModal(); return mcpFlow(); }
    if (card.kind === "secret") { closeModal(); return envFlow(); }
    if (card.kind === "share") { tab = "share"; shareEdit = true; await loadShareLinks(); await loadInboundHooks(); return render(); }
    if (card.kind === "webhook") { tab = "webhooks"; editingHook = { name: "", url: "" }; return render(); }
    if (card.kind === "mcp" && card.mcp) {
      const servers = await (api.mcp.serversAll?.() || api.mcp.servers()).catch(() => []);
      const id = card.mcp.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (servers.some((s) => s.id === id || s.name === card.mcp.name)) {
        inlineAlert(`「${card.mcp.name}」似乎已添加，打开 MCP 页管理。`);
        closeModal();
        return mcpFlow();
      }
      const env = card.mcp.envHint
        ? Object.fromEntries(card.mcp.envHint.split(";").map((x) => x.split("=")).filter((p) => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join("=").trim()]))
        : undefined;
      const next = [...servers.filter((s) => s.id !== "computer" || s.builtin !== false), {
        id, name: card.mcp.name, command: card.mcp.command, args: card.mcp.args, ...(env ? { env } : {}),
      }];
      await api.mcp.saveServers(next.map(({ tools: _t, error: _e, connected: _c, ...s }) => s));
      inlineAlert(`已添加「${card.name}」。若需 Token，先在环境配置里存密钥，命令里用 {{secret:名字}}。`);
      closeModal();
      return mcpFlow();
    }
  };
  const render = () => {
    // G14 S27：首配主路径 ≤3（应用 / Composio / 配对）；其余进高级
    const primaryTabs = [
      ["apps", "1 · 应用"],
      ["composio", "2 · Composio"],
      ["pair", "3 · 手机配对"],
    ];
    const advancedTabs = [
      ["overview", "保险库"],
      ["logins", "登录"],
      ["contacts", "通讯录"],
      ["webhooks", "出站 Webhook"],
      ["share", "云服务"],
      ["gateway", "本机网关"],
      ["mcp", "MCP / CLI"],
    ];
    const advOpen = advancedTabs.some(([id]) => id === tab);
    const tabBtn = ([id, label]) => `<button class="ghost-btn ${tab === id ? "on" : ""}" data-tab="${id}">${label}</button>`;
    const tabs = `${primaryTabs.map(tabBtn).join("")}
      <button type="button" class="ghost-btn" id="cn-adv-toggle" aria-expanded="${advOpen ? "true" : "false"}">${advOpen ? "高级 ▴" : "高级 ▾"}</button>
      <span class="cn-adv-tabs${advOpen ? "" : " hidden"}">${advancedTabs.map(tabBtn).join("")}</span>`;
    let main = "";
    if (tab === "composio") {
      const st = composio || { configured: false, accounts: [], toolkits: [], allowedHosts: [], hint: "API 未就绪" };
      const accs = st.accounts || [];
      const kits = st.toolkits || [];
      main = `<div class="d-sec">
        <h4>自备 Composio</h4>
        <div class="hint">密钥只存本机保险库 <code>COMPOSIO_API_KEY</code>；Tool Router 走官方 MCP，不经第三方经纪。授权链接只出现在这里，不进聊天。</div>
        <div class="d-card"><div class="c-main"><div class="c-title">${st.configured ? "● 已配置密钥" : "○ 未配置密钥"}</div>
          <div class="c-sub">${st.hint || (st.sessionId ? `会话 ${esc(st.sessionId)}${st.mcpUrl ? " · MCP 已挂" : ""}` : "先到环境配置加密存 COMPOSIO_API_KEY")}</div></div>
          <button class="ghost-btn" id="co-env">环境配置</button>
          <button class="primary-btn" id="co-session" ${st.configured ? "" : "disabled"}>接通 Tool Router</button>
          <button class="ghost-btn" id="co-sync" ${st.configured ? "" : "disabled"}>同步账号</button>
        </div>
        <h4>工具包</h4>
        <div class="connect-grid">${kits.map((k) => {
          const n = accs.filter((a) => a.toolkit === k.id).length;
          return `<div class="connect-card" data-tk="${esc(k.id)}">
            <div class="cc-title">${esc(k.name)}${n ? ` <span class="tag">${n}</span>` : ""}</div>
            <div class="cc-sub">${esc(k.description || "")}</div>
            <div class="cc-act"><button class="ghost-btn" data-op="auth" ${st.configured ? "" : "disabled"}>授权</button></div>
          </div>`;
        }).join("") || emptyLine("还没有工具包", "配置好 Composio 之后，可授权的工具包会列在这里。")}</div>
        <h4>已连接账号</h4>
        ${accs.map((a) => `<div class="d-card" data-acc="${esc(a.id)}"><div class="c-main"><div class="c-title">${esc(a.label || a.toolkit)}</div>
          <div class="c-sub">${esc(a.toolkit)}${a.composioConnectionId ? " · 已钉到 Router" : ""}${a.status ? ` · ${esc(a.status)}` : ""} · ${a.connectedAt ? esc(new Date(a.connectedAt).toLocaleString()) : ""}</div></div>
          <button class="ghost-btn danger-text" data-op="rm">移除</button></div>`).join("") || emptyLine("还没有账号", "点工具包上的「授权」，在浏览器里完成后回来同步。")}
        ${(st.inboundStats && (st.inboundStats.pulled || st.inboundStats.expired || st.inboundStats.overflow)) ? `<div class="hint">入站：已拉 ${st.inboundStats.pulled || 0} · 过期 ${st.inboundStats.expired || 0} · 超量 ${st.inboundStats.overflow || 0}</div>` : ""}
        <h4>允许的 MCP 主机</h4>
        <div class="hint">默认官方 composio.dev；可追加自建后端主机名（不含协议）。</div>
        <div class="mx-inline"><input id="co-hosts" value="${esc((st.allowedHosts || []).join(", "))}" placeholder="例如 mcp.example.com" /><button class="ghost-btn" id="co-hosts-save">保存</button></div>
        ${noticeLine(composioMsg)}
      </div>`;
    } else if (tab === "pair") {
      main = `<div class="d-sec">
        <h4>手机配对网页</h4>
        <div class="hint">局域网打开配对页：看收件箱、线程、同意。进程与密钥仍在电脑上；可随时吊销。链接只在创建时显示一次。</div>
        <div class="d-card"><div class="c-main"><div class="c-title">${pairStatus.active ? `● ${pairStatus.active} 个有效` : "○ 尚无有效配对"}</div>
          <div class="c-sub">${pairStatus.port ? `本机端口 ${pairStatus.port}` : "创建后自动起局域网服务"}</div></div>
          <input id="pr-label" value="手机" aria-label="配对显示名" style="max-width:120px" />
          <button class="primary-btn" id="pr-new">新建配对</button>
        </div>
        ${pairs.map((p) => `<div class="d-card" data-pid="${esc(p.id)}"><div class="c-main"><div class="c-title">${esc(p.label || "手机")}${p.active === false ? " · 已吊销" : ""}</div>
          <div class="c-sub">${p.createdAt ? esc(new Date(p.createdAt).toLocaleString()) : ""}${p.lastSeenAt ? ` · 最近 ${esc(new Date(p.lastSeenAt).toLocaleString())}` : ""}</div></div>
          <button class="ghost-btn danger-text" data-op="revoke" ${p.active === false ? "disabled" : ""}>吊销</button></div>`).join("") || emptyLine("还没有配对", "点「新建配对」，再用手机扫码或打开链接。")}
        ${(() => {
          const raw = String(pairMsg || "").trim();
          const url = /^https?:\/\//.test(raw) ? raw : "";
          if (url) return `<div class="d-card" id="pr-qr-card"><div class="c-main"><div class="c-title">扫码打开</div>
          <div class="c-sub" style="word-break:break-all">${esc(url)}</div>
          <img alt="配对二维码" id="pr-qr-img" width="180" height="180" style="margin-top:8px;border-radius:8px;background:#fff;border:1px solid var(--line)" src="" />
          <div class="hint">本机生成二维码（无外网）。同一 Wi‑Fi 下扫码或粘贴链接。</div>
        </div></div>`;
          if (!raw) return "";
          const tone = raw.startsWith("已") ? "info" : "error";
          return `<div class="inline-error ie-${tone}" role="${tone === "error" ? "alert" : "status"}"><span class="ie-text">${esc(raw)}</span></div>`;
        })()}
      </div>`;
    } else if (tab === "apps") {
      const installedMcp = new Set((catalog.mcp || []).map((m) => (m.name || "").toLowerCase()));
      const primaryCards = cards.filter((c) => c.kind === "computer" || c.kind === "secret");
      const cardBtn = (c) => {
        const on = c.kind === "mcp" && installedMcp.has((c.mcp?.name || "").toLowerCase());
        return `<button class="connect-card" data-cid="${esc(c.id)}">
              <div class="cc-title">${esc(c.name)}${c.badge ? ` <span class="tag">${esc(c.badge)}</span>` : ""}${on ? ' <span class="tag">已装</span>' : ""}</div>
              <div class="cc-sub">${esc(c.blurb)}</div>
              <div class="cc-act">${on ? "管理" : c.kind === "mcp" ? "安装" : "打开"}</div>
            </button>`;
      };
      main = `
        <div class="d-sec">
          <div class="hint">先接本机应用。旁边两步是 Composio 和手机配对。云服务、出站 Webhook、网关和 MCP 在「高级」。</div>
          <div class="connect-grid">${primaryCards.map(cardBtn).join("") || emptyLine("还没有本机应用", "电脑操控和密钥保险库会出现在这里。")}</div>
          <div class="hint">云：${bridge.configured ? "已开通" : "未开通"} · 本机网关：${gw.running ? "已开启" : "未开启"}。公网地址在「高级」的云服务里生成。</div>
        </div>`;
    } else if (tab === "overview") {
      main = `
        <div class="d-sec">
          <div class="d-card"><div class="c-main"><div class="c-title">密钥</div><div class="c-sub">${catalog.secrets} 项 · 加密本机</div></div><button class="ghost-btn" id="v-env">打开环境配置</button></div>
          <div class="d-card"><div class="c-main"><div class="c-title">环境变量</div><div class="c-sub">${catalog.env} 项 · 明文配置</div></div><button class="ghost-btn" id="v-env2">打开环境配置</button></div>
          <div class="d-card"><div class="c-main"><div class="c-title">登录</div><div class="c-sub">${catalog.logins || 0} 项 · 密码不回显</div></div><button class="ghost-btn" data-goto="logins">管理</button></div>
          <div class="d-card"><div class="c-main"><div class="c-title">通讯录</div><div class="c-sub">${catalog.contacts} 人 · 无支付</div></div><button class="ghost-btn" data-goto="contacts">管理</button></div>
          <div class="d-card"><div class="c-main"><div class="c-title">出站 Webhook</div><div class="c-sub">${catalog.webhooks} 个端点</div></div></div>
          <div class="hint">密钥用 {{secret:名字}}。网站登录用「登录」页；入站例行触发在「例行」卡片里开通 Webhook 令牌。不做银行卡/支付。</div>
        </div>`;
    } else if (tab === "logins") {
      main = `<div class="d-sec"><h4>网站登录 <button class="list-add" id="lg-new" title="添加">＋</button></h4>
        <div class="hint">网站、用户名和密码。密码只进保险库，列表不回显。bot 填充登录时会用到。</div>
        ${loginList.map((l) => `<div class="d-card" data-lid="${esc(l.id)}"><div class="c-main"><div class="c-title">${esc(l.website)}</div><div class="c-sub">${esc([l.username, l.hint, "密码已存"].filter(Boolean).join(" · "))}</div></div>
          <button class="ghost-btn" data-op="edit">编辑</button><button class="ghost-btn danger-text" data-op="del">删除</button></div>`).join("") || emptyLine("还没有登录项", "点右上角 ＋ 添加网站和用户名。密码只进保险库，列表不回显。")}
        ${editingLogin ? `<div class="mx-form"><h4>${editingLogin.id ? "编辑" : "添加"}登录</h4>
          <div class="mx-grid"><label>网站</label><input id="lg-web" value="${esc(editingLogin.website ?? "")}" placeholder="https://example.com" />
          <label>用户名</label><input id="lg-user" value="${esc(editingLogin.username ?? "")}" />
          <label>密码</label><input id="lg-pass" type="password" placeholder="${editingLogin.id ? "留空则不改密码" : "必填"}" autocomplete="new-password" />
          <label>提示</label><input id="lg-hint" value="${esc(editingLogin.hint ?? "")}" placeholder="何时用，例如工作账号" />
          <label>备注</label><input id="lg-note" value="${esc(editingLogin.note ?? "")}" placeholder="可选" /></div>
          <div class="form-err"></div>
          <div class="actions"><button class="ghost-btn" id="lg-cancel">取消</button><button class="primary-btn" id="lg-save">保存</button></div></div>` : ""}
      </div>`;
    } else if (tab === "contacts") {
      main = `<div class="d-sec"><h4>通讯录 <button class="list-add" id="ct-new" title="添加">＋</button></h4>
        ${contactList.map((c) => `<div class="d-card" data-cid="${esc(c.id)}"><div class="c-main"><div class="c-title">${esc(c.name)}</div><div class="c-sub">${esc([c.email, c.phone, c.hint, c.note].filter(Boolean).join(" · ") || "无备注")}</div></div>
          <button class="ghost-btn" data-op="edit">编辑</button><button class="ghost-btn danger-text" data-op="del">删除</button></div>`).join("") || emptyLine("还没有联系人", "点右上角 ＋ 记下姓名、邮箱或电话。")}
        ${editingContact ? `<div class="mx-form"><h4>${editingContact.id ? "编辑" : "添加"}联系人</h4>
          <div class="mx-grid"><label>姓名</label><input id="ct-name" value="${esc(editingContact.name ?? "")}" />
          <label>邮箱</label><input id="ct-email" value="${esc(editingContact.email ?? "")}" placeholder="可选" />
          <label>电话</label><input id="ct-phone" value="${esc(editingContact.phone ?? "")}" placeholder="可选" />
          <label>地址</label><input id="ct-addr" value="${esc(editingContact.address ?? "")}" placeholder="可选" />
          <label>提示</label><input id="ct-hint" value="${esc(editingContact.hint ?? "")}" placeholder="何时用" />
          <label>备注</label><input id="ct-note" value="${esc(editingContact.note ?? "")}" placeholder="可选" /></div>
          <div class="form-err"></div>
          <div class="actions"><button class="ghost-btn" id="ct-cancel">取消</button><button class="primary-btn" id="ct-save">保存</button></div></div>` : ""}
      </div>`;
    } else if (tab === "webhooks") {
      const hdrText = (h) => Object.entries(h ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n");
      main = `<div class="d-sec"><h4>出站 HTTP Webhook <button class="list-add" id="wh-new" title="添加">＋</button></h4>
        <div class="hint">把结果 POST 到你的服务。Authorization 等请求头请写 <code>{{secret:名字}}</code>，先在环境配置里用加密框保存真值，不要明文贴 Token。</div>
        ${hooks.map((w) => `<div class="d-card" data-wid="${esc(w.id)}"><div class="c-main"><div class="c-title">${esc(w.name)}</div><div class="c-sub">${esc(w.url)}${w.note ? ` · ${esc(w.note)}` : ""}${w.headers && Object.keys(w.headers).length ? ` · ${Object.keys(w.headers).length} 个头` : ""}</div></div>
          <button class="ghost-btn" data-op="edit">编辑</button><button class="ghost-btn danger-text" data-op="del">删除</button></div>`).join("") || emptyLine("还没有 Webhook", "点右上角 ＋ 添加一个出站地址。请求头里用 {{secret:名字}}，不要贴明文令牌。")}
        ${editingHook ? `<div class="mx-form"><h4>${editingHook.id ? "编辑" : "添加"} Webhook</h4>
          <div class="mx-grid"><label>名称</label><input id="wh-name" value="${esc(editingHook.name ?? "")}" placeholder="例如 飞书机器人" />
          <label>地址</label><input id="wh-url" value="${esc(editingHook.url ?? "")}" placeholder="https://hooks.example/…" />
          <label>请求头</label><textarea id="wh-headers" rows="3" placeholder="每行一个，例如：&#10;Authorization: Bearer {{secret:HOOK_TOKEN}}">${esc(hdrText(editingHook.headers))}</textarea>
          <label>备注</label><input id="wh-note" value="${esc(editingHook.note ?? "")}" placeholder="可选" /></div>
          <div class="form-err"></div>
          <div class="actions"><button class="ghost-btn" id="wh-cancel">取消</button><button class="primary-btn" id="wh-save">保存</button></div></div>` : ""}
      </div>`;
    } else if (tab === "gateway") {
      const on = !!gw.running;
      main = `<div class="d-sec">
        <h4>本机网关 <span class="tag">高级 / 备用</span></h4>
        <div class="hint"><b>公网例行 Webhook 不用改这里。</b>日常：到「云服务」用 Cloudflare 开通 → 例行卡片点入站复制链接。<br/>
          本页只给局域网调试或跨机 <code>/bots/msg</code> 用。</div>
        <div class="d-card"><div class="c-main"><div class="c-title">${on ? "● 已开启" : "○ 未开启"}</div>
          <div class="c-sub">${on ? esc(`${gw.host}:${gw.port}`) : "局域网备用；不配也能用云 Webhook"}${gw.routinesBase ? ` · ${esc(gw.routinesBase)}/:token` : ""}</div></div></div>
        <details class="d-adv" ${on || gw.configured ? "open" : ""}>
          <summary class="d-adv-sum">端口与安全<span class="d-adv-hint">监听 · 远程 · HMAC</span><span class="d-adv-caret">›</span></summary>
          <div class="d-adv-body mx-form" style="padding-top:8px">
            <div class="mx-grid">
              <label></label><label class="chk"><input type="checkbox" id="gw-on" ${on || gw.configured ? "checked" : ""}/> 启用本机入站网关</label>
              <label>端口</label><input id="gw-port" type="number" min="1" max="65535" value="${esc(String(gw.port || 8787))}" />
              <label>监听地址</label><input id="gw-host" value="${esc(gw.host || "127.0.0.1")}" placeholder="127.0.0.1" />
              <label></label><label class="chk"><input type="checkbox" id="gw-remote" ${gw.allowRemote ? "checked" : ""}/> 允许远程访问</label>
              <label></label><label class="chk"><input type="checkbox" id="gw-hmac" ${gw.requireHmac ? "checked" : ""}/> 要求 HMAC 签名</label>
            </div>
            ${gw.warning ? noticeLine(gw.warning, "warn") : ""}
            ${noticeLine(gwMsg)}
            <div class="actions">
              <button class="ghost-btn" id="gw-probe">检测连通</button>
              <button class="primary-btn" id="gw-save">保存并应用</button>
            </div>
          </div>
        </details>
        <h4 style="margin-top:16px">跨机 bot · POST /bots/msg</h4>
        <div class="hint">其它进程用 Bearer 把消息投到本机 bot。与例行入站链接不是一回事。</div>
        <div class="d-card"><div class="c-main"><div class="c-title">${gw.hasMsgToken ? `令牌 ${esc(gw.msgTokenHint || "已生成")}` : "尚无令牌"}</div>
          <div class="c-sub">${gw.botsMsgUrl ? esc(gw.botsMsgUrl) : "启用网关后显示地址"}</div></div>
          <button class="ghost-btn" id="gw-copy-tok" ${gw.running && gw.hasMsgToken ? "" : "disabled"}>复制令牌</button>
          <button class="ghost-btn" id="gw-rot-tok" ${gw.configured ? "" : "disabled"}>换新</button>
        </div>
      </div>`;
    } else if (tab === "share") {
      const fmtWhen = (ts) => {
        if (!ts) return "未知时间";
        try { return new Date(ts).toLocaleString(); } catch { return String(ts); }
      };
      const cf = bridge.cloudflare || {};
      const linkRows = (shareLinks.items || []).map((it) => `
        <div class="d-card" data-sid="${esc(it.id)}">
          <div class="c-main">
            <div class="c-title">${esc(it.name || "未命名 bot")}</div>
            <div class="c-sub">${esc(fmtWhen(it.createdAt))} · 约 ${esc(String(it.expiresInDays || shareLinks.ttlDays || 90))} 天内有效<br/><code style="word-break:break-all">${esc(it.url)}</code></div>
          </div>
          <button class="ghost-btn" data-op="copy">复制</button>
          <button class="ghost-btn danger-text" data-op="del">撤销</button>
        </div>`).join("")
        || emptyLine(bridge.configured ? "还没有短链" : "还没有公网地址", bridge.configured ? "到任意 bot 的分享里生成一条。" : "先在上面开通云服务，再分享。");
      const statusCard = bridge.configured
        ? `<div class="d-card" style="border-color:var(--ok,#3a7)"><div class="c-main" style="flex:1">
            <div class="c-title">● 你的公网地址</div>
            <textarea class="sb-link" id="sb-base-out" readonly rows="2">${esc(bridge.base)}</textarea>
            <div class="c-sub">由你的 Cloudflare Token 生成。呼叫 bot 请用下面的 POST 链接（<code>/w/…</code>），不要只 POST 这个根地址。</div>
          </div>
          <button class="ghost-btn" id="sb-copy-base">复制地址</button>
          <button class="ghost-btn" id="sb-probe">检测连通</button>
        </div>`
        : `<div class="d-card" style="border-color:var(--acc)"><div class="c-main">
            <div class="c-title">○ 还没有公网地址</div>
            <div class="c-sub">粘贴 Cloudflare API Token，点「生成公网链接」。软件在你的账户里创建 Worker，并把 <code>https://harness-share-bridge.你的子域.workers.dev</code> 返回到这里。</div>
          </div></div>`;
      const hookRows = inboundHooks.map((h) => `
        <div class="d-card" data-hookurl="${esc(h.url)}">
          <div class="c-main">
            <div class="c-title">${esc(h.name)}${h.enabled ? "" : " · 已暂停"}</div>
            <div class="c-sub"><code style="word-break:break-all">${esc(h.url || "先生成上面的公网地址")}</code></div>
          </div>
          <button class="ghost-btn" data-op="copy-hook" ${h.url ? "" : "disabled"}>复制</button>
        </div>`).join("")
        || emptyLine("还没有呼叫链接", "到 bot 详情的例行里点「＋ Webhook」，开通后地址会出现在这里。");
      const stepsHtml = (bridgeProvisionSteps || []).map((s) =>
        `<div class="hint">${s.ok ? "✓" : "✕"} ${esc(s.step)}${s.detail ? ` · ${esc(s.detail)}` : ""}</div>`).join("");
      let currentSub = "";
      try {
        const host = new URL(String(bridge.base || "")).hostname.split(".");
        if (host.length >= 4 && host.at(-2) === "workers" && host.at(-1) === "dev") currentSub = host[1] || "";
      } catch { /* 手动绑的地址不一定是 workers.dev */ }
      main = `<div class="d-sec">
        <h4>生成公网地址</h4>
        <div class="hint" style="line-height:1.65;margin-bottom:10px">
          <b>你提供</b> Cloudflare API Token，并指定子域。<b>软件返回</b> <code>https://harness-share-bridge.子域.workers.dev</code>。<br/>
          权限：Workers Scripts（Edit）、Workers KV Storage（Edit）、Account Settings（Read）。不要用 R2/S3 专用令牌。
          ${bridge.fromEnv ? "<br/><b>注意：</b>短链配置被环境变量覆盖。" : ""}
        </div>
        ${statusCard}
        <div class="mx-form" style="margin-top:12px">
          <div class="mx-grid">
            <label>接口令牌</label><input id="cf-token" type="password" value="" placeholder="${cf.hasToken ? `已保存（${esc(cf.tokenHint || "••••")}），留空=用已存` : "粘贴 Cloudflare 接口令牌"}" autocomplete="off" />
            <label>子域</label><input id="cf-subdomain" value="${esc(currentSub)}" placeholder="例如 my-bot，留空沿用账号现有子域" autocomplete="off" spellcheck="false" />
          </div>
          <div class="hint">公网地址是 <code>https://harness-share-bridge.子域.workers.dev</code>。这个子域属于整个 Cloudflare 账号，改名后该账号上所有 workers.dev 地址一起变，旧链接失效。</div>
          <details class="d-adv" style="margin-top:8px">
            <summary class="d-adv-sum">可选 · 账户与天数<span class="d-adv-hint">一般留空</span><span class="d-adv-caret">›</span></summary>
            <div class="d-adv-body mx-form" style="padding-top:8px">
              <div class="mx-grid">
                <label>账户 ID</label><input id="cf-account" value="${esc(cf.accountId || "")}" placeholder="留空则用 Token 能看到的第一个账户" />
                <label>短链天数</label><input id="sb-ttl" type="number" min="1" max="365" value="${esc(String(bridge.ttlDays || shareLinks.ttlDays || 90))}" />
              </div>
            </div>
          </details>
          ${noticeLine(bridgeMsg)}
          ${stepsHtml}
          <div class="actions">
            <button class="ghost-btn" id="sb-probe" ${bridge.configured ? "" : "disabled"}>检测连通</button>
            <button class="primary-btn" id="cf-provision">${bridge.configured ? "重新生成 / 同步" : "生成公网链接"}</button>
          </div>
        </div>
        <details class="d-adv" style="margin-top:12px">
          <summary class="d-adv-sum">高级 · 手动绑定已有桥<span class="d-adv-hint">运维已 deploy 时</span><span class="d-adv-caret">›</span></summary>
          <div class="d-adv-body mx-form" style="padding-top:8px">
            <div class="mx-grid">
              <label>服务地址</label><input id="sb-base-custom" value="${esc(bridge.base || "")}" placeholder="https://harness-share-bridge.xxx.workers.dev" />
              <label>写入密钥</label><input id="sb-key" type="password" value="" placeholder="${bridge.hasKey ? `已保存（${esc(bridge.keyHint || "••••")}），留空=不改` : "粘贴业务密钥"}" autocomplete="off" />
            </div>
            <div class="actions">
              <button class="ghost-btn danger-text" id="sb-clear" ${bridge.configured ? "" : "disabled"}>清除短链配置</button>
              <button class="ghost-btn danger-text" id="cf-clear" ${cf.hasToken ? "" : "disabled"}>清除 CF Token</button>
              <button class="primary-btn" id="sb-save">保存手动配置</button>
            </div>
          </div>
        </details>
        <h4 style="margin-top:16px">呼叫 bot</h4>
        <div class="hint">外部 POST JSON <code>{"message":"要做的事"}</code> 到下面的链接。电脑开着时几秒内进对话。</div>
        ${hookRows}
        <h4 style="margin-top:16px">我分享过的短链 <button class="ghost-btn" id="sb-refresh" ${bridge.configured ? "" : "disabled"}>刷新</button></h4>
        ${shareLinks.error ? noticeLine(`列表拉取失败：${shareLinks.error}。可点「重新生成 / 同步」把最新 Worker 推上去；临时可用本机网关。`) : ""}
        ${shareLinks.truncated ? `<div class="hint">只显示最近一批。</div>` : ""}
        ${linkRows}
        <div class="hint">没开通也能分享：复制 <code>harnessbot://</code> 或 <code>.harnessbot</code> 文件。</div>
      </div>`;
    } else {
      const mcpRows = (catalog.mcp || []).map((m) => `<div class="d-card"><span class="ws-dot ${m.error ? "" : m.tools ? "on" : ""}"></span><div class="c-main"><div class="c-title">${esc(m.name)}</div><div class="c-sub">${m.error ? "连不上" : `${m.tools} 工具`} · ${esc(m.url ?? [m.command, ...(m.args || [])].filter(Boolean).join(" "))}</div>${m.error ? errorLine("连不上", m.error) : ""}</div></div>`).join("") || emptyLine("还没有 MCP", "内置之外的服务，点「管理 MCP」添加。");
      const cliRows = (catalog.cli || []).map((c) => `<div class="d-card"><span class="ws-dot ${c.ready ? "on" : ""}"></span><div class="c-main"><div class="c-title">${esc(c.name)}</div><div class="c-sub">${esc(c.detail || (c.ready ? "可用" : "未就绪"))}</div></div></div>`).join("");
      main = `<div class="d-sec"><h4>MCP <button class="ghost-btn" id="v-mcp">管理 MCP</button></h4>${mcpRows}</div>
        <div class="d-sec"><h4>CLI 适配器状态</h4>${cliRows}</div>
        <div class="hint">添加连接走现有 mcp.add / 环境配置 / 密钥；不接 OAuth 应用市场。</div>`;
    }
    body.innerHTML = `<div class="actions" style="margin-bottom:12px">${tabs}</div>${main}`;
    const qrImg = body.querySelector("#pr-qr-img");
    if (qrImg && pairMsg) {
      const url = String(pairMsg).replace(/^已创建并复制链接：/, "").trim();
      const gen = typeof qrSvgDataUrl === "function" ? qrSvgDataUrl : typeof qrDataUrl === "function" ? qrDataUrl : null;
      if (gen && url.startsWith("http")) {
        Promise.resolve(gen(url, 180)).then((src) => { qrImg.src = src; }).catch((e) => {
          const fail = document.createElement("div");
          fail.innerHTML = noticeLine(`二维码生成失败：${errText(e)}（仍可复制上方链接）`);
          qrImg.replaceWith(fail.firstElementChild);
        });
      }
    }
    body.querySelector("#cn-adv-toggle")?.addEventListener("click", () => {
      const wrap = body.querySelector(".cn-adv-tabs");
      const btn = body.querySelector("#cn-adv-toggle");
      if (!wrap || !btn) return;
      const open = wrap.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.textContent = open ? "高级 ▴" : "高级 ▾";
    });
    body.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = async () => {
      tab = b.dataset.tab;
      editingContact = null;
      editingHook = null;
      if (tab === "share") { await loadShareLinks(); await loadInboundHooks(); }
      render();
    }));
    body.querySelectorAll(".connect-card").forEach((btn) => (btn.onclick = () => {
      const card = cards.find((c) => c.id === btn.dataset.cid);
      if (card) void installCard(card);
    }));
    body.querySelector("#v-env")?.addEventListener("click", () => { closeModal(); envFlow(); });
    body.querySelector("#v-env2")?.addEventListener("click", () => { closeModal(); envFlow(); });
    body.querySelector("#v-mcp")?.addEventListener("click", () => { closeModal(); mcpFlow(); });
    body.querySelector("#co-env")?.addEventListener("click", () => { closeModal(); envFlow(); });
    body.querySelector("#co-session")?.addEventListener("click", async () => {
      try {
        const r = await api.composio.ensureSession();
        composioMsg = r.error
          ? `会话 ${r.sessionId} 已建，MCP：${r.error}`
          : `已接通 Tool Router（工具 ${r.tools ?? "?"}）：${r.mcpUrl || r.sessionId}`;
        await refresh();
      } catch (e) { composioMsg = errText(e); render(); }
    });
    body.querySelector("#co-sync")?.addEventListener("click", async () => {
      try {
        const r = await api.composio.syncAccounts();
        composioMsg = `已同步 ${r.accounts?.length ?? 0} 个账号（远端 ${r.remote ?? 0}）`;
        await refresh();
      } catch (e) { composioMsg = errText(e); render(); }
    });
    body.querySelector("#co-hosts-save")?.addEventListener("click", async () => {
      const raw = body.querySelector("#co-hosts")?.value || "";
      const hosts = raw.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
      try {
        await api.composio.setAllowedHosts(hosts);
        composioMsg = "已保存允许主机";
        await refresh();
      } catch (e) { composioMsg = errText(e); render(); }
    });
    body.querySelectorAll("[data-tk]").forEach((card) => {
      const toolkit = card.dataset.tk;
      card.querySelector('[data-op="auth"]')?.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const link = await api.composio.connectToolkit(toolkit);
          if (link?.url) {
            await navigator.clipboard.writeText(link.url).catch(() => {});
            if (api.composio.openUrl) await api.composio.openUrl(link.url).catch(() => {});
            const tip = link.warning ? `\n（API 提示：${link.warning}）` : "";
            const ok = confirm(`已打开/复制授权链接。${tip}\n\n在浏览器完成授权后点「确定」同步账号；或稍后点「同步账号」。`);
            if (ok) {
              try {
                await api.composio.confirmAccount({ toolkit, label: toolkit });
                composioMsg = `已连接 ${toolkit}，并尝试挂上 Tool Router`;
              } catch (err) {
                await api.composio.syncAccounts().catch(() => {});
                composioMsg = errText(err);
              }
              await refresh();
            } else {
              composioMsg = `授权链接：${link.url}`;
              render();
            }
          }
        } catch (err) { composioMsg = errText(err); render(); }
      });
    });
    body.querySelectorAll("[data-acc]").forEach((card) => {
      card.querySelector('[data-op="rm"]')?.addEventListener("click", async () => {
        if (!confirm("移除此账号？")) return;
        try {
          await api.composio.removeAccount(card.dataset.acc);
          await refresh();
        } catch (e) { composioMsg = errText(e); render(); }
      });
    });
    body.querySelector("#pr-new")?.addEventListener("click", async () => {
      const label = body.querySelector("#pr-label")?.value.trim() || "手机";
      try {
        const r = await api.pair.create(label);
        if (r?.pairUrl) {
          await navigator.clipboard.writeText(r.pairUrl).catch(() => {});
          pairMsg = r.pairUrl;
        } else pairMsg = "已创建";
        await refresh();
      } catch (e) { pairMsg = errText(e); render(); }
    });
    body.querySelectorAll("[data-pid]").forEach((card) => {
      card.querySelector('[data-op="revoke"]')?.addEventListener("click", async () => {
        if (!confirm("吊销此配对？手机端立刻失效。")) return;
        try {
          await api.pair.revoke(card.dataset.pid);
          pairMsg = "已吊销";
          await refresh();
        } catch (e) { pairMsg = errText(e); render(); }
      });
    });
    body.querySelectorAll("[data-goto]").forEach((b) => (b.onclick = () => { tab = b.dataset.goto; render(); }));
    body.querySelector("#lg-new")?.addEventListener("click", () => { editingLogin = { website: "", username: "" }; render(); });
    body.querySelector("#lg-cancel")?.addEventListener("click", () => { editingLogin = null; render(); });
    body.querySelector("#lg-save")?.addEventListener("click", async () => {
      const fail = (text) => {
        const err = body.querySelector(".form-err");
        if (err) {
          err.innerHTML = errorLine(text);
          err.scrollIntoView({ block: "nearest" });
          return;
        }
        inlineAlert(text);
      };
      const website = body.querySelector("#lg-web").value.trim();
      const username = body.querySelector("#lg-user").value.trim();
      const pass = body.querySelector("#lg-pass").value;
      if (!website || !username) return fail("填写网站和用户名");
      if (!editingLogin.id && !pass) return fail("新建登录需要密码");
      try {
        await api.logins.upsert({
          id: editingLogin.id,
          website,
          username,
          password: pass || undefined,
          hint: body.querySelector("#lg-hint").value.trim() || undefined,
          note: body.querySelector("#lg-note").value.trim() || undefined,
        });
        editingLogin = null;
        await refresh();
      } catch (e) { inlineAlert(errText(e)); }
    });
    body.querySelectorAll("[data-lid]").forEach((card) => {
      const id = card.dataset.lid;
      card.querySelector('[data-op="edit"]').onclick = () => { editingLogin = { ...loginList.find((l) => l.id === id) }; render(); };
      card.querySelector('[data-op="del"]').onclick = async () => { if (confirm("删除这个登录项？密码也会从保险库移除。")) { await api.logins.remove(id); await refresh(); } };
    });
    body.querySelector("#ct-new")?.addEventListener("click", () => { editingContact = { name: "" }; render(); });
    body.querySelector("#ct-cancel")?.addEventListener("click", () => { editingContact = null; render(); });
    body.querySelector("#ct-save")?.addEventListener("click", async () => {
      const fail = (text) => {
        const err = body.querySelector(".form-err");
        if (err) {
          err.innerHTML = errorLine(text);
          err.scrollIntoView({ block: "nearest" });
          return;
        }
        inlineAlert(text);
      };
      const name = body.querySelector("#ct-name").value.trim();
      if (!name) return fail("填写姓名");
      try {
        await api.contacts.upsert({
          id: editingContact.id,
          name,
          email: body.querySelector("#ct-email").value.trim() || undefined,
          phone: body.querySelector("#ct-phone")?.value.trim() || undefined,
          address: body.querySelector("#ct-addr")?.value.trim() || undefined,
          hint: body.querySelector("#ct-hint")?.value.trim() || undefined,
          note: body.querySelector("#ct-note").value.trim() || undefined,
        });
        editingContact = null;
        await refresh();
      } catch (e) { inlineAlert(errText(e)); }
    });
    body.querySelectorAll(".d-card[data-cid]").forEach((card) => {
      const id = card.dataset.cid;
      const edit = card.querySelector('[data-op="edit"]');
      const del = card.querySelector('[data-op="del"]');
      if (edit) edit.onclick = () => { editingContact = contactList.find((c) => c.id === id); render(); };
      if (del) del.onclick = async () => { if (confirm("删除这个联系人？")) { await api.contacts.remove(id); await refresh(); } };
    });
    body.querySelector("#wh-new")?.addEventListener("click", () => { editingHook = { name: "", url: "" }; render(); });
    body.querySelector("#wh-cancel")?.addEventListener("click", () => { editingHook = null; render(); });
    body.querySelector("#wh-save")?.addEventListener("click", async () => {
      const fail = (text) => {
        const err = body.querySelector(".form-err");
        if (err) {
          err.innerHTML = errorLine(text);
          err.scrollIntoView({ block: "nearest" });
          return;
        }
        inlineAlert(text);
      };
      const name = body.querySelector("#wh-name").value.trim();
      const url = body.querySelector("#wh-url").value.trim();
      if (!name) return fail("填写名称");
      if (!url) return fail("填写地址");
      if (!/^https?:\/\//i.test(url)) return fail("地址要以 http:// 或 https:// 开头");
      try {
        const rawHdr = body.querySelector("#wh-headers")?.value ?? "";
        const headers = {};
        for (const line of rawHdr.split("\n")) {
          const t = line.trim();
          if (!t) continue;
          const i = t.indexOf(":");
          if (i < 1) continue;
          headers[t.slice(0, i).trim()] = t.slice(i + 1).trim();
        }
        await api.connectors.upsertWebhook({
          id: editingHook.id,
          name,
          url,
          note: body.querySelector("#wh-note").value.trim() || undefined,
          headers: Object.keys(headers).length ? headers : undefined,
        });
        editingHook = null;
        await refresh();
      } catch (e) { inlineAlert(errText(e)); }
    });
    body.querySelectorAll("[data-wid]").forEach((card) => {
      const id = card.dataset.wid;
      card.querySelector('[data-op="edit"]').onclick = () => { editingHook = hooks.find((w) => w.id === id); render(); };
      card.querySelector('[data-op="del"]').onclick = async () => { if (confirm("删除这个 Webhook？")) { await api.connectors.removeWebhook(id); await refresh(); } };
    });
    body.querySelector("#gw-save")?.addEventListener("click", async () => {
      try {
        const enabled = !!body.querySelector("#gw-on")?.checked;
        const r = await api.connect.setGateway({
          enabled,
          port: Number(body.querySelector("#gw-port")?.value || 8787),
          host: body.querySelector("#gw-host")?.value.trim() || "127.0.0.1",
          allowRemote: !!body.querySelector("#gw-remote")?.checked,
          requireHmac: !!body.querySelector("#gw-hmac")?.checked,
        });
        gw = r.info || gw;
        gwMsg = r.ok
          ? (enabled ? (gw.running ? `已开启 · ${gw.host}:${gw.port}` : "已保存，但未成功监听（见警告）") : "已关闭入站网关")
          : `失败：${r.error || "未知错误"}`;
        render();
      } catch (e) { gwMsg = errText(e); render(); }
    });
    body.querySelector("#gw-probe")?.addEventListener("click", async () => {
      try {
        const r = await api.connect.probeGateway();
        gw = r.info || gw;
        gwMsg = r.ok ? `连通正常（HTTP ${r.status}）` : `不通：${r.error || "网关未运行"}`;
        render();
      } catch (e) { gwMsg = errText(e); render(); }
    });
    body.querySelector("#gw-copy-tok")?.addEventListener("click", async () => {
      try {
        const r = await api.connect.gatewayMsgToken();
        gw = r.info || gw;
        if (!r.ok || !r.token) { gwMsg = r.error || "无令牌"; render(); return; }
        await navigator.clipboard.writeText(r.token).catch(() => {});
        gwMsg = "已复制 /bots/msg Bearer 令牌（请当密码保管）";
        render();
      } catch (e) { gwMsg = errText(e); render(); }
    });
    body.querySelector("#gw-rot-tok")?.addEventListener("click", async () => {
      if (!confirm("换新跨机令牌？旧 Bearer 立刻失效。")) return;
      try {
        const r = await api.connect.rotateGatewayMsgToken();
        gw = r.info || gw;
        if (r.token) await navigator.clipboard.writeText(r.token).catch(() => {});
        gwMsg = r.ok ? "已换新并复制 Bearer 令牌" : (r.error || "换新失败");
        render();
      } catch (e) { gwMsg = errText(e); render(); }
    });
    body.querySelector("#sb-edit")?.addEventListener("click", () => {
      shareEdit = !shareEdit;
      render();
    });
    body.querySelector("#cf-provision")?.addEventListener("click", async () => {
      const btn = body.querySelector("#cf-provision");
      const apiToken = body.querySelector("#cf-token")?.value.trim() || undefined;
      const accountId = body.querySelector("#cf-account")?.value.trim() || undefined;
      const subdomain = body.querySelector("#cf-subdomain")?.value.trim() || undefined;
      const ttlDays = Number(body.querySelector("#sb-ttl")?.value || 90);
      if (!apiToken && !bridge.cloudflare?.hasToken) {
        bridgeMsg = "请先粘贴 Cloudflare 接口令牌";
        render();
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = "开通中…"; }
      bridgeMsg = "正在调用 Cloudflare API 开通短链桥…";
      bridgeProvisionSteps = [];
      render();
      // re-disable after re-render
      const btn2 = body.querySelector("#cf-provision");
      if (btn2) { btn2.disabled = true; btn2.textContent = "开通中…"; }
      try {
        if (!api.connect.provisionShareBridge) throw new Error("当前版本不支持一键开通，请更新应用");
        const r = await api.connect.provisionShareBridge({ apiToken, accountId, subdomain, ttlDays });
        bridgeProvisionSteps = r.steps || [];
        if (r.status) bridge = { ...r.status, cloudflare: bridge.cloudflare };
        bridge = await api.connect.shareBridge?.().catch(() => bridge) ?? bridge;
        if (r.ok) {
          const url = r.base || bridge.base || "";
          if (url) await navigator.clipboard.writeText(url).catch(() => {});
          bridgeMsg = r.hint
            ? `已生成 ${url}。${r.hint}`
            : `已生成并复制公网地址：${url}`;
          await loadShareLinks();
          await loadInboundHooks();
        } else {
          bridgeMsg = [r.error || "开通失败", r.hint].filter(Boolean).join("\n");
        }
        render();
      } catch (e) {
        bridgeMsg = errText(e);
        render();
      }
    });
    body.querySelector("#cf-clear")?.addEventListener("click", async () => {
      if (!confirm("清除本机保存的 Cloudflare 接口令牌？")) return;
      try {
        await api.connect.clearCloudflare?.();
        bridge = await api.connect.shareBridge?.().catch(() => bridge) ?? bridge;
        bridgeMsg = "已清除 Cloudflare Token";
        render();
      } catch (e) { bridgeMsg = errText(e); render(); }
    });
    body.querySelector("#sb-save")?.addEventListener("click", async () => {
      try {
        const putKey = body.querySelector("#sb-key")?.value.trim();
        const base = (body.querySelector("#sb-base-custom")?.value.trim() || "").replace(/\/$/, "");
        if (!base) throw new Error("请填写已有桥的服务地址，或改用上方「确认开通」");
        if (!putKey && !bridge.hasKey) throw new Error("请粘贴写入密钥");
        bridge = await api.connect.saveShareBridge({
          base,
          ttlDays: Number(body.querySelector("#sb-ttl")?.value || 90),
          ...(putKey ? { putKey } : {}),
        });
        bridge = await api.connect.shareBridge?.().catch(() => bridge) ?? bridge;
        shareEdit = true;
        bridgeMsg = "已保存手动配置。公网地址见上方。";
        await loadShareLinks();
        await loadInboundHooks();
        render();
      } catch (e) { bridgeMsg = errText(e); render(); }
    });
    body.querySelectorAll("#sb-probe").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        const r = await api.connect.probeShareBridge();
        bridgeMsg = r.ok
          ? `连通正常 · /health OK`
          : `不通：${r.error || `HTTP ${r.status}`}。可点「重新生成 / 同步」。`;
        render();
      } catch (e) { bridgeMsg = errText(e); render(); }
    }));
    body.querySelector("#sb-clear")?.addEventListener("click", async () => {
      if (!confirm("清除本机短链凭证？之后分享将不再生成短链（已发出的短链仍在云端，直到过期或你重新配置后在列表里撤销）。")) return;
      try {
        bridge = await api.connect.clearShareBridge();
        bridge = await api.connect.shareBridge?.().catch(() => bridge) ?? bridge;
        shareEdit = true;
        bridgeMsg = "已清除。要再用，粘贴 Token 重新生成即可。";
        shareLinks = { items: [], truncated: false, ttlDays: 90, error: "" };
        inboundHooks = [];
        render();
      } catch (e) { bridgeMsg = errText(e); render(); }
    });
    body.querySelector("#sb-copy-base")?.addEventListener("click", async () => {
      const url = bridge.base || "";
      if (!url) return;
      await navigator.clipboard.writeText(url).catch(() => {});
      bridgeMsg = "已复制公网地址";
      render();
    });
    body.querySelectorAll("[data-hookurl]").forEach((card) => {
      card.querySelector('[data-op="copy-hook"]')?.addEventListener("click", async () => {
        const url = card.getAttribute("data-hookurl") || "";
        if (!url) return;
        await navigator.clipboard.writeText(url).catch(() => {});
        bridgeMsg = "已复制呼叫链接";
        render();
      });
    });
    body.querySelector("#sb-refresh")?.addEventListener("click", async () => {
      await loadShareLinks();
      await loadInboundHooks();
      bridgeMsg = shareLinks.error ? `刷新失败：${shareLinks.error}` : `已刷新 · ${shareLinks.items.length} 条`;
      render();
    });
    body.querySelectorAll("[data-sid]").forEach((card) => {
      const id = card.dataset.sid;
      const item = (shareLinks.items || []).find((x) => x.id === id);
      card.querySelector('[data-op="copy"]')?.addEventListener("click", async () => {
        if (!item?.url) return;
        await navigator.clipboard.writeText(item.url).catch(() => {});
        bridgeMsg = "已复制短链";
        render();
      });
      card.querySelector('[data-op="del"]')?.addEventListener("click", async () => {
        if (!confirm(`撤销短链「${item?.name || id}」？对方将立刻无法打开。`)) return;
        try {
          await api.connect.deleteShareLink(id);
          bridgeMsg = `已撤销 ${id}`;
          await loadShareLinks();
          render();
        } catch (e) {
          bridgeMsg = errText(e);
          render();
        }
      });
    });
  };
  if (tab === "share") {
    await loadShareLinks();
    await loadInboundHooks();
  }
  render();
}
$("#pet-smart-btn").onclick = petSmartFlow;
$("#about-btn").onclick = aboutFlow;
api.onOpenAbout?.(() => aboutFlow());
$("#realm-btn").onclick = () => {
  if (typeof setPaneHidden === "function") setPaneHidden($("#more-menu"), true);
  else $("#more-menu").classList.add("hidden");
  realmListFlow();
};

/** 本地文件夹知识库（RAG）：增量索引 + 精确行号检索 */
async function kbFlow() {
  if (!api.kb) return;
  const ico = typeof svgIcon === "function" ? svgIcon("archive") : "库";
  const modal = sheet({
    icon: ico,
    title: "本地知识库（RAG）",
    sub: "把本地笔记、Markdown、代码或文档文件夹加入索引；对话时自动检索并精确引用到行号",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  let statusMsg = "";
  let hits = [];
  let lastQuery = "";

  const render = async () => {
    const folders = await api.kb.list().catch(() => []);
    body.innerHTML = `
      <div class="d-sec">
        <h4>已索引目录
          <span class="mx-ops">
            ${folders.length ? `<button class="ghost-btn" id="kb-reindex-all" type="button">全部重建索引</button>` : ""}
            <button class="primary-btn" id="kb-add" type="button">添加文件夹</button>
          </span>
        </h4>
        ${statusMsg ? noticeLine(statusMsg) : ""}
        ${folders.length ? folders.map((f) => `
          <div class="d-card" data-kb-id="${esc(f.id)}">
            <div class="c-main">
              <div class="c-title">${esc(f.name)}</div>
              <div class="c-sub">${esc(f.path)} · ${f.fileCount} 个文件 · ${f.chunkCount} 个分段</div>
            </div>
            <span class="mx-ops">
              <button class="ghost-btn" data-kb-op="reindex" type="button">更新索引</button>
              <button class="ghost-btn danger-text" data-kb-op="del" type="button">移除</button>
            </span>
          </div>`).join("") : emptyLine("还没有添加本地知识库", "点击右上角「添加文件夹」，支持 Markdown、TXT、代码、JSON、CSV 等文本文件。")}
      </div>
      <div class="d-sec">
        <h4>实时检索测试</h4>
        <div class="mx-row" style="display:flex;gap:8px;align-items:center">
          <input id="kb-q" placeholder="输入关键词或问题，检验知识库命中效果…" value="${esc(lastQuery)}" style="flex:1" />
          <button class="primary-btn" id="kb-search" type="button">检索</button>
        </div>
        <div id="kb-hits" style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
          ${hits.length ? hits.map((h) => `
            <div class="d-card" data-kb-open="${esc(h.path)}">
              <div class="c-main">
                <div class="c-title">${esc(h.relPath)} <span class="tag on">L${h.startLine}–L${h.endLine}</span> <span class="hint">相关度 ${h.score}</span></div>
                <div class="c-sub" style="white-space:pre-wrap;max-height:84px;overflow:hidden">${esc(h.snippet.slice(0, 260))}</div>
              </div>
              <button class="ghost-btn" data-kb-open-btn="${esc(h.path)}" type="button">打开</button>
            </div>`).join("") : (lastQuery ? `<div class="hint">未命中相关片段，换个关键词试试。</div>` : "")}
        </div>
      </div>`;

    body.querySelector("#kb-add")?.addEventListener("click", async () => {
      const dir = await api.kb.pickFolder();
      if (!dir) return;
      statusMsg = "正在扫描并建立增量索引…";
      render();
      try {
        const f = await api.kb.addFolder(dir);
        statusMsg = `已索引「${f.name}」：共 ${f.fileCount} 个文件，${f.chunkCount} 个分段`;
        if (typeof studioToast === "function") studioToast(statusMsg, "ok");
      } catch (e) {
        statusMsg = errText(e);
      }
      render();
    });

    body.querySelector("#kb-reindex-all")?.addEventListener("click", async () => {
      statusMsg = "正在增量更新全部目录索引…";
      render();
      try {
        const list = await api.kb.reindex();
        statusMsg = `已完成 ${list.length} 个目录的增量索引更新`;
      } catch (e) {
        statusMsg = errText(e);
      }
      render();
    });

    body.querySelectorAll("[data-kb-id]").forEach((card) => {
      const id = card.dataset.kbId;
      card.querySelector('[data-kb-op="reindex"]')?.addEventListener("click", async () => {
        statusMsg = "正在更新索引…";
        render();
        try {
          const f = await api.kb.reindex(id);
          statusMsg = `已更新「${f.name}」：${f.fileCount} 个文件 / ${f.chunkCount} 个分段`;
        } catch (e) { statusMsg = errText(e); }
        render();
      });
      card.querySelector('[data-kb-op="del"]')?.addEventListener("click", async () => {
        await api.kb.removeFolder(id);
        statusMsg = "已从知识库移除（不会删除磁盘原文件）";
        render();
      });
    });

    const doSearch = async () => {
      const q = body.querySelector("#kb-q")?.value?.trim() || "";
      lastQuery = q;
      if (!q) { hits = []; return render(); }
      hits = await api.kb.search(q, { limit: 6 }).catch(() => []);
      render();
    };
    body.querySelector("#kb-search")?.addEventListener("click", doSearch);
    body.querySelector("#kb-q")?.addEventListener("keydown", (e) => { if (e.key === "Enter") doSearch(); });
    body.querySelectorAll("[data-kb-open-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.dataset.kbOpenBtn;
        closeModal();
        if (p && typeof openInWorkbench === "function") openInWorkbench(p);
      });
    });
  };
  render();
}
$("#kb-btn")?.addEventListener("click", () => {
  if (typeof setPaneHidden === "function") setPaneHidden($("#more-menu"), true);
  else $("#more-menu")?.classList.add("hidden");
  kbFlow();
});

/** 外部消息渠道双向桥接（Telegram 长轮询直连 / 飞书 / 企业微信 / Slack） */
async function channelsFlow() {
  if (!api.channels) return;
  const ico = typeof svgIcon === "function" ? svgIcon("radio") : "桥";
  const modal = sheet({
    icon: ico,
    title: "远程消息桥接（手机遥控）",
    sub: "Telegram 支持本机长轮询直连（无需公网域名），手机发消息即可遥控 Mac 上的 Bot；飞书 / 企业微信 / Slack 支持 Webhook 推送",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  let editing = null;
  let notice = "";

  const kindLabel = { telegram: "Telegram（双向长轮询）", feishu: "飞书机器人（出站推送）", wecom: "企业微信（出站推送）", slack: "Slack（出站推送）" };

  const render = async () => {
    const list = await api.channels.list().catch(() => []);
    const selBot = currentBot?.id ?? bots[0]?.id ?? "";
    body.innerHTML = `
      <div class="d-sec">
        <h4>已配置渠道
          <span class="mx-ops">
            <button type="button" class="primary-btn" id="ch-new">添加渠道</button>
          </span>
        </h4>
        ${notice ? noticeLine(notice) : ""}
        ${list.length ? list.map((c) => `
          <div class="d-card" data-ch-id="${esc(c.id)}">
            <span class="ws-dot ${c.running || (c.enabled && c.kind !== "telegram") ? "on" : ""}"></span>
            <div class="c-main">
              <div class="c-title">${esc(c.name)} <span class="tag">${esc(kindLabel[c.kind] || c.kind)}</span> <span class="tag">${esc(botById(c.botId)?.name ?? "默认 Bot")}</span></div>
              <div class="c-sub">${c.running ? "长轮询监听中（手机发消息即时触发）" : c.enabled ? "已启用" : "已暂停"}${c.lastError ? ` · ⚠️ ${esc(c.lastError)}` : ""}${c.lastMessageAt ? ` · 最近收到 ${esc(fmtTime(c.lastMessageAt))}` : ""}</div>
            </div>
            <span class="mx-ops">
              <button type="button" class="ghost-btn" data-ch-op="test">发测试消息</button>
              <button type="button" class="ghost-btn" data-ch-op="edit">编辑</button>
              <button type="button" class="ghost-btn danger-text" data-ch-op="del">删除</button>
              <label class="switch" title="${c.enabled ? "暂停" : "启用"}"><input type="checkbox" data-ch-op="toggle" ${c.enabled ? "checked" : ""}/><span></span></label>
            </span>
          </div>`).join("") : emptyLine("还没有外部消息渠道", "点右上角「添加渠道」，填入 Telegram Bot Token 即可在手机随时遥控本机 Bot。")}
      </div>
      ${editing ? `
      <div class="d-sec mx-form" id="ch-form">
        <h4>${editing.id ? `编辑「${esc(editing.name)}」` : "新建远程渠道"}</h4>
        <div class="mx-grid">
          <label>平台</label>
          <select id="ch-kind" class="skin-select" ${editing.id ? "disabled" : ""}>
            <option value="telegram" ${editing.kind === "telegram" ? "selected" : ""}>Telegram（长轮询直连，免公网）</option>
            <option value="feishu" ${editing.kind === "feishu" ? "selected" : ""}>飞书 / Lark 群机器人</option>
            <option value="wecom" ${editing.kind === "wecom" ? "selected" : ""}>企业微信群机器人</option>
            <option value="slack" ${editing.kind === "slack" ? "selected" : ""}>Slack Incoming Webhook</option>
          </select>
          <label>名称</label><input id="ch-name" value="${esc(editing.name || "")}" placeholder="例如：我的手机遥控" />
          <label>绑定 Bot</label><select id="ch-bot" class="skin-select">${botOptions(editing.botId || selBot)}</select>
          ${editing.kind === "telegram" ? `
            <label>Bot Token</label><input id="ch-token" type="password" placeholder="${editing.hasToken ? "已保存，留空不修改" : "123456:ABC-DEF..."}" />
            <label>允许的 Chat ID</label><input id="ch-chats" value="${esc((editing.allowedChatIds || []).join(", "))}" placeholder="可选，多个逗号隔开；留空则允许所有私聊（强烈建议填自己的 chat_id）" />
          ` : `
            <label>Webhook URL</label><input id="ch-url" value="${esc(editing.webhookUrl || "")}" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..." />
            ${editing.kind === "feishu" ? `<label>签名密钥</label><input id="ch-secret" type="password" placeholder="${editing.hasSignSecret ? "已保存，留空不修改" : "可选：飞书机器人安全设置里的签名校验密钥"}" />` : ""}
          `}
        </div>
        <div class="actions">
          <button type="button" class="ghost-btn" id="ch-cancel">取消</button>
          <button type="button" class="primary-btn" id="ch-save">保存并生效</button>
        </div>
      </div>` : ""}`;

    body.querySelector("#ch-new")?.addEventListener("click", () => {
      editing = { kind: "telegram", name: "我的 Telegram 遥控", botId: selBot, enabled: true };
      render();
    });
    body.querySelectorAll("[data-ch-id]").forEach((card) => {
      const id = card.dataset.chId;
      const item = list.find((x) => x.id === id);
      card.querySelector('[data-ch-op="edit"]')?.addEventListener("click", () => { editing = { ...item }; render(); });
      card.querySelector('[data-ch-op="del"]')?.addEventListener("click", async () => {
        if (!confirm(`删除渠道「${item?.name}」？`)) return;
        await api.channels.remove(id);
        notice = `已删除「${item?.name}」`;
        render();
      });
      card.querySelector('[data-ch-op="toggle"]')?.addEventListener("change", async (e) => {
        await api.channels.setEnabled(id, e.target.checked);
        notice = e.target.checked ? `已启用「${item?.name}」` : `已暂停「${item?.name}」`;
        render();
      });
      card.querySelector('[data-ch-op="test"]')?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = "发送中…";
        const r = await api.channels.test(id).catch((err) => ({ ok: false, error: errText(err) }));
        btn.disabled = false;
        btn.textContent = "发测试消息";
        notice = r?.ok ? `已向「${item?.name}」发送测试消息` : `发送失败：${r?.error || "未知错误"}`;
        render();
      });
    });

    if (!editing) return;
    body.querySelector("#ch-kind")?.addEventListener("change", (e) => {
      editing.kind = e.target.value;
      editing.name = body.querySelector("#ch-name")?.value || "";
      render();
    });
    body.querySelector("#ch-cancel")?.addEventListener("click", () => { editing = null; render(); });
    body.querySelector("#ch-save")?.addEventListener("click", async () => {
      const kind = body.querySelector("#ch-kind").value;
      const name = body.querySelector("#ch-name").value.trim() || kindLabel[kind] || kind;
      const botId = body.querySelector("#ch-bot").value;
      const payload = { id: editing.id, kind, name, botId, enabled: editing.enabled ?? true };
      if (kind === "telegram") {
        const tok = body.querySelector("#ch-token")?.value?.trim();
        payload.botToken = tok || (editing.hasToken ? "__keep__" : "");
        payload.allowedChatIds = (body.querySelector("#ch-chats")?.value || "").split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
      } else {
        payload.webhookUrl = body.querySelector("#ch-url")?.value?.trim() || "";
        const sec = body.querySelector("#ch-secret")?.value?.trim();
        if (sec || editing.hasSignSecret) payload.signSecret = sec || "__keep__";
      }
      try {
        await api.channels.upsert(payload);
        editing = null;
        notice = `已保存渠道「${name}」`;
        if (typeof studioToast === "function") studioToast(notice, "ok");
        render();
      } catch (err) {
        notice = errText(err);
        render();
      }
    });
  };
  render();
}
$("#channels-btn")?.addEventListener("click", () => {
  if (typeof setPaneHidden === "function") setPaneHidden($("#more-menu"), true);
  else $("#more-menu")?.classList.add("hidden");
  channelsFlow();
});
$("#send-btn").onclick = send;
