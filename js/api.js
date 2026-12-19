/* ES TRAINERS ConTroller — client for the existing Apps Script backend (admin.* actions).
   Every call sends the signed-in person's Firebase ID token. The server verifies it and decides what is allowed;
   nothing the browser sends is trusted for identity or permission. No secrets live here: the address below is public.
   The body is sent as text/plain so the browser makes a simple request (Apps Script web apps do not answer CORS preflights). */
import { auth } from "./firebase-config.js";

export const ADMIN_API_URL = "https://script.google.com/macros/s/AKfycbxB0dsiQPGEiDeV-uuLDlAt6cj1Kuux69XRrezi5n0RhDMLr6oZ3jNMDeUdquVe1q3Z/execc";
const TIMEOUT_MS = 30000;

export class ApiError extends Error {
  constructor(code, message, fields) { super(message); this.name = "ApiError"; this.code = code; this.fields = fields || null; }
}

export async function callAdmin(action, payload) {
  const user = auth.currentUser;
  if (!user) throw new ApiError("AUTH_REQUIRED", "Please sign in again.");
  let token;
  try { token = await user.getIdToken(); } catch (e) { throw new ApiError("AUTH_REQUIRED", "Please sign in again."); }
  const id = ADMIN_API_URL.split("/").at(-2);
  const diag = (detail) => "[D2 " + id.slice(0, 10) + "…" + id.slice(-5) + " | " + action + " | " + detail + "]";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res, data;
  try {
    res = await fetch(ADMIN_API_URL, {
      method: "POST", credentials: "omit", redirect: "follow", signal: ctrl.signal,
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, idToken: token, payload: payload || {} })
    });
    data = await res.json();
  } catch (e) {
    if (ctrl.signal.aborted) throw new ApiError("NETWORK", diag("TIMEOUT") + " Check the current state before retrying.");
    if (res) throw new ApiError("BAD_RESPONSE", diag("HTTP " + res.status + " | NON_JSON") + " Check web app deployment and access.");
    throw new ApiError("NETWORK", diag("NETWORK") + " Could not reach the server.");
  } finally { clearTimeout(timer); }
  if (!data || data.ok !== true || (action === "admin.ping" && (!data.account || !data.permissions))) {
    const code = typeof data?.code === "string" && /^[A-Z][A-Z0-9_]{1,48}$/.test(data.code) ? data.code : "NO_STANDARD_CODE";
    const keys = ["ok","success","code","error","message","version","status","received","updated","ignored","data","account","permissions","retry"];
    const shape = data === null ? "null" : Array.isArray(data) ? "array" : typeof data !== "object" ? typeof data :
      keys.filter(k => Object.prototype.hasOwnProperty.call(data,k)).join(",") || "other object";
    const msg = code === "UNKNOWN_ACTION" ? "This action is missing from the deployed backend." :
      typeof data?.error === "string" && data.error ? data.error : "Unexpected API response.";
    throw new ApiError(code, diag("HTTP " + res.status + " | " + code + " | fields " + shape) + " " + msg, data?.fields);
  }
  return data;
}
