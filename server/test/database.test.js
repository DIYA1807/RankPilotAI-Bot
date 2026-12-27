// Pagination, report metadata, comparison on stored records, and error handling, on the real Express app.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 5076;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-dbapi-"));
const DB_PATH = path.join(tmp, "audits.db");
const PW = "Str0ngPassw0rd!";

let ipCounter = 0;
const freshIp = () => `10.60.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function call(method, route, { body, session, raw } = {}) {
  const headers = { "x-forwarded-for": freshIp() };
  if (body !== undefined || raw !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf) headers["x-csrf-token"] = session.csrf;
  const res = await fetch(`${BASE}${route}`, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
async function signUp(email) {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": freshIp() },
    body: JSON.stringify({ name: "T", email, password: PW }),
  });
  const json = await res.json();
  const { grantPlan } = await import("../billing/store.js"); // same module instance the server uses
  grantPlan(json.user.id, "business"); // these tests are about storage and ownership, not plans (see billing.test.js)
  return { cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: json.csrfToken, user: json.user };
}

let dbm;
const issue = (id, severity, category = "Meta") => ({ id, severity, category, title: id, description: "d", fix: "f" });
const result = (url, score, issues) => ({ url, score, issues, passed: ["ok"], stats: {}, scoreMethod: "deterministic-v1", extracted: { title: "t" } });

before(async () => {
  Object.assign(process.env, { PORT: String(PORT), HOST: "127.0.0.1", DB_PATH, TRUST_PROXY: "1" });
  process.env.GROQ_API_KEY = "";
  await import("../index.js");
  dbm = await import("../db.js"); // the same module instance the server uses
  await new Promise((r) => setTimeout(r, 300));
});

after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the SQLite file open */ }
  setTimeout(() => process.exit(0), 50).unref();
});

test("summary pagination: pages follow each other without gaps or repeats", async () => {
  const s = await signUp("pager@example.com");
  const ids = [];
  for (let i = 0; i < 7; i++) ids.push(dbm.saveAudit(result(`https://p${i % 2}.test/`, 40 + i, [issue("a", "warning")]), s.user.id));

  const seen = [];
  let offset = 0, pages = 0;
  for (;;) {
    const r = await call("GET", `/api/history/summary?limit=3&offset=${offset}`, { session: s });
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 7);
    seen.push(...r.json.audits.map((a) => a.id));
    pages++;
    if (!r.json.hasMore) { assert.equal(r.json.nextOffset, null); assert.equal(r.json.truncated, false); break; }
    assert.equal(r.json.truncated, true);
    assert.equal(r.json.nextOffset, offset + 3);
    offset = r.json.nextOffset;
  }
  assert.equal(pages, 3);
  assert.deepEqual(seen, [...ids].reverse()); // newest first, every audit exactly once

  const past = (await call("GET", "/api/history/summary?limit=3&offset=500", { session: s })).json;
  assert.deepEqual([past.audits.length, past.hasMore, past.total], [0, false, 7]);
  const odd = (await call("GET", "/api/history/summary?limit=abc&offset=-5", { session: s })).json; // bad numbers fall back to defaults
  assert.equal(odd.audits.length, 7);
  assert.equal((await call("GET", "/api/history/summary?limit=99999", { session: s })).json.audits.length, 7); // capped, still fine
});

test("summary rows read from columns match what the stored reports say", async () => {
  const { summarizeAudit } = await import("../utils/stats.js");
  const s = await signUp("parity@example.com");
  dbm.saveAudit(result("https://www.parity.test/x", 33, [issue("c", "critical"), issue("w1", "warning"), issue("w2", "warning"), issue("i", "info")]), s.user.id);
  dbm.saveAudit({ url: "https://legacy.test/", score: 12, issues: [issue("z", "warning", "Performance")] }, s.user.id); // no scoreMethod: an old-style record
  const fromColumns = (await call("GET", "/api/history/summary", { session: s })).json.audits;
  const fromReports = dbm.listAudits(s.user.id, 10).map(summarizeAudit);
  assert.deepEqual(fromColumns, fromReports);
  assert.equal(fromColumns.find((a) => a.url.includes("legacy")).comparable, false);
});

test("comparison works from stored snapshots, and again after signing out and in", async () => {
  const s = await signUp("compare@example.com");
  const page = (extra) => ({ title: "Acme", metaDescription: "x".repeat(120), canonical: "https://cmp.test/", ogTitle: "a", ogDescription: "b", ogImage: "c", twitterCard: "s", viewport: "w", h1Count: 1, imagesWithoutAlt: 0, hasSchema: true, isHttps: true, ...extra });
  const snap = (score, extracted) => ({ ...result("https://cmp.test/", score, []), extracted });
  const first = dbm.saveAudit(snap(40, page({ title: "", hasSchema: false })), s.user.id); // missing title and schema
  const second = dbm.saveAudit(snap(75, page({ canonical: null })), s.user.id); // title and schema fixed, canonical lost

  const read = async (session) => (await call("GET", `/api/history/${second}/compare`, { session })).json.comparison;
  const check = (c) => {
    assert.ok(c, "a comparison exists");
    assert.equal(c.previousScore, 40);
    assert.equal(c.scoreChange, 35);
    assert.equal(c.scoreComparable, true);
    assert.deepEqual(c.resolved.sort(), ["Missing JSON-LD schema", "Missing title"]);
    assert.deepEqual(c.added, ["Missing canonical URL"]);
  };
  check(await read(s));

  await call("POST", "/api/auth/logout", { session: s });
  assert.equal((await call("GET", `/api/history/${second}/compare`, { session: s })).status, 401);
  const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": freshIp() }, body: JSON.stringify({ email: "compare@example.com", password: PW }) });
  const again = { cookie: login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: (await login.json()).csrfToken };
  check(await read(again));
  assert.equal((await call("GET", `/api/history/${first}/compare`, { session: again })).json.comparison, null); // the first audit has nothing before it
});

test("deleting an audit removes it for good, and nobody else can delete it", async () => {
  const a = await signUp("del-a@example.com");
  const b = await signUp("del-b@example.com");
  const id = dbm.saveAudit(result("https://del.test/", 50, []), a.user.id);
  assert.equal((await call("DELETE", `/api/history/${id}`, { session: b })).status, 404);
  assert.equal((await call("GET", `/api/history/${id}`, { session: a })).status, 200);
  assert.equal((await call("DELETE", `/api/history/${id}`, { session: a })).status, 200);
  assert.equal((await call("GET", `/api/history/${id}`, { session: a })).status, 404);
  assert.equal((await call("DELETE", `/api/history/${id}`, { session: a })).status, 404);
  assert.equal((await call("GET", "/api/history/summary", { session: a })).json.total, 0);
});

test("reports: metadata is saved per user, validated, and removed with its audit", async () => {
  const a = await signUp("rep-a@example.com");
  const b = await signUp("rep-b@example.com");
  const auditA = dbm.saveAudit(result("https://rep.test/", 60, []), a.user.id);

  assert.equal((await call("GET", "/api/reports")).status, 401);
  assert.equal((await call("POST", "/api/reports", { session: { cookie: a.cookie }, body: { auditId: auditA, format: "pdf" } })).status, 403); // CSRF
  assert.equal((await call("POST", "/api/reports", { session: a, body: { auditId: auditA, format: "docx" } })).status, 400);
  assert.equal((await call("POST", "/api/reports", { session: a, body: { format: "pdf" } })).status, 400);
  assert.equal((await call("POST", "/api/reports", { session: b, body: { auditId: auditA, format: "pdf" } })).status, 404); // not b's audit

  const made = [];
  for (const format of ["pdf", "html", "json", "summary"]) {
    const r = await call("POST", "/api/reports", { session: a, body: { auditId: auditA, format } });
    assert.equal(r.status, 201);
    assert.deepEqual([r.json.auditId, r.json.format], [auditA, format]);
    made.push(r.json.id);
  }
  const list = (await call("GET", "/api/reports?limit=3", { session: a })).json;
  assert.equal(list.total, 4);
  assert.equal(list.reports.length, 3);
  assert.equal(list.hasMore, true);
  assert.deepEqual(list.reports.map((r) => r.id), [...made].reverse().slice(0, 3));
  assert.equal(list.reports[0].url, "https://rep.test/");
  assert.equal((await call("GET", "/api/reports", { session: b })).json.total, 0); // private to a

  assert.equal((await call("DELETE", `/api/reports/${made[0]}`, { session: b })).status, 404);
  assert.equal((await call("DELETE", `/api/reports/${made[0]}`, { session: a })).status, 200);
  assert.equal((await call("GET", "/api/reports", { session: a })).json.total, 3);
  await call("DELETE", `/api/history/${auditA}`, { session: a });
  assert.equal((await call("GET", "/api/reports", { session: a })).json.total, 0); // the audit's reports went with it
});

test("errors are plain JSON: no stack traces, file paths or SQL reach the browser", async () => {
  const s = await signUp("errors@example.com");
  const bad = await call("POST", "/api/auth/login", { raw: "{not json" });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, "bad_json");
  const big = await call("POST", "/api/auth/login", { raw: JSON.stringify({ email: "x".repeat(50000) }) });
  assert.equal(big.status, 413);
  const missing = await call("GET", "/api/nope", { session: s });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.code, "not_found");
  const nonsense = await call("GET", "/api/history/abc", { session: s });
  assert.equal(nonsense.status, 404);
  for (const r of [bad, big, missing, nonsense]) {
    assert.doesNotMatch(r.text, /node_modules|\.js:\d+|node:sqlite|SELECT |INSERT |at \w+ \(/, r.text);
  }
});
