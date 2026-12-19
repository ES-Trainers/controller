/* ES TRAINERS ConTroller — Email Center (Phase 5): pure logic. No Firebase, no DOM, no network.
   The server is the only authority: it resolves recipients, validates placeholders and HTML, renders and sends through Brevo.
   This file gives early feedback and honest status wording. It never sees the Brevo API key. */

export const CATEGORIES = [["registration", "Registration"], ["tournament", "Tournament"], ["room", "Room details"], ["support", "Support"], ["refund", "Refunds"], ["custom", "Custom"]];
export const FIELD_LABELS = { message: "Message", scheduleText: "Schedule", matchTime: "Match time", instructions: "Instructions", correctionNote: "What needs correcting", reason: "Reason", roomId: "Room ID", roomPassword: "Room password" };
export const FIELD_MULTILINE = ["message", "scheduleText", "instructions", "correctionNote", "reason"];
export const SENSITIVE_FIELDS = ["roomId", "roomPassword"];
export const MAX_RECIPIENTS = 200;

/* ---------- placeholders ---------- */
export function tokens(text) { const set = {}; String(text || "").replace(/\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g, (m, n) => { set[n] = true; return m; }); return Object.keys(set); }
export function unknownTokens(text, known) { return tokens(text).filter((n) => !known.includes(n)); }

/* ---------- HTML pre-check (same rules as the server; the server re-checks and is the one that matters) ---------- */
export const ALLOWED_TAGS = ["a", "b", "blockquote", "br", "center", "code", "div", "em", "font", "h1", "h2", "h3", "h4", "hr", "i", "img", "li", "ol", "p", "pre", "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul"];
export function htmlProblems(html) {
  const p = [], s = String(html || "");
  if (s.length > 60000) p.push("The content is too long.");
  const bad = {}; (s.match(/<\/?\s*([a-zA-Z][a-zA-Z0-9]*)/g) || []).forEach((t) => { const n = t.replace(/^<\/?\s*/, "").toLowerCase(); if (!ALLOWED_TAGS.includes(n)) bad[n] = true; });
  Object.keys(bad).forEach((n) => p.push("The tag <" + n + "> is not allowed."));
  if (/\son[a-z]+\s*=/i.test(s)) p.push("Event handler attributes (such as onclick) are not allowed.");
  if (/(javascript|vbscript|data)\s*:/i.test(s)) p.push("javascript:, vbscript: and data: links are not allowed.");
  if (/expression\s*\(|@import|behavior\s*:|-moz-binding/i.test(s)) p.push("Unsafe style content is not allowed.");
  (s.match(/\s(?:href|src)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi) || []).forEach((a) => { const v = a.replace(/^\s(?:href|src)\s*=\s*/i, "").replace(/^["']|["']$/g, "").trim(); if (!/^(https:\/\/|mailto:|#)/i.test(v) && !/^\{\{/.test(v)) p.push('Links and images must start with https:// (found "' + v.slice(0, 40) + '").'); });
  return p.filter((x, i) => p.indexOf(x) === i);
}
/** The preview is shown in a fully sandboxed iframe (no scripts, no forms, no navigation). This document adds a CSP as a second layer. */
export function previewDoc(html) {
  const csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src https: data:; style-src 'unsafe-inline'\">";
  const h = String(html || "");
  return /<head[\s>]/i.test(h) ? h.replace(/<head([^>]*)>/i, "<head$1>" + csp) : csp + h;
}
/** The preview frame: sandbox="" means NO scripts, forms, popups or same-origin access, whatever the message contains. */
export function previewIframeHtml(html) {
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return '<iframe title="Email preview" sandbox="" referrerpolicy="no-referrer" style="width:100%;height:360px;border:1px solid var(--line);border-radius:var(--radius-sm);background:#fff" srcdoc="' + esc(previewDoc(html)) + '"></iframe>';
}

/* ---------- honest status wording ---------- */
const NEG = { bounced: "Bounced", soft_bounced: "Temporarily bounced", blocked: "Blocked", invalid: "Invalid address", spam: "Marked as spam", unsubscribed: "Unsubscribed", error: "Delivery error" };
/** One label per message. "Accepted by Brevo" is NOT delivery: only a Brevo event can say delivered. */
export function messageState(m) {
  const s = m.sendStatus, d = m.deliveryStatus;
  if (s === "queued") return { label: "Queued", cls: "badge--upcoming", note: m.error || "" };
  if (s === "sending") return { label: "Sending", cls: "badge--upcoming", note: "" };
  if (s === "failed") return { label: "Failed", cls: "badge--warn", note: m.error || "" };
  if (s === "uncertain") return { label: "Unconfirmed", cls: "badge--warn", note: "Brevo\u2019s answer was not received. It may or may not have been sent; it was not sent again automatically." };
  if (s === "accepted") {
    if (NEG[d]) return { label: NEG[d], cls: "badge--warn", note: m.error || "" };
    if (d === "clicked") return { label: "Clicked", cls: "badge--open", note: "" };
    if (d === "opened") return { label: "Opened", cls: "badge--open", note: "" };
    if (d === "delivered") return { label: "Delivered", cls: "badge--open", note: "" };
    if (d === "deferred") return { label: "Delayed", cls: "badge--upcoming", note: "Brevo is retrying delivery." };
    if (d === "sent") return { label: "Sent", cls: "badge--upcoming", note: "Waiting for a delivery confirmation." };
    return { label: "Accepted by Brevo", cls: "badge--upcoming", note: "Handed to Brevo. Delivery is not confirmed yet." };
  }
  return { label: s || "Unknown", cls: "badge--warn", note: "" };
}
export function batchState(b) {
  const map = { queued: ["Queued", "badge--upcoming"], sending: ["In progress", "badge--upcoming"], completed: ["Completed", "badge--open"], completed_with_issues: ["Completed with issues", "badge--warn"], blocked: ["Blocked", "badge--warn"] };
  const x = map[b.status] || [b.status || "Unknown", "badge--warn"]; return { label: x[0], cls: x[1] };
}
export function canRetry(b) { return !!b && (b.counts.failed > 0); }
export function needsResume(b) { return !!b && (b.counts.queued > 0 || b.counts.sending > 0); }

/* ---------- confirmation ---------- */
/** Everyone confirms the count. A bulk send must also type a phrase, so it cannot be done by a stray click. */
export function confirmPhrase(count) { return count > 1 ? "SEND " + count : ""; }
export function sendSummary(p) { return (p.count === 1 ? "1 recipient" : p.count + " recipients") + " \u00B7 " + (p.templateName || "Custom email") + " \u00B7 " + (p.tournamentName || p.tournamentId); }
export function newRequestId() { const a = new Uint8Array(16); (globalThis.crypto || {}).getRandomValues ? globalThis.crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.floor(Math.random() * 256); }); return "req_" + Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join(""); }
