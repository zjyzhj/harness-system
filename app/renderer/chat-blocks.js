// 消息里的内容块：旁白与工具动作、交互卡片、产出物、群聊进度、授权请求
/** 贴底判定：用户往上翻超过阈值后，流式/授权卡不再强行拽回底部 */
const MSG_FOLLOW_PX = 140;
function messagesNearBottom(px = MSG_FOLLOW_PX) {
  const box = $("#messages");
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight <= px;
}
/** force=true：用户刚发送/切会话；流式增量与授权卡插入用默认（仅贴底时追） */
function followMessages(force = false) {
  const box = $("#messages");
  if (!box) return;
  if (force || messagesNearBottom()) box.scrollTop = box.scrollHeight;
  const btn = $("#scroll-down");
  if (btn) btn.classList.toggle("hidden", !messagesNearBottom(200));
}
/** 流式气泡里的忙词，与侧栏/顶栏同一词典 */
function streamBusyWord() {
  return typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
}
/* ---------- 旁白按段成气泡。工具调用不进对话，避免挡住正文；记录在检查器里。 ---------- */
/** 与 core stripToolBlocks 对齐：顶格或紧跟句末的裸 {"tool":...}；「建议：{...}」保留 */
function stripBareToolJson(s) {
  const callable = (text, start) => {
    let i = start - 1;
    let lineLead = true;
    while (i >= 0 && text[i] !== "\n") {
      if (!/[ \t]/.test(text[i])) { lineLead = false; break; }
      i--;
    }
    if (lineLead) return true;
    i = start - 1;
    while (i >= 0 && /[ \t]/.test(text[i])) i--;
    if (i < 0) return true;
    return /[。！？.!?]/.test(text[i]);
  };
  let out = String(s ?? ""), i = 0;
  while (i < out.length) {
    const key = out.indexOf('"tool"', i);
    if (key < 0) break;
    let start = key - 1;
    while (start >= 0 && /\s/.test(out[start])) start--;
    if (start < 0 || out[start] !== "{" || !/^\{\s*"tool"/.test(out.slice(start, key + 6))) { i = key + 6; continue; }
    let depth = 0, inStr = false, esc = false, end = -1;
    for (let j = start; j < out.length; j++) {
      const c = out[j];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; continue; }
      if (c === "{") depth++;
      else if (c === "}") { depth--; if (depth === 0) { end = j + 1; break; } }
    }
    if (end < 0) { i = key + 6; continue; }
    let ok = false;
    try {
      const data = JSON.parse(out.slice(start, end));
      ok = typeof data?.tool === "string" && /^[A-Za-z][\w./:-]*$/.test(data.tool.trim())
        && (data.args === undefined || (data.args && typeof data.args === "object" && !Array.isArray(data.args)));
    } catch { /* ignore */ }
    if (ok && callable(out, start)) { out = out.slice(0, start) + out.slice(end); i = start; }
    else i = end;
  }
  return out;
}
function toolTraceIcon(tool, status) {
  const ico = typeof svgIcon === "function" ? svgIcon : () => "";
  if (status === "error") return ico("alert");
  if (!tool) return ico("tool");
  if (tool.startsWith("fs.") || tool === "file.send") return ico("file");
  if (tool === "bash.run" || tool.startsWith("term.") || tool === "cli.agent") return ico("terminal");
  if (tool.startsWith("web.") || tool.startsWith("browser.")) return ico("globe");
  if (tool.startsWith("memory.")) return ico("brain");
  return ico("tool");
}

function toolTraceSummary(b) {
  if (b.summary) return b.summary;
  const a = b.args || {};
  const base = (p) => {
    const s = String(p || "").trim();
    if (!s) return "";
    const parts = s.split("/").filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : s;
  };
  const clip = (v, n = 40) => {
    const s = String(v ?? "").replace(/\s+/g, " ").trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
  };
  switch (b.tool) {
    case "fs.read": return `读取 ${base(a.path) || "文件"}`;
    case "fs.write": return `写入 ${base(a.path) || "文件"}`;
    case "fs.edit": return `修改 ${base(a.path) || "文件"}`;
    case "fs.list": return `查看目录 ${base(a.path || ".")}`;
    case "fs.glob": return `查找文件 ${clip(a.pattern, 30)}`;
    case "fs.search": return `搜索代码「${clip(a.query ?? a.q ?? a.pattern, 26)}」`;
    case "bash.run": return `执行命令 ${clip(a.command, 36)}`;
    case "web.search": return `联网搜索「${clip(a.query ?? a.q, 28)}」`;
    case "web.fetch": return `读取网页 ${clip(String(a.url || "").replace(/^https?:\/\//, ""), 34)}`;
    case "browser.open": case "browser.goto": return `浏览 ${clip(String(a.url || "").replace(/^https?:\/\//, ""), 34) || "网页"}`;
    case "browser.snapshot": return "扫描页面元素";
    case "browser.screenshot": return "截取当前网页画面";
    case "browser.read": return "读取网页正文";
    case "cli.agent": return `派工 ${a.cli || "Coding CLI"}`;
    case "memory.add": return `记录记忆`;
    case "memory.search": return `检索记忆`;
    default: return b.tool || "执行操作";
  }
}

function fmtDurMs(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function renderToolTraceHtml(acts) {
  if (!acts.length) return "";
  const running = acts.some((a) => a.status === "running");
  const hasError = acts.some((a) => a.status === "error");
  const totalMs = acts.reduce((n, a) => n + (typeof a.durationMs === "number" ? a.durationMs : 0), 0);
  const firstSum = toolTraceSummary(acts[0]);
  const lastRun = [...acts].reverse().find((a) => a.status === "running");
  const title = running
    ? `正在执行：${toolTraceSummary(lastRun || acts[acts.length - 1])}`
    : acts.length === 1
      ? firstSum
      : `已完成 ${acts.length} 步操作 · ${firstSum} 等`;
  const chev = typeof svgIcon === "function" ? svgIcon("chevronDown") : "▾";
  const rows = acts.map((a) => {
    const cls = a.status === "error" ? "err" : a.status === "running" ? "run" : "ok";
    const dur = fmtDurMs(a.durationMs);
    const cp = a.checkpoint;
    const diffHtml = cp && Array.isArray(cp.diffLines) && cp.diffLines.length
      ? `<div class="tt-diff">
          <div class="tt-diff-bar">
            <span class="tt-diff-stat"><span class="tt-add">+${Number(cp.added) || 0}</span><span class="tt-del">-${Number(cp.removed) || 0}</span></span>
            <button type="button" class="tt-undo-btn" data-cp-undo="${esc(cp.id)}" title="恢复到修改前的版本">一键撤销</button>
          </div>
          <div class="tt-diff-lines">${cp.diffLines.map((ln) => {
            const k = ln[0] === "+" ? "add" : ln[0] === "-" ? "del" : "ctx";
            return `<div class="dl dl-${k}">${esc(ln)}</div>`;
          }).join("")}${cp.truncated ? `<div class="dl dl-ctx">…（仅展示前 ${cp.diffLines.length} 行变更）</div>` : ""}</div>
        </div>`
      : "";
    const preview = !diffHtml && a.result ? String(a.result).replace(/\s+$/g, "").slice(0, 240) : "";
    return `<div class="tool-trace-row ${cls}">
      <div class="tool-trace-row-top">
        <span class="tt-ico">${toolTraceIcon(a.tool, a.status)}</span>
        <span class="tt-sum">${esc(toolTraceSummary(a))}</span>
        ${cp ? `<span class="tt-stat-pill"><span class="tt-add">+${Number(cp.added) || 0}</span> <span class="tt-del">-${Number(cp.removed) || 0}</span></span>` : ""}
        ${dur ? `<span class="tt-ms">${esc(dur)}</span>` : ""}
      </div>
      ${diffHtml}
      ${preview ? `<div class="tt-out">${esc(preview)}</div>` : ""}
    </div>`;
  }).join("");
  return `<details class="tool-trace${running ? " running" : ""}${hasError ? " has-error" : ""}">
    <summary class="tool-trace-head">
      <span class="tool-trace-dot" aria-hidden="true"></span>
      <span class="tool-trace-title">${esc(title)}</span>
      ${totalMs ? `<span class="tool-trace-dur">${esc(fmtDurMs(totalMs))}</span>` : ""}
      <span class="tool-trace-chev" aria-hidden="true">${chev}</span>
    </summary>
    <div class="tool-trace-list">${rows}</div>
  </details>`;
}

function renderSegments(blocks, sources) {
  let html = "", texts = [], acts = [];
  const flushText = () => {
    const h = texts.map(renderBlock).join("");
    // 去掉只有空 pre/br 的空气泡（撤回或裸 ``` 残留）
    const visible = h.replace(/<br\s*\/?>/gi, "").replace(/<pre[\s\S]*?<\/pre>/gi, (m) => (/<code[^>]*>\s*<\/code>/i.test(m) ? "" : m)).replace(/<[^>]+>/g, "").trim();
    if (visible) html += `<div class="bubble">${mentionLinks(citeLinks(h, sources))}</div>`;
    texts = [];
  };
  const flushActs = () => {
    if (!acts.length) return;
    html += renderToolTraceHtml(acts);
    const written = [...new Set(acts.filter((b) => b.tool === "fs.write" && b.status !== "error" && String(b.args?.path ?? "").startsWith("/")).map((b) => String(b.args.path)))];
    html += written.filter((p) => TEXT_EXT.test(p)).map((p) => `<button class="artifact" data-artifact="${esc(p)}"><span class="af-ico">${fileIcon(p)}</span><span class="af-name">${esc(p.split("/").pop())}</span><span class="af-go">在工作台打开 ›</span></button>`).join("");
    acts = [];
  };
  for (const b of blocks) {
    if (b.type === "tool_call" && b.tool === "bot.ask") { flushText(); flushActs(); html += b2bOutHtml(b) + (b.result ? b2bInHtml(b) : ""); }
    else if (b.type === "tool_call") { flushText(); acts.push(b); }
    else if (b.type === "thinking") { flushText(); flushActs(); if (b.text?.trim()) html += thinkHtml(b); }
    else { flushActs(); texts.push(b); }
  }
  flushText();
  flushActs();
  return html;
}

/* ---------- 交互卡片：选项 / 确认 / 密钥 ---------- */
/** 以用户身份在当前会话发一句话（卡片点选后用） */
function sendAsUser(text, m) {
  if (pending.has(currentSession)) return;
  // 群里只唤醒发卡片的那个 bot；单聊里卡片来自被 @ 的其他 bot 时也指回它
  const other = m && (currentGroup || (currentBot && m.from !== currentBot.id)) ? botById(m.from) : null;
  setComposerInput(other ? `@${other.name} ${text}` : text);
  send();
}

/** 与 core/inbox.choiceExpiry 同规则：会话已继续或超过 7 天 → 过期不可点 */
const CHOICE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function choiceExpiryOf(m, sessionMsgs, now = Date.now()) {
  if (!m || m._choiceExpired) return { expired: !!m?._choiceExpired, reason: m?._choiceExpired === true ? "continued" : m?._choiceExpired };
  const blocks = Array.isArray(m.content) ? m.content : [];
  if (!blocks.some((b) => b.type === "choice" && !b.answer)) return { expired: false };
  const mid = m.id;
  const at = m.createdAt || 0;
  const list = sessionMsgs || [];
  for (const n of list) {
    if (n.sessionId && m.sessionId && n.sessionId !== m.sessionId) continue;
    if (n.id != null && mid != null) { if (n.id <= mid) continue; }
    else if ((n.createdAt || 0) <= at) continue;
    if (n.kind === "event") continue;
    return { expired: true, reason: "continued" };
  }
  if (at && now - at > CHOICE_TTL_MS) return { expired: true, reason: "ttl" };
  return { expired: false };
}
function annotateChoiceExpiry(msgs) {
  const now = Date.now();
  return (msgs || []).map((m) => {
    const ex = choiceExpiryOf(m, msgs, now);
    if (!ex.expired) return m;
    return { ...m, _choiceExpired: ex.reason || true };
  });
}

function choiceCard(c, m) {
  const el = document.createElement("div");
  const answered = !!c.answer;
  const expired = !answered && !!m?._choiceExpired;
  const expiredReason = m?._choiceExpired === "ttl" ? "ttl" : "continued";
  el.className = `q-card ${c.mode === "confirm" ? "confirm" : ""} ${answered ? "answered" : ""}${expired ? " expired" : ""}`;
  const key = (i) => String.fromCharCode(65 + i);
  const picked = (label) => answered && (c.answer === label || c.answer.startsWith(label));
  const expiredHint = expired
    ? `<div class="q-done">${expiredReason === "ttl" ? "已过期（超过 7 天未答）" : "已过期（会话已继续）"}</div>`
    : "";
  el.innerHTML = `
    <div class="q-title">${esc(c.question)}</div>
    ${c.detail ? `<div class="q-detail">${esc(c.detail)}</div>` : ""}
    ${c.mode === "confirm" ? `
      <div class="q-btns">
        <button class="primary-btn ${picked("确认") ? "picked" : ""}" data-v="确认">确认执行</button>
        <button class="ghost-btn ${picked("修改") ? "picked" : ""}" data-v="修改">修改</button>
        <button class="ghost-btn ${picked("取消") ? "picked" : ""}" data-v="取消">取消</button>
      </div>` : `
      ${c.options.map((o, i) => `<button class="q-opt ${picked(`${key(i)}. `) ? "picked" : ""}" data-v="${esc(`${key(i)}. ${o}`)}"><span class="q-key">${key(i)}</span><span>${esc(o)}</span></button>`).join("")}
      ${answered || expired ? "" : `<div class="q-other"><input placeholder="其他想法…" /><button class="ghost-btn">发送</button></div>`}`}
    ${answered ? `<div class="q-done">已选：${esc(c.answer)}</div>` : expiredHint}
    <div class="hint q-foot">来源：这只 bot 的提问。选了才写进对话。</div>`;
  if (answered || expired || m.id == null) { el.querySelectorAll("button, input").forEach((x) => (x.disabled = true)); return el; }
  const answer = async (value, text, sendIt = true) => {
    await api.messages.answer(m.sessionId, m.id, c.id, value);
    c.answer = value;
    el.replaceWith(choiceCard(c, m));
    if (sendIt) sendAsUser(text, m);
  };
  el.querySelectorAll("[data-v]").forEach((btn) => (btn.onclick = () => {
    const v = btn.dataset.v;
    if (c.mode !== "confirm") return answer(v, `选 ${v}`);
    if (v === "确认") return answer(v, "确认，执行吧");
    if (v === "取消") return answer(v, "取消，先不要执行");
    answer(v, "", false);
    setComposerInput("修改：", { focus: true, caret: "end" });
  }));
  const other = el.querySelector(".q-other input");
  if (other) {
    const go = () => { const t = other.value.trim(); if (t) answer(`其他：${t}`, t); };
    el.querySelector(".q-other button").onclick = go;
    other.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); go(); } };
  }
  return el;
}

/** G11：浏览器接管 — 聚焦面板 / 交还后继续 */
function takeoverCard(c, m) {
  const el = document.createElement("div");
  const answered = !!c.answer;
  el.className = `q-card confirm ${answered ? "answered" : ""}`;
  el.innerHTML = `
    <div class="q-title">接管浏览器</div>
    <div class="q-detail">${esc(c.reason || "需要你完成验证码、SSO 或 passkey 等敏感步骤。完成后把控制权交还给 bot。")}</div>
    ${answered ? `<div class="q-done">${esc(c.answer)}</div>` : `
      <div class="q-btns">
        <button class="primary-btn" data-a="take">接管浏览器</button>
        <button class="ghost-btn" data-a="done">我做完了，继续</button>
      </div>`}`;
  if (answered || m.id == null) { el.querySelectorAll("button").forEach((x) => (x.disabled = true)); return el; }
  el.querySelector('[data-a="take"]').onclick = async () => {
    try {
      await api.browser.show?.(c.botId, true);
      await api.browser.focus?.(c.botId);
    } catch (_) { /* panel may still open via state */ }
    await api.messages.answer(m.sessionId, m.id, c.id, "已接管（在面板里完成后再点「我做完了」）");
    c.answer = "已接管（在面板里完成后再点「我做完了」）";
    // 允许再次点「继续」：重新渲染为仍可 done —— 简化：直接换成 done-only
    el.innerHTML = `
      <div class="q-title">浏览器已交给你</div>
      <div class="q-detail">${esc(c.reason || "")}</div>
      <div class="q-btns"><button class="primary-btn" data-a="done2">我做完了，继续</button></div>`;
    el.querySelector('[data-a="done2"]').onclick = async () => {
      await api.messages.answer(m.sessionId, m.id, c.id, "我做完了，继续");
      c.answer = "我做完了，继续";
      el.replaceWith(takeoverCard(c, m));
      sendAsUser("继续", m);
    };
  };
  el.querySelector('[data-a="done"]').onclick = async () => {
    await api.messages.answer(m.sessionId, m.id, c.id, "我做完了，继续");
    c.answer = "我做完了，继续";
    el.replaceWith(takeoverCard(c, m));
    sendAsUser("继续", m);
  };
  return el;
}

function secretCard(c, m) {
  const el = document.createElement("div");
  el.className = `s-card ${c.saved ? "saved" : ""}`;
  const keyIco = typeof svgIcon === "function" ? svgIcon("key") : "🔑";
  if (c.saved) {
    el.innerHTML = `<span class="s-ico" aria-hidden="true">${keyIco}</span><b>密钥</b><span class="s-dim">已保存 · ${esc(c.label)}</span>`;
    return el;
  }
  el.innerHTML = `
    <div class="s-head"><span class="s-ico" aria-hidden="true">${keyIco}</span><b>${esc(c.label)}</b></div>
    <div class="s-row"><input type="password" placeholder="在这里粘贴，不会出现在聊天记录里" autocomplete="off" /><button class="primary-btn">保存</button></div>
    ${c.note ? `<div class="s-dim">用途：${esc(c.note)}</div>` : ""}
    <div class="s-dim">加密保存在本机钥匙串，所有 bot 都能通过名字 ${esc(c.name)} 使用，看不到内容</div>`;
  const inp = el.querySelector("input");
  const save = async () => {
    const v = inp.value;
    if (!v || m.id == null) return;
    inp.value = "";
    await api.secrets.save(m.sessionId, m.id, c.name, v, c.label);
    c.saved = true;
    el.replaceWith(secretCard(c, m));
    sendAsUser(`已在加密框里填好「${c.label}」`, m);
  };
  el.querySelector("button").onclick = save;
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } };
  return el;
}

function formCard(c, m) {
  const el = document.createElement("div");
  const answered = !!c.answer;
  el.className = `form-card ${answered ? "answered" : ""}`;
  const fields = (c.fields || []).map((f) => {
    const val = answered ? (c.answer[f.key] ?? "") : (f.value ?? "");
    const dis = answered ? "disabled" : "";
    const label = `<span>${esc(f.label)}${f.required ? " *" : ""}</span>`;
    if (f.type === "textarea") {
      return `<label class="form-field">${label}<textarea data-fk="${esc(f.key)}" rows="3" placeholder="${esc(f.placeholder || "")}" ${dis}>${esc(val)}</textarea></label>`;
    }
    return `<label class="form-field">${label}<input data-fk="${esc(f.key)}" type="${f.type === "email" ? "email" : "text"}" value="${esc(val)}" placeholder="${esc(f.placeholder || "")}" ${dis} /></label>`;
  }).join("");
  el.innerHTML = `
    <div class="form-title">${esc(c.title)}</div>
    <div class="form-fields">${fields}</div>
    ${answered
      ? `<div class="q-done">已提交：${esc(Object.entries(c.answer).map(([k, v]) => `${k}=${v}`).join("；"))}</div>`
      : `<div class="actions"><button class="primary-btn" data-submit>${esc(c.submitLabel || "提交")}</button></div>`}`;
  if (answered || m.id == null) return el;
  el.querySelector("[data-submit]").onclick = async () => {
    const answer = {};
    for (const f of c.fields || []) {
      const node = el.querySelector(`[data-fk="${CSS.escape(f.key)}"]`);
      const v = (node?.value ?? "").trim();
      if (f.required && !v) return inlineAlert(`请填写「${f.label}」`);
      answer[f.key] = v;
    }
    await api.messages.formAnswer(m.sessionId, m.id, c.id, answer);
    c.answer = answer;
    el.replaceWith(formCard(c, m));
    const summary = Object.entries(answer).map(([k, v]) => `${k}：${v}`).join("；");
    sendAsUser(`已填写「${c.title}」：${summary}`, m);
  };
  return el;
}

/* ---------- 产出物：图片相册 / 文件卡片 / 大图浏览 / 文件预览 ---------- */
const GALLERY_SHOW = 4;
const TEXT_EXT = /\.(md|markdown|txt|json|ya?ml|csv|tsv|log|js|ts|tsx|jsx|py|swift|dart|kt|java|go|rs|rb|sh|zsh|html|css|xml|plist|toml|ini|env|sql)$/i;
const FILE_ICON_KIND = [
  [/\.(js|ts|tsx|jsx|py|swift|dart|kt|java|go|rs|rb|sh|html|css|sql)$/i, "code"],
  [/\.(json|ya?ml|toml|xml|plist|csv|tsv)$/i, "table"],
  [/\.(zip|tar|gz|rar|7z)$/i, "archive"],
  [/\.(mp4|mov|m4v|webm)$/i, "media"],
  [/\.(mp3|wav|m4a|aac)$/i, "music"],
  [/\.(md|markdown|txt|log|pdf)$/i, "file"],
];
const imgSrc = (b) => b.dataUrl || b.url || (b.path ? fileUrl(b.path) : "");
const fileIcon = (name) => {
  const kind = (FILE_ICON_KIND.find(([re]) => re.test(name)) ?? [null, "file"])[1];
  return typeof svgIcon === "function" ? svgIcon(kind) : "📄";
};

function renderMedia(media) {
  const box = document.createElement("div");
  box.className = "msg-media";
  const images = media.filter((b) => b.type === "image" && imgSrc(b));
  if (images.length) {
    const count = images.length;
    const g = document.createElement("div");
    g.className = `gallery n${Math.min(count, GALLERY_SHOW)}`;
    images.slice(0, GALLERY_SHOW).forEach((b, i) => {
      const cell = document.createElement("div");
      cell.className = "g-cell";
      cell.setAttribute("role", "button");
      cell.setAttribute("tabindex", "0");
      const rawAlt = String(b.alt || "").trim();
      const label = rawAlt && rawAlt.toLowerCase() !== "image" ? rawAlt : (b.path ? b.path.split("/").pop() : "图片");
      cell.title = label;
      const src = imgSrc(b);
      cell.innerHTML = `
        <img src="${esc(src)}" alt="${esc(label)}" loading="lazy" />
        <div class="g-ops" aria-label="图片操作">
          <button type="button" class="g-op" data-iop="zoom" title="放大预览" aria-label="放大预览">${typeof svgIcon === "function" ? svgIcon("search") : "放大"}</button>
          <button type="button" class="g-op" data-iop="edit" title="交给 Bot 修改这张图" aria-label="改这张图">${typeof svgIcon === "function" ? svgIcon("edit") : "改图"}</button>
          ${b.path ? `<button type="button" class="g-op" data-iop="reveal" title="在访达中显示" aria-label="访达">${typeof svgIcon === "function" ? svgIcon("file") : "访达"}</button>` : ""}
        </div>`;
      const imgEl = cell.querySelector("img");
      imgEl.addEventListener("error", () => {
        cell.classList.add("is-broken");
        imgEl.style.display = "none";
        if (!cell.querySelector(".g-broken")) {
          cell.insertAdjacentHTML("beforeend", `<div class="g-broken"><span>图片加载失败</span><em>${esc(label)}</em></div>`);
        }
      });
      if (count === 1 && rawAlt && rawAlt.toLowerCase() !== "image" && rawAlt.length <= 60) {
        cell.insertAdjacentHTML("beforeend", `<div class="g-cap">${esc(rawAlt)}</div>`);
      }
      const more = count - GALLERY_SHOW;
      if (i === GALLERY_SHOW - 1 && more > 0) cell.insertAdjacentHTML("beforeend", `<span class="g-more">+${more}</span>`);
      cell.onclick = (e) => {
        const op = e.target.closest("[data-iop]")?.dataset.iop;
        if (op === "edit") {
          e.stopPropagation();
          addPending(b.path ? { type: "image", path: b.path, alt: label } : { type: "image", dataUrl: b.dataUrl, alt: label });
          const inp = $("#input");
          if (inp) { inp.value = "把这张图改成："; inp.focus(); }
          return;
        }
        if (op === "reveal" && b.path) {
          e.stopPropagation();
          api.system.reveal(b.path);
          return;
        }
        openLightbox(images, i);
      };
      cell.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLightbox(images, i); }
      };
      g.appendChild(cell);
    });
    box.appendChild(g);
  }
  media.filter((b) => b.type === "file").forEach((b) => box.appendChild(fileCard(b)));
  media.filter((b) => b.type === "audio" && b.path).forEach((b) => {
    const a = document.createElement("audio");
    a.className = "msg-audio";
    a.controls = true;
    a.preload = "metadata";
    a.src = fileUrl(b.path);
    box.appendChild(a);
  });
  return box;
}

function fileCard(b) {
  const name = b.name || b.path.split("/").pop();
  const el = document.createElement("div");
  el.className = "f-card";
  el.title = b.path;
  el.innerHTML = `<div class="f-icon">${fileIcon(name)}</div>
    <div class="f-main"><div class="f-name">${esc(name)}</div><div class="f-sub">${[b.size != null ? formatBytes(b.size) : "", b.chars ? `${b.chars.toLocaleString()} 字` : "", b.error ? "读不出内容" : ""].filter(Boolean).join(" · ")}</div></div>
    <div class="f-ops"><button data-op="open" title="用默认应用打开">打开</button><button data-op="reveal" title="在访达中显示">访达</button></div>`;
  el.onclick = (e) => {
    const op = e.target.closest("button")?.dataset.op;
    if (op === "open") return api.system.openPath(b.path);
    if (op === "reveal") return api.system.reveal(b.path);
    if (TEXT_EXT.test(name)) openInWorkbench(b.path, name);
    else if (b.textPath) openInWorkbench(b.textPath, `${name} · 文字`);
    else api.system.openPath(b.path);
  };
  return el;
}

function openLightbox(images, start) {
  let i = start;
  const lb = document.createElement("div");
  lb.className = "lightbox";
  lb.setAttribute("role", "dialog");
  lb.setAttribute("aria-modal", "true");
  lb.setAttribute("aria-label", "图片");
  lb.innerHTML = `
    <div class="lb-bar"><span class="lb-name"></span><span class="lb-idx"></span>
      <span class="lb-ops"><button data-op="edit" title="把这张图交给 bot 修改">改这张图</button><button data-op="open">打开</button><button data-op="reveal">访达</button><button data-op="close" aria-label="关闭" title="关闭">关闭</button></span></div>
    <button class="lb-nav prev" aria-label="上一张">‹</button><img class="lb-img" alt="" /><button class="lb-nav next" aria-label="下一张">›</button>
    <div class="lb-strip">${images.map((b, k) => `<img data-k="${k}" src="${esc(imgSrc(b))}" loading="lazy" />`).join("")}</div>`;
  const app = document.getElementById("app");
  const prevHidden = app?.getAttribute("aria-hidden");
  const prevInert = !!app?.inert;
  if (app) {
    app.setAttribute("aria-hidden", "true");
    try { app.inert = true; } catch { /* */ }
  }
  const show = () => {
    const b = images[i];
    const lbImg = lb.querySelector(".lb-img");
    lbImg.classList.remove("zoomed");
    lbImg.src = imgSrc(b);
    lb.querySelector(".lb-name").textContent = b.alt || (b.path ? b.path.split("/").pop() : "图片");
    lb.querySelector(".lb-idx").textContent = images.length > 1 ? `${i + 1} / ${images.length}` : "";
    const strip = lb.querySelector(".lb-strip");
    if (strip) strip.style.display = images.length > 1 ? "" : "none";
    lb.querySelectorAll(".lb-strip img").forEach((t, k) => t.classList.toggle("on", k === i));
    lb.querySelector(".lb-strip img.on")?.scrollIntoView({ block: "nearest", inline: "center" });
    lb.querySelector("[data-op=open]").style.display = lb.querySelector("[data-op=reveal]").style.display = b.path ? "" : "none";
    lb.querySelectorAll(".lb-nav").forEach((n) => (n.style.visibility = images.length > 1 ? "" : "hidden"));
  };
  const go = (d) => { i = (i + d + images.length) % images.length; show(); };
  const close = () => {
    lb.remove();
    document.removeEventListener("keydown", onKey, true);
    if (app) {
      if (prevHidden == null) app.removeAttribute("aria-hidden");
      else app.setAttribute("aria-hidden", prevHidden);
      try { app.inert = prevInert; } catch { /* */ }
    }
  };
  const onKey = (e) => {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === "ArrowRight") go(1);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  lb.onclick = (e) => {
    const op = e.target.closest("button")?.dataset.op;
    if (op === "close" || e.target === lb) return close();
    if (e.target.classList.contains("lb-img")) {
      e.target.classList.toggle("zoomed");
      return;
    }
    if (op === "open") return api.system.openPath(images[i].path);
    if (op === "edit") {
      const b = images[i];
      close();
      addPending(b.path ? { type: "image", path: b.path, alt: b.alt || b.path.split("/").pop() } : { type: "image", dataUrl: b.dataUrl, alt: b.alt || "图片" });
      $("#input").value = "把这张图改成：";
      $("#input").focus();
      return;
    }
    if (op === "reveal") return api.system.reveal(images[i].path);
    if (e.target.classList.contains("prev")) return go(-1);
    if (e.target.classList.contains("next")) return go(1);
    if (e.target.dataset.k) { i = Number(e.target.dataset.k); show(); }
  };
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(lb);
  show();
  lb.querySelector("[data-op=close]")?.focus();
}

// Markdown 内联图片（img.msg-img）点击同样进入大图灯箱
document.getElementById("messages")?.addEventListener("click", (e) => {
  const img = e.target.closest("img.msg-img");
  if (!img || !img.src) return;
  openLightbox([{ type: "image", url: img.src, alt: img.alt || "图片" }], 0);
});

/** 委派 stages：取消行划掉（非当前终态） */
function shouldStrikeDelegateStage(stage, stages, index) {
  if (stage?.phase !== "cancelled") return false;
  const final = stages[stages.length - 1];
  if (!final) return false;
  if (final.phase === "cancelled" && index === stages.length - 1) return false;
  return true;
}

function delegateStagesOf(m, raw) {
  const d = m?.meta?.delegate;
  if (!d) return [];
  if (Array.isArray(d.stages) && d.stages.length) return d.stages;
  const text = String(raw || "").trim() || `已交给 ${d.to || ""}`;
  return [{ phase: d.phase || "sent", text, at: m.createdAt || Date.now() }];
}

function delegateStagesHtml(stages) {
  if (!stages?.length) return "";
  // 标题已是「已交给…」时，列表从后续阶段起，避免重复
  const start = stages.length > 1 && stages[0].phase === "sent" ? 1 : 0;
  const items = stages.slice(start).map((s, j) => {
    const i = j + start;
    const struck = shouldStrikeDelegateStage(s, stages, i);
    const last = i === stages.length - 1;
    const ph = s.phase || "";
    return `<li class="hs-stage hs-stage-${esc(ph)}${struck ? " struck" : ""}${last ? " on" : ""}">${esc(String(s.text || "").slice(0, 200))}</li>`;
  }).join("");
  return items ? `<ul class="hs-stages">${items}</ul>` : "";
}

function delegateFootLabel(phase) {
  if (phase === "sent") return typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
  if (phase === "cancelled") return "已取消";
  if (phase === "failed") return typeof statusLabelOf === "function" ? statusLabelOf("error") : "失败";
  if (phase === "replied") return "已回来";
  return "";
}

/** 渲染前折叠相邻同目标委派散行 → 一张卡（legacy + 续写） */
function foldDelegateTrailMessages(msgs) {
  const out = [];
  const terminal = (p) => p === "replied" || p === "failed";
  for (const m of msgs) {
    const d = m?.meta?.delegate;
    const prev = out.at(-1);
    const pd = prev?.meta?.delegate;
    if (
      m.kind === "event" && d && prev?.kind === "event" && pd
      && pd.to === d.to
      && !terminal(pd.phase)
      && !(d.phase === "sent" && pd.phase === "sent")
      && (d.phase === "cancelled" || d.phase === "replied" || d.phase === "failed" || d.phase === "sent")
    ) {
      const prevStages = delegateStagesOf(prev, prev.content);
      const more = Array.isArray(d.stages) && d.stages.length
        ? d.stages
        : [{ phase: d.phase, text: String(m.content || ""), at: m.createdAt || Date.now() }];
      const stages = [...prevStages, ...more];
      out[out.length - 1] = {
        ...prev,
        content: stages.map((s) => s.text).filter(Boolean).join("\n"),
        meta: {
          ...prev.meta,
          delegate: { to: d.to, phase: d.phase, runId: pd.runId || d.runId, stages },
        },
      };
      continue;
    }
    out.push(m);
  }
  return out;
}
if (typeof window !== "undefined") window.foldDelegateTrailMessages = foldDelegateTrailMessages;

/** G13：事件 → 结构块种类 */
function classifyEventBlock(m, raw) {
  const t = String(raw || "");
  const tag = m?.meta?.tag;
  if (tag === "call-summary" || /^通话结束/.test(t)) return { kind: "voice_summary", title: "通话结束", deny: false };
  if (m?.meta?.scheduled || /^例行/.test(t) || /没有新内容/.test(t) || /已跑完/.test(t)) {
    // 一行结论 + 可选「查看这次运行」：走扁条，不进胖卡/旧胶囊
    return { kind: "routine_result", title: t.split(/[·\n]/)[0].slice(0, 40) || "例行", deny: false, compact: true };
  }
  if (/^🔐/.test(t) || /已允许|已拒绝|批准了|拒绝了|语音决定/.test(t)) {
    return {
      kind: "consent_result",
      title: t.slice(0, 160),
      deny: /拒绝|deny/i.test(t),
      compact: true,
    };
  }
  // 委派：有 meta.delegate 一律走 delegate 卡（含取消/失败终态），避免拆成散 cancelled
  if (m?.meta?.delegate) {
    const stages = delegateStagesOf(m, t);
    const to = m.meta.delegate.to || "";
    const title = stages.find((s) => s.phase === "sent")?.text || (to ? `已交给 ${to}` : t.slice(0, 160));
    return {
      kind: "delegate",
      title,
      deny: m.meta.delegate.phase === "failed",
      compact: stages.length <= 1 && m.meta.delegate.phase === "sent",
      stages,
      phase: m.meta.delegate.phase,
    };
  }
  if (/已交给|交给了|第二意见|bot\.ask/.test(t)) {
    return { kind: "delegate", title: t.slice(0, 160), deny: false, compact: true };
  }
  if (/已取消|已停止|用户停止|Stopped/.test(t)) {
    return { kind: "cancelled", title: t.slice(0, 160), deny: false, compact: true };
  }
  // 群聊接力结束 / 停住：一行轻提示，不当大卡
  if (/接力结束|接力停住|发起的接力/.test(t)) {
    return { kind: "notice", title: t.slice(0, 160), deny: false, compact: true };
  }
  return { kind: "notice", title: t.slice(0, 160) || "系统", deny: false, compact: true };
}
function structureBlockHtml(cls, raw, extraHtml = "") {
  const text = String(raw || "");
  const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
  const stages = cls.stages || [];
  const multi = cls.kind === "delegate" && stages.length > 1;
  const compact = !multi && (!!cls.compact || cls.kind === "notice");
  let title = cls.title || lines[0] || "系统";
  let sub = "";
  if (!compact && !multi) {
    sub = lines.length > 1 ? lines.slice(1).join(" · ") : (lines[0] !== title ? lines[0] : "");
  } else if (compact) {
    // 紧凑：整段原文一行；批准/拒绝去掉 🔐，左侧色点已够
    title = (text || title).replace(/\s+/g, " ").trim()
      .replace(/^🔐\s*/, "")
      .slice(0, 160);
  }
  const deny = cls.deny ? " hs-deny" : "";
  const settle = cls.kind === "consent_result" ? " hs-settle" : "";
  const compactCls = compact ? " hs-compact" : "";
  const phaseCls = cls.kind === "delegate" && cls.phase ? ` hs-phase-${esc(cls.phase)}` : "";
  const stagesBlock = multi ? delegateStagesHtml(stages) : "";
  const foot = multi ? delegateFootLabel(cls.phase) : "";
  return `<div class="bubble hs-block hs-${esc(cls.kind)}${deny}${settle}${compactCls}${phaseCls}">
    <div class="hs-body">
      <div class="hs-title">${esc(title)}</div>
      ${sub && sub !== title ? `<div class="hs-sub">${esc(sub.slice(0, 220))}</div>` : ""}
      ${stagesBlock}
      ${foot ? `<div class="hs-foot">${esc(foot)}</div>` : ""}
      ${extraHtml ? `<div class="hs-extra">${extraHtml}</div>` : ""}
    </div>
  </div>`;
}

function makeMsgEl(m) {
  const wrapper = document.createElement("div");
  wrapper.dataset.id = m.id ?? "";
  wrapper.dataset.ts = m.createdAt ?? "";
  if (m.kind === "event") {
    const routine = !!m.meta?.scheduled;
    wrapper.className = "msg sys" + (routine ? " routine-evt" : "");
    const raw = typeof m.content === "string" ? m.content : msgText(m);
    const runLink = m.meta?.runSessionId
      ? ` <a class="ref ref-session" data-ref="session" data-id="${esc(m.meta.runSessionId)}" href="#">查看这次运行</a>`
      : "";
    const backLink = m.meta?.returnTo
      ? ` <a class="ref ref-session" data-ref="session" data-id="${esc(m.meta.returnTo)}" href="#">回到结果</a>`
      : "";
    wrapper.innerHTML = structureBlockHtml(classifyEventBlock(m, raw), raw, `${runLink}${backLink}`);
    return wrapper;
  }
  if (m.meta?.tag === "group-welcome" || m.from === "system") {
    wrapper.className = "msg sys group-welcome";
    wrapper.innerHTML = `<div class="bubble">${mentionLinks(renderMarkdown(esc(typeof m.content === "string" ? m.content : msgText(m))))}</div>`;
    return wrapper;
  }
  const blocks = Array.isArray(m.content) ? m.content : null;
  const media = blocks ? blocks.filter((b) => b.type === "image" || b.type === "file" || b.type === "audio") : [];
  const cards = blocks ? blocks.filter((b) => b.type === "choice" || b.type === "secret" || b.type === "form" || b.type === "conclusion" || b.type === "routine" || b.type === "takeover") : [];
  const sources = blocks?.find((b) => b.type === "sources")?.items ?? [];
  const rest = blocks ? blocks.filter((b) => !["image", "file", "audio", "choice", "secret", "conclusion", "routine", "sources"].includes(b.type)) : null;
  // Webhook 入站：左对齐入站卡（对齐 Grok），不是用户右侧绿泡；兼容旧数据 from=user + meta.webhook
  const isInbound = m.from === "webhook" || m.from === "inbound" || (!!m.meta?.webhook && m.role === "user");
  const isRoutine = !!m.meta?.scheduled && !isInbound;
  const isUser = m.from === "user" && !isInbound;
  const sender = botById(m.from);
  const showWho = !isUser && !isInbound && (m.kind === "bot-to-bot" || !currentBot || m.from !== currentBot.id);
  const failed = !isUser && !isInbound && /^❌/.test(typeof m.content === "string" ? m.content : msgText(m));
  wrapper.className = "msg " + (isInbound ? "inbound" : isUser ? "user" : "bot")
    + (isInbound && m.meta?.priority === "urgent" ? " urgent" : "")
    + (isRoutine ? " routine" : "")
    + (m.meta?.tag ? ` ${m.meta.tag}` : "")
    + (failed ? " fail" : "");
  const inner = rest ? renderSegments(rest, sources) : `<div class="bubble">${mentionLinks(renderMarkdown(esc(stripBoardLine(m.content))))}</div>`;
  const meta = m.meta ? [m.meta.model, m.meta.latencyMs != null ? fmtLatency(m.meta.latencyMs) : "", m.meta.tokensUsed ? fmtTok(m.meta.tokensUsed) + " 用量" : "", m.meta.usage?.calls > 1 ? `${m.meta.usage.calls} 次模型调用` : "", m.meta.usage?.cached && m.meta.usage.input ? `缓存命中 ${Math.round((m.meta.usage.cached / m.meta.usage.input) * 100)}%` : ""].filter(Boolean).join(" · ") : "";
  const inboundWho = isInbound
    ? `<div class="who"><span class="who-hook">入站</span>${m.meta?.priority === "urgent" ? `<span class="who-tag urgent">紧急</span>` : `<span class="who-tag">普通</span>`}</div>`
    : "";
  // 例行结果：对齐 Grok Routines in transcript，始终标「例行」+ 任务名；可跳到执行会话
  const routineWho = isRoutine
    ? `<div class="who"><span class="who-hook">例行</span><span class="who-tag routine">${esc(m.meta.scheduled)}</span>${m.meta.runSessionId ? `<a class="ref ref-session who-run" data-ref="session" data-id="${esc(m.meta.runSessionId)}" href="#">查看这次运行</a>` : ""}</div>`
    : "";
  wrapper.innerHTML = `${inboundWho}${routineWho}${showWho ? whoHtml(sender?.name ?? m.from, m.meta, sender) : ""}${inner}<div class="msg-meta">${esc([m.createdAt ? fmtTime(m.createdAt) : "", meta].filter(Boolean).join(" · "))}</div>`;
  if (media.length) wrapper.insertBefore(renderMedia(media), wrapper.querySelector(".msg-meta"));
  const turnCps = blocks ? blocks.filter((b) => b.type === "tool_call" && b.checkpoint).map((b) => b.checkpoint) : [];
  if (turnCps.length >= 2 || (turnCps.length === 1 && (turnCps[0].added + turnCps[0].removed) >= 8)) {
    wrapper.insertBefore(turnDiffBar(turnCps), wrapper.querySelector(".msg-meta"));
  }
  if (sources.length) wrapper.insertBefore(sourcesStrip(sources), wrapper.querySelector(".msg-meta"));
  cards.forEach((c) => wrapper.insertBefore(
    c.type === "choice" ? choiceCard(c, m)
      : c.type === "secret" ? secretCard(c, m)
      : c.type === "form" ? formCard(c, m)
      : c.type === "routine" ? routineCard(c, m)
      : c.type === "takeover" ? takeoverCard(c, m)
      : conclusionCard(c, m),
    wrapper.querySelector(".msg-meta"),
  ));
  decorateCode(wrapper);
  attachMsgActions(wrapper, m);
  return wrapper;
}

/** 本轮多文件变更汇总条 + 统一审查/批量撤销抽屉（Turn Diff Drawer） */
function turnDiffBar(cps) {
  const el = document.createElement("div");
  el.className = "turn-diff-bar";
  const uniqueFiles = [...new Set(cps.map((c) => c.path))];
  const totalAdd = cps.reduce((n, c) => n + (Number(c.added) || 0), 0);
  const totalDel = cps.reduce((n, c) => n + (Number(c.removed) || 0), 0);
  const ico = typeof svgIcon === "function" ? svgIcon("file") : "";
  el.innerHTML = `
    <span class="td-ico">${ico}</span>
    <span class="td-title">本轮改动 <b>${uniqueFiles.length}</b> 个文件</span>
    <span class="tt-stat-pill"><span class="tt-add">+${totalAdd}</span> <span class="tt-del">-${totalDel}</span></span>
    <span class="td-ops">
      <button type="button" class="td-btn" data-td="review">统一审查 Diff</button>
      <button type="button" class="td-btn td-undo-all" data-td="undoAll">全部撤销</button>
    </span>`;
  el.querySelector('[data-td="review"]').onclick = () => openTurnDiffDrawer(cps);
  el.querySelector('[data-td="undoAll"]').onclick = async (e) => {
    const btn = e.currentTarget;
    if (!api.checkpoints?.undoBatch) return;
    if (!confirm(`确定将本轮改动的 ${uniqueFiles.length} 个文件全部还原到修改前的版本？`)) return;
    btn.disabled = true;
    btn.textContent = "还原中…";
    const r = await api.checkpoints.undoBatch(cps.map((c) => c.id)).catch((err) => ({ ok: false, error: err?.message }));
    if (r?.ok) {
      btn.textContent = "已全部还原";
      if (typeof studioToast === "function") studioToast(`已批量撤销 ${uniqueFiles.length} 个文件的改动`, "ok");
    } else {
      btn.disabled = false;
      btn.textContent = "全部撤销";
      if (typeof studioToast === "function") studioToast("部分文件还原失败，请在审查抽屉查看", "warn");
    }
  };
  return el;
}

function openTurnDiffDrawer(cps) {
  const ico = typeof svgIcon === "function" ? svgIcon("file") : "改";
  const uniqueFiles = [...new Set(cps.map((c) => c.path))];
  const totalAdd = cps.reduce((n, c) => n + (Number(c.added) || 0), 0);
  const totalDel = cps.reduce((n, c) => n + (Number(c.removed) || 0), 0);
  const modal = sheet({
    icon: ico,
    title: `本轮文件变更审查（${uniqueFiles.length} 个文件）`,
    sub: `共 +${totalAdd} / -${totalDel} 行 · 可逐个还原或一键全部撤销`,
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <div style="display:flex;justify-content:flex-end;margin-bottom:10px;gap:8px">
      <button type="button" class="primary-btn" id="td-drawer-undo-all">一键全部撤销（${cps.length} 处）</button>
    </div>
    <div class="td-drawer-list">${cps.map((cp, idx) => `
      <div class="td-file-card">
        <div class="td-file-head">
          <span class="td-file-name" title="${esc(cp.path)}">${esc(cp.path.split("/").slice(-2).join("/"))}</span>
          <span class="tt-stat-pill"><span class="tt-add">+${Number(cp.added) || 0}</span> <span class="tt-del">-${Number(cp.removed) || 0}</span></span>
          <button type="button" class="tt-undo-btn" data-cp-undo="${esc(cp.id)}">${cp.existed ? "还原此文件" : "删除新建"}</button>
        </div>
        <div class="tt-diff-lines">${(cp.diffLines || []).map((ln) => {
          const k = ln[0] === "+" ? "add" : ln[0] === "-" ? "del" : "ctx";
          return `<div class="dl dl-${k}">${esc(ln)}</div>`;
        }).join("")}</div>
      </div>`).join("")}</div>`;
  body.querySelector("#td-drawer-undo-all").onclick = async (e) => {
    const btn = e.currentTarget;
    if (!confirm("确定按逆序撤销本轮所有文件改动？")) return;
    btn.disabled = true;
    btn.textContent = "批量撤销中…";
    const r = await api.checkpoints.undoBatch(cps.map((c) => c.id));
    btn.textContent = r?.ok ? "已全部还原 ✓" : "部分还原失败";
    if (typeof studioToast === "function") studioToast(r?.ok ? "已全部还原到修改前版本" : "部分文件未能还原", r?.ok ? "ok" : "warn");
  };
}

/** 联网来源：一行「N 个来源」+ 站点徽标栈，点开看列表 */
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
function sourcesStrip(items) {
  const el = document.createElement("div");
  el.className = "src-strip";
  const hosts = [...new Set(items.map((s) => hostOf(s.url)))];
  const globeIco = typeof svgIcon === "function" ? svgIcon("globe") : "";
  const arrowIco = typeof svgIcon === "function" ? svgIcon("chevronRight") : "›";
  const badges = hosts.slice(0, 3).map((h) => {
    const ch = (h.replace(/^[^a-zA-Z0-9\u4e00-\u9fa5]+/, "")[0] || "W").toUpperCase();
    return `<span class="src-badge" title="${esc(h)}">${esc(ch)}</span>`;
  }).join("");
  el.innerHTML = `
    <button type="button" class="src-chip" aria-expanded="false"><span class="src-ico">${globeIco}</span><span class="src-badges">${badges}</span><span class="src-count">${items.length} 个来源</span><span class="src-hosts">${esc(hosts.slice(0, 3).join(" · "))}${hosts.length > 3 ? " …" : ""}</span><span class="src-arrow">${arrowIco}</span></button>
    <div class="src-list hidden">${items.map((s, i) => `
      <a class="src-item" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.url)}">
        <span class="src-n">${i + 1}</span>
        <span class="src-main"><span class="src-title">${esc(s.title || s.url)}</span><span class="src-host">${esc(hostOf(s.url))}</span>${s.snippet ? `<span class="src-snip">${esc(s.snippet)}</span>` : ""}</span>
      </a>`).join("")}</div>`;
  const chip = el.querySelector(".src-chip");
  chip.onclick = () => {
    const open = el.classList.toggle("open");
    el.querySelector(".src-list").classList.toggle("hidden", !open);
    chip.setAttribute("aria-expanded", String(open));
  };
  return el;
}

/** 追问建议：挂在会话最后一条回复下；群聊欢迎房也可用（开场模板） */
function showSuggestions(msgEl, list) {
  document.querySelectorAll("#messages .sugg").forEach((x) => x.remove());
  if (!msgEl || !list?.length) return;
  const box = document.createElement("div");
  box.className = "sugg";
  const ico = typeof svgIcon === "function" ? svgIcon("sparkle") : "↗";
  box.innerHTML = list.map((s) => `<button type="button"><span class="sugg-ico">${ico}</span><span class="sugg-txt">${esc(s)}</span></button>`).join("");
  box.querySelectorAll("button").forEach((btn, i) => (btn.onclick = () => {
    if (pending.has(currentSession)) return;
    box.remove();
    setComposerInput(list[i]);
    send();
  }));
  (msgEl.classList.contains("msg-group") ? msgEl.lastElementChild ?? msgEl : msgEl).appendChild(box);
  followMessages();
}

/** 发言人一行：群聊里标出在回应谁（A → B / → 你），主持人小结和结论单独标注 */
function whoHtml(name, meta, bot) {
  const tag = meta?.tag === "summary" ? `<span class="who-tag">主持人小结</span>` : meta?.tag === "conclusion" ? `<span class="who-tag">讨论结论</span>` : "";
  const to = meta?.replyTo === "user" ? "你" : meta?.replyTo ? botById(meta.replyTo)?.name ?? "" : "";
  const av = currentGroup && bot ? `<span class="who-av${isBusy(bot.id, true) ? " busy" : ""}" data-av-bot="${esc(bot.id)}" data-av-group>${avatarHtml(bot)}</span>` : "";
  return `<div class="who">${av}${esc(name)}${currentGroup && to ? `<span class="who-to"> → ${esc(to)}</span>` : ""}${tag}</div>`;
}

/** 打开右侧详情并滚到对应例行（详情已开时也要有可见反馈） */
async function openRoutineInDetails(taskId, name) {
  if (!currentBot) {
    if (typeof tasksFlow === "function") return tasksFlow();
    return;
  }
  detailsTab = "info";
  toggleDetails(true);
  await renderDetails(currentBot);
  await new Promise((r) => requestAnimationFrame(r));
  const cards = [...document.querySelectorAll("#details .routine-card")];
  const hit = (taskId && cards.find((el) => el.dataset.task === taskId))
    || (name && cards.find((el) => el.querySelector(".c-title")?.textContent?.includes(name)))
    || cards[0];
  if (!hit) {
    if (typeof tasksFlow === "function") tasksFlow();
    return;
  }
  hit.scrollIntoView({ behavior: "smooth", block: "nearest" });
  hit.classList.add("flash-hit");
  setTimeout(() => hit.classList.remove("flash-hit"), 1600);
}

/** 例行卡：创建后出现在对话里（对齐 Grok）；可试跑 / 暂停 / 打开详情 */
function routineCard(c, m) {
  const el = document.createElement("div");
  el.className = "rt-card";
  const on = c.enabled !== false;
  el.innerHTML = `
    <div class="rt-head"><span class="rt-title">例行 · ${esc(c.name)}</span>${on ? "" : `<span class="who-tag">已暂停</span>`}</div>
    ${c.when ? `<div class="rt-when">${esc(c.when)}</div>` : ""}
    <div class="rt-ops">
      <button class="ghost-btn" data-a="run" title="立即试跑">试跑</button>
      <button class="ghost-btn" data-a="toggle">${on ? "暂停" : "启用"}</button>
      <button class="ghost-btn" data-a="open">打开</button>
    </div>`;
  el.querySelectorAll("[data-a]").forEach((btn) => (btn.onclick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const a = btn.dataset.a;
    try {
      if (a === "run") {
        btn.disabled = true;
        btn.textContent = "…";
        await api.tasks.runNow(c.taskId);
        btn.textContent = "试跑";
        btn.disabled = false;
      } else if (a === "toggle") {
        const next = !on;
        await api.tasks.setEnabled(c.taskId, next);
        c.enabled = next;
        el.replaceWith(routineCard(c, m));
        if (currentBot) renderDetails(currentBot);
      } else if (a === "open") {
        await openRoutineInDetails(c.taskId, c.name);
      }
    } catch (err) {
      btn.disabled = false;
      inlineAlert(errText(err));
    }
  }));
  return el;
}

/** 讨论结论卡片：总结 / 决定 / 任务（可勾选、可分派执行）/ 待定问题 */
function conclusionCard(c, m) {
  const el = document.createElement("div");
  el.className = "cc-card";
  const canAct = m.id != null && currentGroup;
  const todo = c.tasks.map((t, i) => (!t.dispatched && t.ownerId && botById(t.ownerId) ? i : -1)).filter((i) => i >= 0);
  el.innerHTML = `
    <div class="cc-head">讨论结论</div>
    ${c.summary ? `<div class="cc-sum">${esc(c.summary)}</div>` : ""}
    ${c.decisions.length ? `<div class="cc-sec"><h5>决定了什么</h5><ul>${c.decisions.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>` : ""}
    ${c.tasks.length ? `<div class="cc-sec"><h5>谁负责</h5>${c.tasks.map((t, i) => `
      <div class="cc-task ${t.done ? "done" : ""}">
        <input type="checkbox" data-done="${i}" ${t.done ? "checked" : ""} ${canAct ? "" : "disabled"} />
        <span class="cc-owner">${esc(t.owner)}</span><span class="cc-text">${esc(t.task)}</span>
        ${t.dispatched ? `<span class="cc-st">已分派</span>` : canAct && t.ownerId && botById(t.ownerId) ? `<button class="ghost-btn" data-go="${i}">分派执行</button>` : ""}
      </div>`).join("")}</div>` : ""}
    ${c.open?.length ? `<div class="cc-sec"><h5>还没定</h5><ul>${c.open.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>` : ""}
    ${canAct && todo.length > 1 ? `<div class="cc-ops"><button class="primary-btn" data-go="all">全部分派执行</button></div>` : ""}`;
  el.querySelectorAll("[data-done]").forEach((cb) => (cb.onchange = async () => {
    const i = Number(cb.dataset.done);
    await api.groups.taskDone(m.sessionId, m.id, i, cb.checked);
    c.tasks[i].done = cb.checked;
    cb.closest(".cc-task").classList.toggle("done", cb.checked);
  }));
  el.querySelectorAll("[data-go]").forEach((btn) => (btn.onclick = () => {
    if (pending.has(m.sessionId)) return;
    const idx = btn.dataset.go === "all" ? todo : [Number(btn.dataset.go)];
    const first = botById(c.tasks[idx[0]].ownerId);
    const g = currentGroup;
    streamReply({ sid: m.sessionId, run: () => api.groups.dispatch(g.id, m.sessionId, m.id, idx), firstBot: first, firstKey: first ? `${first.id}:d1` : undefined });
  }));
  return el;
}

function appendMsg(m) {
  const box = $("#messages");
  const ts = Number(m.createdAt) || 0;
  const lastTs = Number(box.dataset.lastTs) || 0;
  if (ts && (!lastTs || ts - lastTs > 10 * 60_000)) {
    const sep = document.createElement("div");
    sep.className = "time-sep";
    sep.textContent = fmtTime(ts);
    box.appendChild(sep);
  }
  if (ts) box.dataset.lastTs = String(ts);
  // 新的用户或助手发言才作废未答选项卡。同轮补上的批准记录是 event，不能把刚问出来的卡立刻过期。
  if (m.kind !== "event") expireOpenChoiceCardsInView();
  const el = makeMsgEl(m);
  box.appendChild(el);
  followMessages();
  return el;
}

/** 把对话里仍可点的旧选项卡改成过期态（不改落盘，只影响本屏） */
function expireOpenChoiceCardsInView() {
  document.querySelectorAll("#messages .q-card:not(.answered):not(.expired)").forEach((card) => {
    card.classList.add("expired");
    card.querySelectorAll("button, input").forEach((x) => { x.disabled = true; });
    card.querySelector(".q-other")?.remove();
    if (!card.querySelector(".q-done")) {
      const tip = document.createElement("div");
      tip.className = "q-done";
      tip.textContent = "已过期（会话已继续）";
      card.appendChild(tip);
    }
  });
  if (typeof window.refreshInboxPanel === "function") void window.refreshInboxPanel();
}

/** 进行中的回复：sessionId → 该轮的界面节点（用户消息、bot 间往来、流式气泡），切走再切回来可重新挂上 */
const pending = new Map();
/** 忙时发送队列：sessionId → [{ text, rich, replyBot }]；处理完上一条后发送（非云睡醒） */
const sendQueue = new Map();
/** 等待用户处理的授权请求：id → { req, inline 会话内卡片, float 右下角浮卡 } */
const consents = new Map();

/** 防止 Enter+点击 / 连击在 pending 挂上之前重入，乐观气泡打两份 */
let sendBusy = false;
async function send() {
  if (!pending.has(currentSession) && sessionRunningHere()) {
    const typed = !!$("#input")?.value.trim() || (typeof pendingAtt !== "undefined" && pendingAtt.length > 0);
    if (!typed) return api.chat.cancel(currentSession);
    await api.chat.cancel(currentSession);
  }
  if (pending.has(currentSession)) {
    if (currentGroup && $("#input").value.trim()) return interject(currentGroup, currentSession);
    // 单聊忙时：有输入 = steer（打断当前轮，立刻按新话重开）；空发送 = 仅停止
    const queuedText = $("#input").value.trim();
    if (queuedText || pendingAtt.length) {
      const text = queuedText;
      $("#input").value = "";
      inputEl.style.height = "auto";
      if (typeof clearChatDraft === "function") clearChatDraft(currentSession);
      const rich = pendingAtt.length ? [{ type: "text", text }, ...pendingAtt] : text;
      clearPending();
      const sid = currentSession;
      const q = sendQueue.get(sid) || [];
      q.unshift({ text, rich, replyBot: currentBot });
      sendQueue.set(sid, q);
      void api.chat.cancel(sid);
      const tip = document.createElement("div");
      tip.className = "hint queue-tip";
      tip.textContent = "已插话：停下当前回复，按你的新指示继续";
      $("#messages")?.append(tip);
      setTimeout(() => tip.remove(), 2500);
      setSending();
      return;
    }
    return api.chat.cancel(currentSession);
  }
  const text = $("#input").value.trim();
  if (!text && !pendingAtt.length) {
    if ((currentBot || currentGroup) && typeof showInlineError === "function") {
      showInlineError("dock", "先写一句再发送");
      $("#input")?.focus();
    }
    return;
  }
  if (!currentBot && !currentGroup) return;
  if (typeof clearInlineError === "function") clearInlineError("dock");
  if (sendBusy) return;
  sendBusy = true;
  const draftSid = currentSession;
  $("#input").value = "";
  inputEl.style.height = "auto";
  if (typeof clearChatDraft === "function") clearChatDraft(draftSid);
  const rich = pendingAtt.length ? [{ type: "text", text }, ...pendingAtt] : text;
  clearPending();
  try {
    if (currentGroup) return await sendGroup(currentGroup, rich, text);
    // @组名 → 群组广播（G4）
    const groups = await api.groups.list();
    const gMatch = text.match(/^@([\p{L}\p{N}_\-\u4e00-\u9fa5]+)\s+([\s\S]+)/u);
    const g = gMatch ? groups.find((x) => x.name === gMatch[1]) : null;
    if (g) {
      const members = await api.groups.broadcast(g.id, currentBot.id, gMatch[2]);
      members.forEach((m) => appendMsg(m));
      return;
    }
    // @bot名 → 由被 @ 的 bot 在当前会话里接话（共享上下文，像群聊）
    const replyBot = currentBot;
    if (isForeign(currentSession)) await openOwnSession();
    const sid = currentSession ?? `s-${Date.now()}`;
    currentSession = sid;
    const userEl = appendMsg({ sessionId: sid, from: "user", to: replyBot.id, role: "user", content: rich, kind: "chat", createdAt: Date.now() });
    await streamReply({ sid, userEl, run: () => api.chat.sendStream(replyBot.id, rich, sid, chatOpts()), firstBot: replyBot });
  } finally {
    sendBusy = false;
  }
}

async function drainSendQueue(sid) {
  const q = sendQueue.get(sid);
  if (!q?.length || pending.has(sid)) return;
  const next = q.shift();
  if (!q.length) sendQueue.delete(sid);
  else sendQueue.set(sid, q);
  if (!next?.replyBot) return;
  if (currentSession !== sid) currentSession = sid;
  const userEl = appendMsg({ sessionId: sid, from: "user", to: next.replyBot.id, role: "user", content: next.rich, kind: "chat", createdAt: Date.now() });
  await streamReply({
    sid,
    userEl,
    run: () => api.chat.sendStream(next.replyBot.id, next.rich, sid, chatOpts()),
    firstBot: next.replyBot,
  });
}

/**
 * 一轮流式回复的界面：思考计时 → 按 bot 分气泡打字 → bot 间往来实时框 → 结束后整体刷新会话。
 * firstBot 有值时立即出它的「工作中」气泡（单聊）；群聊成员的气泡在各自首个增量到达时创建。
 */
async function streamReply({ sid, userEl, run, firstBot, firstKey }) {
  const nodes = [userEl].filter(Boolean);
  const bubbles = new Map();
  const asks = new Map();
  const entry = { nodes, add: (...els) => add(...els) };
  pending.set(sid, entry);
  setSending();
  const t0 = Date.now();
  const follow = () => { if (nodes.some((n) => n.isConnected)) followMessages(); };
  followMessages(true);
  const tail = () => nodes[nodes.length - 1];
  const add = (...els) => {
    const anchor = tail();
    if (anchor?.isConnected) anchor.after(...els);
    else if (!nodes.length && currentSession === sid) $("#messages").append(...els);
    nodes.push(...els);
  };
  const bubbleFor = (key, botId = key) => {
    let b = bubbles.get(key);
    if (b) return b;
    const el = document.createElement("div");
    el.className = "msg bot";
    const showWho = !currentBot || botId !== currentBot.id;
    const kind = String(key).split(":")[1] ?? "";
    const tag = kind.startsWith("s") ? { tag: "summary" } : kind === "c" ? { tag: "conclusion" } : null;
    if (tag) el.classList.add(tag.tag);
    // 首 token 前也是「工作中」，不是另一套忙词
    const lab = typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
    const wait = kind === "c" ? `${lab} · 整理讨论结论` : lab;
    el.innerHTML = `${showWho ? whoHtml(botById(botId)?.name ?? botId, tag, botById(botId)) : ""}<div class="bubble"><span class="thinking">${wait}<span class="dots"></span> <span class="secs">0s</span></span></div>`;
    // turnStart=本轮发起时间：深度思考含「首 token 前的等待」，避免推理一次性吐出时显示不到 1 秒
    b = { el, bubble: el.querySelector(".bubble"), started: false, text: "", done: "", turnStart: t0, watch: new Map() };
    bubbles.set(key, b);
    add(el);
    return b;
  };
  if (firstBot) bubbleFor(firstKey ?? firstBot.id, firstBot.id);
  const ticker = setInterval(() => {
    const secs = `${Math.floor((Date.now() - t0) / 1000)}s`;
    bubbles.forEach((b) => {
      const el = b.el.querySelector(".secs");
      // 仅在仍显示等待占位时更新；已出正文后不再用整轮时钟冒充思考
      if (el && !b.started) el.textContent = secs;
      if (b.thinkEl?.classList.contains("live") && b.thinkStart) {
        const ms = Date.now() - b.thinkStart;
        b.thinkEl.querySelector(".tb-label").textContent = `${typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中"} ${thinkSecs(ms)}`;
      }
    });
  }, 500);
  follow();
  /** 思考结束（开始出正文或调用工具）：折叠成「已深度思考 N 秒」——从本轮发起算到出正文 */
  const endThink = (b) => {
    if (!b.thinkEl?.classList.contains("live")) return;
    b.thinkEl.classList.remove("live");
    b.thinkEl.open = false;
    b.thinkEl.querySelector(".dots")?.remove();
    const ms = b.thinkStart ? Date.now() - b.thinkStart : 0;
    b.thinkEl.dataset.ms = String(ms);
    b.thinkEl.querySelector(".tb-label").textContent = `已深度思考 ${thinkSecs(ms)}`;
    b.bubble.classList.remove("hidden");
  };
  const offStream = api.onChatStream((chunk) => {
    if (chunk.sessionId !== sid) return;
    const b = bubbleFor(chunk.turn != null ? `${chunk.botId}:${chunk.turn}` : chunk.botId, chunk.botId);
    if (chunk.type === "thinking") {
      if (!chunk.text) return;
      if (!b.thinkEl) {
        const holder = document.createElement("div");
        holder.innerHTML = thinkHtml({ text: "" }, true);
        b.thinkEl = holder.firstElementChild;
        b.el.insertBefore(b.thinkEl, b.bubble);
        b.think = "";
        // 从本轮发起计时（含服务端静默思考），不要从首个 reasoning 分片才开始
        b.thinkStart = b.turnStart || Date.now();
      }
      if (!b.thinkEl.classList.contains("live")) {
        // 二次进入思考：保留首次起点，累加整段「发起→出正文」时长
        if (!b.thinkStart) b.thinkStart = b.turnStart || Date.now();
        b.thinkEl.classList.add("live");
        b.thinkEl.open = true;
        if (b.think) b.think += "\n\n";
      } else if (!b.thinkStart) {
        b.thinkStart = b.turnStart || Date.now();
      }
      if (!b.started) b.bubble.classList.add("hidden");
      b.think += chunk.text;
      const body = b.thinkEl.querySelector(".tb-body");
      body.textContent = b.think;
      body.scrollTop = body.scrollHeight;
      follow();
      return;
    }
    if (chunk.type === "retract") {
      b.text = "";
      // 撤回后若还没有已落盘片段，不要留灰色空壳；显示短暂「工作中」
      const paint = () => {
        if (b.done) b.bubble.innerHTML = b.done;
        else {
          b.bubble.innerHTML = `<span class="thinking">${streamBusyWord()}<span class="dots"></span></span>`;
          b.bubble.classList.remove("hidden");
        }
      };
      paint();
      follow();
      return;
    }
    if ((chunk.type === "text" && chunk.text) || chunk.type === "tool_call") endThink(b);
    if (!b.started && ((chunk.type === "text" && chunk.text) || chunk.type === "tool_call")) {
      b.started = true;
      b.bubble.innerHTML = "";
    }
    const shownText = (settle = false) => {
      let s = stripBareToolJson(b.text.replace(/```tool[\s\S]*?(```|$)/g, ""))
        .replace(/^【(?:已定|交给)】.*$/gm, "");
      // 流式中勿 trim：尾部空格/换行一闪一闪会抖
      return settle ? s.trim() : s.replace(/^\n+/, "");
    };
    /** 流式用轻量纯文本，避免半截 markdown（未闭合 ` / 列表）每字重绘把气泡打坏 */
    const paintLive = (t) => {
      const body = esc(t).replace(/\n/g, "<br/>");
      b.bubble.innerHTML = b.done + (body ? `<div class="stream-live">${body}</div>` : b.done ? "" : `<span class="thinking">${streamBusyWord()}<span class="dots"></span></span>`);
    };
    const paint = (settle = false) => {
      const t = shownText(settle);
      if (!settle) return paintLive(t);
      b.bubble.innerHTML = b.done + (t ? renderMarkdown(esc(t)) : b.done ? "" : `<span class="thinking">${streamBusyWord()}<span class="dots"></span></span>`);
    };
    if (chunk.type === "text" && chunk.text) {
      b.text += chunk.text;
      paint(false);
      if (typeof streamSpeakPush === "function" && !currentGroup) streamSpeakPush(chunk.text);
    } else if (chunk.type === "tool_call" && chunk.tool === "bot.ask") {
      let entry = asks.get(chunk.callId);
      if (!entry) {
        const t = shownText(true);
        entry = { b, call: chunk, botId: askTarget(chunk)?.id, answer: "", html: b2bLiveHtml(chunk, "") };
        asks.set(chunk.callId, entry);
        b.done += (t ? renderMarkdown(esc(t)) : "") + b2bOutHtml(chunk) + entry.html;
        b.text = "";
      }
      if (chunk.status !== "running") {
        const fin = b2bInHtml(chunk);
        b.done = b.done.replace(entry.html, fin);
        entry.html = fin;
        entry.done = true;
      }
      paint(true);
    } else if (chunk.type === "tool_call" && /^(cli\.agent|cli\.term|term\.)/.test(chunk.tool || "")) {
      const t = shownText(true);
      if (t) b.done += renderMarkdown(esc(t));
      b.text = "";
      const id = chunk.callId || chunk.tool;
      const raw = String(chunk.result || "").replace(/\s+/g, " ").trim();
      const short = raw.length > 90 ? raw.slice(-90) : raw;
      const html = chunk.status === "running"
        ? `<div class="term-watch"><span class="thinking">终端还在跑${short ? ` · ${esc(short)}` : ""}<span class="dots"></span></span></div>`
        : "";
      const prev = b.watch.get(id);
      if (prev) b.done = b.done.split(prev).join(html);
      else if (html) b.done += html;
      if (html) b.watch.set(id, html);
      else b.watch.delete(id);
      paint(true);
    } else if (chunk.type === "tool_call") {
      const t = shownText(true);
      if (t) b.done += renderMarkdown(esc(t));
      b.text = "";
      b.liveTools = b.liveTools || [];
      const cid = chunk.callId || `${chunk.tool}-${b.liveTools.length}`;
      const existingIdx = b.liveTools.findIndex((x) => x.callId === cid);
      const nextItem = { ...chunk, callId: cid };
      if (existingIdx >= 0) b.liveTools[existingIdx] = nextItem;
      else b.liveTools.push(nextItem);
      const traceHtml = renderToolTraceHtml(b.liveTools);
      if (b.lastTraceHtml && b.done.includes(b.lastTraceHtml)) {
        b.done = b.done.replace(b.lastTraceHtml, traceHtml);
      } else {
        b.done += traceHtml;
      }
      b.lastTraceHtml = traceHtml;
      paint(true);
    }
    follow();
  });
  const offB2b = api.onB2bStream((ev) => {
    if (ev.parentSessionId !== sid || ev.block.type !== "text" || !ev.block.text) return;
    const entry = [...asks.values()].reverse().find((x) => x.botId === ev.botId && !x.done);
    if (!entry) return;
    entry.answer += ev.block.text;
    const next = b2bLiveHtml(entry.call, stripBareToolJson(entry.answer.replace(/```tool[\s\S]*?(```|$)/g, "")));
    entry.b.done = entry.b.done.replace(entry.html, next);
    entry.html = next;
    entry.b.bubble.innerHTML = entry.b.done + `<span class="thinking">${streamBusyWord()}<span class="dots"></span></span>`;
    follow();
  });
  let failed = false;
  try {
    await run();
  } catch {
    failed = true;
    // 失败信息已由主进程写入会话，刷新后显示
  }
  offStream();
  offB2b();
  clearInterval(ticker);
  // 收尾：把流式纯文本换成正式 markdown，减少随后整页刷新的落差
  bubbles.forEach((b) => {
    if (!b.started) return;
    const t = stripBareToolJson(b.text.replace(/```tool[\s\S]*?(```|$)/g, "")).replace(/^【(?:已定|交给)】.*$/gm, "").trim();
    b.bubble.innerHTML = b.done + (t ? renderMarkdown(esc(t)) : b.done ? "" : "");
  });
  pending.delete(sid);
  setSending();
  // 有插话排队时跳过整页刷新，直接开下一轮，避免「消失再刷回来」叠闪
  const queued = sendQueue.get(sid)?.length;
  if (currentSession === sid && (failed || !queued)) await loadSessionMessages(sid, true);
  refreshBots();
  void drainSendQueue(sid);
  onReplyDone(sid);
}

/** 重新生成：删掉这条回复及其对应的用户消息，用同一内容重新发给同一个 bot */
async function regenerate(m) {
  const sid = m.sessionId;
  if (pending.has(sid)) return;
  const msgs = await api.messages.list(sid);
  const idx = msgs.findIndex((x) => x.id === m.id);
  const userMsg = msgs.slice(0, idx).reverse().find((x) => x.role === "user");
  if (!userMsg) return;
  const tail = msgs.slice(msgs.indexOf(userMsg));
  if (tail.some((x) => x.role === "assistant" && x.id !== m.id)) {
    if (!confirm("这条之后还有其他回复，重新生成会把它们一并删除，继续？")) return;
  }
  await api.messages.remove(sid, tail.map((x) => x.id));
  await loadSessionMessages(sid, true);
  const bot = botById(m.from) ?? currentBot;
  const userEl = appendMsg({ ...userMsg, id: undefined });
  await streamReply({ sid, userEl, run: () => api.chat.sendStream(bot.id, userMsg.content, sid, chatOpts()), firstBot: bot });
}

/** 接力进行中插话：消息立即上屏，下一个发言位优先回应（@ 了谁就谁回，没 @ 由主持人回） */
async function interject(g, sid) {
  if (sendBusy) return;
  const text = $("#input").value.trim();
  if (!text && !pendingAtt.length) return;
  sendBusy = true;
  const rich = pendingAtt.length ? [{ type: "text", text }, ...pendingAtt] : text;
  $("#input").value = "";
  inputEl.style.height = "auto";
  clearPending();
  try {
    const r = await api.groups.interject(g.id, sid, rich);
    if (!r?.ok) { setComposerInput(text); setSending(); return; }
    // 若 onNewMessage 已把乐观气泡对上 id，就不再挂第二个
    const live = pending.get(sid);
    const textStr = typeof rich === "string" ? rich : (rich.find?.((b) => b.type === "text")?.text ?? text);
    const already = live?.nodes?.some((n) => n.classList?.contains("user")
      && (n.querySelector(".bubble")?.textContent || "").trim() === String(textStr).trim());
    if (!already) {
      const el = makeMsgEl({ sessionId: sid, from: "user", to: g.id, role: "user", content: rich, kind: "chat", createdAt: Date.now() });
      live?.add(el);
    }
    followMessages(true);
    setSending();
  } finally {
    sendBusy = false;
  }
}

/**
 * 与后端 openers 对齐的同步预览（无 LLM judge）：
 * 显式 @ / → / 【交给】→ 按出现顺序；只有裸名可能被 judge → 先不出等待泡；
 * 完全没点名 → 主持人（settings.moderator / 主控 / members[0]）。
 */
function previewGroupOpener(g, text) {
  const room = bots.filter((b) => g.members.includes(b.id));
  const hits = [];
  const push = (bot, at) => { if (bot && !hits.some((h) => h.bot.id === bot.id)) hits.push({ bot, at }); };
  for (const b of [...room].sort((a, c) => c.name.length - a.name.length)) {
    const n = b.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const re of [
      new RegExp(`@${n}`, "g"),
      new RegExp(`(?:→|->|➡️?)\\s*\\**${n}`, "g"),
      new RegExp(`(?:^|\\n)\\s*\\**${n}\\**\\s*[：:]`, "g"),
    ]) {
      for (const m of text.matchAll(re)) push(b, m.index ?? 0);
    }
  }
  for (const block of text.matchAll(/【交给】([^\n【]*)/g)) {
    const body = block[1] ?? "";
    const base = block.index ?? 0;
    if (/^(?:全员|所有人|everyone)\s*$/i.test(body.trim())) {
      for (const b of room) push(b, base);
      continue;
    }
    for (const b of room) {
      const at = body.indexOf(b.name);
      if (at >= 0) push(b, base + at);
    }
  }
  if (/@(?:everyone\b|所有人|全员)/i.test(text)) {
    for (const b of room) push(b, text.search(/@(?:everyone\b|所有人|全员)/i));
  }
  hits.sort((a, c) => a.at - c.at);
  if (hits.length) return hits[0].bot;
  // 文中出现成员名但没有显式点名语法 → 可能走 who() judge，先别猜错人
  const bare = room.some((b) => b.name && text.includes(b.name));
  if (bare) return null;
  const modId = g.settings?.moderator || room.find((b) => b.isMaster)?.id || g.members[0];
  return botById(modId);
}

/** 群聊：一个共享会话，成员依次接话 */
async function sendGroup(g, rich, text) {
  const sid = currentSession ?? `group-${g.id}-${Date.now()}`;
  currentSession = sid;
  api.groups.gaze(g.id, sid);
  const userEl = appendMsg({ sessionId: sid, from: "user", to: g.id, role: "user", content: rich, kind: "chat", createdAt: Date.now() });
  const first = previewGroupOpener(g, text);
  await streamReply({ sid, userEl, run: () => api.groups.chat(g.id, rich, sid), firstBot: first || undefined, firstKey: first ? `${first.id}:0` : undefined });
  if (currentGroup?.id === g.id && !$("#details").classList.contains("hidden")) renderGroupDetails(currentGroup);
}

/** 消息里 @ 到的其他 bot（取最长匹配的名字，避免「灵感助手」误中「灵感小助手」） */
/** 忙时按钮始终是停止（■）；点下去时若框里有字则顺带插话，避免「还在生成却显示可发送 ↑」 */
/** 这条会话正在跑后台回合（Webhook / 例行），但不是用户刚点的发送 */
function sessionRunningHere() {
  if (!currentSession || (typeof currentGroup !== "undefined" && currentGroup)) return false;
  const st = currentBot && liveStatus[currentBot.id];
  return !!(st && st.state === "running" && st.sessionId === currentSession);
}

function syncInboundBusy() {
  const box = $("#messages");
  const running = sessionRunningHere() && !pending.has(currentSession);
  if (!box) {
    setSending();
    return;
  }
  const last = box.querySelector(".msg:last-of-type");
  const draftShowing = last && last.classList.contains("bot") && last.dataset.id && !last.classList.contains("live-wait");
  if (running && !draftShowing) {
    let el = box.querySelector(".live-wait");
    if (!el) {
      el = document.createElement("div");
      el.className = "msg bot live-wait";
      el.dataset.waitAt = String(Date.now());
      const lab = typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
      el.innerHTML = `<div class="bubble"><span class="thinking">${lab}<span class="dots"></span> <span class="secs">0s</span></span></div>`;
      box.appendChild(el);
      followMessages();
    }
    const secs = el.querySelector(".secs");
    if (secs) secs.textContent = `${Math.floor((Date.now() - Number(el.dataset.waitAt || Date.now())) / 1000)}s`;
  } else {
    box.querySelectorAll(".live-wait").forEach((n) => n.remove());
  }
  setSending();
}

setInterval(() => {
  if (document.querySelector("#messages .live-wait")) syncInboundBusy();
}, 500);

function setSending() {
  const busy = pending.has(currentSession) || sessionRunningHere();
  const typed = !!$("#input")?.value.trim() || (typeof pendingAtt !== "undefined" && pendingAtt.length > 0);
  const btn = $("#send-btn");
  btn.classList.toggle("stop", !!busy);
  btn.classList.remove("steer");
  btn.innerHTML = busy
    ? '<svg class="ui-ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>'
    : '<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
  btn.title = busy
    ? (typed
      ? (currentGroup ? "停止并插话：下一位会先回应你" : "停止当前回复，按输入框内容继续")
      : "停止生成")
    : "发送";
  syncConsentDock();
  if (typeof syncBusyBar === "function") syncBusyBar();
}

/* ---------- 群聊接力进度条 & 群共识白板 ---------- */
const relayState = new Map();
api.onGroupProgress((p) => {
  relayState.set(p.sessionId, p);
  if (p.state === "done") setTimeout(() => { if (relayState.get(p.sessionId) === p) { relayState.delete(p.sessionId); renderRelayBar(); } }, 6000);
  renderRelayBar();
  if (currentGroup && currentSession === p.sessionId && Array.isArray(p.board)) {
    renderGroupBoard(p.board);
  }
  renderBotList();
});

async function refreshGroupBoard() {
  const el = $("#group-board");
  if (!el) return;
  if (!currentGroup || !currentSession || !api.groups?.board) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  const sid = currentSession;
  const items = await api.groups.board(sid).catch(() => []);
  if (currentSession !== sid || !currentGroup) return;
  renderGroupBoard(items);
}

function renderGroupBoard(items) {
  const el = $("#group-board");
  if (!el) return;
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!currentGroup || !list.length) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  const chkIco = typeof svgIcon === "function" ? svgIcon("check") : "✓";
  const closeIco = typeof svgIcon === "function" ? svgIcon("close") : "✕";
  el.classList.remove("hidden");
  el.innerHTML = `
    <div class="gb-head">
      <span class="gb-title">共识白板 <em class="gb-cnt">${list.length}</em></span>
      <span class="gb-ops">
        <button type="button" class="gb-op" data-gb="add">+ 添加</button>
        <button type="button" class="gb-op" data-gb="clear">清空</button>
      </span>
    </div>
    <div class="gb-items">${list.map((it) => `
      <span class="gb-chip">
        <span class="gb-ico">${chkIco}</span>
        <span class="gb-txt">${esc(it)}</span>
        <button type="button" class="gb-del" data-gb-del="${esc(it)}" title="移除此条共识" aria-label="移除">${closeIco}</button>
      </span>`).join("")}</div>`;
  el.querySelector('[data-gb="add"]')?.addEventListener("click", () => { void promptAddGroupBoard(); });
  el.querySelector('[data-gb="clear"]')?.addEventListener("click", async () => {
    if (!currentSession || !api.groups?.boardUpdate) return;
    if (!confirm("清空当前话题的群共识白板？")) return;
    const next = await api.groups.boardUpdate(currentSession, { clear: true });
    renderGroupBoard(next);
    if (typeof studioToast === "function") studioToast("已清空群共识白板");
  });
  el.querySelectorAll("[data-gb-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!currentSession || !api.groups?.boardUpdate) return;
      const next = await api.groups.boardUpdate(currentSession, { remove: btn.dataset.gbDel });
      renderGroupBoard(next);
    });
  });
}

async function promptAddGroupBoard() {
  if (!currentGroup || !currentSession || !api.groups?.boardUpdate) return;
  const val = await askInput("添加到群共识白板", "例如：接口统一使用 REST + JSON，周五前完成联调", "");
  if (!val?.trim()) return;
  const next = await api.groups.boardUpdate(currentSession, { add: val.trim() });
  renderGroupBoard(next);
  if (typeof studioToast === "function") studioToast("已写入群共识白板", "ok");
}

/* ---------- Agent 实时任务进度面板（#agent-plan-bar） ---------- */
const livePlans = new Map();
api.onPlanState?.((ev) => {
  if (!ev?.sessionId) return;
  if (!ev.steps?.length) livePlans.delete(ev.sessionId);
  else livePlans.set(ev.sessionId, ev);
  if (ev.sessionId === currentSession) renderAgentPlanBar(ev);
});

async function refreshAgentPlanBar() {
  const el = $("#agent-plan-bar");
  if (!el) return;
  if (!currentSession) { el.classList.add("hidden"); el.innerHTML = ""; return; }
  const cached = livePlans.get(currentSession);
  if (cached) return renderAgentPlanBar(cached);
  const fetched = await api.plan?.get?.(currentSession).catch(() => null);
  if (fetched && fetched.sessionId === currentSession) {
    livePlans.set(currentSession, fetched);
    renderAgentPlanBar(fetched);
  } else {
    el.classList.add("hidden");
    el.innerHTML = "";
  }
}

function renderAgentPlanBar(plan) {
  const el = $("#agent-plan-bar");
  if (!el) return;
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  if (!steps.length) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  const done = steps.filter((s) => s.status === "done").length;
  const active = steps.find((s) => s.status === "in_progress");
  const pct = Math.round((done / steps.length) * 100);
  const ico = typeof svgIcon === "function" ? svgIcon("listCheck") : "☑";
  const chev = typeof svgIcon === "function" ? svgIcon("chevronDown") : "▾";
  const wasOpen = el.querySelector("details")?.open ?? true;
  const stIcon = (st) => st === "done" ? "✓" : st === "in_progress" ? "●" : st === "failed" ? "✕" : st === "skipped" ? "–" : "○";
  el.classList.remove("hidden");
  el.innerHTML = `
    <details class="ap-box"${wasOpen ? " open" : ""}>
      <summary class="ap-head">
        <span class="ap-ico">${ico}</span>
        <span class="ap-title">${esc(plan.title || "任务执行计划")}</span>
        ${active ? `<span class="ap-cur">正在：${esc(active.title)}</span>` : ""}
        <span class="ap-prog"><span class="ap-track"><i style="width:${pct}%"></i></span><em>${done}/${steps.length}</em></span>
        <button type="button" class="ap-clear" title="收起并清除计划">清除</button>
        <span class="ap-chev">${chev}</span>
      </summary>
      <ol class="ap-steps">${steps.map((s) => `
        <li class="ap-step st-${esc(s.status)}">
          <span class="ap-mark" aria-hidden="true">${stIcon(s.status)}</span>
          <span class="ap-st-txt">${esc(s.title)}</span>
        </li>`).join("")}</ol>
    </details>`;
  el.querySelector(".ap-clear")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (currentSession) void api.plan?.clear?.(currentSession);
    el.classList.add("hidden");
    el.innerHTML = "";
  });
}
function renderRelayBar() {
  const bar = $("#relay-bar");
  const p = currentGroup && currentSession && relayState.get(currentSession);
  if (!p || p.groupId !== currentGroup.id) {
    if (typeof setPaneHidden === "function") setPaneHidden(bar, true);
    else bar.classList.add("hidden");
    return;
  }
  if (typeof setPaneHidden === "function") setPaneHidden(bar, false);
  else bar.classList.remove("hidden");
  bar.classList.toggle("done", p.state === "done");
  const failEls = [...document.querySelectorAll("#messages .msg.fail")];
  const hasFail = failEls.length > 0 && (p.state === "done" || p.state === "paused");
  bar.classList.toggle("fail", hasFail);
  const pct = p.max ? Math.min(100, Math.round(((p.turn ?? 0) / p.max) * 100)) : 0;
  const what = p.dispatch ? "分派执行" : "接力";
  const nextNames = p.next?.length ? esc(p.next.slice(0, 3).join("、")) + (p.next.length > 3 ? "…" : "") : "";
  const stretch = p.max != null ? `本段 ${p.turn ?? 0}/${p.max}` : "";
  const total = p.total != null && p.total !== p.turn ? ` · 累计 ${p.total}` : "";
  const failHint = hasFail ? ` · ${failEls.length} 条失败可见` : "";
  const speakLab = typeof statusLabelOf === "function" ? statusLabelOf("running") : "工作中";
  const heldLab = typeof statusLabelOf === "function" ? statusLabelOf("held") : "搁置";
  const text = p.state === "done" ? `${what}结束 · ${esc(p.reason || "")}${failHint}`
    : p.state === "paused" ? `${heldLab}${nextNames ? ` · 接下来：${nextNames}` : ""}${failHint}`
    : p.state === "summary" ? `<b>${esc(p.speaker)}</b> ${speakLab} · 第 ${p.round} 轮小结`
    : p.state === "conclusion" ? `<b>${esc(p.speaker)}</b> ${speakLab} · 整理结论`
    : p.dispatch
      ? `${what}中 · 第 ${p.turn}/${p.max} 项 · <b>${esc(p.speaker)}</b> ${speakLab}${nextNames ? ` · 接下来：${nextNames}` : ""}`
      : `${what}中 · ${stretch}${total}${p.round > 1 ? ` · 第 ${p.round} 轮` : ""} · <b>${esc(p.speaker)}</b> ${speakLab}${nextNames ? ` · 接下来：${nextNames}` : ""}`;
  const board = p.board?.length ? `<div class="hint">已定：${esc(p.board.slice(-3).join("；"))}</div>` : "";
  bar.innerHTML = `<div class="rb-track"><div class="rb-fill" style="width:${p.state === "done" ? 100 : pct}%"></div></div>
    <div class="rb-row"><span class="rb-text">${text}</span>${p.state === "done" || p.state === "paused" ? "" : `<span class="rb-hint">输入框打字可插话</span><button class="ghost-btn" id="rb-stop">停止</button>`}${p.state === "paused" ? `<span class="rb-hint">发一句就接着说</span>` : ""}${hasFail ? `<button class="ghost-btn" id="rb-fail">看失败</button>` : ""}</div>${board}`;
  bar.dataset.busyLabel = p.state === "paused" ? heldLab : (p.state === "done" ? "" : speakLab);
  if (typeof paintGroupBusyTitle === "function") paintGroupBusyTitle();
  const stop = bar.querySelector("#rb-stop");
  if (stop) stop.onclick = () => api.chat.cancel(p.sessionId);
  const jump = bar.querySelector("#rb-fail");
  if (jump) jump.onclick = () => failEls[failEls.length - 1]?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/* ---------- 授权请求：显示在 bot 干活的会话里；不在当前会话时浮在右下角 ---------- */
function consentCard(req, floating) {
  const el = document.createElement("div");
  el.className = `cs-card ${req.danger ? "danger" : ""} ${floating ? "floating" : ""}`;
  const opaqueCmd = !String(req.command || "").trim() || String(req.command).trim() === "$()";
  const headline = typeof consentHeadline === "function"
    ? consentHeadline(req)
    : (req.cap === "fs" || (req.rememberPath && req.cap === "fs") ? "想写入本机文件"
      : req.cap === "term:open" ? "想打开后台终端"
      : (req.cap === "cli:agent" || req.rememberPath) ? "想派 Coding CLI 改工程"
      : !opaqueCmd ? `想执行 ${req.command}` : "想执行一条命令");
  const choiceBtns = typeof consentDecisionChoices === "function"
    ? consentDecisionChoices(req).map((c) => {
      const cls = c.decision === "allow-once" ? "primary-btn" : "ghost-btn";
      const title = c.decision === "allow-command" && req.rememberPath
        ? req.rememberPath
        : c.decision === "allow-command" && req.suggestAllowRule
          ? `写入一条允许规则：${req.suggestAllowRule}`
          : c.decision === "allow" ? "以后不再问" : "";
      return `<button class="${cls}" data-d="${esc(c.decision)}"${title ? ` title="${esc(title)}"` : ""}>${esc(c.label)}</button>`;
    }).join("")
    : "";
  const alwaysPath = choiceBtns ? "" : (req.rememberPath ? `<button class="ghost-btn" data-d="allow-command" title="${esc(req.rememberPath)}">总是允许此目录</button>` : "");
  const alwaysCmd = choiceBtns ? "" : (!alwaysPath && !req.onceOnly && req.command && !opaqueCmd ? `<button class="ghost-btn" data-d="allow-command">总是允许 ${esc(req.command)}</button>` : "");
  const alwaysRule = choiceBtns ? "" : (!alwaysPath && !alwaysCmd && req.suggestAllowRule
    ? `<button class="ghost-btn" data-d="allow-command" title="写入一条允许规则：${esc(req.suggestAllowRule)}">总是允许（写入规则）</button>`
    : "");
  const always = choiceBtns || `${alwaysCmd}${alwaysRule}`;
  const group = choiceBtns ? "" : (!req.command && !req.rememberPath && !req.onceOnly && req.cap !== "bash:other" ? `<button class="ghost-btn" data-d="allow" title="以后不再问">以后不再问</button>` : "");
  const onceHint = req.onceOnly && !req.danger
    ? (req.suggestAllowRule
      ? `<div class="hint">可点「总是允许（写入规则）」写入自定义 Allow，以后含 <code>${esc(req.suggestAllowRule)}</code> 的同类动作自动过</div>`
      : `<div class="hint">这种写法只能逐次批准</div>`)
    : "";
  const reasons = req.reasons?.length ? `<div class="cs-reasons">${req.reasons.map((r) => `<div>· ${esc(r)}</div>`).join("")}${onceHint}</div>` : "";
  const typedGate = !!req.danger && req.cap !== "cli:agent" && req.cap !== "term:open";
  const pathHint = (req.cap === "cli:agent" || req.cap === "term:open")
    ? `<div class="hint">不用填密码，点下面的按钮即可。${req.rememberPath ? "「总是允许此目录」以后，这个文件夹的写文件、开后台终端、打字和派 Coding CLI 都不再问。" : ""}</div>`
    : "";
  const capBadge = req.cap === "fs" ? "文件写入"
    : req.cap === "cli:agent" ? "Coding CLI"
    : req.cap === "term:open" ? "后台终端"
    : String(req.cap || "").startsWith("mcp:") ? "MCP 工具"
    : String(req.cap || "").startsWith("browser") ? "内置浏览器"
    : req.danger ? "高危命令" : "本机命令";
  const headIco = typeof svgIcon === "function" ? svgIcon(req.danger ? "alert" : "shield") : "";
  const okIco = typeof svgIcon === "function" ? svgIcon("check") : "✓";
  const noIco = typeof svgIcon === "function" ? svgIcon("close") : "✕";
  el.innerHTML = `
    <div class="cs-head">
      <span class="cs-ico" aria-hidden="true">${headIco}</span>
      <span class="cs-title"><b>${esc(req.botName)}</b> ${esc(headline)}</span>
      <span class="cs-cap">${esc(capBadge)}</span>
    </div>
    <pre class="cs-desc">${esc(req.description)}</pre>
    ${reasons}
    ${pathHint}
    ${typedGate ? `<label class="cs-warn">这是危险命令。在框里输入「确认」后，允许按钮才能点。不是密码。<input type="text" placeholder="确认" autocomplete="off" spellcheck="false" name="harness-confirm" /></label>` : ""}
    <div class="cs-react" title="快捷决定"><button type="button" data-d="allow-once" data-react="1" title="允许一次" aria-label="允许一次">${okIco}</button><button type="button" data-d="deny" data-react="1" title="拒绝" aria-label="拒绝">${noIco}</button></div>
    <div class="cs-btns">${choiceBtns || `<button class="primary-btn" data-d="allow-once">允许一次</button>${alwaysPath}${always}${group}<button class="ghost-btn" data-d="deny">拒绝</button>`}${floating && req.sessionId ? `<button class="ghost-btn" data-d="open">查看会话</button>` : ""}</div>
    <div class="hint cs-foot">来源：本机执行请求 · 未确认前将保持暂停，不会自动放行</div>`;
  const gate = el.querySelector(".cs-warn input");
  const allowBtns = [...el.querySelectorAll('[data-d^="allow"]')];
  if (gate) {
    allowBtns.forEach((b) => (b.disabled = true));
    gate.oninput = () => allowBtns.forEach((b) => (b.disabled = !/^(confirm|确认)$/i.test(gate.value.trim())));
  }
  el.querySelectorAll("[data-d]").forEach((btn) => (btn.onclick = () => {
    if (btn.dataset.d === "open") return openSessionById(req.sessionId, req.botId);
    // 危险命令：反应快捷键也要过确认门
    if (typedGate && String(btn.dataset.d).startsWith("allow") && !/^(confirm|确认)$/i.test(gate?.value.trim() || "")) return;
    api.consent.respond(req.id, btn.dataset.d);
  }));
  return el;
}
function syncConsentDock() {
  let dock = $("#consent-dock");
  for (const c of consents.values()) {
    const away = !c.inline || c.req.sessionId !== currentSession;
    if (away && !c.float) {
      if (!dock) { dock = document.createElement("div"); dock.id = "consent-dock"; document.body.appendChild(dock); }
      c.float = consentCard(c.req, true);
      dock.appendChild(c.float);
    } else if (!away && c.float) {
      c.float.remove();
      c.float = null;
    }
  }
}
/* ---------- 系统通知发不出：右下角提示；开对条目或点「不再提醒」后收起 ---------- */
let notifyBlocked = false;
let notifyAppLabel = "harness-bot";
const NOTIFY_HINT = () => `<div class="notify-hint">系统通知发不出（设置里找「${esc(notifyAppLabel)}」）· <a class="ref" data-ref="settings" data-id="notifications">去开启</a></div>`;
function applyNotifyState(p) {
  const state = typeof p === "string" ? p : p?.state;
  const reason = typeof p === "object" ? p?.reason : undefined;
  if (p && typeof p === "object") {
    if (p.appLabel) notifyAppLabel = p.appLabel;
    if (p.muted) { notifyBlocked = false; $("#notify-card")?.remove(); }
    else notifyBlocked = state === "blocked";
  } else {
    notifyBlocked = state === "blocked";
  }
  if (notifyBlocked) showNotifyCard(reason);
  else $("#notify-card")?.remove();
  if (currentBot && !$("#details").classList.contains("hidden")) renderDetails(currentBot);
}
api.onNotifyState((p) => applyNotifyState(p));
api.system.notifyState().then(applyNotifyState).catch(() => {});

/** G14 S40：osascript 横幅不可点时，主窗内同落点 */
function showNotifyChip(p) {
  const title = String(p?.title || "Harness Bot");
  const body = String(p?.body || "").trim();
  const sid = p?.sessionId || null;
  document.getElementById("notify-chip")?.remove();
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "notify-chip";
  btn.className = "notify-chip";
  btn.setAttribute("aria-label", `打开通知：${title}`);
  btn.innerHTML = `<span class="notify-chip-title">${esc(title)}</span>${
    body ? `<span class="notify-chip-body">${esc(body.slice(0, 120))}</span>` : ""
  }<span class="notify-chip-hint">点此打开</span>`;
  const go = async () => {
    btn.remove();
    if (sid && typeof openSessionById === "function") {
      await openSessionById(sid);
      return;
    }
    if (typeof api?.window?.openSession === "function") await api.window.openSession(sid || undefined);
  };
  btn.onclick = () => { void go(); };
  document.body.appendChild(btn);
  clearTimeout(showNotifyChip._t);
  showNotifyChip._t = setTimeout(() => btn.remove(), 12_000);
}
api.onNotifyChip?.(showNotifyChip);

function showNotifyCard(reason) {
  let dock = $("#consent-dock");
  if (!dock) { dock = document.createElement("div"); dock.id = "consent-dock"; document.body.appendChild(dock); }
  let el = $("#notify-card");
  if (!el) {
    el = document.createElement("div");
    el.id = "notify-card";
    el.className = "cs-card floating";
    dock.appendChild(el);
  }
  const extra = reason ? `<div class="hint" style="margin-top:6px;opacity:.85">${esc(reason)}</div>` : "";
  el.innerHTML = `<div class="cs-head">系统通知发不出来</div>
    <div class="hint">到点提醒只能在软件里看到。请到「系统设置 → 通知」里找到 <b>${esc(notifyAppLabel)}</b>（开发运行时是 Electron，不是 harness-bot），打开「允许通知」，再点「重新检测」。检测时会弹一条测试通知。</div>${extra}
    <div class="cs-btns"><button class="primary-btn" data-n="open">去开启通知</button><button class="ghost-btn" data-n="recheck">重新检测</button><button class="ghost-btn" data-n="mute">不再提醒</button><button class="ghost-btn" data-n="close">关闭</button></div>`;
  el.onclick = async (e) => {
    const btn = e.target.closest("button");
    const d = btn?.dataset.n;
    if (d === "open") api.system.openPrefs("notifications");
    if (d === "recheck") {
      btn.disabled = true;
      btn.textContent = "检测中…";
      const r = await api.system.notifyRecheck().catch(() => ({ state: "blocked", appLabel: notifyAppLabel, reason: "检测失败" }));
      applyNotifyState(r);
      if (r.state === "blocked") {
        btn.disabled = false;
        btn.textContent = "重新检测";
        showNotifyCard(r.reason || "仍发不出，可点「不再提醒」先关掉提示");
      }
      return;
    }
    if (d === "mute") {
      applyNotifyState(await api.system.notifyMute().catch(() => ({ state: "blocked", muted: true })));
      return;
    }
    if (d) el.remove();
  };
}

api.onConsentRequest((req) => {
  const c = { req, inline: null, float: null };
  const live = req.sessionId && pending.get(req.sessionId);
  if (live) {
    c.inline = consentCard(req, false);
    live.add(c.inline);
    if (currentSession === req.sessionId) followMessages();
  }
  consents.set(req.id, c);
  syncConsentDock();
});
api.onConsentResolved(({ id, decision, viaVoice }) => {
  const c = consents.get(id);
  if (!c) return;
  consents.delete(id);
  c.float?.remove();
  if (c.inline) {
    // U4.4：同意已决 → 结果行（带动效类，减动效则瞬时）
    c.inline.classList.add("resolved", "cs-settle");
    const voice = viaVoice ? `<span class="cs-voice">语音决定</span>` : "";
    const done = decision === "deny" ? "已拒绝" : decision === "allow" ? "已长期批准" : decision === "allow-command" ? (c.req.suggestAllowRule && (c.req.onceOnly || !c.req.command) ? `已写入规则「${esc(c.req.suggestAllowRule)}」` : `以后总是允许 ${esc(c.req.command || c.req.suggestAllowRule || "")}`) : "已允许一次";
    c.inline.querySelector(".cs-btns").innerHTML = `<span class="cs-done">${done}${voice}</span>`;
    c.inline.querySelector(".cs-warn")?.remove();
    c.inline.querySelector(".cs-react")?.remove();
  }
  if (typeof announceA11y === "function") {
    announceA11y(decision === "deny" ? "已拒绝" : "已允许");
  }
  if (viaVoice && typeof noteCallDecision === "function") {
    const action = c.req?.command || c.req?.capLabel || c.req?.description?.slice(0, 40) || "批准";
    noteCallDecision(action, decision === "deny" ? "拒绝" : decision === "allow" ? "长期批准" : decision === "allow-command" ? "总是允许" : "允许一次", true);
  }
});


let modalReturnFocus = null;

/** 模态打开时，背后的侧栏/对话/详情退出辅助功能树与 Tab 序；关掉后还原。 */
function syncModalA11y() {
  const app = document.getElementById("app");
  const root = document.getElementById("modal-root");
  if (!app || !root) return;
  const open = !!root.querySelector(".modal");
  for (const el of app.querySelectorAll(":scope > :not(#modal-root)")) {
    if (open) {
      if (!el.hasAttribute("data-modal-a11y")) {
        el.setAttribute("data-modal-a11y", el.getAttribute("aria-hidden") ?? "");
        if (el.inert) el.setAttribute("data-modal-inert", "1");
      }
      el.setAttribute("aria-hidden", "true");
      try { el.inert = true; } catch { /* */ }
    } else if (el.hasAttribute("data-modal-a11y")) {
      const prev = el.getAttribute("data-modal-a11y");
      if (prev) el.setAttribute("aria-hidden", prev);
      else el.removeAttribute("aria-hidden");
      el.removeAttribute("data-modal-a11y");
      if (!el.hasAttribute("data-modal-inert")) {
        try { el.inert = false; } catch { /* */ }
      }
      el.removeAttribute("data-modal-inert");
    }
  }
}

function openModal(html) {
  const root = $("#modal-root");
  const active = document.activeElement;
  if (active && active !== document.body && !root.contains(active)) modalReturnFocus = active;
  root.innerHTML = `<div class="modal-mask"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  root.querySelector(".modal-mask").onclick = (e) => { if (e.target === e.currentTarget) closeModal(); };
  syncModalA11y();
  const focusable = root.querySelector(".mx-close, button, input, select, textarea, [href]");
  try { focusable?.focus(); } catch { /* */ }
  return root.querySelector(".modal");
}

function closeModal() {
  const root = $("#modal-root");
  if (root) root.innerHTML = "";
  syncModalA11y();
  const back = modalReturnFocus;
  modalReturnFocus = null;
  if (back && document.contains(back)) {
    try { back.focus(); } catch { /* */ }
  }
}

/** 形状 + 颜色选择器；onChange 每次选中都会回调当前的 {shape, color} */
function avatarPicker(container, initial, onChange) {
  const cur = { ...initial };
  container.innerHTML = `
    <div class="ap-shapes">${BOT_SHAPES.map((s) => `<button class="ap-shape" data-shape="${s.id}" title="${s.id}">${blobAvatarSvg({ shape: s.id, color: cur.color })}</button>`).join("")}</div>
    <div class="ap-colors">${BOT_COLORS.map((c) => `<button class="ap-color" data-color="${c}" style="--c:${c}" title="${c}"></button>`).join("")}</div>`;
  const sync = () => {
    container.querySelectorAll(".ap-shape").forEach((el) => {
      el.classList.toggle("on", el.dataset.shape === cur.shape);
      el.innerHTML = blobAvatarSvg({ shape: el.dataset.shape, color: cur.color });
    });
    const fixed = SHAPE_BY_ID[cur.shape]?.color;
    container.querySelectorAll(".ap-color").forEach((el) => {
      el.classList.toggle("on", !fixed && el.dataset.color === cur.color);
      el.disabled = !!fixed;
    });
    onChange({ ...cur });
  };
  container.querySelectorAll(".ap-shape").forEach((el) => (el.onclick = () => { cur.shape = el.dataset.shape; sync(); }));
  container.querySelectorAll(".ap-color").forEach((el) => (el.onclick = () => { cur.color = el.dataset.color; sync(); }));
  sync();
}

function randomAvatar() {
  const shapes = BOT_SHAPES.filter((s) => !s.color);
  return { shape: shapes[Math.floor(Math.random() * shapes.length)].id, color: BOT_COLORS[1 + Math.floor(Math.random() * (BOT_COLORS.length - 1))] };
}

/** 选中头像时让预览跳一下 */
function bouncePreview(el) {
  el.classList.remove("pop");
  void el.offsetWidth;
  el.classList.add("pop");
}

async function openCreatedBot(bot) {
  await refreshBots();
  const nb = bots.find((x) => x.id === bot.id) ?? bot;
  await selectBot(nb);
  if (bot.welcomeSessionId) {
    currentSession = bot.welcomeSessionId;
    await loadSessionMessages(bot.welcomeSessionId, true);
  }
}

async function createBotFlow() {
  let avatar = randomAvatar();
  let draftTimer = null;
  const providers = await api.providers.list().catch(() => []);
  const needModel = providers.length === 0;
  const modal = openModal(`
    <div class="cb-head"><h2>新建 Bot</h2><button class="cb-x" title="关闭">✕</button></div>
    <div class="cb-body">
      ${needModel ? `<div class="hint" id="cb-need-model">还没配置模型也可以先建；对话会走离线回复。<button class="link-btn" id="cb-goto-model" type="button">先去接模型</button></div>` : ""}
      <div class="cb-preview"></div>
      <input id="cb-name" class="cb-name" placeholder="给 Bot 起个名字" maxlength="24" />
      <textarea id="cb-brief" class="cb-brief" rows="2" placeholder="一句话说明它是干什么的（可选，AI 会帮你填角色和人设）"></textarea>
      <div class="cb-ai">
        <label>角色</label><input id="cb-role" placeholder="例如：改包主控 / 翻译助手" />
        <label>人设</label><input id="cb-persona" placeholder="例如：务实、少废话" />
        <div class="hint" id="cb-ai-hint">填名字或描述后，会自动预填角色与人设，可再改。</div>
      </div>
      <div class="cb-picker"></div>
    </div>
    <div class="cb-foot">
      <span class="cb-links"><button class="link-btn" id="cb-text">用一句话描述创建…</button><button class="link-btn" id="cb-import">导入别人分享的 bot…</button></span>
      <button class="ghost-btn" id="cb-cancel">取消</button>
      <button class="primary-btn" id="cb-ok" disabled>创建</button>
    </div>`);
  modal.classList.add("cb-modal");
  const preview = modal.querySelector(".cb-preview");
  const nameEl = modal.querySelector("#cb-name");
  const briefEl = modal.querySelector("#cb-brief");
  const roleEl = modal.querySelector("#cb-role");
  const personaEl = modal.querySelector("#cb-persona");
  const hintEl = modal.querySelector("#cb-ai-hint");
  const ok = modal.querySelector("#cb-ok");
  modal.querySelector("#cb-goto-model")?.addEventListener("click", () => {
    closeModal();
    quickProviderFlow({ continueToBot: true });
  });
  avatarPicker(modal.querySelector(".cb-picker"), avatar, (a) => {
    avatar = a;
    preview.innerHTML = blobAvatarSvg(a, "preview");
    bouncePreview(preview);
  });
  const syncOk = () => {
    ok.disabled = !nameEl.value.trim();
    preview.classList.toggle("typing", !!nameEl.value);
  };
  const runDraft = async () => {
    const name = nameEl.value.trim();
    const brief = briefEl.value.trim();
    if (!name && !brief) return;
    hintEl.textContent = "正在预填…";
    try {
      const text = `创建 bot：${name || "助手"}${brief ? `，${brief}` : ""}`;
      const d = await api.bots.draft(text);
      if (!roleEl.value.trim() && d.role) roleEl.value = d.role;
      if (!personaEl.value.trim() && d.persona) personaEl.value = d.persona;
      if (!name && d.name && d.name !== "助手") nameEl.value = d.name;
      syncOk();
      hintEl.textContent = "已预填，可直接改后再创建。";
    } catch {
      hintEl.textContent = "预填失败，你也可以手写角色和人设。";
    }
  };
  const scheduleDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(runDraft, 450);
  };
  nameEl.oninput = () => { syncOk(); scheduleDraft(); };
  briefEl.oninput = scheduleDraft;
  nameEl.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing && !ok.disabled) ok.click(); };
  ok.onclick = async () => {
    const name = nameEl.value.trim();
    if (!name) return inlineAlert("给 Bot 起个名字");
    ok.disabled = true;
    ok.textContent = "创建中…";
    preview.classList.add("busy");
    try {
      const brief = briefEl.value.trim();
      const text = `创建 bot：${name}${brief ? `，${brief}` : ""}`;
      const bot = await api.bots.create(text, {
        name, avatar,
        role: roleEl.value.trim() || undefined,
        persona: personaEl.value.trim() || undefined,
      });
      closeModal();
      await openCreatedBot(bot);
    } catch (e) {
      ok.disabled = false;
      ok.textContent = "创建";
      preview.classList.remove("busy");
      inlineAlert(`创建失败：${e?.message || e}`);
    }
  };
  modal.querySelector(".cb-x").onclick = closeModal;
  modal.querySelector("#cb-cancel").onclick = closeModal;
  modal.querySelector("#cb-text").onclick = () => createBotByTextFlow();
  modal.querySelector("#cb-import").onclick = () => importBotFlow();
  setTimeout(() => nameEl.focus(), 30);
}

async function changeAvatarFlow(b) {
  let avatar = validAvatar(b.avatar) ? b.avatar : randomAvatar();
  const modal = openModal(`
    <div class="cb-head"><h2>换头像 — ${esc(b.name)}</h2><button class="cb-x" title="关闭">✕</button></div>
    <div class="cb-body"><div class="cb-preview"></div><div class="cb-picker"></div>
      ${b.avatarPath ? `<div class="hint">保存后会替换现在的图片头像。</div>` : ""}</div>
    <div class="cb-foot"><span class="cb-links"></span><button class="ghost-btn" id="cb-cancel">取消</button><button class="primary-btn" id="cb-ok">保存</button></div>`);
  modal.classList.add("cb-modal");
  const preview = modal.querySelector(".cb-preview");
  avatarPicker(modal.querySelector(".cb-picker"), avatar, (a) => { avatar = a; preview.innerHTML = blobAvatarSvg(a, b.id); bouncePreview(preview); });
  modal.querySelector(".cb-x").onclick = closeModal;
  modal.querySelector("#cb-cancel").onclick = closeModal;
  modal.querySelector("#cb-ok").onclick = async () => {
    await api.bots.update(b.id, { avatar });
    closeModal();
    await refreshBots();
    const nb = bots.find((x) => x.id === b.id);
    if (nb && currentBot?.id === nb.id) selectBot(nb);
  };
}

async function createBotByTextFlow() {
  const modal = sheet({
    icon: "新",
    title: "一句话创建 bot",
    sub: "写清名字、角色和风格。模型会按这句话解析。",
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <textarea id="mb-input" placeholder="例如：创建 bot：翻译助手，用 claude 模型，风格活泼"></textarea>
    <div class="actions">
      <button class="link-btn" id="mb-import" type="button">导入别人分享的 bot…</button>
      <button class="ghost-btn" id="mb-cancel" type="button">取消</button>
      <button class="primary-btn" id="mb-ok" type="button">创建</button>
    </div>`;
  modal.querySelector("#mb-ok").onclick = async () => {
    const text = modal.querySelector("#mb-input").value.trim();
    if (!text) return inlineAlert("写一句话，说明要创建的 bot");
    try {
      const bot = await api.bots.create(text, { avatar: randomAvatar() });
      closeModal();
      await openCreatedBot(bot);
    } catch (e) {
      inlineAlert(`创建失败：${typeof errText === "function" ? errText(e) : (e?.message || e)}`);
    }
  };
  modal.querySelector("#mb-cancel").onclick = closeModal;
  modal.querySelector("#mb-import").onclick = () => importBotFlow();
}

async function personaFlow() {
  if (!currentBot) return;
  const botId = currentBot.id;
  const modal = sheet({
    icon: "形",
    title: "生成形象",
    sub: currentBot.name,
    wide: true,
  });
  const body = modal.querySelector(".mx-body");
  body.innerHTML = `
    <input id="mp-input" placeholder="例如：一只蓝色狐狸，可爱，戴眼镜" />
    <div class="hint">会生成头像与角色卡。还没接图片模型时，用程序化头像，不会卡住。</div>
    <div class="actions">
      <button class="ghost-btn" id="mp-cancel" type="button">取消</button>
      <button class="primary-btn" id="mp-ok" type="button">生成</button>
    </div>`;
  modal.querySelector("#mp-ok").onclick = async () => {
    const desc = modal.querySelector("#mp-input").value.trim();
    const ok = modal.querySelector("#mp-ok");
    ok.disabled = true;
    ok.textContent = "生成中…";
    try {
      await api.persona.generate(botId, desc || "一只蓝色狐狸，可爱");
      closeModal();
      await refreshBots();
      const nb = bots.find((x) => x.id === botId);
      if (nb) selectBot(nb);
    } catch (e) {
      ok.disabled = false;
      ok.textContent = "生成";
      inlineAlert(`生成失败：${String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}`);
    }
  };
  modal.querySelector("#mp-cancel").onclick = closeModal;
}

function isDefaultProvider(p, providers) {
  return providers.some((x) => x.isDefault) ? !!p.isDefault : providers[0]?.id === p.id;
}

/** bot 实际使用的 provider：绑定的存在就用它，否则跟随默认 */
function effectiveProvider(b, providers) {
  return providers.find((p) => p.id === b.providerId) ?? providers.find((p) => isDefaultProvider(p, providers));
}

// ---- 文件改动快照：一键撤销按钮事件委托 ----
document.addEventListener("click", async (e) => {
  const btn = e.target?.closest?.("[data-cp-undo]");
  if (!btn || btn.disabled) return;
  const id = btn.dataset.cpUndo;
  if (!id || !api.checkpoints?.undo) return;
  if (!confirm("确定将此文件恢复到本次修改前的版本？")) return;
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = "还原中…";
  try {
    const r = await api.checkpoints.undo(id);
    if (r?.ok) {
      btn.textContent = r.action === "deleted" ? "已删除新建" : "已还原";
      btn.classList.add("done");
      if (typeof studioToast === "function") studioToast(`已撤销改动：${String(r.path || "").split("/").pop()}`, "ok");
    } else {
      btn.disabled = false;
      btn.textContent = orig;
      if (typeof studioToast === "function") studioToast(r?.error || "还原失败", "warn");
    }
  } catch (err) {
    btn.disabled = false;
    btn.textContent = orig;
    if (typeof studioToast === "function") studioToast(String(err?.message || err), "warn");
  }
});
