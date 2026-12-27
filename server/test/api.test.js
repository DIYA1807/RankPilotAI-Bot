// End-to-end test of the real Express app: only the outbound page fetch is replaced (node-fetch),
// the database is a temporary file and no Groq key is set. Run with: npm test (needs Node 22+).
import test, { before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signInForTests } from "./authHelper.js";

const PORT = 5071;
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-"));
const DB_PATH = path.join(tmp, "audits.db");

const GOOD = `<!doctype html><html lang="en"><head><title>Acme Widgets – Buy Quality Widgets Online Today</title>
<meta name="description" content="Acme sells durable widgets with free shipping and a 2-year warranty on every order we ship.">
<link rel="canonical" href="https://example.com/"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="A"><meta property="og:description" content="B"><meta property="og:image" content="https://example.com/i.jpg">
<meta name="twitter:card" content="summary"></head><body><h1>Widgets</h1><h2>Why</h2><a href="/shop">Shop widgets</a></body></html>`;
const BAD = `<html><head></head><body><h1>One</h1><h1>Two</h1><img src="a.jpg"></body></html>`;

// What the fake "internet" returns, by URL
const pages = new Map();
const fakeResponse = (url, { status = 200, type = "text/html; charset=utf-8", body = "", headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  url,
  headers: new Map(Object.entries({ "content-type": type, ...headers })),
  text: async () => body,
});
const fakeFetch = async (target) => {
  const href = String(target);
  const page = pages.get(href);
  if (page instanceof Error) throw page;
  return page ? fakeResponse(page.url || href, page) : fakeResponse(href, { status: 404 });
};

let seed;
// Each request gets its own client IP (TRUST_PROXY=1) so the rate limit only trips in the test that checks it.
let ipCounter = 0;
const audit = (url, ip = `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`) =>
  fetch(`${BASE}/api/audit`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ url }) });

before(async () => {
  // Create an old-style record (saved by the previous AI-scored version) before the app opens the DB
  seed = new DatabaseSync(DB_PATH);
  seed.exec(`CREATE TABLE audits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL, result TEXT NOT NULL)`);
  const legacy = { url: "https://legacy.test/", score: 88, summary: "old", issues: [], passed: [], stats: { critical: 0, warning: 0, info: 0 },
    extracted: { title: "Old", metaDescription: null, canonical: null, h1Count: 1, imagesWithoutAlt: 0, hasSchema: false, isHttps: true } };
  seed.prepare("INSERT INTO audits (url, score, created_at, result) VALUES (?, ?, ?, ?)").run(legacy.url, 88, "2026-01-01T00:00:00.000Z", JSON.stringify(legacy));
  seed.close();

  mock.module("node-fetch", { defaultExport: fakeFetch });
  process.env.PORT = String(PORT);
  process.env.HOST = "127.0.0.1";
  process.env.DB_PATH = DB_PATH;
  process.env.TRUST_PROXY = "1";
  process.env.GROQ_API_KEY = "";
  await import("../index.js");
  await new Promise((r) => setTimeout(r, 300));
  await signInForTests(BASE, { dbPath: DB_PATH });
});

after(() => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore on Windows */ }
  setTimeout(() => process.exit(0), 50).unref();
});

test("audit returns deterministic findings, a fallback summary and the new honesty fields", async () => {
  pages.set("https://good.example.com/", { body: GOOD, url: "https://good.example.com/" });
  const res = await audit("https://good.example.com/");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.scoreMethod, "deterministic-v1");
  assert.equal(body.summarySource, "fallback");
  assert.match(body.summary, /good\.example\.com scored/);
  assert.equal(body.extracted.title, "Acme Widgets – Buy Quality Widgets Online Today");
  assert.ok(body.notMeasured.length >= 4);
  assert.ok(Number.isInteger(body.auditId));
  assert.ok(body.score >= 0 && body.score <= 100);
});

test("the score is identical when the same page is audited again after the cache is bypassed", async () => {
  pages.set("https://same.example.com/a", { body: BAD });
  pages.set("https://same.example.com/a?x=1", { body: BAD });
  const [a, b] = await Promise.all([audit("https://same.example.com/a"), audit("https://same.example.com/a?x=1")]);
  assert.equal((await a.json()).score, (await b.json()).score);
});

test("a bad page gets the expected issues and a lower score", async () => {
  pages.set("https://bad.example.com/", { body: BAD });
  const body = await (await audit("https://bad.example.com/")).json();
  const ids = body.issues.map((i) => i.id);
  for (const id of ["title-missing", "description-missing", "canonical-missing", "h1-multiple", "images-alt-missing", "lang-missing", "viewport-missing"]) {
    assert.ok(ids.includes(id), `expected ${id}`);
  }
  assert.ok(body.score < 50);
  assert.equal(body.stats.critical, body.issues.filter((i) => i.severity === "critical").length);
});

test("HTTPS is judged on the final URL after a redirect", async () => {
  pages.set("https://short.example.com/", { body: GOOD, url: "http://short.example.com/landing" });
  const body = await (await audit("https://short.example.com/")).json();
  assert.equal(body.finalUrl, "http://short.example.com/landing");
  assert.ok(body.issues.some((i) => i.id === "https-missing"));
});

test("X-Robots-Tag response header is read from the real response headers", async () => {
  pages.set("https://hdr.example.com/", { body: GOOD, headers: { "x-robots-tag": "noindex" } });
  const body = await (await audit("https://hdr.example.com/")).json();
  assert.ok(body.issues.some((i) => i.id === "robots-noindex"));
});

test("unreachable, non-HTML and error pages return clear errors", async () => {
  pages.set("https://down.example.com/", Object.assign(new Error("getaddrinfo ENOTFOUND"), { name: "FetchError" }));
  pages.set("https://slow.example.com/", Object.assign(new Error("aborted"), { name: "TimeoutError" }));
  pages.set("https://pdf.example.com/", { type: "application/pdf", body: "%PDF" });
  pages.set("https://missing.example.com/", { status: 404 });
  const down = await audit("https://down.example.com/");
  assert.equal(down.status, 400);
  assert.match((await down.json()).error, /Could not reach/);
  assert.equal((await audit("https://slow.example.com/")).status, 504);
  assert.match((await (await audit("https://pdf.example.com/")).json()).error, /did not return an HTML page/);
  assert.match((await (await audit("https://missing.example.com/")).json()).error, /HTTP 404/);
});

test("invalid URLs and SSRF targets are rejected before any request is made", async () => {
  const before = pages.size;
  for (const url of ["", "not a url", "http://localhost/", "http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/", "ftp://example.com/", "https://user:pw@example.com/", "https://example.com:8443/"]) {
    const res = await audit(url);
    assert.equal(res.status, 400, `expected 400 for "${url}"`);
  }
  assert.equal(pages.size, before);
  assert.equal((await fetch(`${BASE}/api/audit`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" }, body: "{}" })).status, 400);
});

test("audits are saved and listed in history, and can be deleted", async () => {
  const list = await (await fetch(`${BASE}/api/history`)).json();
  assert.ok(list.length >= 3);
  assert.equal(list[0].full.scoreMethod, "deterministic-v1");
  const id = list[0].id;
  assert.equal((await fetch(`${BASE}/api/history/${id}`, { method: "DELETE" })).status, 200);
  assert.equal((await fetch(`${BASE}/api/history/${id}`, { method: "DELETE" })).status, 404);
});

test("old history records still load, and comparing them with a new audit flags the score as not comparable", async () => {
  const list = await (await fetch(`${BASE}/api/history`)).json();
  assert.ok(list.some((a) => a.url === "https://legacy.test/" && a.score === 88), "legacy record must survive");

  pages.set("https://legacy.test/", { body: GOOD, url: "https://legacy.test/" });
  const fresh = await (await audit("https://legacy.test/")).json();
  const { comparison } = await (await fetch(`${BASE}/api/history/${fresh.auditId}/compare`)).json();
  assert.equal(comparison.previousScore, 88);
  assert.equal(comparison.scoreComparable, false);
  assert.ok(Array.isArray(comparison.resolved) && Array.isArray(comparison.added));
});

test("the rate limit still applies (10 audits per minute per client)", async () => {
  let limited = 0;
  for (let i = 0; i < 12; i++) {
    const res = await audit(`https://rl${i}.example.com/`, "10.8.8.8");
    if (res.status === 429) limited++;
  }
  assert.ok(limited >= 1, "expected at least one 429");
});

test("a deeply nested page gets a controlled error and /health keeps answering", async () => {
  pages.set("https://example.com/nested", { body: "<div>".repeat(60_000) });
  const pending = audit("https://example.com/nested");
  const start = Date.now();
  const health = await fetch(`${BASE}/health`);
  assert.equal(health.status, 200);
  assert.ok(Date.now() - start < 1000, "the server was blocked");
  const res = await pending;
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, "PARSE_TOO_COMPLEX");
});

test("an oversized page is refused with 413", async () => {
  pages.set("https://example.com/huge", { body: "a".repeat(3 * 1024 * 1024 + 1) });
  const res = await audit("https://example.com/huge");
  assert.equal(res.status, 413);
});
