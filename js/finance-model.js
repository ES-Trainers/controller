/* ES TRAINERS ConTroller — Finance (Phase 4): pure logic. No Firebase, no DOM, no network.
   Money is handled in PAISE (integers) end to end; rupees are only produced for display.
   Report files (CSV, Excel .xlsx, PDF) are generated here from the dataset the SERVER returned for the signed-in account:
   the browser never fetches more than the account is allowed to see, and no file is ever uploaded or published. */

export const STATUS_LABELS = { paid: "Paid", pending: "Pending", failed: "Failed", refund_pending: "Refund in progress", partially_refunded: "Partially refunded", refunded: "Refunded", attention: "Needs attention" };
export const STATUS_CLASS = { paid: "badge--open", pending: "badge--upcoming", failed: "badge--warn", refund_pending: "badge--upcoming", partially_refunded: "badge--live", refunded: "badge--done", attention: "badge--warn" };
export const REFUND_STATUS_LABELS = { initiating: "Starting\u2026", pending: "Processing", processed: "Completed", failed: "Failed", uncertain: "Unconfirmed" };
export const EXPENSE_CATEGORIES = [["prize_distribution", "Prize distribution"], ["gifts", "Gifts"], ["tournament_operations", "Tournament operations"], ["marketing", "Marketing"], ["platform_expenses", "Platform expenses"], ["other", "Other"]];
export const REPORTS = [
  { id: "tournament_summary", label: "Tournament financial summary", needsTournament: true },
  { id: "tournament_financial", label: "Tournament-wise financial report", needsTournament: false },
  { id: "date_collection", label: "Date-wise collection report", needsTournament: false },
  { id: "payment_status", label: "Payment status report", needsTournament: true },
  { id: "refunds", label: "Refund report", needsTournament: true },
  { id: "pending", label: "Pending payment report", needsTournament: true },
  { id: "failed", label: "Failed payment report", needsTournament: true },
  { id: "expenses", label: "Expense report", needsTournament: true }
];

/* ---------- money ---------- */
const nf = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export function rupees(paise) { return (Number(paise) || 0) / 100; }
export function inr(paise) { const v = rupees(paise); return (v < 0 ? "-" : "") + "\u20B9" + nf.format(Math.abs(v)); }
export function num(n) { return nf.format(Number(n) || 0); }
/** Exact: "200", "200.5", "1,200.50" -> paise. Returns null when the text is not a valid rupee amount (max 2 decimals). */
export function paiseFromInr(text) {
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(text === undefined || text === null ? "" : text).trim().replace(/,/g, ""));
  return m ? Number(m[1]) * 100 + (m[2] ? Number((m[2] + "0").slice(0, 2)) : 0) : null;
}
const IST = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
export function fmtTs(iso) { const ms = Date.parse(iso || ""); return Number.isFinite(ms) ? IST.format(new Date(ms)) + " IST" : ""; }
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/* ---------- expense form (mirror of the server rules; the server validates again) ---------- */
export function validateExpense(f) {
  const e = {}, title = String(f.title || "").replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > 100) e.title = "Title must be 3 to 100 characters.";
  if (!EXPENSE_CATEGORIES.some((c) => c[0] === f.category)) e.category = "Choose a category.";
  const p = paiseFromInr(f.amountInr); if (p === null || p < 1 || p > 1000000000) e.amountInr = "Enter an amount in rupees with at most 2 decimals.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.expenseDate || "")) || isNaN(Date.parse(f.expenseDate + "T00:00:00Z"))) e.expenseDate = "Enter the expense date.";
  const note = String(f.note || "").replace(/\r\n?/g, "\n").trim(); if (note.length > 500) e.note = "Up to 500 characters.";
  return e;
}
/** Only what changed (amount compared in paise). cur = server expense view. */
export function expenseChanges(cur, f) {
  const c = {};
  const title = String(f.title || "").replace(/\s+/g, " ").trim(); if (title !== cur.title) c.title = title;
  if (f.category !== cur.category) c.category = f.category;
  if (paiseFromInr(f.amountInr) !== cur.amountPaise) c.amountInr = String(f.amountInr).trim().replace(/,/g, "");
  if (f.expenseDate !== cur.expenseDate) c.expenseDate = f.expenseDate;
  const note = String(f.note || "").replace(/\r\n?/g, "\n").trim(); if (note !== cur.note) c.note = note;
  return c;
}
export function validateRefund(amountText, eligiblePaise, reason) {
  const e = {}, p = paiseFromInr(amountText);
  if (p === null || p < 1) e.amountInr = "Enter an amount in rupees with at most 2 decimals.";
  else if (p > eligiblePaise) e.amountInr = "The most that can still be refunded is " + inr(eligiblePaise) + ".";
  const r = String(reason || "").replace(/\s+/g, " ").trim(); if (r.length < 5 || r.length > 200) e.reason = "Give a reason of 5 to 200 characters.";
  return e;
}
/** Plain wording for the outcome. "Pending" is NEVER presented as money returned. */
export function refundOutcomeText(status) {
  return { pending: "The refund was accepted by the payment provider and is being processed. It is not complete yet, and the money has not been confirmed as returned.",
    processed: "The payment provider reports this refund as processed.", failed: "The refund failed. Nothing was returned.",
    uncertain: "The provider\u2019s answer could not be confirmed. Do not try again yet: use \u201CRefresh refund status\u201D first.", initiating: "The refund is being started." }[status] || "";
}

/* ---------- chart (inline SVG, no library) ---------- */
const escX = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function barChartSvg(series, w, h) {
  w = w || 640; h = h || 190; const pad = { l: 8, r: 8, t: 14, b: 30 }, data = (series || []).slice(-30);
  if (!data.length) return "";
  const max = Math.max.apply(null, data.map((d) => d.grossPaise)) || 1, bw = (w - pad.l - pad.r) / data.length, ph = h - pad.t - pad.b;
  const bars = data.map((d, i) => { const bh = Math.max(1, Math.round((d.grossPaise / max) * ph)), x = Math.round(pad.l + i * bw + bw * 0.15), y = pad.t + ph - bh;
    return '<rect x="' + x + '" y="' + y + '" width="' + Math.max(2, Math.round(bw * 0.7)) + '" height="' + bh + '" rx="2" fill="var(--blue)"><title>' + escX(d.date + ": " + inr(d.grossPaise) + " (" + d.count + " payment" + (d.count === 1 ? "" : "s") + ")") + "</title></rect>"; }).join("");
  return '<svg viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Gross collected per day" style="width:100%;height:auto">' + bars +
    '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + (pad.t + ph) + '" y2="' + (pad.t + ph) + '" stroke="var(--line)"/>' +
    '<text x="' + pad.l + '" y="' + (h - 10) + '" font-size="11" fill="var(--ink-soft)">' + escX(data[0].date) + '</text><text x="' + (w - pad.r) + '" y="' + (h - 10) + '" font-size="11" text-anchor="end" fill="var(--ink-soft)">' + escX(data[data.length - 1].date) + "</text>" +
    '<text x="' + (w - pad.r) + '" y="10" font-size="11" text-anchor="end" fill="var(--ink-soft)">peak ' + escX(inr(max)) + "</text></svg>";
}

/* ---------- report dataset -> display cells ---------- */
function cell(v, col) {
  if (typeof v === "number") return v;
  const s = v === undefined || v === null ? "" : String(v);
  if (ISO_RE.test(s)) return fmtTs(s);
  if (/^status$/i.test(col) && STATUS_LABELS[s]) return STATUS_LABELS[s];
  return s;
}
export function reportMeta(r) {
  const period = r.from || r.to ? (r.from || "start") + " to " + (r.to || "today") : "All dates";
  return [["Report", r.title], ["Tournament", (r.tournaments || []).join(", ")], ["Period", period], ["Generated", fmtTs(r.generatedAt) + (r.generatedBy ? " by " + r.generatedBy : "")]];
}
export function reportFileName(r, ext) {
  const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return "es-trainers-" + slug(r.type) + "-" + slug((r.tournamentIds || [])[0] || "report") + "-" + String(r.generatedAt || "").slice(0, 10) + "." + ext;
}
function displayRows(r) { return (r.rows || []).map((row) => row.map((v, i) => cell(v, r.columns[i]))); }

/* ---------- CSV (UTF-8 with BOM, RFC 4180). Text that could be run as a spreadsheet formula is neutralised. ---------- */
function csvCell(v) {
  let s = typeof v === "number" ? String(v) : String(v === undefined || v === null ? "" : v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(r) {
  const L = [["ES Trainers"].map(csvCell).join(",")];
  reportMeta(r).forEach((m) => L.push(m.map(csvCell).join(",")));
  L.push(""); (r.summary || []).forEach((s) => L.push([cell(s[0]), cell(s[1], s[0])].map(csvCell).join(","))); if ((r.summary || []).length) L.push("");
  L.push(r.columns.map(csvCell).join(",")); displayRows(r).forEach((row) => L.push(row.map(csvCell).join(",")));
  return "\uFEFF" + L.join("\r\n") + "\r\n";
}

/* ---------- XLSX (a real Excel workbook; minimal ZIP "stored" writer, no compression library) ---------- */
let CRC = null;
function crc32(bytes) { if (!CRC) { CRC = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } } let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const utf8 = (s) => new TextEncoder().encode(s);
function zipStore(files) {
  const parts = [], central = []; let offset = 0;
  const u16 = (n) => [n & 255, (n >>> 8) & 255], u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  files.forEach((f) => { const name = utf8(f.name), data = f.data, crc = crc32(data);
    const local = [].concat([0x50, 0x4b, 3, 4], u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
    parts.push(Uint8Array.from(local), name, data);
    central.push(Uint8Array.from([].concat([0x50, 0x4b, 1, 2], u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
    offset += local.length + name.length + data.length; });
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = Uint8Array.from([].concat([0x50, 0x4b, 5, 6], u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
  const all = parts.concat(central, [end]), out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0; all.forEach((b) => { out.set(b, p); p += b.length; }); return out;
}
const colName = (i) => { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
export function toXlsx(r) {
  const rows = [["ES Trainers"]]; reportMeta(r).forEach((m) => rows.push(m)); rows.push([]); (r.summary || []).forEach((s) => rows.push([cell(s[0]), cell(s[1], s[0])])); if ((r.summary || []).length) rows.push([]);
  const headerRow = rows.length + 1; rows.push(r.columns.slice()); displayRows(r).forEach((x) => rows.push(x));
  const xml = rows.map((row, ri) => '<row r="' + (ri + 1) + '">' + row.map((v, ci) => { const ref = colName(ci) + (ri + 1), style = ri === 0 ? ' s="1"' : ri + 1 === headerRow ? ' s="2"' : "";
    return typeof v === "number" && isFinite(v) ? '<c r="' + ref + '"' + style + '><v>' + v + "</v></c>" : '<c r="' + ref + '" t="inlineStr"' + style + "><is><t xml:space=\"preserve\">" + escX(v === undefined || v === null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "") + "</t></is></c>"; }).join("") + "</row>").join("");
  const widths = r.columns.map((c, i) => { let m = String(c).length; displayRows(r).slice(0, 200).forEach((x) => { m = Math.max(m, String(x[i] === undefined ? "" : x[i]).length); }); return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Math.min(48, Math.max(10, m + 2)) + '" customWidth="1"/>'; }).join("");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = [
    { name: "[Content_Types].xml", data: utf8(head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>') },
    { name: "_rels/.rels", data: utf8(head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name: "xl/workbook.xml", data: utf8(head + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: "xl/_rels/workbook.xml.rels", data: utf8(head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>') },
    { name: "xl/styles.xml", data: utf8(head + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF0B1220"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B1220"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>') },
    { name: "xl/worksheets/sheet1.xml", data: utf8(head + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>' + widths + "</cols><sheetData>" + xml + "</sheetData></worksheet>") }
  ];
  return zipStore(files);
}

/* ---------- PDF (hand-written, standard Helvetica; text is limited to Latin-1, the rupee sign is printed as "Rs.") ---------- */
const latin = (s) => String(s === undefined || s === null ? "" : s).replace(/\u20B9/g, "Rs.").replace(/[\u2013\u2014]/g, "-").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, "...").replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const pdfEsc = (s) => latin(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
export function toPdf(r) {
  const land = r.columns.length > 6, W = land ? 842 : 595, H = land ? 595 : 842, M = 36, FS = 7, RH = 12;
  const rows = displayRows(r).map((x) => x.map((v) => (typeof v === "number" ? num(v) : String(v).replace(/ IST$/, ""))));   // the header states that all times are IST
  const innerW = W - M * 2, weights = r.columns.map((c, i) => Math.min(28, Math.max(7, String(c).length + 1, ...rows.slice(0, 80).map((x) => String(x[i] === undefined ? "" : x[i]).length + 1))));
  // short columns get exactly what their text needs; only long free-text columns are squeezed when the table is too wide
  const need = weights.map((w) => w * FS * 0.58 + 6), needTotal = need.reduce((a, b) => a + b, 0), fixedTotal = need.reduce((a, n, i) => a + (weights[i] <= 25 ? n : 0), 0);
  let widths = needTotal <= innerW ? need.map((n) => n + (innerW - needTotal) / need.length) : need.map((n, i) => (weights[i] <= 25 ? n : n * Math.max(0.35, (innerW - fixedTotal) / (needTotal - fixedTotal))));
  const wsum = widths.reduce((a, b) => a + b, 0); if (wsum > innerW) widths = widths.map((w) => (w / wsum) * innerW);
  const pages = []; let cur = null, y = 0;
  const txt = (x, yy, s, size, bold, color) => cur.push("BT " + (color || "0.1 0.13 0.2") + " rg /" + (bold ? "F2" : "F1") + " " + size + " Tf " + x.toFixed(1) + " " + yy.toFixed(1) + " Td (" + pdfEsc(s) + ") Tj ET");
  const rect = (x, yy, w, h, rgb) => cur.push(rgb + " rg " + x.toFixed(1) + " " + yy.toFixed(1) + " " + w.toFixed(1) + " " + h.toFixed(1) + " re f");
  const fit = (s, w) => { const t = latin(s), max = Math.max(3, Math.floor(w / (FS * 0.56))); return t.length > max ? t.slice(0, max - 3) + "..." : t; };
  const newPage = (first) => { cur = []; pages.push(cur); y = H - M;
    if (first) { rect(0, H - 54, W, 54, "0.043 0.071 0.125"); txt(M, H - 28, "ES Trainers", 16, true, "1 1 1"); txt(M, H - 44, "Finance report", 9, false, "0.75 0.83 1"); rect(0, H - 57, W, 3, "0.145 0.388 0.922"); y = H - 78;
      txt(M, y, r.title, 14, true); y -= 18; reportMeta(r).slice(1).concat([["Times", "all times are Indian Standard Time (IST)"]]).forEach((m) => { txt(M, y, m[0] + ": " + m[1], 9, false, "0.3 0.35 0.45"); y -= 12; }); y -= 4;
      (r.summary || []).forEach((s) => { const v = cell(s[1], s[0]); txt(M, y, latin(cell(s[0]) + ": " + (typeof v === "number" ? num(v) : v)), 9, true); y -= 12; }); y -= 8; }
    else { rect(0, H - 22, W, 22, "0.043 0.071 0.125"); txt(M, H - 15, "ES Trainers - " + r.title, 9, true, "1 1 1"); y = H - 44; }
    rect(M, y - 3, innerW, RH, "0.9 0.925 0.973"); let x = M; r.columns.forEach((c, i) => { txt(x + 2, y, fit(c, widths[i] - 4), FS, true); x += widths[i]; }); y -= RH; };
  newPage(true);
  rows.forEach((row, ri) => { if (y < M + 28) newPage(false); if (ri % 2) rect(M, y - 3, innerW, RH, "0.972 0.977 0.99"); let x = M; row.forEach((v, i) => { txt(x + 2, y, fit(v, widths[i] - 4), FS, false); x += widths[i]; }); y -= RH; });
  if (!rows.length) { txt(M, y, "No records for this selection.", 9, false); }
  const total = pages.length; pages.forEach((p, i) => { cur = p; txt(M, 20, "Confidential: contains payment information. Generated " + fmtTs(r.generatedAt), 7, false, "0.4 0.45 0.55"); txt(W - M - 60, 20, "Page " + (i + 1) + " of " + total, 7, false); });
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + pages.map((_, i) => 5 + i * 2 + " 0 R").join(" ") + "] /Count " + total + " >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  pages.forEach((p, i) => { const body = p.join("\n"); objs.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (6 + i * 2) + " 0 R >>"); objs.push("<< /Length " + body.length + " >>\nstream\n" + body + "\nendstream"); });
  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = out.length; out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R /Info << /Title (" + pdfEsc(r.title) + ") /Producer (ES Trainers Controller) >> >>\nstartxref\n" + xref + "\n%%EOF\n";
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255; return bytes;
}
