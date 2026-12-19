# Phase 4 (Finance & Payments) and Phase 5 (Email Center, Brevo)

Needs BOTH parts: the updated `Code.gs` (a new VERSION of the existing Apps Script deployment: same URL) and these Controller files on GitHub.
Firestore Rules: NO change. `js/api.js` (your live API URL) is byte-identical to the file you supplied.

## 1. What was added
**Finance** (sidebar: Finance, needs `viewPayments`): Overview, Payments, Expenses, Reports. **Email Center** (sidebar: Email Center, needs `sendEmails`): Overview, Compose, History. The team page also shows the emails sent to that team.

Every figure is computed on the server from the REAL records: captured payments (registrations), pending / failed orders (`pendingOrders`), automatic refund records (`paymentReconciliations`) and the new refund ledger. Nothing is `registeredTeams x fee`.

| Metric | Definition |
|---|---|
| Potential revenue | maximum slots x entry fee. Labelled "capacity value, not money collected" |
| Gross collected | sum of CAPTURED payments (soft-removed and permanently removed teams included) |
| Successful refunds | refunds the payment provider confirmed as processed. Pending / failed / unconfirmed are NOT counted |
| Net collected | gross minus successful refunds (not profit) |
| Pending / Failed | orders never paid / failed with no money captured, with their real recorded amounts, shown separately |
| Capacity | paid teams vs maximum slots (removed teams keep their slot) |
| Net after recorded expenses | shown only when expenses exist, labelled "not final profit" |

## 2. Permissions (existing keys only; no new key was needed)
| Action | Rule (enforced by the server on every request) |
|---|---|
| Finance overview, payments, payment details, refund history, expenses list | `viewPayments` |
| Team name / registration ID shown in finance | also `viewRegistration` (otherwise hidden and not searchable) |
| Refund eligibility check | `viewPayments` |
| **Start a refund** | `initiateRefund`. Owner implicit. **Only the Owner can grant it** (administrator management is Owner-only). Default Finance Admin preset no longer includes it |
| Refresh refund status, add / edit / archive / restore expenses | `runReconciliation` |
| Reports and exports (CSV, Excel, PDF) | `exportPayments` AND `viewPayments` |
| Email Center (templates, preview, send, test, history, retry) | `sendEmails` |
| Room-detail templates, or any email using {{roomId}} / {{roomPassword}} | also `manageRoomCredentials` |
| See recipient addresses unmasked | also `viewSensitiveData` |

| Role (default preset) | Finance | Refunds | Email Center |
|---|---|---|---|
| Owner | everything | yes | everything |
| Super Admin | everything | yes (cannot grant it to anyone: it cannot manage administrators) | everything |
| Finance Admin | view, reports, expenses, refund status | **no** (Owner grants per person) | **no** |
| Support Admin | no | no | yes (send, history); room details only with manageRoomCredentials |
| Tournament Admin / Viewer | no | no | no |

Existing administrators' saved permission maps are NOT changed. Only the presets used for NEW invitations changed (Finance Admin lost `initiateRefund`). "Run reconciliation" is now labelled "Run reconciliation and manage expenses" because no existing key covered expenses.

## 3. Refunds
A refund never happens because the browser said so. The server: verifies the account, `initiateRefund`, the payment and its captured amount at Razorpay, the eligible amount (captured minus processed minus pending, checked against BOTH our records and Razorpay's own totals), records the attempt BEFORE calling Razorpay, calls Razorpay with an idempotency header, verifies the response (id, payment, amount, status), then records the outcome and an ActivityLogs entry.
* `pending` is shown as "Processing", never as money returned. Only `processed` counts as a successful refund.
* If the answer is lost or unclear the attempt is `uncertain`: it blocks further refunds on that payment until "Refresh refund status" checks Razorpay for our receipt.
* The same request ID can never create two refunds. A refund never changes the registration, the team count or any reservation.

## 4. Data added (all server-only; the existing catch-all Firestore rule already denies the browser)
* `tournaments/{id}/financeRefunds/{key}`: refund ledger (paymentId, amountPaise, status, razorpayRefundId, reason, createdBy, timestamps).
* `tournaments/{id}/expenses/{id}`: title, category, amountPaise, expenseDate, note, status active/archived, audit fields. Never deleted.
* `EmailBatches/{id}`, `EmailMessages/{id}`: batch and per-recipient records (no message bodies, no secrets, no room credentials).
* ActivityLogs: `refund_*`, `expense_*`, `finance_report_generated`, `email_batch_created`, `email_batch_completed`, `email_retry`, `email_test_created`.
Existing registrations, payments, reconciliations, `registeredTeams` and reservations are never written. No migration is needed.
A tournament that has expenses or refund records can no longer be deleted (stored financial history), which matches the existing delete safeguard.

## 5. Brevo setup (nothing here goes in chat, source files or GitHub)
1. **Account**: sign in at brevo.com (you already have one).
2. **Sender and domain (important).** Your screenshot shows the sender `ES Trainers <esportstraning@gmail.com>` as Verified, but Brevo warns the DKIM signature is "Default" and that the sender is not compliant with Google / Yahoo / Microsoft requirements. A **gmail.com address cannot be authenticated by Brevo**, so mail from it is likely to be filtered or rejected. Use a sender on a domain you control, for example `noreply@estrainers.in`: Brevo -> Senders, domains & dedicated IPs -> Domains -> Add a domain -> `estrainers.in`, then add the DNS records Brevo shows (a Brevo verification TXT, two DKIM records, and a DMARC TXT such as `v=DMARC1; p=none; rua=mailto:...` as a start) at your DNS host (the same place as estrainers.in), wait for Brevo to show them as authenticated, then add `noreply@estrainers.in` under Senders. Any SPF record you already have for this domain must be merged, not duplicated.
3. **API key.** Brevo -> SMTP & API -> API keys & MCP -> Generate a new API key. Your screenshot shows a key page whose key was only partly hidden. **Do not photograph or paste keys. Because part of that key appeared in an image, create a fresh key, then delete the old one in Brevo.** Prefer a key with only the transactional email permission if Brevo offers it; the "Full access" key you created can do far more than this system needs.
4. **IP restriction.** The banner "Unauthorized IP addresses are blocked" appears for SMTP keys. If Brevo's authorised-IP blocking is ON for API calls, Apps Script (whose IP addresses change) will be refused with HTTP 401. Turn that blocking off for the API key (Brevo -> Security -> Authorised IPs; menu names can differ). The Email Center's **Verify connection** button reports this exact situation.
5. **Script Properties** (Apps Script -> Project Settings -> Script Properties -> Add): `BREVO_API_KEY` = the new key; `BREVO_SENDER_EMAIL` = the verified sender; optionally `BREVO_SENDER_NAME` (default "ES Trainers") and `BREVO_REPLY_TO`; `BREVO_WEBHOOK_SECRET` = a long random string you invent (30+ characters).
6. **Test safely.** Email Center -> Overview -> Verify connection (sends nothing), then Compose -> "Send a test email to me": it goes only to your own signed-in address with fake sample data.
7. **Delivery tracking (optional).** Brevo -> Transactional -> Settings -> Webhooks -> add `<your Apps Script web app URL>?brevo=<BREVO_WEBHOOK_SECRET>` (the Overview shows the base URL) and tick sent/request, delivered, opened, clicked, soft bounce, hard bounce, blocked, spam, invalid, deferred. Brevo does NOT sign webhooks and Apps Script cannot read request headers, so the secret in the URL is the only possible check. To limit the damage of a leaked secret the server only updates messages it sent itself, only when the event's recipient matches, only forward (or to a failure state), and never changes the send status. **Whether Brevo's servers follow Apps Script's redirect on POST has not been tested live.** If events do not arrive, tell me: the existing Razorpay webhook already uses a Cloudflare Worker for the same reason.

| Symptom | Likely cause |
|---|---|
| "Brevo is not fully configured" | `BREVO_API_KEY` or `BREVO_SENDER_EMAIL` missing in Script Properties |
| Batch status "Blocked", HTTP 401 | wrong / deleted key, or IP blocking on (step 4). Fix, then Resume: nothing is lost |
| Batch "Blocked", HTTP 402 | plan or credits exhausted |
| Messages "Waiting", Retry-After | Brevo rate limit; the screen waits and continues |
| "Unconfirmed" | Brevo's answer never arrived. Check Brevo's logs before retrying (retrying can duplicate) |
| Everything "Accepted by Brevo", never "Delivered" | webhook not set up or not reaching the script |
| Mail lands in spam | sender on a free domain / domain not authenticated (step 2) |
Free Brevo plans have a daily limit (commonly 300 emails); one batch here is capped at 200 recipients.

## 6. Email behaviour to know
* One separate message per recipient; nobody sees another address. The browser never supplies an address, sender or recipient list: it names teams (by ID or filter) and the server resolves them.
* Preview first; send only after an unchanged preview with no problems; the count is confirmed (and for more than one recipient a typed `SEND n` phrase); one request ID per preview, so a double click or retry cannot create a second batch; the same message to the same team within 24 hours needs explicit confirmation.
* Bulk batches are sent in small chunks with no database lock held during network calls (so public payments are never blocked). If the browser closes, open the batch in History and Resume.
* Retry sends ONLY recipients that definitely were not sent (never accepted ones). "Unconfirmed" recipients are retried only by an explicit opt-in warning about duplicates.
* Room ID / password are kept only in the page while sending; never stored or logged. Resuming such a batch asks for them again.
* Refund emails: "completed" only goes to teams whose refund the provider confirmed as processed; "initiated" never claims the money arrived; sending an email never starts or changes a refund.
* Custom HTML is validated, never silently altered: scripts, event handlers, javascript:/data: URLs, iframes, forms, http links and `@import` are rejected. Previews run in a fully sandboxed frame.
* The existing confirmation and invitation emails (MailApp) are untouched and NOT migrated. Moving them to Brevo would be a separate future change.

## 7. Limitations and not tested live
* NOT tested live: Brevo delivery, Brevo webhooks, real Razorpay refunds, the screens in a real browser. Everything was tested with emulators and a fake DOM (see the test report).
* PDF reports use the built-in Latin-1 font: the rupee sign prints as "Rs." and non-Latin names (for example Devanagari) print as "?". CSV and Excel keep every character.
* Reports can be shared only by sending the downloaded file yourself: no public links are created, and there is no "email this report" feature.
* Payment lists load every order of a tournament (limit about 1,500 records) before filtering: very large abandoned-order histories will report "too many records".
* Email history shows the latest 300 batches.
* Permanent removal of a team (Phase 3) still leaves personal data in `pendingOrders` and the reservation documents (see PHASE3.md).

## 8. Deploy (only when you approve; nothing was deployed)
1. Apps Script: replace the code with `Code-phase5.gs`; Deploy -> Manage deployments -> pencil on the EXISTING deployment -> Version: New version -> Deploy. Never "New deployment". No new scopes (it uses UrlFetchApp, which the project already authorises).
2. Do the Brevo steps above (Script Properties).
3. Upload the controller folder to GitHub. `controller-main-phase2.zip`, which was inside your uploaded folder, is not included (it is old source code that should not be published).
4. Check: Account -> Access check shows backend version `phase5-fin-mail-1`; Email Center -> Verify connection.
