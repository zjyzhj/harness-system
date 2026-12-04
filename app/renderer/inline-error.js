/**
 * G14 — InlineError 原语（替代主路径 alert）
 * 用法：showInlineError(hostEl|selector, message, { tone?, action?, actionLabel? })
 */
(function (g) {
  function hostOf(target) {
    if (!target) return document.getElementById("composer") || document.body;
    if (typeof target === "string") return document.querySelector(target) || document.body;
    return target;
  }

  function clearInlineError(target) {
    const host = hostOf(target);
    host.querySelectorAll(":scope > .inline-error, .inline-error[data-ie-owned]").forEach((el) => el.remove());
    const dock = document.getElementById("inline-error-dock");
    if (dock && (target === "dock" || target == null)) dock.remove();
  }

  function showInlineError(target, message, opts = {}) {
    const text = String(message || "").trim();
    if (!text) return null;
    const tone = opts.tone || "error";
    const asDock = target === "dock" || opts.dock;
    let host;
    if (asDock) {
      let dock = document.getElementById("inline-error-dock");
      if (!dock) {
        dock = document.createElement("div");
        dock.id = "inline-error-dock";
        dock.className = "inline-error-dock";
        const composer = document.getElementById("composer");
        if (composer) composer.prepend(dock);
        else document.body.appendChild(dock);
      }
      host = dock;
      host.innerHTML = "";
    } else {
      host = hostOf(target);
      clearInlineError(host);
    }
    const el = document.createElement("div");
    el.className = `inline-error ie-${tone}`;
    el.dataset.ieOwned = "1";
    el.setAttribute("role", "alert");
    const escFn = typeof esc === "function" ? esc : (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    el.innerHTML = `<span class="ie-text">${escFn(text)}</span>${
      opts.action
        ? `<button type="button" class="ghost-btn ie-act">${escFn(opts.actionLabel || "去处理")}</button>`
        : ""
    }<button type="button" class="ie-x" aria-label="关闭">✕</button>`;
    el.querySelector(".ie-x").onclick = () => el.remove();
    if (opts.action) el.querySelector(".ie-act").onclick = () => { try { opts.action(); } catch { /* */ } };
    host.appendChild(el);
    if (opts.autoHideMs) setTimeout(() => el.remove(), opts.autoHideMs);
    return el;
  }

  /** 兼容旧 alert：主路径用 dock；破坏性仍可 confirm */
  function inlineAlert(message, opts) {
    const sheet = document.querySelector("#modal-root .modal.mx .mx-body");
    if (sheet && !opts?.dock) return showInlineError(sheet, message, opts);
    const modal = document.querySelector("#modal-root .modal");
    if (modal && !opts?.dock) return showInlineError(modal, message, opts);
    return showInlineError("dock", message, opts);
  }

  g.showInlineError = showInlineError;
  g.clearInlineError = clearInlineError;
  g.inlineAlert = inlineAlert;
})(typeof window !== "undefined" ? window : globalThis);
