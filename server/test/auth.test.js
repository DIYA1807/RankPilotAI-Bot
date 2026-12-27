// Accounts, sessions, CSRF, password reset and per-user data, on the real Express app with a temporary database.
import test, { before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = 5074;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-auth-"));
const DB_PATH = path.join(tmp, "audits.db");
const PW = "Str0ngPassw0rd!";

const PAGE = `<!doctype html><html lang="en"><head><title>Acme Widgets – Buy Quality Widgets Online Today</title>
<meta name="description" content="Acme sells durable widgets with free shipping and a 2-year warranty on every order we ship."></head><body><h1>Widgets</h1></body></html>`;
const fakeFetch = async (target) => ({
  ok: true, status: 200, url: String(target),
  headers: new Map([["content-type", "text/html; charset=utf-8"]]), text: async () => PAGE,
});

// Reset links are printed to the console in development; the tests read them from there.
const resetLinks = [];
const realLog = console.log;
console.log = (...args) => {
  const line = args.join(" ");
  if (line.includes("[DEV ONLY]")) resetLinks.push(line);
  else realLog(...args);
};
const lastToken = () => decodeURIComponent(resetLinks.at(-1).match(/token=([^\s]+)/)[1]);

let ipCounter = 0;
const freshIp = () => `10.50.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function call(method, route, { body, session, ip = freshIp(), origin } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf) headers["x-csrf-token"] = session.csrf;
  if (origin) headers.origin = origin;
  const res = await fetch(`${BASE}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const setCookie = res.headers.getSetCookie();
  return { status: res.status, json, setCookie, cookie: setCookie.map((c) => c.split(";")[0]).join("; "), raw: text };
}

async function signUp(email, name = "Test User", password = PW) {
  const r = await call("POST", "/api/auth/register", { body: { name, email, password } });
  assert.equal(r.status, 201, r.raw);
  const { grantPlan } = await import("../billing/store.js"); // same module instance the server uses
  grantPlan(r.json.user.id, "business"); // these tests are about accounts and ownership, not plans (see billing.test.js)
  return { cookie: r.cookie, csrf: r.json.csrfToken, user: r.json.user };
}

let db;
before(async () => {
  mock.module("node-fetch", { defaultExport: fakeFetch });
  Object.assign(process.env, {
    PORT: String(PORT), HOST: "127.0.0.1", DB_PATH, TRUST_PROXY: "1",
    AI_PROVIDER: "openai-compatible", AI_BASE_URL: "http://127.0.0.1:9/v1", AI_API_KEY: "unused", AI_MODEL: "m",
  });
  process.env.GROQ_API_KEY = "";
  await import("../index.js");
  await new Promise((r) => setTimeout(r, 300));
  db = new DatabaseSync(DB_PATH);
});

after(() => {
  console.log = realLog;
  try { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the SQLite file open */ }
  setTimeout(() => process.exit(0), 50).unref();
});

const seedAudit = (userId, url, score = 70) =>
  Number(db.prepare("INSERT INTO audits (url, score, created_at, result, user_id) VALUES (?, ?, ?, ?, ?)")
    .run(url, score, new Date().toISOString(), JSON.stringify({ url, score, scoreMethod: "deterministic-v1", issues: [], passed: [], stats: {}, extracted: {} }), userId).lastInsertRowid);

// ---------- registration ----------

test("register: creates the account, signs in with a safe cookie, never stores the password", async () => {
  const r = await call("POST", "/api/auth/register", { body: { name: "  Asha  ", email: "  Asha@Example.COM ", password: PW } });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.email, "asha@example.com");
  assert.equal(r.json.user.name, "Asha");
  assert.ok(r.json.csrfToken);
  assert.equal(JSON.stringify(r.json).includes("password"), false);
  const cookie = r.setCookie.find((c) => c.startsWith("rp_session="));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\//);
  assert.doesNotMatch(cookie, /Secure/); // plain http in development
  const row = db.prepare("SELECT password_hash FROM users WHERE email = ?").get("asha@example.com");
  assert.match(row.password_hash, /^scrypt\$/);
  assert.equal(row.password_hash.includes(PW), false);
  const stored = db.prepare("SELECT id_hash FROM sessions").all().map((s) => s.id_hash);
  assert.equal(stored.some((h) => cookie.includes(h)), false); // only a hash of the session token is stored
});

test("register: bad input is refused and creates nothing", async () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const cases = [
    [{ name: "A", email: "not-an-email", password: PW }, /valid email/i],
    [{ name: "", email: "a1@example.com", password: PW }, /name/i],
    [{ name: "A", email: "a2@example.com", password: "Short1" }, /10 characters/],
    [{ name: "A", email: "a3@example.com", password: "alllowercase123" }, /uppercase/],
    [{ name: "A", email: "a4@example.com", password: "NoDigitsHereAtAll" }, /number/],
    [{ name: "A", email: "a5@example.com", password: "Password123" }, /common/],
    [{ name: "A", email: "a6@example.com", password: "x".repeat(200) }, /128/],
    [{ name: "A", email: "a7@example.com" }, /Password is required/],
    [{ name: "A", email: ["a8@example.com"], password: PW }, /Email|email/],
  ];
  for (const [body, message] of cases) {
    const r = await call("POST", "/api/auth/register", { body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.json.error, message);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, before);
});

test("register: a duplicate email is refused, whatever its case", async () => {
  const r = await call("POST", "/api/auth/register", { body: { name: "Other", email: "ASHA@example.com", password: PW } });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "email_taken");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'asha@example.com'").get().n, 1);
});

// ---------- login, logout, session ----------

test("login: right password works; wrong password and unknown email give the same answer", async () => {
  const ok = await call("POST", "/api/auth/login", { body: { email: "asha@example.com", password: PW } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.name, "Asha");
  assert.match(ok.setCookie[0], /^rp_session=/);

  const wrong = await call("POST", "/api/auth/login", { body: { email: "asha@example.com", password: "Wr0ngPassword!" } });
  const unknown = await call("POST", "/api/auth/login", { body: { email: "nobody@example.com", password: "Wr0ngPassword!" } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.json, unknown.json);
  assert.equal(wrong.setCookie.some((c) => c.startsWith("rp_session=") && !c.includes("Max-Age=0")), false);

  assert.equal((await call("POST", "/api/auth/login", { body: { email: "asha@example.com" } })).status, 400);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: { $ne: "" }, password: PW } })).status, 400);
});

test("login: five wrong passwords from one client lock that email for that client only", async () => {
  await signUp("locked@example.com");
  const ip = "10.77.0.1";
  for (let i = 0; i < 5; i++) {
    assert.equal((await call("POST", "/api/auth/login", { ip, body: { email: "locked@example.com", password: "Wr0ngPassword!" } })).status, 401);
  }
  const blocked = await call("POST", "/api/auth/login", { ip, body: { email: "locked@example.com", password: PW } });
  assert.equal(blocked.status, 429); // even the right password is refused while locked
  assert.equal((await call("POST", "/api/auth/login", { ip: "10.77.0.2", body: { email: "locked@example.com", password: PW } })).status, 200);
});

test("me: anonymous visitors get user null; a session gets its user and CSRF token", async () => {
  assert.deepEqual((await call("GET", "/api/auth/me")).json, { user: null });
  const s = await signUp("me@example.com");
  const me = await call("GET", "/api/auth/me", { session: s });
  assert.equal(me.json.user.email, "me@example.com");
  assert.equal(me.json.csrfToken, s.csrf);
});

test("logout: needs the CSRF token, ends the session on the server", async () => {
  const s = await signUp("logout@example.com");
  const noCsrf = await call("POST", "/api/auth/logout", { session: { cookie: s.cookie } });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.json.code, "csrf");
  assert.equal((await call("GET", "/api/history/summary", { session: s })).status, 200);

  const out = await call("POST", "/api/auth/logout", { session: s });
  assert.equal(out.status, 200);
  assert.match(out.setCookie.find((c) => c.startsWith("rp_session=")), /Max-Age=0/);
  assert.equal((await call("GET", "/api/history/summary", { session: s })).status, 401); // the old cookie is dead
  assert.deepEqual((await call("GET", "/api/auth/me", { session: s })).json, { user: null });
});

test("session expiry: an expired session is rejected and removed", async () => {
  const s = await signUp("expiry@example.com");
  assert.equal((await call("GET", "/api/history/summary", { session: s })).status, 200);
  db.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = ?").run(Date.now() - 1000, s.user.id);
  assert.equal((await call("GET", "/api/history/summary", { session: s })).status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(s.user.id).n, 0);
});

test("session expiry: a session is renewed while in use but has an absolute limit", async () => {
  const s = await signUp("sliding@example.com");
  db.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = ?").run(Date.now() + 60 * 1000, s.user.id);
  const r = await call("GET", "/api/auth/me", { session: s });
  assert.equal(r.json.user.email, "sliding@example.com");
  assert.ok(db.prepare("SELECT expires_at FROM sessions WHERE user_id = ?").get(s.user.id).expires_at > Date.now() + 3600 * 1000);
  db.prepare("UPDATE sessions SET created_at = ? WHERE user_id = ?").run(Date.now() - 31 * 24 * 3600 * 1000, s.user.id);
  assert.deepEqual((await call("GET", "/api/auth/me", { session: s })).json, { user: null });
});

// ---------- CSRF and origin ----------

test("CSRF and origin: state changes need the token, and foreign origins are refused", async () => {
  const s = await signUp("csrf@example.com");
  const body = { name: "New Name", company: "" };
  assert.equal((await call("PATCH", "/api/auth/profile", { session: { cookie: s.cookie }, body })).status, 403);
  assert.equal((await call("PATCH", "/api/auth/profile", { session: { cookie: s.cookie, csrf: "wrong" }, body })).status, 403);
  assert.equal((await call("PATCH", "/api/auth/profile", { session: s, body, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("POST", "/api/auth/login", { origin: "https://evil.example", body: { email: "csrf@example.com", password: PW } })).status, 403);
  assert.equal((await call("PATCH", "/api/auth/profile", { session: s, body, origin: "http://localhost:5173" })).status, 200);
});

// ---------- profile and password ----------

test("profile: view and update name and company, with validation", async () => {
  const s = await signUp("profile@example.com", "Before");
  const ok = await call("PATCH", "/api/auth/profile", { session: s, body: { name: " After ", company: "Acme" } });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.json.user.name, ok.json.user.company], ["After", "Acme"]);
  assert.equal((await call("GET", "/api/auth/me", { session: s })).json.user.company, "Acme");
  assert.equal((await call("PATCH", "/api/auth/profile", { session: s, body: { name: "", company: "" } })).status, 400);
  assert.equal((await call("PATCH", "/api/auth/profile", { session: s, body: { name: "x", company: "c".repeat(101) } })).status, 400);
  assert.equal((await call("PATCH", "/api/auth/profile", { body: { name: "x" } })).status, 401);
});

test("change password: needs the current password, enforces the rules, signs out other devices", async () => {
  const a = await signUp("change@example.com");
  const login = await call("POST", "/api/auth/login", { body: { email: "change@example.com", password: PW } });
  const other = { cookie: login.cookie, csrf: login.json.csrfToken };

  const wrong = await call("POST", "/api/auth/change-password", { session: a, body: { currentPassword: "Wr0ngPassword!", newPassword: "An0therStrongPass" } });
  assert.equal(wrong.status, 403);
  assert.equal((await call("POST", "/api/auth/change-password", { session: a, body: { currentPassword: PW, newPassword: "weak" } })).status, 400);
  assert.equal((await call("POST", "/api/auth/change-password", { session: a, body: { currentPassword: PW, newPassword: PW } })).status, 400);
  assert.equal((await call("POST", "/api/auth/change-password", { body: { currentPassword: PW, newPassword: "An0therStrongPass" } })).status, 401);

  const ok = await call("POST", "/api/auth/change-password", { session: a, body: { currentPassword: PW, newPassword: "An0therStrongPass" } });
  assert.equal(ok.status, 200);
  assert.equal((await call("GET", "/api/history/summary", { session: a })).status, 200); // this device stays signed in
  assert.equal((await call("GET", "/api/history/summary", { session: other })).status, 401); // the other one is signed out
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "change@example.com", password: PW } })).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "change@example.com", password: "An0therStrongPass" } })).status, 200);
});

// ---------- forgot / reset ----------

test("forgot password: same answer for known and unknown emails, no token in the response", async () => {
  await signUp("forgot@example.com");
  const known = await call("POST", "/api/auth/forgot", { body: { email: "forgot@example.com" } });
  const unknown = await call("POST", "/api/auth/forgot", { body: { email: "ghost@example.com" } });
  assert.equal(known.status, 200);
  assert.deepEqual(known.json, unknown.json);
  assert.doesNotMatch(known.raw, /token/i);
  assert.match(known.json.message, /no email service/i); // honest: nothing was emailed
  assert.equal((await call("GET", "/api/auth/config")).json.emailDelivery, false);
  assert.equal((await call("POST", "/api/auth/forgot", { body: { email: "bad" } })).status, 400);
  assert.equal(resetLinks.filter((l) => l.includes("ghost@example.com")).length, 0);
  assert.equal(resetLinks.filter((l) => l.includes("forgot@example.com")).length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reset_tokens").get().n >= 1, true);
});

test("forgot password: limited per email and per client", async () => {
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", "/api/auth/forgot", { body: { email: "limited@example.com" } })).status, 200);
  assert.equal((await call("POST", "/api/auth/forgot", { body: { email: "limited@example.com" } })).status, 429);
  const ip = "10.88.0.1";
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/auth/forgot", { ip, body: { email: `n${i}@example.com` } })).status, 200);
  assert.equal((await call("POST", "/api/auth/forgot", { ip, body: { email: "n9@example.com" } })).status, 429);
});

test("reset password: a token works once, signs out every device and stores only a hash", async () => {
  const s = await signUp("reset@example.com");
  await call("POST", "/api/auth/forgot", { body: { email: "reset@example.com" } });
  const token = lastToken();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reset_tokens WHERE token_hash = ?").get(token).n, 0); // not stored as is

  assert.equal((await call("POST", "/api/auth/reset", { body: { token: "nope", newPassword: "Br4ndNewPassword" } })).status, 400);
  assert.equal((await call("POST", "/api/auth/reset", { body: { token, newPassword: "weak" } })).status, 400);
  const ok = await call("POST", "/api/auth/reset", { body: { token, newPassword: "Br4ndNewPassword" } }); // the weak try did not use it up
  assert.equal(ok.status, 200);
  const again = await call("POST", "/api/auth/reset", { body: { token, newPassword: "Br4ndNewPassword2" } });
  assert.equal(again.status, 400);
  assert.equal(again.json.code, "invalid_token");

  assert.equal((await call("GET", "/api/history/summary", { session: s })).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "reset@example.com", password: PW } })).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "reset@example.com", password: "Br4ndNewPassword" } })).status, 200);
});

test("reset password: expired tokens and replaced tokens are refused", async () => {
  await signUp("expire@example.com");
  await call("POST", "/api/auth/forgot", { body: { email: "expire@example.com" } });
  const first = lastToken();
  await call("POST", "/api/auth/forgot", { body: { email: "expire@example.com" } });
  const second = lastToken();
  assert.notEqual(first, second);
  assert.equal((await call("POST", "/api/auth/reset", { body: { token: first, newPassword: "Br4ndNewPassword" } })).status, 400); // replaced by the newer link

  db.prepare("UPDATE reset_tokens SET expires_at = ?").run(Date.now() - 1000);
  assert.equal((await call("POST", "/api/auth/reset", { body: { token: second, newPassword: "Br4ndNewPassword" } })).status, 400);
  assert.equal((await call("POST", "/api/auth/login", { body: { email: "expire@example.com", password: PW } })).status, 200); // password unchanged
});

// ---------- authorization and per-user data ----------

test("history and AI routes need a session", async () => {
  for (const [method, route] of [
    ["GET", "/api/history"], ["GET", "/api/history/summary"], ["GET", "/api/history/stats"], ["GET", "/api/history/1"],
    ["GET", "/api/history/1/compare"], ["DELETE", "/api/history/1"],
    ["POST", "/api/ai/titles"], ["POST", "/api/ai/plan"], ["POST", "/api/ai/fix-assistant"],
  ]) {
    const r = await call(method, route, { body: method === "POST" ? { auditId: 1 } : undefined });
    assert.equal(r.status, 401, `${method} ${route}`);
  }
  assert.equal((await call("GET", "/api/ai/status")).status, 200); // public
});

test("authorization: a user cannot read, compare, delete, count or use another user's audits", async () => {
  const a = await signUp("owner@example.com");
  const b = await signUp("intruder@example.com");
  const id1 = seedAudit(a.user.id, "https://owner.test/", 40);
  const id2 = seedAudit(a.user.id, "https://owner.test/", 80);

  assert.equal((await call("GET", `/api/history/${id2}`, { session: a })).json.score, 80);
  assert.equal((await call("GET", `/api/history/${id2}/compare`, { session: a })).json.comparison.previous?.score ?? 40, 40);

  for (const id of [id1, id2]) {
    assert.equal((await call("GET", `/api/history/${id}`, { session: b })).status, 404);
    assert.equal((await call("GET", `/api/history/${id}/compare`, { session: b })).status, 404);
    assert.equal((await call("DELETE", `/api/history/${id}`, { session: b })).status, 404);
    const ai = await call("POST", "/api/ai/titles", { session: b, body: { auditId: id } });
    assert.equal(ai.status, 404);
    assert.equal(ai.json.code, "audit_not_found");
  }
  assert.deepEqual((await call("GET", "/api/history", { session: b })).json, []);
  const summary = (await call("GET", "/api/history/summary", { session: b })).json;
  assert.equal(summary.total, 0);
  const stats = (await call("GET", "/api/history/stats", { session: b })).json;
  assert.equal(stats.totals.audits, 0);
  assert.equal(stats.totals.websites, 0);

  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audits WHERE id IN (?, ?)").get(id1, id2).n, 2); // the failed deletes changed nothing
  assert.equal((await call("DELETE", `/api/history/${id1}`, { session: a })).status, 200);
});

test("audits made before accounts existed stay hidden until they are claimed", async () => {
  const { claimLegacyAudits } = await import("../db.js");
  const s = await signUp("claimer@example.com");
  const legacy = Number(db.prepare("INSERT INTO audits (url, score, created_at, result) VALUES (?, ?, ?, ?)")
    .run("https://legacy.test/", 55, "2026-01-01T00:00:00.000Z", JSON.stringify({ url: "https://legacy.test/", score: 55, issues: [] })).lastInsertRowid);
  assert.equal((await call("GET", `/api/history/${legacy}`, { session: s })).status, 404);
  assert.ok(claimLegacyAudits(s.user.id) >= 1);
  assert.equal((await call("GET", `/api/history/${legacy}`, { session: s })).status, 200);
});

test("auditing: public visitors can audit but nothing is saved; each user's result and cache are their own", async () => {
  const url = "https://shared.example.com/";
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM audits").get().n;
  const before = count();
  const anon = await call("POST", "/api/audit", { body: { url } });
  assert.equal(anon.status, 200);
  assert.equal(anon.json.auditId, undefined);
  assert.equal(anon.json.scoreMethod, "deterministic-v1");
  assert.equal(count(), before);

  const a = await signUp("auditor-a@example.com");
  const b = await signUp("auditor-b@example.com");
  const ra = await call("POST", "/api/audit", { session: a, body: { url } });
  const rb = await call("POST", "/api/audit", { session: b, body: { url } });
  assert.ok(ra.json.auditId && rb.json.auditId && ra.json.auditId !== rb.json.auditId);
  assert.equal((await call("GET", `/api/history/${ra.json.auditId}`, { session: a })).status, 200);
  assert.equal((await call("GET", `/api/history/${ra.json.auditId}`, { session: b })).status, 404);
  const again = await call("POST", "/api/audit", { session: a, body: { url } });
  assert.equal(again.json.fromCache, true);
  assert.equal(again.json.auditId, ra.json.auditId); // a cache hit returns the caller's own audit
  assert.equal((await call("POST", "/api/audit", { session: { cookie: a.cookie }, body: { url } })).status, 403); // signed in but no CSRF token
});
