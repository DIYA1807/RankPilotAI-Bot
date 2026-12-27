// Phase 8: privacy-friendly analytics and feedback, on the real Express app.
// Checks what is counted, what is NOT stored, Do Not Track, validation, rate limits and the funnel numbers.
import test, { before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 5088;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-growth-"));
const PW = "Str0ngPassw0rd!";
const GOOD = `<!doctype html><html lang="en"><head><title>Acme Widgets – Buy Quality Widgets Online Today</title><meta name="description" content="Acme sells durable widgets with free shipping and a 2-year warranty on every order we ship."><link rel="canonical" href="https://example.com/"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><h1>Widgets</h1><h2>Why</h2><a href="/shop">Shop widgets</a><p>${"Sharp shears make clean cuts. ".repeat(40)}</p></body></html>`;
const fakeFetch = async (target) => ({ ok: true, status: 200, url: String(target), headers: new Map([["content-type", "text/html"]]), text: async () => GOOD });

let dbm, growth, n = 0;
const ip = () => `10.90.${Math.floor(n / 250)}.${(n++ % 250) + 1}`;

async function call(method, route, { body, headers: extra, session } = {}) {
  const headers = { "x-forwarded-for": ip(), ...extra };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session) { headers.cookie = session.cookie; headers["x-csrf-token"] = session.csrf; }
  const res = await fetch(`${BASE}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty or not JSON */ }
  return { status: res.status, json, text };
}
async function signUp(email) {
  const res = await fetch(`${BASE}/api/auth/register`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip() }, body: JSON.stringify({ name: "T", email, password: PW }) });
  const json = await res.json();
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: json.csrfToken, user: json.user };
}
const rows = (sql, ...p) => dbm.db.prepare(sql).all(...p);

before(async () => {
  mock.module("node-fetch", { defaultExport: fakeFetch });
  Object.assign(process.env, { PORT: String(PORT), HOST: "127.0.0.1", DB_PATH: path.join(tmp, "audits.db"), TRUST_PROXY: "1", GROQ_API_KEY: "", NODE_ENV: "development" });
  await import("../index.js");
  dbm = await import("../db.js");
  growth = await import("../growth.js");
  await new Promise((r) => setTimeout(r, 300));
});
after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the SQLite file open */ }
  setTimeout(() => process.exit(0), 50).unref();
});

test("page views are counted per page and day, and unknown pages are refused", async () => {
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", "/api/analytics/pageview", { body: { page: "home" } })).status, 204);
  assert.equal((await call("POST", "/api/analytics/pageview", { body: { page: "seo:seo-audit-for-freelancers" } })).status, 204);
  for (const bad of ["../etc/passwd", "HOME", "seo:", "x".repeat(200), "", 5, null]) {
    assert.equal((await call("POST", "/api/analytics/pageview", { body: { page: bad } })).status, 400, String(bad));
  }
  const home = rows("SELECT * FROM events_daily WHERE name = 'pageview' AND path = 'home'")[0];
  assert.equal(home.count, 3);
  assert.equal(home.day, new Date().toISOString().slice(0, 10));
  assert.equal(rows("SELECT COUNT(*) AS n FROM events_daily WHERE path = 'seo:seo-audit-for-freelancers'")[0].n, 1);
});

test("Do Not Track and Global Privacy Control are respected: nothing is recorded", async () => {
  const before = rows("SELECT COALESCE(SUM(count),0) AS n FROM events_daily")[0].n;
  assert.equal((await call("POST", "/api/analytics/pageview", { body: { page: "pricing" }, headers: { dnt: "1" } })).status, 204);
  assert.equal((await call("POST", "/api/analytics/pageview", { body: { page: "pricing" }, headers: { "sec-gpc": "1" } })).status, 204);
  assert.equal(rows("SELECT COALESCE(SUM(count),0) AS n FROM events_daily")[0].n, before);
});

test("no IP address, browser string or cookie ever reaches the database", async () => {
  await call("POST", "/api/analytics/pageview", { body: { page: "login" }, headers: { "user-agent": "SecretBrowser/9.9", "x-forwarded-for": "203.0.113.77" } });
  const dump = JSON.stringify(rows("SELECT * FROM events_daily")) + JSON.stringify(rows("SELECT * FROM feedback"));
  assert.ok(!dump.includes("203.0.113.77"));
  assert.ok(!dump.includes("SecretBrowser"));
  assert.deepEqual(rows("PRAGMA table_info(events_daily)").map((c) => c.name), ["day", "name", "path", "count", "visitors"]);
});

test("visitors are estimated once per person per day, while views are exact", () => {
  const v = { ip: "198.51.100.5", agent: "A" };
  for (let i = 0; i < 4; i++) growth.recordEvent("pageview", "audit", v);
  growth.recordEvent("pageview", "audit", { ip: "198.51.100.6", agent: "A" });
  const r = rows("SELECT count, visitors FROM events_daily WHERE name = 'pageview' AND path = 'audit'")[0];
  assert.equal(r.count, 5);
  assert.equal(r.visitors, 2);
});

test("recording an event never throws, even for odd input", () => {
  assert.doesNotThrow(() => growth.recordEvent(undefined, undefined, { ip: undefined }));
});

test("audits are counted as anonymous or member without storing who ran them", async () => {
  const anon = await call("POST", "/api/audit", { body: { url: "https://anon-one.test/" } });
  assert.equal(anon.status, 200);
  assert.equal(anon.json.auditId, undefined); // still not saved for anonymous visitors
  const s = await signUp("member@example.com");
  assert.equal((await call("POST", "/api/audit", { body: { url: "https://member-one.test/" }, session: s })).status, 200);
  const get = (name) => rows("SELECT COALESCE(SUM(count),0) AS n FROM events_daily WHERE name = ?", name)[0].n;
  assert.equal(get("audit_anonymous"), 1);
  assert.equal(get("audit_member"), 1);
});

test("feedback: valid message is stored, signed-in sender is linked, optional fields stay optional", async () => {
  const a = await call("POST", "/api/feedback", { body: { category: "idea", message: "Please add a weekly email report." } });
  assert.equal(a.status, 201);
  const s = await signUp("fb@example.com");
  const b = await call("POST", "/api/feedback", { body: { category: "bug", rating: 2, message: "The PDF export was slow.", contact: "me@example.com", page: "history" }, session: s });
  assert.equal(b.status, 201);
  const list = rows("SELECT * FROM feedback ORDER BY id");
  assert.equal(list[0].user_id, null);
  assert.equal(list[0].contact, null);
  assert.equal(list[1].user_id, s.user.id);
  assert.deepEqual([list[1].category, list[1].rating, list[1].contact, list[1].page], ["bug", 2, "me@example.com", null]); // "history" is not a public page name, so it is dropped
});

test("feedback validation rejects bad input with a clear 400", async () => {
  const bad = [
    { category: "spam", message: "hello there" },
    { message: "no category here" },
    { category: "idea", message: "abc" },
    { category: "idea", message: "x".repeat(1001) },
    { category: "idea", message: "fine message", rating: 6 },
    { category: "idea", message: "fine message", rating: 2.5 },
    { category: "idea", message: "fine message", contact: "not-an-email" },
    { category: "idea", message: 12345 },
  ];
  for (const body of bad) {
    const r = await call("POST", "/api/feedback", { body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.code, "bad_request");
  }
});

test("feedback is rate limited per address", async () => {
  const fixed = { "x-forwarded-for": "10.99.99.99" };
  let last;
  for (let i = 0; i < 9; i++) last = await call("POST", "/api/feedback", { body: { category: "other", message: "rate limit probe" }, headers: fixed });
  assert.equal(last.status, 429);
});

test("funnel: signups, first audit, returning users, paid, cancellations and revenue come from real rows", () => {
  const { db } = dbm;
  const now = new Date();
  const iso = (d) => new Date(now.getTime() - d * 86400000).toISOString();
  const user = (id, createdDaysAgo) => db.prepare("INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, 'n', 'h', ?, ?)").run(id, `f${id}@x.com`, iso(createdDaysAgo), iso(createdDaysAgo));
  const audit = (uid, daysAgo) => db.prepare("INSERT INTO audits (user_id, url, score, created_at, result) VALUES (?, 'https://f.test/', 50, ?, '{}')").run(uid, iso(daysAgo));
  const base = growth.funnel(30, now);

  user(9001, 5); user(9002, 5); user(9003, 5); user(9004, 400);
  audit(9001, 4); audit(9001, 2);   // activated and returning (two different days)
  audit(9002, 3); audit(9002, 3);   // activated, same day twice: not returning
  audit(9004, 1);                   // old account, active in the window
  const sub = (uid, provider, status, endDays, canceledDaysAgo) => db.prepare(`INSERT INTO subscriptions (user_id, plan, status, billing_cycle, currency, amount_paid, provider, started_at, current_period_start, current_period_end, canceled_at, created_at, updated_at)
    VALUES (?, 'pro', ?, 'monthly', 'INR', 0, ?, ?, ?, ?, ?, ?, ?)`).run(uid, status, provider, iso(10), iso(10), new Date(now.getTime() + endDays * 86400000).toISOString(), canceledDaysAgo == null ? null : iso(canceledDaysAgo), iso(10), iso(10));
  sub(9001, "razorpay", "active", 20, null);     // real paying customer
  sub(9002, "manual", "active", 20, null);       // given by hand: must not count as paying
  sub(9003, "razorpay", "active", 20, 1);        // asked to cancel
  const pay = (uid, mode, amount, daysAgo, n) => db.prepare(`INSERT INTO payments (user_id, provider, provider_order_id, plan, billing_cycle, kind, currency, amount, mode, status, created_at, updated_at, paid_at)
    VALUES (?, 'razorpay', ?, 'pro', 'monthly', 'new', 'INR', ?, ?, 'paid', ?, ?, ?)`).run(uid, `order_${n}`, amount, mode, iso(daysAgo), iso(daysAgo), iso(daysAgo));
  pay(9001, "live", 79900, 3, 1);
  pay(9003, "live", 79900, 2, 2);
  pay(9002, "test", 79900, 2, 3); // test payment: never counted as revenue or conversion

  const f = growth.funnel(30, now);
  assert.equal(f.users.signups - base.users.signups, 3);
  assert.equal(f.users.activated - base.users.activated, 2);
  assert.equal(f.users.returning - base.users.returning, 1);
  assert.equal(f.users.activeUsers - base.users.activeUsers, 3);
  assert.equal(f.revenue.newPaidLive - base.revenue.newPaidLive, 2);
  assert.equal(f.revenue.newPaidTest - base.revenue.newPaidTest, 1);
  assert.equal(f.revenue.activePaying - base.revenue.activePaying, 2); // the manual grant is excluded
  assert.equal(f.revenue.manualGrants - base.revenue.manualGrants, 1);
  assert.equal(f.revenue.cancellations - base.revenue.cancellations, 1);
  const inr = (x) => x.revenue.liveRevenue.find((r) => r.currency === "INR")?.amount ?? 0;
  assert.equal(inr(f) - inr(base), 1598); // two live payments of 799.00; the test payment is excluded
});

test("the metrics script prints the funnel without exposing feedback text unless asked", async () => {
  const { spawnSync } = await import("node:child_process");
  const run = (...args) => spawnSync(process.execPath, ["scripts/metrics.js", ...args], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...process.env, DB_PATH: path.join(tmp, "audits.db") }, encoding: "utf8" });
  const plain = run("--days", "30");
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /TRAFFIC/);
  assert.match(plain.stdout, /free to paid/);
  assert.ok(!plain.stdout.includes("The PDF export was slow"));
  assert.ok(!plain.stdout.includes("me@example.com"));
  const withFeedback = run("--feedback");
  assert.match(withFeedback.stdout, /The PDF export was slow/);
});
