/* ES TRAINERS ConTroller — a modal panel for forms and detail views (same look as the confirmation dialog, css/admin.css).
   Unlike dialog.js (a yes/no question) the caller owns the content and the buttons. */
import { esc, qs } from "./ui.js";

/** S.closeDialog lets the owning page close the panel when it unmounts (navigation, access change, sign-out). */
export function panel(S, o) {
  const prev = document.activeElement, wrap = document.createElement("div");
  wrap.className = "dlg";
  wrap.innerHTML = '<div class="dlg__box" role="dialog" aria-modal="true" aria-labelledby="pnl-title" style="width:min(' + (o.width || 640) + 'px,100%)"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:var(--space-3)"><h2 id="pnl-title">' + esc(o.title) + '</h2><button class="btn btn--outline btn--sm" type="button" data-pnl-close aria-label="Close">Close</button></div><div id="pnl-body">' + (o.html || "") + "</div></div>";
  document.body.appendChild(wrap);
  const api = { el: wrap, body: qs("#pnl-body", wrap), closed: false, close() { if (api.closed) return; api.closed = true; document.removeEventListener("keydown", onKey, true); wrap.remove(); if (S.closeDialog === api.close) S.closeDialog = null; if (prev && prev.focus) prev.focus(); if (o.onClose) o.onClose(); }, set(html) { if (!api.closed) api.body.innerHTML = html; } };
  function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); api.close(); } }
  document.addEventListener("keydown", onKey, true);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) api.close(); });
  qs("[data-pnl-close]", wrap).addEventListener("click", api.close);
  S.closeDialog = api.close;
  return api;
}
