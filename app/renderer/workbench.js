// 工作台、分享、项目与自定义指令、追问建议、软件内引用、分享 bot
/* ======== 工作台：侧边实时预览 / 编辑 bot 写的文档、HTML、SVG、CSV、Mermaid 与代码 ======== */
const wb = { files: [], active: null, seq: 0 };
const WB_PREVIEW = /\.(md|markdown|html?|svg|csv|mmd|mermaid)$/i;
const wbFile = (path) => wb.files.find((f) => f.path === path);

function sanitizeSvg(raw) {
  return String(raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function parseCsvRows(raw) {
  const rows = [];
  let row = [], cell = "", inQ = false;
  const src = String(raw || "").replace(/\r\n/g, "\n");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cell += ch;
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ",") {
      row.push(cell); cell = "";
    } else if (ch === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** 无 CDN 轻量 Mermaid 流程图 SVG 渲染（支持 graph/flowchart TD/LR 与常见节点连线语法） */
function renderMermaidSvg(raw) {
  const lines = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  const header = lines[0] || "";
  const horizontal = /\b(?:LR|RL)\b/i.test(header);
  const nodes = new Map();
  const edges = [];
  const parseNode = (tok) => {
    const m = tok.trim().match(/^([A-Za-z0-9_-]+)\s*(?:[\[\(\{]+([^\]\)\}]+)[\]\)\}]+)?$/);
    if (!m) return null;
    const id = m[1];
    const label = (m[2] || id).replace(/^["']|["']$/g, "").trim();
    if (!nodes.has(id)) nodes.set(id, { id, label });
    else if (m[2]) nodes.get(id).label = label;
    return id;
  };
  for (const ln of lines.slice(1)) {
    const em = ln.match(/^(.+?)\s*(?:-->|==>|-.->|---)\s*(?:\|([^|]+)\|\s*)?(.+?);?$/);
    if (em) {
      const a = parseNode(em[1]);
      const b = parseNode(em[3]);
      if (a && b) edges.push({ from: a, to: b, label: (em[2] || "").trim() });
    } else {
      parseNode(ln.replace(/;$/, ""));
    }
  }
  const list = [...nodes.values()];
  if (!list.length) return `<pre class="code-block"><code>${esc(raw)}</code></pre>`;
  // 按拓扑层级排布节点
  const depth = new Map(list.map((n) => [n.id, 0]));
  for (let pass = 0; pass < list.length; pass++) {
    for (const e of edges) {
      const d = (depth.get(e.from) || 0) + 1;
      if (d > (depth.get(e.to) || 0)) depth.set(e.to, d);
    }
  }
  const layers = new Map();
  for (const n of list) {
    const d = depth.get(n.id) || 0;
    if (!layers.has(d)) layers.set(d, []);
    layers.get(d).push(n);
  }
  const nodeW = 156, nodeH = 42, gapX = 52, gapY = 58, pad = 28;
  const pos = new Map();
  let maxW = 360, maxH = 180;
  for (const [d, arr] of layers) {
    arr.forEach((n, idx) => {
      const x = horizontal ? pad + d * (nodeW + gapX) : pad + idx * (nodeW + gapX);
      const y = horizontal ? pad + idx * (nodeH + gapY) : pad + d * (nodeH + gapY);
      pos.set(n.id, { x, y });
      maxW = Math.max(maxW, x + nodeW + pad);
      maxH = Math.max(maxH, y + nodeH + pad);
    });
  }
  const edgeSvg = edges.map((e) => {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (!a || !b) return "";
    const x1 = horizontal ? a.x + nodeW : a.x + nodeW / 2;
    const y1 = horizontal ? a.y + nodeH / 2 : a.y + nodeH;
    const x2 = horizontal ? b.x : b.x + nodeW / 2;
    const y2 = horizontal ? b.y + nodeH / 2 : b.y;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--border-strong)" stroke-width="1.6" marker-end="url(#mm-arr)"/>`
      + (e.label ? `<text x="${mx}" y="${my - 4}" text-anchor="middle" font-size="11" fill="var(--dim)">${esc(e.label)}</text>` : "");
  }).join("");
  const nodeSvg = list.map((n) => {
    const p = pos.get(n.id);
    const short = n.label.length > 16 ? `${n.label.slice(0, 15)}…` : n.label;
    return `<g transform="translate(${p.x},${p.y})">
      <rect width="${nodeW}" height="${nodeH}" rx="10" fill="var(--surface)" stroke="var(--acc)" stroke-width="1.4"/>
      <text x="${nodeW / 2}" y="${nodeH / 2 + 4}" text-anchor="middle" font-size="12.5" font-weight="500" fill="var(--text)">${esc(short)}</text>
    </g>`;
  }).join("");
  return `<div class="wb-svg-stage"><svg class="wb-mermaid-svg" viewBox="0 0 ${maxW} ${maxH}" width="${maxW}" height="${maxH}" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="mm-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--acc)"/></marker></defs>
    ${edgeSvg}${nodeSvg}
  </svg></div>`;
}

/** 直接在工作台打开聊天代码块作为实时 Artifact（无需先落盘） */
function openArtifactInWorkbench({ title, lang, code }) {
  const extMap = { html: "html", htm: "html", svg: "svg", md: "md", markdown: "md", csv: "csv", mermaid: "mermaid" };
  const ext = extMap[String(lang || "").toLowerCase()] || "txt";
  const id = `artifact://live-${++wb.seq}.${ext}`;
  const name = title || `实时预览 #${wb.seq}.${ext}`;
  const f = { path: id, name, text: String(code || ""), saved: String(code || ""), truncated: false, mode: "preview", stale: false, virtual: true };
  wb.files.push(f);
  wb.active = id;
  showWorkbench(true);
}

document.addEventListener("click", (e) => {
  const a = e.target.closest?.("[data-artifact]");
  if (a) openInWorkbench(a.dataset.artifact);
});

async function openInWorkbench(path, name) {
  let f = wbFile(path);
  if (!f) {
    const r = await api.system.preview(path);
    if (!r?.ok) return api.system.openPath(path);
    f = { path, name: name || path.split("/").pop(), text: r.text, saved: r.text, truncated: r.truncated, mode: WB_PREVIEW.test(path) ? "preview" : "code", stale: false };
    wb.files.push(f);
    api.files.watch(path, true);
  }
  wb.active = path;
  showWorkbench(true);
}

function showWorkbench(on) {
  const pane = $("#workbench");
  setPaneHidden(pane, !on);
  document.body.classList.toggle("wb-open", on);
  $("#wb-toggle").classList.toggle("on", on);
  if (on) {
    if (typeof showBotBrowser === "function" && typeof botBrowserOpen !== "undefined" && botBrowserOpen) {
      showBotBrowser(false);
    }
    setPaneHidden($("#details"), true);
    renderWorkbench();
  } else if (detailsPinned && window.innerWidth >= 1100) toggleDetails(true);
}

function closeWbFile(path) {
  const f = wbFile(path);
  if (f && f.text !== f.saved && !confirm(`「${f.name}」还没保存，确定关闭？`)) return;
  wb.files = wb.files.filter((x) => x.path !== path);
  api.files.watch(path, false);
  if (wb.active === path) wb.active = wb.files.at(-1)?.path ?? null;
  renderWorkbench();
}

async function saveWbFile(f) {
  try {
    await api.files.save(f.path, f.text);
    f.saved = f.text;
    f.stale = false;
    renderWorkbench();
  } catch (e) {
    inlineAlert(errText(e));
  }
}

async function renderWorkbench() {
  const pane = $("#workbench");
  if (pane.classList.contains("hidden")) return;
  const f = wbFile(wb.active);
  const closeIco = typeof svgIcon === "function" ? svgIcon("close") : "✕";
  const tabs = wb.files.map((x) => `<div class="wb-tab ${x.path === wb.active ? "on" : ""}" data-path="${esc(x.path)}" title="${esc(x.path)}"><span>${fileIcon(x.name)} ${esc(x.name)}${x.text !== x.saved ? " ●" : ""}</span><button data-close="${esc(x.path)}" aria-label="关闭标签">${closeIco}</button></div>`).join("");
  if (!f) {
    const ws = currentBot ? await api.system.workspace(currentBot.id).catch(() => null) : null;
    const recent = (ws?.files ?? []).filter((x) => !x.dir && TEXT_EXT.test(x.rel)).slice(0, 14);
    pane.innerHTML = `<div class="wb-head"><div class="wb-tabs">${tabs}</div><button class="icon-btn" data-wb="close" title="关闭工作台" aria-label="关闭工作台">${closeIco}</button></div>
      <div class="wb-empty hs-empty"><div class="wb-empty-ico">${typeof svgIcon === "function" ? svgIcon("code") : "▤"}</div><div class="hs-empty-title">工作台</div><div class="hs-empty-sub">bot 写的文档、网页、代码会在这里打开，可以边看边改，改完保存或让 bot 接着改。</div>
      ${recent.length ? `<div class="wb-recent"><h4>${esc(currentBot.name)} 最近写的文件</h4>${recent.map((x) => `<button data-open="${esc(x.path)}">${fileIcon(x.rel)} <span>${esc(x.rel)}</span><em>${esc(fmtTime(x.mtime))}</em></button>`).join("")}</div>` : `<p class="hint">让 bot 写一份文档或网页（比如「写一个落地页 HTML」），点对话里的文件卡片就会在这里打开。</p>`}</div>`;
    pane.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => openInWorkbench(b.dataset.open)));
    bindWbHead(pane);
    return;
  }
  const isHtml = /\.html?$/i.test(f.path), isMd = /\.(md|markdown)$/i.test(f.path);
  const isSvg = /\.svg$/i.test(f.path), isCsv = /\.csv$/i.test(f.path), isMermaid = /\.(mmd|mermaid)$/i.test(f.path);
  const canPreview = isHtml || isMd || isSvg || isCsv || isMermaid;
  const dirty = !f.virtual && f.text !== f.saved;
  pane.innerHTML = `
    <div class="wb-head"><div class="wb-tabs">${tabs}</div><button class="icon-btn" data-wb="close" title="关闭工作台" aria-label="关闭工作台">${closeIco}</button></div>
    <div class="wb-bar">
      <div class="mx-seg">${canPreview ? `<button data-mode="preview" class="${f.mode === "preview" ? "on" : ""}">预览</button>` : `<button data-mode="code" class="${f.mode === "code" ? "on" : ""}">查看</button>`}<button data-mode="edit" class="${f.mode === "edit" ? "on" : ""}">${f.virtual ? "源码" : "编辑"}</button></div>
      <span class="wb-status">${f.virtual ? "实时 Artifact 预览" : f.truncated ? "文件较大，只载入了前 256KB，不能保存" : dirty ? "未保存" : ""}</span>
      <span class="wb-ops">
        <button class="ghost-btn" data-wb="ask" title="把内容交给 bot 修改；编辑模式下选中一段只改那一段">让 bot 改</button>
        ${f.virtual ? `<button class="ghost-btn" data-wb="copy">复制源码</button>` : ""}
        ${!f.virtual && isHtml ? `<button class="ghost-btn" data-wb="browser">浏览器打开</button>` : ""}
        ${!f.virtual ? `<button class="ghost-btn" data-wb="reveal">访达</button>` : ""}
        ${!f.virtual ? `<button class="primary-btn" data-wb="save" ${dirty && !f.truncated ? "" : "disabled"}>保存</button>` : ""}
      </span>
    </div>
    ${f.stale ? `<div class="wb-stale">bot 刚改了这个文件，你这边有未保存的修改。<button class="ghost-btn" data-wb="reload">载入新版本（丢弃我的修改）</button></div>` : ""}
    <div class="wb-body"></div>`;
  const body = pane.querySelector(".wb-body");
  if (f.mode === "edit") {
    body.innerHTML = `<textarea class="wb-edit" spellcheck="false"></textarea>`;
    const ta = body.querySelector("textarea");
    ta.value = f.text;
    ta.oninput = () => {
      const was = f.text !== f.saved;
      f.text = ta.value;
      if (!f.virtual && was !== (f.text !== f.saved)) {
        pane.querySelector(".wb-status").textContent = f.text !== f.saved ? "未保存" : "";
        const saveBtn = pane.querySelector("[data-wb=save]");
        if (saveBtn) saveBtn.disabled = f.text === f.saved || f.truncated;
        const tabSpan = pane.querySelector(`.wb-tab[data-path="${CSS.escape(f.path)}"] span`);
        if (tabSpan) tabSpan.innerHTML = `${fileIcon(f.name)} ${esc(f.name)}${f.text !== f.saved ? " ●" : ""}`;
      }
    };
    ta.onkeydown = (e) => {
      if (e.key === "Tab") { e.preventDefault(); ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end"); ta.oninput(); }
      if (!f.virtual && (e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); if (f.text !== f.saved && !f.truncated) saveWbFile(f); }
    };
  } else if (f.mode === "preview" && isHtml) {
    const iframe = document.createElement("iframe");
    iframe.className = "wb-frame";
    iframe.setAttribute("sandbox", "allow-scripts allow-popups allow-forms");
    if (f.virtual || dirty) iframe.srcdoc = f.text;
    else iframe.src = `${fileUrl(f.path)}?t=${Date.now()}`;
    body.replaceChildren(iframe);
  } else if (f.mode === "preview" && isSvg) {
    body.innerHTML = `<div class="wb-svg-stage">${sanitizeSvg(f.text)}</div>`;
  } else if (f.mode === "preview" && isCsv) {
    const rows = parseCsvRows(f.text);
    const head = rows[0] || [];
    const dataRows = rows.slice(1, 300);
    body.innerHTML = `<div class="wb-csv-wrap"><div class="wb-csv-meta">共 ${Math.max(0, rows.length - 1)} 行 · ${head.length} 列</div><table class="md-table wb-csv-table"><thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${dataRows.map((r) => `<tr>${head.map((_, idx) => `<td>${esc(r[idx] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  } else if (f.mode === "preview" && isMermaid) {
    body.innerHTML = renderMermaidSvg(f.text);
  } else if (f.mode === "preview" && isMd) {
    body.innerHTML = `<div class="wb-md pv-md">${renderMarkdown(esc(f.text))}</div>`;
    decorateCode(body);
  } else {
    body.innerHTML = `<pre class="code-block wb-code"><code>${esc(f.text)}</code></pre>`;
    decorateCode(body);
  }
  pane.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { f.mode = b.dataset.mode; renderWorkbench(); }));
  const saveEl = pane.querySelector("[data-wb=save]");
  if (saveEl) saveEl.onclick = () => saveWbFile(f);
  const revEl = pane.querySelector("[data-wb=reveal]");
  if (revEl) revEl.onclick = () => api.system.reveal(f.path);
  const cpEl = pane.querySelector("[data-wb=copy]");
  if (cpEl) cpEl.onclick = () => { api.system.copy(f.text); if (typeof studioToast === "function") studioToast("已复制源码", "ok"); };
  const br = pane.querySelector("[data-wb=browser]");
  if (br) br.onclick = () => api.system.openPath(f.path);
  const rl = pane.querySelector("[data-wb=reload]");
  if (rl) rl.onclick = async () => { const r = await api.system.preview(f.path); if (r?.ok) Object.assign(f, { text: r.text, saved: r.text, stale: false }); renderWorkbench(); };
  pane.querySelector("[data-wb=ask]").onclick = () => {
    const ta = pane.querySelector(".wb-edit");
    const sel = ta && ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : "";
    setComposerInput(
      sel
        ? `修改工作台里的「${f.name}」${f.virtual ? "" : `（${f.path}）`}中的这一段：\n"""\n${sel.slice(0, 1500)}\n"""\n改成：`
        : f.virtual
          ? `基于刚才的「${f.name}」，请按以下要求继续修改：\n`
          : `修改工作台里的「${f.name}」（${f.path}），直接改文件：`,
      { focus: true, caret: "end" },
    );
  };
  bindWbHead(pane);
}

function bindWbHead(pane) {
  pane.querySelector("[data-wb=close]").onclick = () => showWorkbench(false);
  pane.querySelectorAll(".wb-tab").forEach((t) => (t.onclick = (e) => {
    if (e.target.closest("[data-close]")) return closeWbFile(t.dataset.path);
    wb.active = t.dataset.path;
    renderWorkbench();
  }));
}

api.onFileChanged(async (path) => {
  const f = wbFile(path);
  if (!f) return;
  const r = await api.system.preview(path);
  if (!r?.ok || r.text === f.saved) return;
  if (f.text === f.saved) Object.assign(f, { text: r.text, saved: r.text, stale: false });
  else f.stale = true;
  if (wb.active === path) renderWorkbench();
});
$("#wb-toggle").onclick = () => showWorkbench($("#workbench").classList.contains("hidden"));

/* ======== 分享：长图 / 网页 ======== */
async function shareFlow(m) {
  const sid = m?.sessionId ?? currentSession;
  if (!sid || !(await api.sessions.get(sid).catch(() => null))) return inlineAlert("当前没有可以分享的对话");
  const msgs = (await api.messages.list(sid)).filter((x) => x.kind !== "event");
  let pairIds = [];
  const at = m ? msgs.findIndex((x) => x.id === m.id) : msgs.length - 1;
  if (at >= 0) {
    const userIdx = msgs[at].role === "user" ? at : msgs.slice(0, at + 1).findLastIndex((x) => x.role === "user");
    const end = msgs.findIndex((x, i) => i > Math.max(userIdx, at) && x.role === "user");
    pairIds = msgs.slice(Math.max(0, userIdx), end < 0 ? msgs.length : end).map((x) => x.id);
  }
  let scope = m ? "pair" : "all";
  const modal = sheet({ icon: "⇪", title: "分享对话", sub: "图片和来源会一起带上；授权记录等不会出现在分享里" });
  const body = modal.querySelector(".mx-body");
  const render = (result) => {
    body.innerHTML = `
      <div class="mx-seg sh-scope"><button data-s="pair" class="${scope === "pair" ? "on" : ""}">${m ? "这一段问答" : "最近一段问答"}（${pairIds.length} 条）</button><button data-s="all" class="${scope === "all" ? "on" : ""}">整个对话（${msgs.length} 条）</button></div>
      <div class="sh-opts">
        <button class="sh-opt" data-f="png"><b>生成长图</b><em>保存到「下载」并复制到剪贴板，直接粘贴到微信 / 飞书</em></button>
        <button class="sh-opt" data-f="html"><b>导出网页</b><em>单个 HTML 文件，图片内嵌，发给别人用浏览器打开</em></button>
      </div>
      <div class="sh-result">${result ?? ""}</div>`;
    body.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => { scope = b.dataset.s; render(); }));
    body.querySelectorAll("[data-f]").forEach((b) => (b.onclick = async () => {
      const format = b.dataset.f;
      body.querySelectorAll("button").forEach((x) => (x.disabled = true));
      body.querySelector(".sh-result").innerHTML = `<div class="d-empty">${format === "png" ? "正在生成长图…" : "正在导出…"}</div>`;
      try {
        const r = await api.share.export(sid, format, scope === "pair" ? pairIds : undefined);
        const name = r.path.split("/").pop();
        render(format === "png"
          ? `<div class="sh-done">✓ 已复制到剪贴板，并保存为「下载/${esc(name)}」${r.dropped ? `<br/><span class="hint">对话太长，长图从第 ${r.dropped + 1} 条开始；完整内容请用「导出网页」</span>` : ""}</div>
             <div class="sh-preview"><img src="${esc(fileUrl(r.path))}" /></div>
             <div class="actions"><button class="ghost-btn" data-o="reveal">在访达中显示</button><button class="primary-btn" data-o="open">打开图片</button></div>`
          : `<div class="sh-done">✓ 已保存为「下载/${esc(name)}」</div>
             <div class="actions"><button class="ghost-btn" data-o="reveal">在访达中显示</button><button class="primary-btn" data-o="open">用浏览器打开</button></div>`);
        body.querySelector("[data-o=reveal]").onclick = () => api.system.reveal(r.path);
        body.querySelector("[data-o=open]").onclick = () => api.system.openPath(r.path);
      } catch (e) {
        render(typeof errorHtml === "function" ? errorHtml(`分享没写成：${errText(e)}`) : `<div class="hs-error" role="alert">${esc(errText(e))}</div>`);
      }
    }));
  };
  render();
}
$("#share-btn").onclick = () => shareFlow(null);

/* ======== 项目与自定义指令 ======== */
async function projectsFlow(opts = {}) {
  const modal = sheet({ icon: "项", title: "项目与自定义指令", sub: "全局指令对所有 bot 生效；项目里的指令和资料只对选了这个项目的对话生效", wide: true });
  const body = modal.querySelector(".mx-body");
  let editing = opts.create ? "new" : null;
  const render = async () => {
    const [ins, prefs, list] = await Promise.all([api.config.get("instructions"), api.config.get("prefs"), api.projects.list()]);
    projectList = list;
    const p = editing && editing !== "new" ? list.find((x) => x.id === editing) : null;
    body.innerHTML = `
      <div class="d-sec mx-form"><h4>全局自定义指令</h4>
        <label class="pj-label">关于你：希望 bot 知道的背景（职业、所在城市、在做的事…）</label>
        <textarea id="gi-about" rows="3" placeholder="例如：我是独立 iOS 开发者，在杭州，主要用 Swift 和 Flutter。">${esc(ins?.about ?? "")}</textarea>
        <label class="pj-label">回复方式：语气、长度、格式偏好</label>
        <textarea id="gi-style" rows="3" placeholder="例如：先给结论再解释；代码给完整可运行版本；不要客套话。">${esc(ins?.style ?? "")}</textarea>
        <div class="pj-row"><label class="pj-check"><input type="checkbox" id="pf-sugg" ${prefs?.suggestions === false ? "" : "checked"} /> 回复后给出追问建议</label>
          <span class="gi-saved hint"></span><button class="primary-btn" id="gi-save">保存</button></div>
      </div>
      <div class="d-sec"><h4>项目 <button class="list-add" id="pj-new" title="新建项目">＋</button></h4>
        ${list.map((x) => `
          <div class="d-card pj-card ${x.id === editing ? "on" : ""}" data-id="${esc(x.id)}">
            <span class="pj-ico" aria-hidden="true">📁</span>
            <div class="c-main"><div class="c-title">${esc(x.name)}${x.id === sessionProject ? ` <span class="tag on">当前对话</span>` : ""}</div>
              <div class="c-sub">${x.instructions ? esc(x.instructions.slice(0, 60)) : "没有指令"} · ${x.files.length} 份资料</div></div>
            <button class="ghost-btn" data-op="use">${x.id === sessionProject ? "取消使用" : "用于当前对话"}</button>
            <button class="ghost-btn" data-op="edit">编辑</button>
          </div>`).join("") || (editing === "new" ? "" : (typeof emptyLine === "function" ? emptyLine("还没有项目", "项目把一组对话需要的背景说明和资料放在一起，比如「App 上架」放审核规范和产品文档。") : ""))}
      </div>
      ${editing ? `
      <div class="d-sec mx-form" id="pj-form">
        <h4>${p ? `编辑「${esc(p.name)}」` : "新建项目"}</h4>
        <div class="mx-grid"><label>名称</label><input id="pj-name" value="${esc(p?.name ?? "")}" placeholder="例如 App 上架" /></div>
        <label class="pj-label">项目指令：这个项目里 bot 需要遵守的规则和背景</label>
        <textarea id="pj-ins" rows="5" placeholder="例如：所有文案面向美国用户，用英文；遵守 App Store 审核指南 4.3。">${esc(p?.instructions ?? "")}</textarea>
        ${p ? `<label class="pj-label">资料（PDF / Word / 表格 / 文本，bot 会读里面的文字）</label>
        <div class="pj-files">${p.files.map((f) => `<div class="att"><span class="att-ico">${fileIcon(f.name)}</span><span class="att-main"><span class="att-name">${esc(f.name)}</span><span class="att-sub">${f.chars ? `${f.chars.toLocaleString()} 字` : "读不出文字"}</span></span><button data-rmfile="${esc(f.path)}" title="移除">✕</button></div>`).join("")}
          <button class="ghost-btn" id="pj-addfile">＋ 添加资料</button></div>` : `<div class="hint">保存后可以添加资料文件</div>`}
        <div class="form-err" id="pj-err"></div>
        <div class="actions">${p ? `<button class="ghost-btn danger-text" id="pj-del">删除项目</button>` : ""}<button class="ghost-btn" id="pj-cancel">取消</button><button class="primary-btn" id="pj-save">${p ? "保存" : "创建"}</button></div>
      </div>` : ""}`;
    body.querySelector("#gi-save").onclick = async () => {
      await api.config.set("instructions", { about: body.querySelector("#gi-about").value.trim(), style: body.querySelector("#gi-style").value.trim() });
      // 只写 suggestions，避免把打开面板时的旧 pet prefs 盖回去
      await api.config.set("prefs", { suggestions: body.querySelector("#pf-sugg").checked });
      body.querySelector(".gi-saved").textContent = "✓ 已保存，下一条消息起生效";
    };
    body.querySelector("#pj-new").onclick = () => { editing = "new"; render(); };
    body.querySelectorAll(".pj-card").forEach((card) => (card.onclick = async (e) => {
      const op = e.target.closest("button")?.dataset.op;
      const id = card.dataset.id;
      if (op === "edit") { editing = id; return render(); }
      if (op === "use") {
        sessionProject = sessionProject === id ? null : id;
        if (currentSession && (await api.sessions.get(currentSession).catch(() => null))) await api.projects.setForSession(currentSession, sessionProject);
        renderComposerTools();
        return render();
      }
    }));
    if (!editing) return;
    body.querySelector("#pj-form").scrollIntoView({ block: "nearest" });
    body.querySelector("#pj-cancel").onclick = () => { editing = null; render(); };
    body.querySelector("#pj-save").onclick = async () => {
      const name = body.querySelector("#pj-name").value.trim();
      if (!name) {
        const slot = body.querySelector("#pj-err");
        if (slot && typeof errorHtml === "function") slot.innerHTML = errorHtml("给项目起个名字");
        else inlineAlert("给项目起个名字");
        return;
      }
      const instructions = body.querySelector("#pj-ins").value;
      if (p) await api.projects.update(p.id, { name, instructions });
      else {
        const np = await api.projects.create(name, instructions);
        editing = np.id;
        if (opts.create && currentBot) { sessionProject = np.id; if (currentSession && (await api.sessions.get(currentSession).catch(() => null))) await api.projects.setForSession(currentSession, np.id); }
      }
      renderComposerTools();
      render();
    };
    const del = body.querySelector("#pj-del");
    if (del) del.onclick = async () => {
      if (!confirm(`删除项目「${p.name}」？它的资料文件会一起删除，对话保留。`)) return;
      await api.projects.remove(p.id);
      if (sessionProject === p.id) sessionProject = null;
      editing = null;
      renderComposerTools();
      render();
    };
    const add = body.querySelector("#pj-addfile");
    if (add) add.onclick = async () => { add.textContent = "读取中…"; await api.projects.addFiles(p.id).catch((e) => inlineAlert(errText(e))); render(); };
    body.querySelectorAll("[data-rmfile]").forEach((b) => (b.onclick = async () => { await api.projects.removeFile(p.id, b.dataset.rmfile); render(); }));
  };
  render();
}
$("#projects-btn").onclick = () => projectsFlow();

/* ======== 追问建议到达 ======== */
api.onSuggestions(({ sessionId, msgId, suggestions }) => {
  if (sessionId !== currentSession || voiceMode) return;
  // 允许在收尾刷新后到达：不要求 !pending；消息仍须是当前会话最后一条
  const tryShow = () => {
    const el = document.querySelector(`#messages [data-id="${msgId}"]`);
    const lastMsg = [...document.querySelectorAll("#messages > [data-id]")].filter((x) => x.dataset.id).at(-1);
    if (el && el === lastMsg) {
      showSuggestions(el, suggestions);
      return true;
    }
    return false;
  };
  if (tryShow()) return;
  // loadSessionMessages 可能尚未挂上 data-id：短延迟再试一次
  setTimeout(() => { if (sessionId === currentSession) tryShow(); }, 120);
});

/* ======== 软件内引用：bot 回复里的 [文字](app:类型/标识) 点开对应的东西 ======== */
const SETTINGS_PAGES = {
  models: () => settingsFlow(),
  image: async () => { await settingsFlow(); setTimeout(() => $("#ig-sec")?.scrollIntoView({ block: "center", behavior: "smooth" }), 400); },
  usage: async () => { await settingsFlow(); setTimeout(() => $("#us-sec")?.scrollIntoView({ block: "center", behavior: "smooth" }), 400); },
  recall: async () => { await settingsFlow(); setTimeout(() => $("#em-sec")?.scrollIntoView({ block: "center", behavior: "smooth" }), 400); },
  voice: () => voiceConfigFlow(),
  env: () => envFlow(),
  secrets: () => envFlow(),
  vault: () => vaultFlow(),
  connectors: () => vaultFlow(),
  share: () => vaultFlow("share"),
  gateway: () => vaultFlow("gateway"),
  webhooks: () => vaultFlow("webhooks"),
  skills: () => skillsFlow(),
  tasks: () => tasksFlow(),
  memory: () => memoryFlow(),
  mcp: () => mcpFlow(),
  plans: () => inlineAlert("编排已下线。多步协作请在群聊里 @，或让主控去问另一只 bot。"),
  access: () => sysaccessFlow(),
  pet: () => petSmartFlow(),
  about: () => aboutFlow(),
  notifications: () => api.system.openPrefs("notifications"),
  instructions: () => projectsFlow(),
  projects: () => projectsFlow(),
};
const decodeRef = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

async function openRef(type, rawId) {
  const id = decodeRef(rawId).trim();
  const missing = (what) => sheet({ icon: "找", title: `找不到${what}`, body: `<p class="hint">「${esc(id)}」可能已被删除或改了名字。</p>` });
  if (type === "bot") {
    const b = bots.find((x) => x.id === id || x.name === id) ?? bots.find((x) => x.name.includes(id) || id.includes(x.name));
    return b ? botPopup(b) : missing(" bot");
  }
  if (type === "skill") {
    const list = await api.skills.list();
    const k = list.find((x) => x.key === id) ?? list.find((x) => x.name === id)
      ?? list.find((x) => x.name.includes(id) || id.includes(x.name));
    if (k) return skillPreview(k);
    const modal = sheet({ icon: "找", title: "找不到技能", body: `<p class="hint">「${esc(id)}」可能还没真正创建（对话里说建好了但没调用 skill.save），或已被删除/改名。</p><div class="actions"><button class="primary-btn" id="sk-miss">打开技能管理</button></div>` });
    modal.querySelector("#sk-miss").onclick = () => { closeModal(); skillsFlow(); };
    return;
  }
  if (type === "group") {
    const g = groupList.find((x) => x.id === id || x.name === id);
    return g ? selectGroup(g) : missing("群聊");
  }
  if (type === "file") return openInWorkbench(id.startsWith("/") ? id : `/${id}`);
  if (type === "session") {
    if (!id || typeof openSessionById !== "function") return missing("会话");
    return openSessionById(id);
  }
  if (type === "project") return projectsFlow();
  if (type === "task" || type === "tasks") {
    if (id && currentBot) {
      detailsTab = "info";
      toggleDetails(true);
      await renderDetails(currentBot);
      const card = document.querySelector(`.routine-card[data-task], .routine-card`);
      const hit = id
        ? [...document.querySelectorAll(".routine-card")].find((el) => el.querySelector(".c-title")?.textContent?.includes(id)) || card
        : card;
      hit?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      hit?.classList.add("flash-hit");
      setTimeout(() => hit?.classList.remove("flash-hit"), 1600);
      return;
    }
    return tasksFlow();
  }
  if (type === "memory") {
    const [who, kind] = id.split("/");
    const b = bots.find((x) => x.id === who || x.name === who);
    const ns = b ? `bot:${b.id}` : /^(global|全局|共享)$/i.test(who) ? "global" : undefined;
    return memoryFlow({ ns, kind: ["rule", "fact", "event"].includes(kind) ? kind : /规范|规则/.test(kind ?? "") ? "rule" : undefined });
  }
  if (type === "settings") return (SETTINGS_PAGES[id] ?? SETTINGS_PAGES.models)();
}

document.addEventListener("click", (e) => {
  const r = e.target.closest?.("a.ref[data-ref]");
  if (!r) return;
  e.preventDefault();
  e.stopPropagation();
  openRef(r.dataset.ref, r.dataset.id ?? "");
}, true);

function botPopup(b) {
  const card = b.personaCard;
  const modal = sheet({ icon: "资", title: "bot 资料" });
  modal.querySelector(".mx-body").innerHTML = `
    <div class="bp-hero"><div class="bp-avatar">${avatarHtml(b)}</div>
      <div class="bp-main"><b>${esc(b.name)}</b>${b.isMaster ? `<span class="tag">主控</span>` : ""}<span class="hint">${esc(b.role || "通用助手")}</span></div></div>
    ${b.persona ? `<div class="bp-sec"><h4>人设</h4><p>${esc(b.persona)}</p></div>` : ""}
    ${card?.traits?.length ? `<div class="bp-sec"><h4>性格</h4><p>${card.traits.map((t) => `<span class="tag">${esc(t)}</span>`).join(" ")}</p></div>` : ""}
    <div class="actions">
      ${b.id === currentBot?.id && !currentGroup ? "" : `<button class="primary-btn" id="bp-chat">和 ${esc(b.name)} 聊天</button>`}
      <button class="ghost-btn" id="bp-share">分享</button>
    </div>`;
  modal.querySelector("#bp-chat")?.addEventListener("click", () => { closeModal(); selectBot(b); });
  modal.querySelector("#bp-share").onclick = () => shareBotFlow(b);
}

async function skillPreview(k) {
  const owner = k.owner ? botById(k.owner) : null;
  const modal = sheet({ icon: "技", title: k.name, sub: owner ? `${owner.name} 的私有技能` : "共享技能 · 所有 bot 可用", wide: true });
  modal.querySelector(".mx-body").innerHTML = `
    <p class="sp-desc">${esc(k.description)}</p>
    <div class="sp-body md">${renderMarkdown(esc(k.body || "（没有指令正文）"))}</div>
    <div class="actions">
      <label class="sp-on"><span>启用</span><label class="switch"><input type="checkbox" id="sp-on" ${k.enabled === false ? "" : "checked"}/><span></span></label></label>
      <button class="ghost-btn" id="sp-edit">编辑</button>
    </div>`;
  decorateCode(modal);
  modal.querySelector("#sp-on").onchange = (e) => api.skills.setEnabled(k.key, e.target.checked);
  modal.querySelector("#sp-edit").onclick = () => skillEditor(k, owner ?? currentBot ?? bots[0], () => currentBot && renderDetails(currentBot));
}

/* ======== 分享 bot：创建副本 / 模板链接；导入别人分享的 bot ======== */
function shareBotMenu(anchor, b) {
  popMenu(anchor, [
    { html: `<b>分享模板链接</b><span class="pf-sub">发给别人，一键导入同样的 bot</span>`, run: () => shareBotFlow(b) },
    { html: `<b>导入别人分享的 bot</b><span class="pf-sub">粘贴 harnessbot:// 链接或选 .harnessbot 文件</span>`, run: () => importBotFlow() },
    { html: `<b>创建副本</b><span class="pf-sub">复制一个同样设定的 bot，可以改着用</span>`, run: () => duplicateBot(b) },
    { html: `<b>本地模板库</b><span class="pf-sub">内置技能模板</span>`, run: () => templatesBrowseFlow(b) },
  ]);
}

async function duplicateBot(b) {
  const copy = await api.bots.duplicate(b.id);
  await refreshBots();
  selectBot(copy);
}

function needsSummaryHtml(needs, diff) {
  if (!needs) return "";
  const miss = diff?.missing ?? needs;
  const have = diff?.present;
  const row = (label, items, fmt) => items?.length
    ? `<li><b>${label}</b>：${items.map(fmt).join("、")}</li>`
    : "";
  const missList = [
    row("密钥", miss.secrets, (s) => `\`${esc(s.name)}\`${s.label ? `（${esc(s.label)}）` : ""}`),
    row("配置", miss.env, (e) => `\`${esc(e.key)}\`${e.label ? `（${esc(e.label)}）` : ""}`),
    row("命令", miss.commands, (c) => `\`${esc(c)}\``),
    row("MCP", miss.mcp, (m) => esc(m)),
    row("共享技能", miss.sharedSkills, (s) => esc(s.name)),
  ].filter(Boolean).join("");
  const haveList = have ? [
    row("已有密钥", have.secrets, (s) => `\`${esc(s.name)}\``),
    row("已有配置", have.env, (e) => `\`${esc(e.key)}\``),
  ].filter(Boolean).join("") : "";
  if (!missList && !haveList) return "";
  return `<div class="bp-sec"><h4>需要本机准备</h4><ul class="sb-list">${missList || "<li>无额外依赖</li>"}${haveList}</ul>
    <p class="hint">密钥与配置值不会随链接带走；导入后 bot 会引导补齐缺口。</p></div>`;
}

async function shareBotFlow(b) {
  const modal = sheet({ icon: "链", title: `分享「${b.name}」`, sub: "对方打开链接或导入文件，就能得到一个同样的 bot" });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `<p class="hint">正在打包…</p>`;
  try {
    const r = await api.bots.share(b.id);
    const nc = r.needCounts || {};
    const needBits = [
      nc.secrets && `${nc.secrets} 个密钥名`,
      nc.env && `${nc.env} 项配置名`,
      nc.commands && `${nc.commands} 个命令`,
      nc.mcp && `${nc.mcp} 个 MCP`,
      nc.sharedSkills && `${nc.sharedSkills} 个共享技能提示`,
    ].filter(Boolean);
    const primary = r.shortUrl || r.link;
    const noShortHint = r.shortUrl ? "" : `
      <p class="hint">当前是很长的协议链接，微信等可能发不出去。
        ${r.shortError ? `短链失败：${esc(r.shortError)}。` : "还没启用短链。"}
        <button type="button" class="link-btn" id="sb-setup">去开通短链桥（Cloudflare）</button>
        ，或直接发下方的 <code>.harnessbot</code> 文件。
      </p>`;
    body.innerHTML = `
      <div class="sh-ok">✅ ${r.shortUrl ? "短链" : "链接"}已复制到剪贴板</div>
      ${r.shortUrl ? `<textarea class="sb-link" readonly rows="2">${esc(r.shortUrl)}</textarea>
        <p class="hint">对方打开短链即可预览并导入。要立刻作废：Connect →「短链分享」→ 撤销。</p>
        <details><summary class="hint">备用协议原文</summary><textarea class="sb-link dim" readonly rows="2">${esc(r.link)}</textarea></details>`
        : `<textarea class="sb-link" readonly rows="3">${esc(r.link)}</textarea>${noShortHint}`}
      <ul class="sb-list">
        <li>包含：名字、角色、人设和提示词${b.avatarPath ? "、头像" : ""}${r.skills ? `、${r.skills} 个私有技能` : ""}${needBits.length ? `、依赖清单（${needBits.join("、")}）` : ""}</li>
        <li>不包含：模型、密钥、配置的值、记忆、会话记录</li>
        <li>文件备用：<a class="ref ref-file" data-ref="file" data-id="${esc(r.file)}">${esc(r.file.split("/").pop())}</a></li>
      </ul>
      <div class="actions">
        <button class="ghost-btn" id="sb-reveal">在访达中显示文件</button>
        <button class="primary-btn" id="sb-copy">再复制一次</button>
      </div>`;
    body.querySelector("#sb-reveal").onclick = () => api.system.reveal(r.file);
    body.querySelector("#sb-copy").onclick = async (e) => { await navigator.clipboard.writeText(primary); e.target.textContent = "已复制"; };
    body.querySelector("#sb-setup")?.addEventListener("click", () => { closeModal(); vaultFlow("share"); });
    body.querySelectorAll(".sb-link").forEach((el) => (el.onclick = (e) => e.target.select()));
  } catch (e) {
    body.innerHTML = errorHtml(`打包失败：${errText(e)}`);
  }
}

function importBotFlow(prefill = "") {
  const modal = sheet({ icon: "入", title: "导入 bot", sub: "粘贴别人分享的 harnessbot:// 链接，或选择 .harnessbot 文件" });
  const body = modal.querySelector(".mx-body");
  const ask = (err = "") => {
    body.innerHTML = `
      <textarea id="ib-input" rows="4" placeholder="harnessbot://bot/…">${esc(prefill)}</textarea>
      ${err ? errorHtml(err) : ""}
      <div class="actions">
        <button class="ghost-btn" id="ib-file">选择文件…</button>
        <button class="primary-btn" id="ib-next">下一步</button>
      </div>`;
    body.querySelector("#ib-file").onclick = async () => {
      try { const t = await api.bots.pickTemplate(); if (t) preview(t); } catch (e) { ask(errText(e)); }
    };
    body.querySelector("#ib-next").onclick = async () => {
      const v = body.querySelector("#ib-input").value.trim();
      if (!v) return ask("粘贴分享链接，或选择 .harnessbot 文件");
      try { preview(await api.bots.parseTemplate(v)); } catch (e) { prefill = v; ask(errText(e)); }
    };
  };
  const preview = async (t) => {
    const taken = bots.some((x) => x.name === t.name);
    let diff = null;
    if (t.needs) {
      try { diff = await api.bots.diffNeeds(t.needs); } catch { /* 预览仍可继续 */ }
    }
    body.innerHTML = `
      <div class="bp-hero"><div class="bp-avatar">${t.avatar ? `<img src="${esc(t.avatar)}" />` : "🤖"}</div>
        <div class="bp-main"><b>${esc(t.name)}</b><span class="hint">${esc(t.role)}</span></div></div>
      ${t.persona ? `<div class="bp-sec"><h4>人设</h4><p>${esc(t.persona)}</p></div>` : ""}
      ${t.skills.length ? `<div class="bp-sec"><h4>附带 ${t.skills.length} 个技能</h4>${t.skills.map((k) => `<div class="ib-skill"><b>${esc(k.name)}</b><span class="hint">${esc(k.description)}</span></div>`).join("")}</div>` : ""}
      ${needsSummaryHtml(t.needs, diff)}
      <p class="hint">导入后用你自己的默认模型${taken ? `；你已经有叫「${esc(t.name)}」的 bot，新的会自动加编号` : ""}。${t.needs ? "缺的依赖会在会话里由 bot 引导补齐。" : ""}</p>
      <div class="actions">
        <button class="ghost-btn" id="ib-back">返回</button>
        <button class="primary-btn" id="ib-ok">导入</button>
      </div>`;
    body.querySelector("#ib-back").onclick = () => ask();
    body.querySelector("#ib-ok").onclick = async () => {
      const bot = await api.bots.importTemplate(t);
      closeModal();
      await refreshBots();
      selectBot(bot);
    };
  };
  if (prefill) api.bots.parseTemplate(prefill).then(preview, (e) => ask(errText(e)));
  else ask();
}

api.onImportLink((payload) => importBotFlow(payload));

// 名单在 renderer.js 里已经先画。这里只等它就绪再恢复上次会话。
whenBotsReady().then(restoreView);
