/* ES TRAINERS ConTroller — Email Center (Phase 5), powered by the Brevo Transactional Email API through Apps Script.
   The browser NEVER talks to Brevo and never sees the API key. It never supplies an email address either: it only says WHICH teams
   (by registration ID or by filter) and the server resolves, validates, renders and sends one separate message per recipient.
   Status wording is honest: "Accepted by Brevo" is not "Delivered"; only a Brevo delivery event can say delivered.
   Room ID / password are kept only in this page's memory while a batch is being sent. They are never stored or logged. */
import { callAdmin, ApiError } from "./api.js";
import { can } from "./permissions.js";
import { icon } from "./icons.js";
import { esc, qs, qsa, toast, withBusy, skeletonRows, emptyState, errorState } from "./ui.js";
import { watchTournaments } from "./tournaments.js";
import { dialog } from "./dialog.js";
import { panel } from "./panel.js";
import * as E from "./email-model.js";

const errText = (err) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
const noteOf = (err) => (err instanceof ApiError && err.fields ? Object.keys(err.fields).map((k) => String(err.fields[k])).filter((x, i, a) => a.indexOf(x) === i).join(" ") : "");
const alertBox = (kind, text) => '<div class="alert alert--' + kind + '" role="status" style="margin-bottom:var(--space-3)">' + icon(kind === "ok" ? "check" : "alert", "icon--sm") + "<span>" + esc(text) + "</span></div>";
const sbadge = (m) => { const s = E.messageState(m); return '<span class="badge ' + s.cls + '">' + esc(s.label) + "</span>"; };
const bbadge = (b) => { const s = E.batchState(b); return '<span class="badge ' + s.cls + '">' + esc(s.label) + "</span>"; };
const fmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const when = (iso) => { const ms = Date.parse(iso || ""); return Number.isFinite(ms) ? fmt.format(new Date(ms)) : "\u2014"; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TABS = [["overview", "Overview"], ["compose", "Compose"], ["history", "History"]];

export function mount(container, ctx) {
  const S = { alive: true, closeDialog: null, tab: "overview", tid: "", list: null, tpl: null, tplErr: "", status: null, secrets: {}, sendRid: null, preview: null, previewSig: "", recipients: null, hist: { tournamentId: "", category: "", status: "", q: "", from: "", to: "", offset: 0, limit: 20 }, compose: { templateId: "", subject: "", html: "", vars: {}, mode: "all", keys: {}, f: { q: "", paymentStatus: "", from: "", to: "" }, includeRemoved: false } };
  container.innerHTML = '<div class="page-head"><div><h1 id="page-h1" tabindex="-1">Email Center</h1><p>Send individual, selected or tournament-wide emails through Brevo, and follow what happened to each one.</p></div>' +
    '<div class="field" style="min-width:min(300px,100%);margin:0"><label class="label" for="m-tid">Tournament</label><select class="select" id="m-tid" disabled><option>Loading\u2026</option></select></div></div><div id="m-tabs" role="tablist" style="display:flex;gap:var(--space-2);flex-wrap:wrap;margin-bottom:var(--space-4)"></div><div id="m-view">' + skeletonRows(3) + "</div>";
  const view = qs("#m-view", container), sel = qs("#m-tid", container);
  const unsub = watchTournaments((st) => {
    if (!S.alive || !st.items) return;
    S.list = st.items.slice().sort((a, b) => (b.startMs || 0) - (a.startMs || 0)); if (!S.list.length) { sel.innerHTML = "<option>No tournaments</option>"; return; }
    const first = !S.tid; if (first) S.tid = S.list[0].id;
    sel.innerHTML = S.list.map((t) => '<option value="' + esc(t.id) + '"' + (t.id === S.tid ? " selected" : "") + ">" + esc(t.title || t.id) + "</option>").join(""); sel.disabled = false; if (first) draw();
  });
  sel.addEventListener("change", () => { S.tid = sel.value; S.preview = null; S.recipients = null; S.compose.keys = {}; draw(); });
  const cleanup = () => { S.alive = false; S.secrets = {}; if (S.closeDialog) S.closeDialog(); unsub(); S.tpl = S.status = S.preview = S.recipients = null; container.innerHTML = ""; };
  function paintTabs() { const el = qs("#m-tabs", container); el.innerHTML = TABS.map(([k, l]) => '<button class="btn btn--sm ' + (S.tab === k ? "btn--primary" : "btn--outline") + '" role="tab" aria-selected="' + (S.tab === k) + '" data-tab="' + k + '" type="button">' + esc(l) + "</button>").join(""); qsa("[data-tab]", el).forEach((b) => b.addEventListener("click", () => { S.tab = b.dataset.tab; draw(); })); }
  async function ensureTemplates() { if (S.tpl) return true; try { S.tpl = await callAdmin("admin.email.templates", {}); return true; } catch (err) { S.tplErr = errText(err); return false; } }
  function draw() { if (!S.alive || !S.tid) return; paintTabs(); ({ overview: drawOverview, compose: drawCompose, history: drawHistory })[S.tab](); }

  /* ===================== Overview ===================== */
  async function drawOverview() {
    view.innerHTML = skeletonRows(3);
    let st; try { st = await callAdmin("admin.email.status", {}); } catch (err) { if (S.alive) view.innerHTML = errorState("Could not load the Email Center", errText(err), "m-retry"); const b = qs("#m-retry", view); if (b) b.addEventListener("click", draw); return; }
    if (!S.alive) return; S.status = st;
    let recent = []; try { recent = (await callAdmin("admin.email.listBatches", { limit: 5 })).batches; } catch (e) { recent = []; }
    if (!S.alive) return;
    const row = (label, ok, extra) => "<div><dt>" + esc(label) + "</dt><dd>" + (ok ? '<span class="badge badge--open">Ready</span>' : '<span class="badge badge--warn">Not set</span>') + (extra ? " " + esc(extra) : "") + "</dd></div>";
    view.innerHTML = (st.configured ? "" : '<div class="alert alert--warn" style="margin-bottom:var(--space-4)">' + icon("alert", "icon--sm") + "<span><strong>Brevo is not fully configured, so nothing can be sent yet.</strong> The API key and sender are saved in Apps Script \u2192 Project Settings \u2192 Script Properties (BREVO_API_KEY, BREVO_SENDER_EMAIL), never in this website. See the setup guide in PHASE5.md.</span></div>") +
      '<div class="detail-grid"><section class="card"><div class="card__head"><h2 class="card__title">' + icon("mail") + 'Brevo connection</h2></div><dl class="kv">' + row("API key (Script Property)", st.apiKeySet) + row("Sender", st.senderValid, st.senderValid ? st.senderEmail : "") + row("Webhook secret (delivery tracking)", st.webhookSecretSet) + "</dl>" +
      '<div id="m-verify" style="margin-top:var(--space-3)"></div><div class="btn-row" style="margin-top:var(--space-3)"><button class="btn btn--outline" id="m-vbtn" type="button"' + (st.apiKeySet ? "" : " disabled") + '>Verify connection</button><button class="btn btn--outline" id="m-tbtn" type="button"' + (st.configured ? "" : " disabled") + ">Send a test email to me</button></div></section>" +
      '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("refresh") + 'Delivery tracking</h2></div><p class="muted">Brevo can report delivered, opened, clicked and bounced events to this system. Add a webhook in Brevo that points to:</p><p><code style="word-break:break-all">' + esc((st.webhookBaseUrl || "(your Apps Script web app URL)") + "?brevo=YOUR_WEBHOOK_SECRET") + '</code></p><p class="hint">Replace YOUR_WEBHOOK_SECRET with the value you saved as BREVO_WEBHOOK_SECRET. Without the webhook, messages stay at \u201CAccepted by Brevo\u201D: delivery cannot be confirmed from here.</p></section>' +
      '<section class="card span-2"><div class="card__head"><h2 class="card__title">' + icon("list") + "Recent emails</h2></div>" + (recent.length ? batchTable(recent) : emptyState("Nothing sent yet", "Emails you send appear here with their delivery status.", "mail")) + "</section></div>";
    const vb = qs("#m-vbtn", view); vb.addEventListener("click", () => withBusy(vb, async () => { try { const r = await callAdmin("admin.email.status", { verify: true }); qs("#m-verify", view).innerHTML = alertBox(r.reachable ? "ok" : "warn", r.providerMessage || "Checked."); } catch (err) { qs("#m-verify", view).innerHTML = alertBox("error", errText(err)); } }));
    qs("#m-tbtn", view).addEventListener("click", () => { S.tab = "compose"; draw(); });
    bindBatchRows(view, recent);
  }
  function batchTable(list) {
    return '<div class="table-wrap"><table class="table"><thead><tr><th>When</th><th>Email</th><th>Recipients</th><th>Status</th><th>Results</th><th></th></tr></thead><tbody>' + list.map((b, i) => '<tr><td data-label="When">' + esc(when(b.createdAt)) + '<div class="cell-sub">' + esc(b.createdByEmail) + '</div></td><td class="cell-main" data-label="Email"><span class="cell-title">' + esc(b.subject) + '</span><div class="cell-sub">' + esc(b.templateName) + (b.test ? " \u00B7 test" : "") + " \u00B7 " + esc(b.tournamentId) + '</div></td><td data-label="Recipients">' + esc(b.recipientCount) + '</td><td data-label="Status">' + bbadge(b) + '</td><td data-label="Results">' + esc(b.counts.accepted) + " accepted" + (b.counts.failed ? ", " + esc(b.counts.failed) + " failed" : "") + (b.counts.uncertain ? ", " + esc(b.counts.uncertain) + " unconfirmed" : "") + (b.counts.queued ? ", " + esc(b.counts.queued) + " waiting" : "") + '</td><td data-label=""><button class="btn btn--outline btn--sm" type="button" data-b="' + i + '">Open</button></td></tr>').join("") + "</tbody></table></div>";
  }
  function bindBatchRows(root, list) { qsa("[data-b]", root).forEach((b) => b.addEventListener("click", () => openBatch(list[Number(b.dataset.b)].batchId))); }

  /* ===================== Compose ===================== */
  async function drawCompose() {
    view.innerHTML = skeletonRows(3);
    if (!(await ensureTemplates())) { view.innerHTML = errorState("Could not load templates", S.tplErr, "m-retry"); const b = qs("#m-retry", view); if (b) b.addEventListener("click", draw); return; }
    if (!S.alive) return; const c = S.compose, T = S.tpl.templates, tmpl = T.find((t) => t.id === c.templateId) || null;
    const optGroups = E.CATEGORIES.filter((g) => g[0] !== "custom").map((g) => '<optgroup label="' + esc(g[1]) + '">' + T.filter((t) => t.category === g[0]).map((t) => '<option value="' + esc(t.id) + '"' + (t.id === c.templateId ? " selected" : "") + (t.usable ? "" : " disabled") + ">" + esc(t.name) + (t.usable ? "" : " (needs room-credentials permission)") + "</option>").join("") + "</optgroup>").join("");
    const manual = tmpl ? tmpl.manualFields : E.tokens(c.subject + " " + c.html).filter((n) => (S.tpl.fields.find((f) => f.name === n) || {}).kind === "manual");
    const fieldHtml = (n) => { const meta = S.tpl.fields.find((f) => f.name === n) || {}, label = E.FIELD_LABELS[n] || n, multi = E.FIELD_MULTILINE.includes(n), v = esc(c.vars[n] || "");
      return '<div class="field"><label class="label" for="v-' + n + '">' + esc(label) + (meta.sensitive ? ' <span class="badge badge--warn badge--plain">Sensitive</span>' : "") + "</label>" + (multi ? '<textarea class="input" id="v-' + n + '" data-var="' + n + '" rows="3" maxlength="' + (meta.max || 2000) + '" style="resize:vertical">' + v + "</textarea>" : '<input class="input" id="v-' + n + '" data-var="' + n + '" maxlength="' + (meta.max || 120) + '" autocomplete="off" ' + (meta.sensitive ? 'spellcheck="false" ' : "") + 'value="' + v + '">') + (meta.sensitive ? '<p class="hint">Kept only in this page while sending. Never stored, logged or shown again.</p>' : "") + "</div>"; };
    const radios = [["all", "Every matching team in this tournament"], ["selected", "Only the teams I select"], ["filtered", "Teams matching a filter"]].map((x) => '<label class="check" style="display:flex;margin-bottom:var(--space-2)"><input type="radio" name="c-mode" value="' + x[0] + '"' + (c.mode === x[0] ? " checked" : "") + "><span>" + esc(x[1]) + "</span></label>").join("");
    view.innerHTML = '<div class="detail-grid"><section class="card"><div class="card__head"><h2 class="card__title">' + icon("mail") + "1. Message</h2></div>" +
      '<div class="field"><label class="label" for="c-tpl">Template</label><select class="select" id="c-tpl"><option value="">Custom email (write your own)</option>' + optGroups + "</select></div>" +
      (tmpl ? '<div class="field"><span class="label">Subject</span><div class="input" style="min-height:auto">' + esc(tmpl.subject) + '</div><p class="hint">Placeholders such as {{teamName}} are filled in for each team.' + (tmpl.removedOnly ? " Goes only to teams that were removed." : "") + (tmpl.audience === "orders" ? " Goes to people whose payment did not complete." : "") + (tmpl.refundNeeds.length ? " Only teams whose refund is " + tmpl.refundNeeds.join(" or ") + " (confirmed by the payment provider)." : "") + "</p></div>" :
        '<div class="field"><label class="label" for="c-sub">Subject</label><input class="input" id="c-sub" maxlength="200" autocomplete="off" value="' + esc(c.subject) + '"></div><div class="field"><label class="label" for="c-html">Message (HTML)</label><textarea class="input" id="c-html" rows="9" spellcheck="false" style="font-family:monospace;resize:vertical">' + esc(c.html) + '</textarea><p class="hint">Allowed tags: ' + esc(S.tpl.allowedTags.join(", ")) + '. Links must start with https://. Use placeholders like {{teamName}}. Scripts and event handlers are rejected.</p><div id="c-htmlcheck"></div></div>') +
      manual.map(fieldHtml).join("") + "</section>" +
      '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("users") + "2. Recipients</h2></div>" + radios +
      '<div id="c-mode-extra" style="margin-top:var(--space-2)"></div><label class="check" style="display:flex;margin-top:var(--space-3)"><input type="checkbox" id="c-removed"' + (c.includeRemoved ? " checked" : "") + '><span>Include teams that were soft-removed</span></label><p class="hint">Teams that were permanently removed have no email address and are never included. One message is sent per address, and nobody sees other recipients.</p></section>' +
      '<section class="card span-2"><div class="card__head"><h2 class="card__title">' + icon("check") + '3. Preview and send</h2></div><div id="c-out"><p class="muted">Preview first. Nothing is sent until you confirm.</p></div>' +
      '<div class="btn-row" style="margin-top:var(--space-3)"><button class="btn btn--outline" id="c-prev" type="button">Preview</button><button class="btn btn--primary" id="c-send" type="button" disabled>Send\u2026</button><button class="btn btn--outline" id="c-test" type="button">Send a test to me</button></div></section></div>';
    bindCompose(tmpl); drawModeExtra(); showPreview();
  }
  function readCompose() { const c = S.compose; qsa("[data-var]", view).forEach((el) => { c.vars[el.dataset.var] = el.value; }); const sub = qs("#c-sub", view), html = qs("#c-html", view); if (sub) c.subject = sub.value; if (html) c.html = html.value; c.includeRemoved = qs("#c-removed", view).checked; const f = c.f; ["q", "paymentStatus", "from", "to"].forEach((k) => { const el = qs("#f-" + k, view); if (el) f[k] = el.value; }); }
  function payload(extra) {
    const c = S.compose, tmpl = S.tpl.templates.find((t) => t.id === c.templateId), vars = {}; (tmpl ? tmpl.manualFields : E.tokens(c.subject + " " + c.html).filter((n) => (S.tpl.fields.find((f) => f.name === n) || {}).kind === "manual")).forEach((n) => { if (c.vars[n]) vars[n] = c.vars[n]; });
    const selection = c.mode === "selected" ? { mode: "selected", keys: Object.keys(c.keys).filter((k) => c.keys[k]) } : c.mode === "filtered" ? { mode: "filtered", filters: { q: c.f.q || undefined, paymentStatus: c.f.paymentStatus || undefined, from: c.f.from || undefined, to: c.f.to || undefined } } : { mode: "all" };
    return Object.assign({ tournamentId: S.tid, variables: vars, selection, includeRemoved: c.includeRemoved }, tmpl ? { templateId: tmpl.id } : { subject: c.subject, html: c.html }, extra || {});
  }
  const sigOf = () => JSON.stringify(payload());
  function bindCompose(tmpl) {
    qs("#c-tpl", view).addEventListener("change", (e) => { readCompose(); S.compose.templateId = e.target.value; S.preview = null; S.previewSig = ""; S.sendRid = null; drawCompose(); });
    qsa("[data-var],#c-sub,#c-html,#c-removed", view).forEach((el) => el.addEventListener("input", () => { readCompose(); invalidate(); if (el.id === "c-html" || el.id === "c-sub") htmlCheck(); }));
    qsa('[name="c-mode"]', view).forEach((r) => r.addEventListener("change", () => { readCompose(); S.compose.mode = r.value; invalidate(); drawModeExtra(); }));
    qs("#c-prev", view).addEventListener("click", (e) => withBusy(e.currentTarget, doPreview)); qs("#c-send", view).addEventListener("click", () => doSend(false)); const tb = qs("#c-test", view); tb.addEventListener("click", () => withBusy(tb, doTest));
    if (!tmpl) htmlCheck();
  }
  function invalidate() { S.preview = null; S.previewSig = ""; S.sendRid = null; const s = qs("#c-send", view); if (s) s.disabled = true; const o = qs("#c-out", view); if (o) o.innerHTML = '<p class="muted">Something changed. Preview again before sending.</p>'; }
  function htmlCheck() { const box = qs("#c-htmlcheck", view); if (!box) return; const c = S.compose, problems = E.htmlProblems(c.html), unknown = E.unknownTokens(c.subject + " " + c.html, S.tpl.fields.map((f) => f.name)); const all = problems.concat(unknown.map((n) => "Unknown placeholder {{" + n + "}}.")); box.innerHTML = all.length ? '<ul class="dlg__list" style="color:var(--danger)">' + all.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>" : (c.html ? '<p class="hint">The HTML passed the safety check.</p>' : ""); }
  async function drawModeExtra() {
    const c = S.compose, el = qs("#c-mode-extra", view); if (!el) return;
    if (c.mode === "filtered") { el.innerHTML = '<div class="field"><label class="label" for="f-q">Team name or registration ID contains</label><input class="input" id="f-q" value="' + esc(c.f.q) + '" autocomplete="off"></div><div class="field"><label class="label" for="f-paymentStatus">Payment status</label><select class="select" id="f-paymentStatus"><option value="">Any</option>' + ["paid", "partially_refunded", "refund_pending", "refunded"].map((k) => '<option value="' + k + '"' + (c.f.paymentStatus === k ? " selected" : "") + ">" + k.replace(/_/g, " ") + "</option>").join("") + '</select></div><div class="inline"><div class="field" style="margin:0;flex:1"><label class="label" for="f-from">Registered from</label><input class="input" id="f-from" type="date" value="' + esc(c.f.from) + '"></div><div class="field" style="margin:0;flex:1"><label class="label" for="f-to">Registered to</label><input class="input" id="f-to" type="date" value="' + esc(c.f.to) + '"></div></div>'; qsa("input,select", el).forEach((x) => x.addEventListener("input", () => { readCompose(); invalidate(); })); }
    else if (c.mode === "selected") {
      el.innerHTML = '<div id="c-teams">' + (S.recipients ? "" : '<button class="btn btn--outline btn--sm" id="c-load" type="button">Load teams</button>') + "</div>"; if (S.recipients) return paintTeams();
      qs("#c-load", el).addEventListener("click", (e) => withBusy(e.currentTarget, async () => { readCompose(); try { const r = await callAdmin("admin.email.preview", Object.assign(payload(), { selection: { mode: "all" } })); S.recipients = r.recipients; paintTeams(); if (r.issueCount && !r.recipients.length) qs("#c-teams", view).insertAdjacentHTML("afterbegin", alertBox("warn", "No team can be used with the current message: " + (r.issues[0] ? r.issues[0].reason : "no matching recipients") + ".")); } catch (err) { qs("#c-teams", view).insertAdjacentHTML("afterbegin", alertBox("error", errText(err))); } }));
    } else el.innerHTML = '<p class="hint">Every active team that matches the template (soft-removed teams excluded unless ticked below).</p>';
  }
  function paintTeams() { const box = qs("#c-teams", view); if (!box) return; const c = S.compose; box.innerHTML = (S.recipients.length ? '<div style="max-height:240px;overflow:auto;border:1px solid var(--line);border-radius:var(--radius-sm);padding:var(--space-2)">' + S.recipients.map((r) => '<label class="check" style="display:flex;margin-bottom:6px"><input type="checkbox" data-k="' + esc(r.key) + '"' + (c.keys[r.key] ? " checked" : "") + "><span>" + esc(r.teamName || r.key) + ' <span class="muted">' + esc(r.emailMasked) + "</span></span></label>").join("") + '</div><p class="hint" id="c-count"></p>' : '<p class="muted">No teams to choose from.</p>'); const upd = () => { const n = Object.keys(c.keys).filter((k) => c.keys[k]).length; const el = qs("#c-count", view); if (el) el.textContent = n + " selected"; }; qsa("[data-k]", box).forEach((x) => x.addEventListener("change", () => { c.keys[x.dataset.k] = x.checked; upd(); invalidate(); })); upd(); }

  async function doPreview() {
    readCompose(); const out = qs("#c-out", view), c = S.compose;
    if (!c.templateId) { const p = E.htmlProblems(c.html); if (p.length) { out.innerHTML = alertBox("error", p.join(" ")); return; } }
    try { S.preview = await callAdmin("admin.email.preview", payload()); S.previewSig = sigOf(); } catch (err) { if (!S.alive) return; S.preview = null; out.innerHTML = alertBox("error", errText(err) + " " + noteOf(err)); return; }
    if (S.alive) showPreview();
  }
  function showPreview() {
    const p = S.preview, out = qs("#c-out", view), send = qs("#c-send", view); if (!out || !p) return;
    const issues = p.issues.length ? '<div class="alert alert--error" style="margin-bottom:var(--space-3)">' + icon("alert", "icon--sm") + "<span><strong>" + p.issueCount + " recipient(s) cannot be sent to:</strong> " + p.issues.slice(0, 6).map((i) => esc((i.teamName || i.key) + " (" + i.reason + ")")).join("; ") + (p.issueCount > 6 ? "; \u2026" : "") + ". Fix the message or deselect them. Nothing is sent while problems exist.</span></div>" : "";
    out.innerHTML = issues + (p.recipientCount ? '<dl class="kv" style="margin-bottom:var(--space-3)"><div><dt>Tournament</dt><dd>' + esc((S.list.find((t) => t.id === S.tid) || {}).title || S.tid) + "</dd></div><div><dt>Recipients</dt><dd><strong>" + esc(p.recipientCount) + "</strong>" + (p.bulk ? ' <span class="badge badge--warn">Bulk</span>' : "") + "</dd></div><div><dt>Email type</dt><dd>" + esc(p.category) + (p.sensitive ? ' <span class="badge badge--warn">Contains room credentials</span>' : "") + "</dd></div><div><dt>Subject (first team)</dt><dd>" + esc(p.sample.subject) + "</dd></div></dl>" +
      '<p class="label">Preview for ' + esc(p.sample.forTeam) + " (" + esc(p.sample.toMasked) + ")</p>" + E.previewIframeHtml(p.sample.html) +
      '<details style="margin-top:var(--space-3)"><summary>Show all ' + esc(p.recipientCount) + ' recipients</summary><ul class="dlg__list">' + p.recipients.map((r) => "<li>" + esc(r.teamName) + " \u00B7 " + esc(r.emailMasked) + (r.removed ? " (removed)" : "") + "</li>").join("") + "</ul></details>" : (p.issues.length ? "" : emptyState("No recipients", "Nothing matches this selection.", "users")));
    if (send) send.disabled = !(p.recipientCount > 0 && p.issueCount === 0 && S.previewSig === sigOf());
  }
  async function doTest() {
    readCompose();
    const out = qs("#c-out", view), p = payload(); delete p.selection; delete p.includeRemoved; E.SENSITIVE_FIELDS.forEach((k) => { if (p.variables[k]) S.secrets[k] = p.variables[k]; });
    try { const r = await callAdmin("admin.email.sendTest", Object.assign(p, { requestId: E.newRequestId() })); const done = await runBatch(r.batch.batchId, () => {}); out.innerHTML = alertBox(done && done.batch.counts.accepted ? "ok" : "warn", done && done.batch.counts.accepted ? "A test email was handed to Brevo for your own address. Check your inbox; Brevo\u2019s acceptance is not a delivery confirmation." : "The test could not be sent: " + (done ? "see History for the reason." : "stopped.")); }
    catch (err) { if (S.alive) out.innerHTML = alertBox("error", errText(err) + " " + noteOf(err)); } finally { S.secrets = {}; }
  }

  /* ----- sending ----- */
  async function doSend(allowRepeat) {
    const p = S.preview; if (!p || !p.recipientCount || S.previewSig !== sigOf()) return;
    const c = S.compose, name = (S.list.find((t) => t.id === S.tid) || {}).title || S.tid, tmpl = S.tpl.templates.find((t) => t.id === c.templateId), phrase = E.confirmPhrase(p.recipientCount);
    const ok = await dialog(S, { title: p.bulk ? "Send to " + p.recipientCount + " teams?" : "Send this email?", confirmLabel: p.bulk ? "Send to " + p.recipientCount + " teams" : "Send email", danger: p.bulk, requireText: phrase || undefined, requireLabel: phrase ? "Type " + phrase + " to confirm" : undefined,
      bodyHtml: '<dl class="kv"><div><dt>Tournament</dt><dd>' + esc(name) + "</dd></div><div><dt>Recipients</dt><dd>" + esc(p.recipientCount) + "</dd></div><div><dt>Selection</dt><dd>" + esc(c.mode === "all" ? "Every matching team" : c.mode === "selected" ? "Selected teams" : "Filtered teams") + "</dd></div><div><dt>Subject</dt><dd>" + esc(p.sample.subject) + "</dd></div><div><dt>Email type</dt><dd>" + esc(tmpl ? tmpl.name : "Custom email") + '</dd></div></dl><p>Each team gets its own separate message. This cannot be recalled once sent.' + (p.sensitive ? " <strong>This email contains room credentials.</strong>" : "") + (allowRepeat ? " <strong>Some teams already received this same message in the last 24 hours.</strong>" : "") + "</p>" });
    if (!ok || !S.alive) return;
    if (!S.sendRid) S.sendRid = E.newRequestId();                              // one request id per preview: a double click or retry can never create a second batch
    E.SENSITIVE_FIELDS.forEach((k) => { if (c.vars[k]) S.secrets[k] = c.vars[k]; });
    const out = qs("#c-out", view); out.innerHTML = progressHtml(null, "Creating the batch\u2026");
    let r; try { r = await callAdmin("admin.email.send", Object.assign(payload(), { requestId: S.sendRid, confirmCount: p.recipientCount, allowRepeat: allowRepeat === true })); }
    catch (err) {
      if (!S.alive) return; S.secrets = {};
      if (err instanceof ApiError && err.code === "EMAIL_DUPLICATE") { out.innerHTML = alertBox("warn", err.message); const again = await dialog(S, { title: "Send the same message again?", confirmLabel: "Send again", danger: true, bodyHtml: "<p>" + esc(err.message) + "</p>" }); if (again && S.alive) { S.sendRid = null; return doSend(true); } showPreview(); return; }
      out.innerHTML = alertBox("error", errText(err) + " " + noteOf(err)); return;
    }
    if (!S.alive) return; if (r.duplicate) toast("This request was already submitted; showing its progress.", "info");
    await followBatch(out, r.batch.batchId);
  }
  function progressHtml(b, msg) { const done = b ? b.counts.accepted + b.counts.failed + b.counts.uncertain : 0, total = b ? b.recipientCount : 0; return '<div class="alert" style="margin-bottom:var(--space-2)">' + icon("info", "icon--sm") + "<span>" + esc(msg || (b ? b.counts.accepted + " accepted \u00B7 " + b.counts.failed + " failed \u00B7 " + b.counts.uncertain + " unconfirmed \u00B7 " + (b.counts.queued + b.counts.sending) + " waiting" : "")) + '</span></div><div style="height:8px;background:var(--line);border-radius:99px;overflow:hidden"><div style="height:100%;width:' + (total ? Math.round((done / total) * 100) : 5) + '%;background:var(--blue)"></div></div>'; }
  async function followBatch(out, batchId) {
    const res = await runBatch(batchId, (b, note) => { out.innerHTML = progressHtml(b, note); });
    S.secrets = {}; if (!S.alive || !res) return; const b = res.batch;
    out.innerHTML = alertBox(b.status === "completed" ? "ok" : "warn", b.status === "completed" ? "All " + b.counts.accepted + " message(s) were accepted by Brevo. This is not a delivery confirmation: open the batch in History to follow delivery." : b.status === "blocked" ? "Sending stopped: " + (b.blockedReason === "PROVIDER_AUTH" ? "Brevo refused the key or this server\u2019s IP address." : "Brevo reports a plan or credit problem.") + " Nothing was lost; fix it, then open the batch in History and resume." : b.counts.accepted + " accepted, " + b.counts.failed + " failed, " + b.counts.uncertain + " unconfirmed. Open the batch to see why and to retry only what can safely be retried.") + '<div class="btn-row"><button class="btn btn--primary" id="c-open" type="button">Open this batch</button></div>';
    qs("#c-open", out).addEventListener("click", () => openBatch(batchId)); S.preview = null; S.previewSig = ""; S.sendRid = null; const s = qs("#c-send", view); if (s) s.disabled = true;
  }
  /** Sends the next chunks until the batch is finished, blocked or the page is left. Safe to call again: the server never sends a recipient twice. */
  async function runBatch(batchId, onProgress) {
    let last = null;
    for (let i = 0; i < 80 && S.alive; i++) {
      const r = await callAdmin("admin.email.process", { batchId, secretVariables: Object.keys(S.secrets).length ? S.secrets : undefined }); last = r; onProgress(r.batch, "");
      if (r.done || r.batch.status === "blocked") return r;
      if (r.retryAfterSec) { for (let s = Math.min(r.retryAfterSec, 60); s > 0 && S.alive; s--) { onProgress(r.batch, "Brevo asked us to slow down. Continuing in " + s + "s\u2026"); await sleep(1000); } }
    }
    return last;
  }

  /* ===================== History ===================== */
  function drawHistory() {
    const h = S.hist;
    view.innerHTML = '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("list") + 'History</h2></div><div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:end;margin-bottom:var(--space-3)">' +
      '<div class="field" style="margin:0;flex:1 1 200px"><label class="label" for="h-q">Search subject or template</label><input class="input" id="h-q" value="' + esc(h.q) + '" autocomplete="off"></div>' +
      '<div class="field" style="margin:0"><label class="label" for="h-t">Tournament</label><select class="select" id="h-t"><option value="">All</option>' + (S.list || []).map((t) => '<option value="' + esc(t.id) + '"' + (h.tournamentId === t.id ? " selected" : "") + ">" + esc(t.title || t.id) + "</option>").join("") + "</select></div>" +
      '<div class="field" style="margin:0"><label class="label" for="h-c">Category</label><select class="select" id="h-c"><option value="">All</option>' + E.CATEGORIES.map((g) => '<option value="' + g[0] + '"' + (h.category === g[0] ? " selected" : "") + ">" + esc(g[1]) + "</option>").join("") + "</select></div>" +
      '<div class="field" style="margin:0"><label class="label" for="h-s">Status</label><select class="select" id="h-s"><option value="">All</option>' + [["completed", "Completed"], ["completed_with_issues", "Completed with issues"], ["sending", "In progress"], ["queued", "Queued"], ["blocked", "Blocked"]].map((s) => '<option value="' + s[0] + '"' + (h.status === s[0] ? " selected" : "") + ">" + esc(s[1]) + "</option>").join("") + "</select></div>" +
      '<div class="field" style="margin:0"><label class="label" for="h-f">From</label><input class="input" id="h-f" type="date" value="' + esc(h.from) + '"></div><div class="field" style="margin:0"><label class="label" for="h-to">To</label><input class="input" id="h-to" type="date" value="' + esc(h.to) + '"></div><button class="btn btn--primary" id="h-go" type="button">Apply</button></div><div id="h-body">' + skeletonRows(3) + "</div></section>";
    const go = () => { h.q = qs("#h-q", view).value.trim(); h.tournamentId = qs("#h-t", view).value; h.category = qs("#h-c", view).value; h.status = qs("#h-s", view).value; h.from = qs("#h-f", view).value; h.to = qs("#h-to", view).value; h.offset = 0; loadHistory(); };
    qs("#h-go", view).addEventListener("click", go); qs("#h-q", view).addEventListener("keydown", (e) => { if (e.key === "Enter") go(); }); loadHistory();
  }
  async function loadHistory() {
    const body = qs("#h-body", view); if (!body) return; const h = S.hist; body.innerHTML = skeletonRows(3);
    let r; try { r = await callAdmin("admin.email.listBatches", { tournamentId: h.tournamentId || undefined, category: h.category || undefined, status: h.status || undefined, q: h.q || undefined, from: h.from || undefined, to: h.to || undefined, offset: h.offset, limit: h.limit }); } catch (err) { if (S.alive) { body.innerHTML = errorState("Could not load history", errText(err) + " " + noteOf(err), "h-retry"); const b = qs("#h-retry", body); if (b) b.addEventListener("click", loadHistory); } return; }
    if (!S.alive) return;
    if (!r.batches.length) { body.innerHTML = emptyState("No emails found", "Nothing matches these filters.", "mail"); return; }
    body.innerHTML = batchTable(r.batches) + '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:var(--space-3);flex-wrap:wrap;gap:var(--space-2)"><span class="muted">Showing ' + (r.offset + 1) + "\u2013" + (r.offset + r.batches.length) + " of " + r.total + (r.note ? " \u00B7 " + esc(r.note) : "") + '</span><span class="btn-row"><button class="btn btn--outline btn--sm" id="h-prev" type="button"' + (r.offset ? "" : " disabled") + '>Previous</button><button class="btn btn--outline btn--sm" id="h-next" type="button"' + (r.offset + r.limit < r.total ? "" : " disabled") + ">Next</button></span></div>";
    bindBatchRows(body, r.batches); qs("#h-prev", body).addEventListener("click", () => { h.offset = Math.max(0, h.offset - h.limit); loadHistory(); }); qs("#h-next", body).addEventListener("click", () => { h.offset += h.limit; loadHistory(); });
  }
  async function openBatch(batchId) {
    const pn = panel(S, { title: "Email batch", width: 900, html: skeletonRows(3) });
    const render = async () => {
      let d; try { d = await callAdmin("admin.email.getBatch", { batchId }); } catch (err) { if (!pn.closed) pn.set(errorState("Could not load this batch", errText(err), "b-x")); return; }
      if (pn.closed || !S.alive) return; const b = d.batch, m = d.messages;
      pn.set('<div id="b-msg"></div><dl class="kv"><div><dt>Email</dt><dd>' + esc(b.subject) + "</dd></div><div><dt>Template</dt><dd>" + esc(b.templateName) + (b.test ? " (test)" : "") + "</dd></div><div><dt>Tournament</dt><dd>" + esc(b.tournamentId) + "</dd></div><div><dt>Sent by</dt><dd>" + esc(b.createdByEmail) + " \u00B7 " + esc(when(b.createdAt)) + "</dd></div><div><dt>Status</dt><dd>" + bbadge(b) + "</dd></div><div><dt>Results</dt><dd>" + esc(b.counts.accepted) + " accepted \u00B7 " + esc(b.counts.failed) + " failed \u00B7 " + esc(b.counts.uncertain) + " unconfirmed \u00B7 " + esc(b.counts.queued + b.counts.sending) + " waiting</dd></div></dl>" +
        (b.blockedReason ? alertBox("warn", "Sending is blocked (" + b.blockedReason + "). Fix the cause in Brevo or Script Properties, then resume.") : "") +
        '<div class="btn-row" style="margin:var(--space-3) 0">' + (E.needsResume(b) ? '<button class="btn btn--primary" id="b-resume" type="button">Resume sending</button>' : "") + (E.canRetry(b) ? '<button class="btn btn--outline" id="b-retry" type="button">Retry failed (' + esc(b.counts.failed) + ")</button>" : "") + (b.counts.uncertain ? '<button class="btn btn--outline" id="b-unc" type="button">Retry unconfirmed (' + esc(b.counts.uncertain) + ")\u2026</button>" : "") + "</div>" +
        (b.sensitive && (E.needsResume(b) || E.canRetry(b)) ? '<div class="alert">' + icon("lock", "icon--sm") + '<span>This email contains room credentials, which are never stored. To resume or retry, re-enter them: <input class="input" id="b-rid" placeholder="Room ID" style="max-width:160px;display:inline-block"> <input class="input" id="b-rpw" placeholder="Room password" style="max-width:200px;display:inline-block"></span></div>' : "") +
        '<div class="table-wrap"><table class="table"><thead><tr><th>Team</th><th>Recipient</th><th>Status</th><th>Detail</th><th>Time</th></tr></thead><tbody>' + m.map((x) => { const s = E.messageState(x); return '<tr><td data-label="Team">' + esc(x.teamName || "\u2014") + '</td><td data-label="Recipient">' + esc(x.recipientEmail) + '</td><td data-label="Status">' + sbadge(x) + (x.attempts > 1 ? '<div class="cell-sub">' + esc(x.attempts) + " attempts</div>" : "") + '</td><td data-label="Detail">' + esc(s.note || x.error || "") + '</td><td data-label="Time">' + esc(when(x.sentAt || x.createdAt)) + (x.lastEvent ? '<div class="cell-sub">' + esc(x.lastEvent) + " \u00B7 " + esc(when(x.lastEventAt)) + "</div>" : "") + "</td></tr>"; }).join("") + "</tbody></table></div>");
      const secrets = () => { const a = qs("#b-rid", pn.el), p = qs("#b-rpw", pn.el); S.secrets = a && p ? { roomId: a.value.trim(), roomPassword: p.value.trim() } : {}; };
      const msg = (k, t) => { const el = qs("#b-msg", pn.el); if (el) el.innerHTML = alertBox(k, t); };
      const resume = qs("#b-resume", pn.el); if (resume) resume.addEventListener("click", () => withBusy(resume, async () => { secrets(); try { await runBatch(batchId, () => {}); } catch (err) { msg("error", errText(err)); } S.secrets = {}; await render(); }));
      const retry = qs("#b-retry", pn.el); if (retry) retry.addEventListener("click", () => withBusy(retry, async () => { secrets(); try { const r = await callAdmin("admin.email.retry", { batchId }); toast(r.requeued + " recipient(s) queued for retry.", "ok"); await runBatch(batchId, () => {}); } catch (err) { msg("error", errText(err)); } S.secrets = {}; await render(); }));
      const unc = qs("#b-unc", pn.el); if (unc) unc.addEventListener("click", async () => { const ok = await dialog(S, { title: "Retry unconfirmed messages?", confirmLabel: "Retry anyway", danger: true, bodyHtml: "<p>For these recipients Brevo\u2019s answer was never received, so they <strong>may already have received the email</strong>. Retrying can send a duplicate. Only continue if you have checked Brevo\u2019s logs or accept that risk.</p>" }); if (!ok || !S.alive) return; secrets(); try { const r = await callAdmin("admin.email.retry", { batchId, includeUncertain: true }); toast(r.requeued + " recipient(s) queued.", "ok"); await runBatch(batchId, () => {}); } catch (err) { msg("error", errText(err)); } S.secrets = {}; await render(); });
    };
    await render();
  }
  return cleanup;
}
