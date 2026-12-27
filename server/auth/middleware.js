// Cookie sessions, CSRF and origin checks, HTTPS enforcement and basic security headers.
import crypto from "node:crypto";
import { readSession } from "./store.js";

export const COOKIE_NAME = "rp_session";
const isProduction = () => process.env.NODE_ENV === "production";

export function cookieSettings() {
  const sameSite = ["lax", "strict", "none"].includes(String(process.env.COOKIE_SAMESITE).toLowerCase())
    ? String(process.env.COOKIE_SAMESITE).toLowerCase()
    : "lax";
  // Secure cookies in production, and always when SameSite=None (browsers require it).
  const secure = isProduction() || process.env.COOKIE_SECURE === "true" || sameSite === "none";
  return { sameSite, secure };
}

export function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    try { out[name] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed cookie */ }
  }
  return out;
}

const cookieValue = (token, maxAgeSec) => {
  const { sameSite, secure } = cookieSettings();
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=${sameSite[0].toUpperCase()}${sameSite.slice(1)}; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
};

export const setSessionCookie = (res, token, maxAgeMs) => res.append("Set-Cookie", cookieValue(token, Math.floor(maxAgeMs / 1000)));
export const clearSessionCookie = (res) => res.append("Set-Cookie", cookieValue("", 0));

// Fills req.user, req.session and req.sessionToken when the cookie holds a valid session.
// Never rejects: public routes (like /api/audit) work for anonymous visitors too.
export function attachUser(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) {
    const session = readSession(token);
    if (session) {
      req.user = session.user;
      req.session = session;
      req.sessionToken = token;
      if (session.renewed) setSessionCookie(res, token, session.maxAgeMs); // keeps the browser cookie in step with the sliding expiry
    } else {
      clearSessionCookie(res); // expired or unknown cookie
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue.", code: "unauthenticated" });
  next();
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

// A state-changing request from a signed-in session must carry the session's CSRF token.
export function csrfGuard(req, res, next) {
  if (SAFE.has(req.method) || !req.session) return next();
  const sent = Buffer.from(String(req.get("x-csrf-token") || ""));
  const expected = Buffer.from(req.session.csrfToken);
  if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return res.status(403).json({ error: "Your session needs to be refreshed. Reload the page and try again.", code: "csrf" });
  }
  next();
}

// Browsers send an Origin header on cross-site POSTs. Reject any that is not on the allow-list.
export function originGuard(isAllowed) {
  return (req, res, next) => {
    const origin = req.get("origin");
    if (SAFE.has(req.method) || !origin || isAllowed(origin)) return next();
    res.status(403).json({ error: "Request origin is not allowed.", code: "origin" });
  };
}

// In production every request must arrive over HTTPS (set TRUST_PROXY when behind a proxy).
export function httpsOnlyInProduction(req, res, next) {
  if (!isProduction()) return next();
  if (!req.secure) return res.status(426).json({ error: "HTTPS is required.", code: "https_required" });
  res.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
}

export function securityHeaders(req, res, next) {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  if (req.path.startsWith("/api/auth") || req.path.startsWith("/api/history")) res.set("Cache-Control", "no-store");
  next();
}
