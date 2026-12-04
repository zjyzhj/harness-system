/**
 * G12-T：地点条 — ≥2 个地点时显示在侧栏底部；只展示名字/颜色/待处理数。
 */
(function placesBar() {
  const api = window.harness;
  if (!api?.places) return;

  let mounted = false;

  function ensureEl() {
    let el = document.getElementById("places-bar");
    if (el) return el;
    const foot = document.querySelector("#sidebar .side-foot") || document.getElementById("sidebar");
    if (!foot) return null;
    el = document.createElement("div");
    el.id = "places-bar";
    el.className = "places-bar hidden";
    el.setAttribute("aria-label", "地点");
    foot.insertBefore(el, foot.firstChild);
    return el;
  }

  async function refresh() {
    const el = ensureEl();
    if (!el) return;
    let data;
    try {
      data = await api.places.list();
    } catch {
      el.classList.add("hidden");
      return;
    }
    if (!data?.show || !(data.places || []).length) {
      el.classList.add("hidden");
      el.innerHTML = "";
      ensureSoloAdd(true);
      return;
    }
    ensureSoloAdd(false);
    el.classList.remove("hidden");
    el.innerHTML = `
      <div class="places-bar-h">地点</div>
      <div class="places-dots">${(data.places || []).map((p) => `
        <button type="button" class="place-dot${p.active ? " on" : ""}" data-id="${esc(p.id)}"
          title="${esc(p.name)}${p.pending ? ` · ${p.pending} 待处理` : ""}"
          style="--place-c:${esc(p.color || "#2f8f4e")}">
          <span class="pd-swatch"></span>
          <span class="pd-name">${esc(p.name)}</span>
          ${p.pending ? `<span class="pd-n">${p.pending > 99 ? "99+" : p.pending}</span>` : ""}
        </button>`).join("")}
      <button type="button" class="place-add" id="place-add" title="添加地点">＋</button>
      </div>`;
    el.querySelectorAll(".place-dot").forEach((btn) => {
      btn.onclick = async () => {
        try {
          const id = btn.dataset.id;
          btn.classList.add("place-flash");
          setTimeout(() => btn.classList.remove("place-flash"), 280);
          const r = await api.places.switch(id);
          if (r?.needsRelaunch && api.places.relaunch) {
            if (confirm(`${r.message || "切换地点需要重启。"}\n\n立即重启到该配置档？`)) {
              await api.places.relaunch(id);
              return;
            }
          } else if (r?.openUrl && api.places.openUrl) {
            if (confirm(`${r.message || "打开远程地点"}\n\n在浏览器打开？`)) {
              await api.places.openUrl(r.openUrl);
            }
          } else if (r?.message && r.kind !== "local") {
            inlineAlert(r.message);
          }
          await refresh();
        } catch (e) {
          inlineAlert(e?.message || String(e));
        }
      };
    });
    el.querySelector("#place-add")?.addEventListener("click", () => openPlaceAdd());
  }

  function ensureSoloAdd(on) {
    let btn = document.getElementById("place-add-solo");
    if (!on) { btn?.classList.add("hidden"); return; }
    if (!btn) {
      const foot = document.querySelector("#sidebar .side-foot") || document.getElementById("sidebar");
      if (!foot) return;
      btn = document.createElement("button");
      btn.id = "place-add-solo";
      btn.type = "button";
      btn.className = "place-add-solo";
      btn.textContent = "添加地点";
      btn.onclick = () => openPlaceAdd();
      foot.insertBefore(btn, foot.firstChild);
    }
    btn.classList.remove("hidden");
  }

  function openPlaceAdd() {
    if (typeof sheet !== "function") return;
    let kind = "remote";
    const modal = sheet({
      icon: "⊕",
      title: "添加地点",
      sub: "远程是另一台正在跑的 Harness。本机配置档是另一个目录。",
      body: `
        <div class="mx-seg" id="pl-kind">
          <button type="button" data-kind="remote" class="on">远程</button>
          <button type="button" data-kind="profile">本机配置档</button>
        </div>
        <div class="mx-form" style="margin-top:12px">
          <div class="mx-grid">
            <label>名称</label><input id="pl-name" value="另一台" />
            <label id="pl-val-label">地址</label><input id="pl-val" placeholder="http://127.0.0.1:8787" />
          </div>
          <div id="pl-err"></div>
          <div class="actions"><button type="button" class="ghost-btn" id="pl-cancel">取消</button><button type="button" class="primary-btn" id="pl-save">添加</button></div>
        </div>`,
    });
    const paintKind = () => {
      modal.querySelectorAll("#pl-kind button").forEach((b) => b.classList.toggle("on", b.dataset.kind === kind));
      const label = modal.querySelector("#pl-val-label");
      const input = modal.querySelector("#pl-val");
      const name = modal.querySelector("#pl-name");
      if (kind === "remote") {
        if (label) label.textContent = "地址";
        if (input) input.placeholder = "http://127.0.0.1:8787";
        if (name && (name.value === "另一配置" || name.value === "")) name.value = "另一台";
      } else {
        if (label) label.textContent = "目录";
        if (input) input.placeholder = "本机 HARNESS_HOME 路径";
        if (name && name.value === "另一台") name.value = "另一配置";
      }
    };
    modal.querySelectorAll("#pl-kind button").forEach((b) => {
      b.onclick = () => { kind = b.dataset.kind === "profile" ? "profile" : "remote"; paintKind(); };
    });
    modal.querySelector("#pl-cancel").onclick = () => closeModal();
    modal.querySelector("#pl-save").onclick = async () => {
      const name = modal.querySelector("#pl-name")?.value.trim();
      const val = modal.querySelector("#pl-val")?.value.trim();
      const err = modal.querySelector("#pl-err");
      const fail = (msg) => { if (err && typeof showInlineError === "function") showInlineError(err, msg); };
      if (!name) { fail("先写一个地点名称。"); return; }
      if (!val) { fail(kind === "remote" ? "先写远程地址。" : "先写本机目录路径。"); return; }
      try {
        if (kind === "remote") await api.places.add({ name, kind: "remote", url: val });
        else await api.places.add({ name, kind: "profile", path: val });
        closeModal();
        await refresh();
      } catch (e) {
        fail(e?.message || String(e));
      }
    };
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function boot() {
    if (mounted) return;
    mounted = true;
    refresh();
    api.onPlacesChanged?.(() => refresh());
    api.onInboxChanged?.(() => refresh());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
