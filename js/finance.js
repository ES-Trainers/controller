/* ES TRAINERS ConTroller — Finance & Payments (Phase 4).
   Every figure comes from the protected Apps Script finance actions, which read the REAL payment records (captured payments, refunds,
   pending and failed orders) and never multiply registeredTeams by the fee. The browser only displays what the account may see
   (viewPayments), and report files are built here from that same data (exportPayments). Refunds are executed by the server through
   the existing Razorpay integration; the screen never marks anything refunded until the server confirms the provider's answer. */
import { callAdmin, ApiError } from "./api.js";
import { can } from "./permissions.js";
import { icon } from "./icons.js";
import { esc, qs, qsa, toast, withBusy, skeletonRows, emptyState, errorState, copyText } from "./ui.js";
import { watchTournaments } from "./tournaments.js";
import { dialog } from "./dialog.js";
import { panel } from "./panel.js";
import { newRequestId } from "./email-model.js";
import * as F from "./finance-model.js";

const errText = (err) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
const fieldNote = (err) => (err instanceof ApiError && err.fields ? Object.keys(err.fields).map((k) => String(err.fields[k])).join(" ") : "");
const badge = (s) => '<span class="badge ' + (F.STATUS_CLASS[s] || "badge--warn") + '">' + esc(F.STATUS_LABELS[s] || s) + "</span>";
const rbadge = (s) => '<span class="badge ' + (s === "processed" ? "badge--open" : s === "failed" ? "badge--warn" : "badge--upcoming") + '">' + esc(F.REFUND_STATUS_LABELS[s] || s) + "</span>";
const alertBox = (kind, text) => '<div class="alert alert--' + kind + '" role="status" style="margin-bottom:var(--space-3)">' + icon(kind === "ok" ? "check" : "alert", "icon--sm") + "<span>" + esc(text) + "</span></div>";
const stat = (ic, label, value, note) => '<div class="card stat"><div class="stat__label">' + icon(ic) + esc(label) + '</div><div class="stat__value num" style="font-size:1.55rem">' + value + "</div>" + (note ? '<div class="stat__note">' + esc(note) + "</div>" : "") + "</div>";
const TABS = [["overview", "Overview"], ["payments", "Payments"], ["expenses", "Expenses"], ["reports", "Reports"]];

/** Markup of the payment details panel. The Refund button exists ONLY for accounts that hold initiateRefund (the server enforces it too). */
export function paymentDetailHtml(d, caps) {
  const p = d.payment, refunds = d.refunds || [], canRefund = caps.canRefund, canSync = caps.canSync;
  return '<div id="pd-msg"></div><dl class="kv"><div><dt>Payment ID</dt><dd class="copy-line"><code>' + esc(p.paymentId) + '</code> <button class="btn btn--outline btn--sm btn--icon" id="pd-copy" type="button" aria-label="Copy payment ID">' + icon("copy", "icon--sm") + "</button></dd></div><div><dt>Order ID</dt><dd><code>" + esc(p.orderId) + "</code></dd></div>" +
    (p.teamName ? "<div><dt>Team</dt><dd>" + esc(p.teamName) + (p.purged ? ' <span class="badge badge--done">Permanently removed</span>' : p.removed ? ' <span class="badge badge--warn">Removed (payment history kept)</span>' : "") + "</dd></div>" : "") + (p.registrationId ? "<div><dt>Registration ID</dt><dd><code>" + esc(p.registrationId) + "</code></dd></div>" : "") +
    "<div><dt>Status</dt><dd>" + badge(p.status) + "</dd></div><div><dt>Amount captured</dt><dd>" + esc(F.inr(p.amountPaise)) + "</dd></div><div><dt>Refunded (confirmed)</dt><dd>" + esc(F.inr(p.refundedPaise)) + "</dd></div><div><dt>Refund in progress</dt><dd>" + esc(F.inr(p.refundPendingPaise)) + "</dd></div><div><dt>Still refundable</dt><dd>" + esc(F.inr(p.eligiblePaise)) + "</dd></div>" +
    "<div><dt>Created</dt><dd>" + esc(F.fmtTs(p.createdAt) || "\u2014") + "</dd></div><div><dt>Confirmed</dt><dd>" + esc(F.fmtTs(p.confirmedAt) || "\u2014") + "</dd></div><div><dt>Reconciliation</dt><dd>" + (d.reconciliation ? esc(d.reconciliation.status) + (d.reconciliation.reason ? " \u00B7 " + esc(d.reconciliation.reason) : "") : "Registered normally") + "</dd></div></dl>" +
    '<h3 style="margin:var(--space-4) 0 var(--space-2)">Refund history</h3>' + (refunds.length ? '<div class="table-wrap"><table class="table"><thead><tr><th>Amount</th><th>Status</th><th>Reference</th><th>Source</th><th>When</th></tr></thead><tbody>' + refunds.map((x) => '<tr><td data-label="Amount">' + esc(F.inr(x.amountPaise)) + '</td><td data-label="Status">' + rbadge(x.status) + (x.error ? '<div class="cell-sub">' + esc(x.error) + "</div>" : "") + '</td><td data-label="Reference"><code>' + esc(x.razorpayRefundId || "\u2014") + '</code></td><td data-label="Source">' + esc(x.source === "auto" ? "Automatic" : "Administrator") + (x.createdByEmail ? '<div class="cell-sub">' + esc(x.createdByEmail) + "</div>" : "") + '</td><td data-label="When">' + esc(F.fmtTs(x.createdAt)) + "</td></tr>").join("") + "</tbody></table></div>" : '<p class="muted">No refunds recorded' + (d.reconciliation && d.reconciliation.refundId ? " here; an automatic refund " + esc(d.reconciliation.refundId) + " exists." : ".") + "</p>") +
    '<div class="btn-row" style="margin-top:var(--space-4)">' + (p.collected && canRefund ? '<button class="btn btn--danger" id="pd-refund" type="button">Refund\u2026</button>' : "") + (canSync ? '<button class="btn btn--outline" id="pd-sync" type="button">Refresh refund status</button>' : "") + "</div>" +
    (p.collected && !canRefund ? '<p class="hint" style="margin-top:var(--space-2)">' + icon("lock", "icon--sm") + " Starting a refund needs refund permission, which only the Owner can grant. You can still follow refund status here.</p>" : "");
}

export function mount(container, ctx) {
  const S = { alive: true, closeDialog: null, tid: "", tab: "overview", list: null, seq: 0, ov: null, pay: { status: "", q: "", from: "", to: "", offset: 0, limit: 25 }, payData: null, expData: null, showArchived: false, report: null };
  const canExport = can(ctx.access, "exportPayments"), canWriteExp = can(ctx.access, "runReconciliation"), canRefund = can(ctx.access, "initiateRefund"), canSync = can(ctx.access, "runReconciliation");
  const tabs = TABS.filter((t) => t[0] !== "reports" || canExport);
  container.innerHTML = '<div class="page-head"><div><h1 id="page-h1" tabindex="-1">Finance</h1><p>Payments, refunds, expenses and reports, calculated from the actual payment records.</p></div>' +
    '<div class="field" style="min-width:min(300px,100%);margin:0"><label class="label" for="f-tid">Tournament</label><select class="select" id="f-tid" disabled><option>Loading\u2026</option></select></div></div>' +
    '<div id="f-tabs" role="tablist" style="display:flex;gap:var(--space-2);flex-wrap:wrap;margin-bottom:var(--space-4)"></div><div id="f-view">' + skeletonRows(4) + "</div>";
  const view = qs("#f-view", container), sel = qs("#f-tid", container);
  const unsub = watchTournaments((st) => {
    if (!S.alive) return;
    if (st.error) { sel.innerHTML = "<option>Could not load</option>"; view.innerHTML = errorState("Could not load tournaments", "Check your connection and reload the page.", "f-retry"); return; }
    if (!st.items) return;
    S.list = st.items.slice().sort((a, b) => (b.startMs || 0) - (a.startMs || 0));
    if (!S.list.length) { sel.innerHTML = "<option>No tournaments</option>"; view.innerHTML = emptyState("No tournaments yet", "Finance appears here once a tournament exists.", "trophy"); return; }
    const first = !S.tid; if (first) S.tid = S.list[0].id;
    sel.innerHTML = S.list.map((t) => '<option value="' + esc(t.id) + '"' + (t.id === S.tid ? " selected" : "") + ">" + esc(t.title || t.id) + "</option>").join(""); sel.disabled = false;
    if (first) draw();
  });
  sel.addEventListener("change", () => { S.tid = sel.value; S.ov = null; S.payData = null; S.expData = null; S.report = null; S.pay.offset = 0; draw(); });
  const cleanup = () => { S.alive = false; if (S.closeDialog) S.closeDialog(); unsub(); S.ov = S.payData = S.expData = S.report = S.list = null; container.innerHTML = ""; };

  function paintTabs() {
    const el = qs("#f-tabs", container);
    el.innerHTML = tabs.map(([k, l]) => '<button class="btn btn--sm ' + (S.tab === k ? "btn--primary" : "btn--outline") + '" role="tab" aria-selected="' + (S.tab === k) + '" data-tab="' + k + '" type="button">' + esc(l) + "</button>").join("");
    qsa("[data-tab]", el).forEach((b) => b.addEventListener("click", () => { S.tab = b.dataset.tab; draw(); }));
  }
  function draw() { if (!S.alive || !S.tid) return; paintTabs(); ({ overview: drawOverview, payments: drawPayments, expenses: drawExpenses, reports: drawReports })[S.tab](); }
  const stale = (my) => !S.alive || my !== S.seq;

  /* ===================== Overview ===================== */
  async function drawOverview() {
    view.innerHTML = skeletonRows(4); const my = ++S.seq;
    try { S.ov = (await callAdmin("admin.finance.overview", { tournamentId: S.tid })); } catch (err) { if (stale(my)) return; view.innerHTML = errorState("Could not load the finance overview", errText(err), "f-retry2"); const b = qs("#f-retry2", view); if (b) b.addEventListener("click", draw); return; }
    if (stale(my)) return; const o = S.ov, c = o.collected, cap = o.capacity;
    let h = "";
    if (o.attention.count) h += '<div class="alert alert--warn" style="margin-bottom:var(--space-3)">' + icon("alert", "icon--sm") + "<span>" + o.attention.count + ' payment(s) need attention (captured money that is not yet refunded or has an unconfirmed refund). <button class="btn btn--outline btn--sm" id="f-att" type="button">Show them</button></span></div>';
    if (cap.counterMismatch) h += alertBox("warn", "The tournament counter (" + o.tournament.registeredTeamsCounter + ") differs from the number of paid teams found (" + cap.paidTeams + "). Figures below use the actual payment records.");
    h += '<div class="stats">' +
      stat("rupee", "Potential revenue", F.inr(o.potential.paise), "Maximum slots \u00D7 entry fee: capacity value, not money collected") +
      stat("rupee", "Gross collected", F.inr(c.grossPaise), c.capturedCount + " captured payment(s)") +
      stat("refresh", "Successful refunds", F.inr(c.refundedPaise), c.refundPendingPaise ? "In progress (not counted): " + F.inr(c.refundPendingPaise) : "Only provider-confirmed refunds") +
      stat("rupee", "Net collected", F.inr(c.netPaise), "Gross minus successful refunds. Not profit") +
      stat("clock", "Pending payments", o.pending.count + "", F.inr(o.pending.paise) + " not yet paid") +
      stat("alert", "Failed payments", o.failed.count + "", F.inr(o.failed.paise) + " recorded, not collected") +
      stat("users", "Capacity", cap.paidTeams + " / " + cap.maxTeams, cap.filledPercent + "% filled \u00B7 " + cap.availableSlots + " slot(s) free" + (cap.removedPaidTeams ? " \u00B7 " + cap.removedPaidTeams + " removed team(s) still hold a slot" : "")) +
      stat("list", "Recorded expenses", F.inr(o.expenses.totalPaise), o.expenses.count + " expense(s)" + (o.expenses.archivedCount ? " \u00B7 " + o.expenses.archivedCount + " archived" : "")) +
      stat("rupee", "Net after recorded expenses", o.profit.available ? F.inr(o.profit.paise) : "\u2014", o.profit.note) + "</div>";
    h += '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("rupee") + "Gross collected per day</h2></div>" + (o.series.length ? F.barChartSvg(o.series) : '<p class="muted">No captured payments yet.</p>') + "</section>";
    view.innerHTML = h;
    const a = qs("#f-att", view); if (a) a.addEventListener("click", () => { S.tab = "payments"; S.pay = { status: "attention", q: "", from: "", to: "", offset: 0, limit: 25 }; draw(); });
  }

  /* ===================== Payments ===================== */
  async function drawPayments() {
    const p = S.pay;
    view.innerHTML = '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("rupee") + 'Payments</h2></div>' +
      '<div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:end;margin-bottom:var(--space-3)">' +
      '<div class="field" style="margin:0;flex:1 1 220px"><label class="label" for="p-q">Search</label><input class="input" id="p-q" type="search" placeholder="Team, registration ID, payment ID or order ID" value="' + esc(p.q) + '" autocomplete="off"></div>' +
      '<div class="field" style="margin:0"><label class="label" for="p-st">Status</label><select class="select" id="p-st"><option value="">All</option>' + Object.keys(F.STATUS_LABELS).map((k) => '<option value="' + k + '"' + (p.status === k ? " selected" : "") + ">" + esc(F.STATUS_LABELS[k]) + "</option>").join("") + "</select></div>" +
      '<div class="field" style="margin:0"><label class="label" for="p-from">From</label><input class="input" id="p-from" type="date" value="' + esc(p.from) + '"></div><div class="field" style="margin:0"><label class="label" for="p-to">To</label><input class="input" id="p-to" type="date" value="' + esc(p.to) + '"></div>' +
      '<button class="btn btn--primary" id="p-go" type="button">Apply</button>' + (canSync ? '<button class="btn btn--outline" id="p-sync" type="button">Refresh refund status</button>' : "") + '</div><div id="p-body">' + skeletonRows(4) + "</div></section>";
    const go = () => { p.q = qs("#p-q", view).value.trim(); p.status = qs("#p-st", view).value; p.from = qs("#p-from", view).value; p.to = qs("#p-to", view).value; p.offset = 0; loadPayments(); };
    qs("#p-go", view).addEventListener("click", go); qs("#p-q", view).addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    const sync = qs("#p-sync", view); if (sync) sync.addEventListener("click", () => withBusy(sync, async () => { try { const r = await callAdmin("admin.finance.syncRefunds", { tournamentId: S.tid }); toast(r.report.updated ? r.report.updated + " refund record(s) updated from the payment provider." : "Refund statuses are up to date.", "ok"); S.ov = null; loadPayments(); } catch (err) { if (S.alive) toast(errText(err) + " " + fieldNote(err), "error"); } }));
    loadPayments();
  }
  async function loadPayments() {
    const body = qs("#p-body", view); if (!body) return; body.innerHTML = skeletonRows(4); const my = ++S.seq, p = S.pay;
    let r; try { r = await callAdmin("admin.finance.listPayments", { tournamentId: S.tid, status: p.status || undefined, q: p.q || undefined, from: p.from || undefined, to: p.to || undefined, offset: p.offset, limit: p.limit }); }
    catch (err) { if (stale(my)) return; body.innerHTML = errorState("Could not load payments", errText(err) + " " + fieldNote(err), "p-retry"); const b = qs("#p-retry", body); if (b) b.addEventListener("click", loadPayments); return; }
    if (stale(my)) return; S.payData = r;
    if (!r.payments.length) { body.innerHTML = emptyState("No payments match", r.total === 0 && !p.q && !p.status && !p.from && !p.to ? "No payment records exist for this tournament yet." : "Try different filters.", "rupee"); return; }
    const hasTeam = r.payments.some((x) => x.teamName);
    body.innerHTML = '<div class="table-wrap"><table class="table"><thead><tr>' + (hasTeam ? "<th>Team</th>" : "") + "<th>Payment</th><th>Amount</th><th>Status</th><th>Refunded</th><th>Created</th><th>Confirmed</th><th></th></tr></thead><tbody>" +
      r.payments.map((x, i) => "<tr>" + (hasTeam ? '<td class="cell-main" data-label="Team"><span class="cell-title">' + esc(x.teamName || "\u2014") + "</span>" + (x.purged ? '<div class="cell-sub"><span class="badge badge--done">Permanently removed</span></div>' : x.removed ? '<div class="cell-sub"><span class="badge badge--warn">Removed</span></div>' : "") + "</td>" : "") +
        '<td data-label="Payment"><code title="' + esc(x.paymentId || x.orderId) + '">' + esc((x.paymentId || x.orderId).slice(0, 14)) + (((x.paymentId || x.orderId).length > 14) ? "\u2026" : "") + "</code></td>" +
        '<td data-label="Amount">' + esc(F.inr(x.amountPaise)) + (x.collected ? "" : '<div class="cell-sub">not collected</div>') + "</td>" + '<td data-label="Status">' + badge(x.status) + "</td>" +
        '<td data-label="Refunded">' + esc(F.inr(x.refundedPaise)) + (x.refundPendingPaise ? '<div class="cell-sub">+' + esc(F.inr(x.refundPendingPaise)) + " in progress</div>" : "") + "</td>" +
        '<td data-label="Created">' + esc(F.fmtTs(x.createdAt) || "\u2014") + '</td><td data-label="Confirmed">' + esc(F.fmtTs(x.confirmedAt) || "\u2014") + '</td><td data-label=""><button class="btn btn--outline btn--sm" type="button" data-i="' + i + '">Details</button></td></tr>').join("") + "</tbody></table></div>" +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--space-2);margin-top:var(--space-3);flex-wrap:wrap"><span class="muted">Showing ' + (r.offset + 1) + "\u2013" + (r.offset + r.payments.length) + " of " + r.total + '</span><span class="btn-row"><button class="btn btn--outline btn--sm" id="p-prev" type="button"' + (r.offset ? "" : " disabled") + '>Previous</button><button class="btn btn--outline btn--sm" id="p-next" type="button"' + (r.offset + r.limit < r.total ? "" : " disabled") + ">Next</button></span></div>";
    qsa("[data-i]", body).forEach((b) => b.addEventListener("click", () => openPayment(r.payments[Number(b.dataset.i)])));
    qs("#p-prev", body).addEventListener("click", () => { p.offset = Math.max(0, p.offset - p.limit); loadPayments(); }); qs("#p-next", body).addEventListener("click", () => { p.offset += p.limit; loadPayments(); });
  }

  /* ----- payment details + refund workflow ----- */
  async function openPayment(row) {
    if (!row.paymentId) { const pn = panel(S, { title: "Payment not completed", width: 520, html: '<dl class="kv"><div><dt>Order</dt><dd><code>' + esc(row.orderId) + "</code></dd></div><div><dt>Status</dt><dd>" + badge(row.status) + "</dd></div><div><dt>Amount</dt><dd>" + esc(F.inr(row.amountPaise)) + " (not collected)</dd></div><div><dt>Created</dt><dd>" + esc(F.fmtTs(row.createdAt)) + "</dd></div>" + (row.failureCode ? "<div><dt>Reason</dt><dd>" + esc(row.failureCode) + "</dd></div>" : "") + "</dl>" }); return pn; }
    const pn = panel(S, { title: "Payment details", html: skeletonRows(3) });
    let d; try { d = await callAdmin("admin.finance.getPayment", { tournamentId: S.tid, paymentId: row.paymentId }); } catch (err) { pn.set(errorState("Could not load this payment", errText(err), "pd-x")); return; }
    if (pn.closed || !S.alive) return; renderPayment(pn, d);
  }
  function renderPayment(pn, d) {
    const p = d.payment;
    pn.set(paymentDetailHtml(d, { canRefund, canSync }));
    const reload = async () => { try { const nd = await callAdmin("admin.finance.getPayment", { tournamentId: S.tid, paymentId: p.paymentId }); if (!pn.closed && S.alive) renderPayment(pn, nd); } catch (err) { if (!pn.closed) { const m = qs("#pd-msg", pn.el); if (m) m.innerHTML = alertBox("error", errText(err)); } } S.ov = null; loadPayments(); };
    const cp = qs("#pd-copy", pn.el); if (cp) cp.addEventListener("click", () => copyText(p.paymentId, "Payment ID copied"));
    const sy = qs("#pd-sync", pn.el); if (sy) sy.addEventListener("click", () => withBusy(sy, async () => { try { await callAdmin("admin.finance.syncRefunds", { tournamentId: S.tid }); toast("Refund status refreshed from the payment provider.", "ok"); } catch (err) { toast(errText(err), "error"); } await reload(); }));
    const rf = qs("#pd-refund", pn.el); if (rf) rf.addEventListener("click", () => withBusy(rf, () => startRefund(pn, p, reload)));
  }
  async function startRefund(pn, p, reload) {
    let chk; try { chk = await callAdmin("admin.finance.checkRefund", { tournamentId: S.tid, paymentId: p.paymentId }); } catch (err) { const m = qs("#pd-msg", pn.el); if (m) m.innerHTML = alertBox("error", errText(err)); return; }
    if (pn.closed) return;
    if (chk.refundInProgress) { qs("#pd-msg", pn.el).innerHTML = alertBox("warn", "A refund for this payment is already in progress. Use \u201CRefresh refund status\u201D first."); return; }
    if (!chk.matchesRecords) { qs("#pd-msg", pn.el).innerHTML = alertBox("error", "The payment provider reports a different amount than our records. No refund can be made until this is checked."); return; }
    if (chk.eligiblePaise < 1) { qs("#pd-msg", pn.el).innerHTML = alertBox("warn", "Nothing is left to refund on this payment (provider status: " + chk.providerStatus + ")."); return; }
    const requestId = newRequestId();                                         // one id per opened form: a repeated click can never create a second refund
    pn.set('<div id="rf-msg"></div><p>Refund for <strong>' + esc(p.teamName || p.paymentId) + "</strong>. The payment provider confirms captured " + esc(F.inr(chk.capturedPaise)) + "; <strong>" + esc(F.inr(chk.eligiblePaise)) + '</strong> can still be refunded.</p><div class="field"><label class="label" for="rf-amt">Amount to refund (\u20B9)</label><input class="input" id="rf-amt" inputmode="decimal" value="' + esc(String(chk.eligiblePaise / 100)) + '" autocomplete="off"><p class="hint form-err" data-err="amountInr" hidden></p></div>' +
      '<div class="field"><label class="label" for="rf-reason">Reason (saved in the activity log)</label><textarea class="input" id="rf-reason" rows="3" maxlength="200" style="resize:vertical"></textarea><p class="hint form-err" data-err="reason" hidden></p></div>' +
      '<div class="field"><label class="check"><input type="checkbox" id="rf-ok"><span>I understand this sends money back to the customer through Razorpay and cannot be undone.</span></label></div><div class="btn-row"><button class="btn btn--danger" id="rf-go" type="button" disabled>Start refund</button><button class="btn btn--outline" id="rf-cancel" type="button">Back</button></div>');
    const ok = qs("#rf-ok", pn.el), go = qs("#rf-go", pn.el); ok.addEventListener("change", () => { go.disabled = !ok.checked; });
    qs("#rf-cancel", pn.el).addEventListener("click", reload);
    go.addEventListener("click", () => withBusy(go, async () => {
      const amt = qs("#rf-amt", pn.el).value, reason = qs("#rf-reason", pn.el).value, errs = F.validateRefund(amt, chk.eligiblePaise, reason);
      qsa("[data-err]", pn.el).forEach((e) => { e.hidden = true; e.textContent = ""; }); Object.keys(errs).forEach((k) => { const e = qs('[data-err="' + k + '"]', pn.el); if (e) { e.textContent = errs[k]; e.hidden = false; } }); if (Object.keys(errs).length) return;
      try {
        const r = await callAdmin("admin.finance.initiateRefund", { tournamentId: S.tid, paymentId: p.paymentId, amountInr: amt.trim().replace(/,/g, ""), reason: reason.trim(), requestId });
        if (!S.alive || pn.closed) return;
        pn.set(alertBox(r.refund.status === "processed" ? "ok" : "warn", (r.duplicate ? "This request was already submitted. " : "") + F.refundOutcomeText(r.refund.status)) + '<dl class="kv"><div><dt>Amount</dt><dd>' + esc(F.inr(r.refund.amountPaise)) + "</dd></div><div><dt>Status</dt><dd>" + rbadge(r.refund.status) + "</dd></div><div><dt>Reference</dt><dd><code>" + esc(r.refund.razorpayRefundId || "\u2014") + '</code></dd></div></dl><div class="btn-row" style="margin-top:var(--space-3)"><button class="btn btn--primary" id="rf-done" type="button">Back to payment</button></div>');
        qs("#rf-done", pn.el).addEventListener("click", reload); S.ov = null;
      } catch (err) {
        if (!S.alive || pn.closed) return;
        const m = qs("#rf-msg", pn.el); if (m) m.innerHTML = alertBox("error", errText(err) + " " + fieldNote(err) + (err instanceof ApiError && ["NETWORK", "BAD_RESPONSE"].includes(err.code) ? " The outcome is unknown: do not start another refund until you have used \u201CRefresh refund status\u201D." : ""));
      }
    }));
  }

  /* ===================== Expenses ===================== */
  async function drawExpenses() {
    view.innerHTML = '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("list") + 'Expenses</h2><span class="btn-row"><label class="check"><input type="checkbox" id="e-arch"' + (S.showArchived ? " checked" : "") + "><span>Show archived</span></label>" + (canWriteExp ? '<button class="btn btn--primary btn--sm" id="e-add" type="button">Add expense</button>' : "") + '</span></div><div id="e-body">' + skeletonRows(3) + "</div></section>";
    qs("#e-arch", view).addEventListener("change", (e) => { S.showArchived = e.target.checked; loadExpenses(); }); const add = qs("#e-add", view); if (add) add.addEventListener("click", () => expenseForm(null)); loadExpenses();
  }
  async function loadExpenses() {
    const body = qs("#e-body", view); if (!body) return; body.innerHTML = skeletonRows(3); const my = ++S.seq;
    let r; try { r = await callAdmin("admin.finance.listExpenses", { tournamentId: S.tid, includeArchived: S.showArchived }); } catch (err) { if (stale(my)) return; body.innerHTML = errorState("Could not load expenses", errText(err), "e-retry"); const b = qs("#e-retry", body); if (b) b.addEventListener("click", loadExpenses); return; }
    if (stale(my)) return; S.expData = r;
    body.innerHTML = '<p class="muted" style="margin-bottom:var(--space-3)">Active total: <strong>' + esc(F.inr(r.totals.totalPaise)) + "</strong> across " + r.totals.count + " expense(s). Expenses are never deleted: a mistaken entry is archived with a reason and can be restored.</p>" + (r.expenses.length ?
      '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th>Recorded by</th><th></th></tr></thead><tbody>' + r.expenses.map((x, i) => "<tr" + (x.status === "archived" ? ' style="opacity:.6"' : "") + '><td data-label="Date">' + esc(x.expenseDate) + '</td><td class="cell-main" data-label="Title"><span class="cell-title">' + esc(x.title) + "</span>" + (x.note ? '<div class="cell-sub">' + esc(x.note) + "</div>" : "") + (x.status === "archived" ? '<div class="cell-sub"><span class="badge badge--done">Archived</span> ' + esc(x.archiveReason) + "</div>" : "") + '</td><td data-label="Category">' + esc(x.categoryLabel) + '</td><td data-label="Amount">' + esc(F.inr(x.amountPaise)) + '</td><td data-label="Recorded by">' + esc(x.createdByEmail) + '<div class="cell-sub">' + esc(F.fmtTs(x.createdAt)) + '</div></td><td data-label="">' +
        (canWriteExp ? (x.status === "archived" ? '<button class="btn btn--outline btn--sm" type="button" data-restore="' + i + '">Restore</button>' : '<button class="btn btn--outline btn--sm" type="button" data-edit="' + i + '">Edit</button> <button class="btn btn--outline btn--sm" type="button" data-arch="' + i + '">Archive</button>') : "") + "</td></tr>").join("") + "</tbody></table></div>" : emptyState("No expenses recorded", canWriteExp ? "Add the first expense for this tournament." : "No expenses have been recorded.", "list"));
    qsa("[data-edit]", body).forEach((b) => b.addEventListener("click", () => expenseForm(r.expenses[Number(b.dataset.edit)])));
    qsa("[data-arch]", body).forEach((b) => b.addEventListener("click", async () => { const x = r.expenses[Number(b.dataset.arch)]; const ok = await dialog(S, { title: "Archive this expense?", confirmLabel: "Archive", danger: true, reason: { label: "Reason for archiving \u201C" + x.title + "\u201D", min: 5 }, bodyHtml: "<p>It stops counting toward the totals but stays on record with this reason. You can restore it later.</p>" }); if (!ok || !S.alive) return; try { await withBusy(b, () => callAdmin("admin.finance.archiveExpense", { tournamentId: S.tid, expenseId: x.expenseId, revision: x.revision, reason: ok.reason })); if (S.alive) { toast("Expense archived.", "ok"); S.ov = null; loadExpenses(); } } catch (err) { if (S.alive) toast(errText(err), "error"); } }));
    qsa("[data-restore]", body).forEach((b) => b.addEventListener("click", async () => { const x = r.expenses[Number(b.dataset.restore)]; try { await withBusy(b, () => callAdmin("admin.finance.archiveExpense", { tournamentId: S.tid, expenseId: x.expenseId, revision: x.revision, restore: true })); if (S.alive) { toast("Expense restored.", "ok"); S.ov = null; loadExpenses(); } } catch (err) { if (S.alive) toast(errText(err), "error"); } }));
  }
  function expenseForm(cur) {
    const today = new Date().toISOString().slice(0, 10), rid = newRequestId();
    const pn = panel(S, { title: cur ? "Edit expense" : "Add expense", width: 560, html: '<div id="x-msg"></div>' +
      '<div class="field"><label class="label" for="x-title">Title</label><input class="input" id="x-title" maxlength="100" autocomplete="off" value="' + esc(cur ? cur.title : "") + '"><p class="hint form-err" data-err="title" hidden></p></div>' +
      '<div class="field"><label class="label" for="x-cat">Category</label><select class="select" id="x-cat">' + F.EXPENSE_CATEGORIES.map((c) => '<option value="' + c[0] + '"' + ((cur ? cur.category : "other") === c[0] ? " selected" : "") + ">" + esc(c[1]) + "</option>").join("") + '</select><p class="hint form-err" data-err="category" hidden></p></div>' +
      '<div class="field"><label class="label" for="x-amt">Amount (\u20B9)</label><input class="input" id="x-amt" inputmode="decimal" autocomplete="off" value="' + esc(cur ? String(cur.amountPaise / 100) : "") + '"><p class="hint form-err" data-err="amountInr" hidden></p></div>' +
      '<div class="field"><label class="label" for="x-date">Expense date</label><input class="input" id="x-date" type="date" value="' + esc(cur ? cur.expenseDate : today) + '"><p class="hint form-err" data-err="expenseDate" hidden></p></div>' +
      '<div class="field"><label class="label" for="x-note">Note (optional)</label><textarea class="input" id="x-note" rows="3" maxlength="500" style="resize:vertical">' + esc(cur ? cur.note : "") + '</textarea><p class="hint form-err" data-err="note" hidden></p></div><div class="btn-row"><button class="btn btn--primary" id="x-save" type="button">' + (cur ? "Save changes" : "Add expense") + "</button></div>" });
    const save = qs("#x-save", pn.el);
    save.addEventListener("click", () => withBusy(save, async () => {
      const f = { title: qs("#x-title", pn.el).value, category: qs("#x-cat", pn.el).value, amountInr: qs("#x-amt", pn.el).value, expenseDate: qs("#x-date", pn.el).value, note: qs("#x-note", pn.el).value }, errs = F.validateExpense(f);
      qsa("[data-err]", pn.el).forEach((e) => { e.hidden = true; e.textContent = ""; }); Object.keys(errs).forEach((k) => { const e = qs('[data-err="' + k + '"]', pn.el); if (e) { e.textContent = errs[k]; e.hidden = false; } }); if (Object.keys(errs).length) return;
      try {
        if (cur) { const ch = F.expenseChanges(cur, f); if (!Object.keys(ch).length) { pn.close(); return; } await callAdmin("admin.finance.updateExpense", { tournamentId: S.tid, expenseId: cur.expenseId, revision: cur.revision, changes: ch }); }
        else await callAdmin("admin.finance.createExpense", { tournamentId: S.tid, requestId: rid, title: f.title.trim(), category: f.category, amountInr: f.amountInr.trim().replace(/,/g, ""), expenseDate: f.expenseDate, note: f.note });
        if (!S.alive) return; pn.close(); toast(cur ? "Expense updated." : "Expense added.", "ok"); S.ov = null; loadExpenses();
      } catch (err) { if (!S.alive || pn.closed) return; if (err instanceof ApiError && err.fields) Object.keys(err.fields).forEach((k) => { const e = qs('[data-err="' + k + '"]', pn.el); if (e) { e.textContent = String(err.fields[k]); e.hidden = false; } }); qs("#x-msg", pn.el).innerHTML = alertBox("error", errText(err)); }
    }));
  }

  /* ===================== Reports ===================== */
  function drawReports() {
    const r = S.report;
    view.innerHTML = '<section class="card"><div class="card__head"><h2 class="card__title">' + icon("list") + 'Reports</h2></div><div id="r-msg"></div>' +
      '<div style="display:flex;gap:var(--space-2);flex-wrap:wrap;align-items:end;margin-bottom:var(--space-3)"><div class="field" style="margin:0;flex:1 1 260px"><label class="label" for="r-type">Report</label><select class="select" id="r-type">' + F.REPORTS.map((x) => '<option value="' + x.id + '"' + (r && r.type === x.id ? " selected" : "") + ">" + esc(x.label) + "</option>").join("") + '</select></div>' +
      '<div class="field" style="margin:0"><label class="label" for="r-from">From</label><input class="input" id="r-from" type="date"></div><div class="field" style="margin:0"><label class="label" for="r-to">To</label><input class="input" id="r-to" type="date"></div>' +
      '<div class="field" style="margin:0"><label class="check"><input type="checkbox" id="r-all"><span>All tournaments</span></label></div><button class="btn btn--primary" id="r-go" type="button">Generate</button></div><div id="r-out"></div></section>';
    const type = qs("#r-type", view), all = qs("#r-all", view), upd = () => { const need = F.REPORTS.find((x) => x.id === type.value).needsTournament; all.disabled = need; if (need) all.checked = false; }; type.addEventListener("change", upd); upd();
    const go = qs("#r-go", view);
    go.addEventListener("click", () => withBusy(go, async () => {
      qs("#r-msg", view).innerHTML = "";
      try { const res = await callAdmin("admin.finance.report", { type: type.value, tournamentId: all.checked ? "all" : S.tid, from: qs("#r-from", view).value || undefined, to: qs("#r-to", view).value || undefined }); if (!S.alive) return; S.report = res.report; showReport(); }
      catch (err) { if (S.alive) qs("#r-msg", view).innerHTML = alertBox("error", errText(err) + " " + fieldNote(err)); }
    }));
    if (r) showReport();
  }
  function showReport() {
    const r = S.report, out = qs("#r-out", view); if (!out) return;
    const meta = F.reportMeta(r), rows = r.rows.slice(0, 50).map((x) => x.map((v, i) => (typeof v === "number" ? F.num(v) : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? F.fmtTs(v) : /^status$/i.test(r.columns[i]) && F.STATUS_LABELS[v] ? F.STATUS_LABELS[v] : v)));
    out.innerHTML = '<div class="alert" style="margin-bottom:var(--space-3)">' + icon("info", "icon--sm") + "<span>" + meta.map((m) => "<strong>" + esc(m[0]) + ":</strong> " + esc(m[1])).join(" \u00B7 ") + "</span></div>" +
      (r.summary.length ? '<dl class="kv" style="margin-bottom:var(--space-3)">' + r.summary.map((s) => "<div><dt>" + esc(s[0]) + "</dt><dd>" + esc(typeof s[1] === "number" ? F.num(s[1]) : s[1]) + "</dd></div>").join("") + "</dl>" : "") +
      '<div class="btn-row" style="margin-bottom:var(--space-3)"><button class="btn btn--primary" data-dl="csv" type="button">Download CSV</button><button class="btn btn--primary" data-dl="xlsx" type="button">Download Excel</button><button class="btn btn--primary" data-dl="pdf" type="button">Download PDF</button></div>' +
      '<p class="hint" style="margin-bottom:var(--space-3)">Files are created in your browser from the data this account is allowed to see; nothing is uploaded or published. To share a report, send the downloaded file yourself. No public links are ever created. Reports contain no contact details.</p>' +
      (r.rows.length ? '<div class="table-wrap"><table class="table"><thead><tr>' + r.columns.map((c) => "<th>" + esc(c) + "</th>").join("") + "</tr></thead><tbody>" + rows.map((x) => "<tr>" + x.map((v, i) => '<td data-label="' + esc(r.columns[i]) + '">' + esc(v) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>" + (r.rows.length > 50 ? '<p class="muted" style="margin-top:var(--space-2)">Showing the first 50 of ' + r.rows.length + " rows. Downloads contain every row.</p>" : "") : emptyState("No rows", "Nothing matches this report and date range.", "list"));
    qsa("[data-dl]", out).forEach((b) => b.addEventListener("click", () => download(r, b.dataset.dl)));
  }
  function download(r, kind) {
    const mk = { csv: () => [F.toCsv(r), "text/csv;charset=utf-8"], xlsx: () => [F.toXlsx(r), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"], pdf: () => [F.toPdf(r), "application/pdf"] }[kind]();
    const url = URL.createObjectURL(new Blob([mk[0]], { type: mk[1] })), a = document.createElement("a"); a.href = url; a.download = F.reportFileName(r, kind); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("Report downloaded.", "ok");
  }
  return cleanup;
}
