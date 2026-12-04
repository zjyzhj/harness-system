/**
 * G14 表面原语：Empty / InlineError 标记 / StatusPill / TrustStrip
 * InlineError 行为在 inline-error.js；这里提供可嵌入 HTML。
 */
(function (g) {
  function e(s) {
    return typeof esc === "function"
      ? esc(s)
      : String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function emptyHtml(title, sub, cta) {
    return `<div class="hs-empty" data-state="empty"><div class="hs-empty-title">${e(title)}</div>${
      sub ? `<div class="hs-empty-sub">${e(sub)}</div>` : ""
    }${cta ? `<button type="button" class="primary-btn hs-empty-cta" data-empty-cta>${e(cta)}</button>` : ""}</div>`;
  }

  function errorHtml(message, actionLabel) {
    return `<div class="hs-error inline-error" data-state="error" role="alert"><span class="ie-text">${e(message)}</span>${
      actionLabel ? `<button type="button" class="ghost-btn ie-act">${e(actionLabel)}</button>` : ""
    }</div>`;
  }

  function statusPillHtml(state, label) {
    const key = state || "idle";
    const lab = label || (typeof statusLabelOf === "function" ? statusLabelOf(key) : "");
    if (!lab) return "";
    return `<span class="st-pill" data-st="${e(key)}">${e(lab)}</span>`;
  }

  function trustStripHtml(text) {
    return `<div class="trust-strip" role="note">${e(text || "预览不等于接管，也不会替你授权。")}</div>`;
  }

  g.emptyHtml = emptyHtml;
  g.errorHtml = errorHtml;
  g.statusPillHtml = statusPillHtml;
  g.trustStripHtml = trustStripHtml;
})(typeof window !== "undefined" ? window : globalThis);
