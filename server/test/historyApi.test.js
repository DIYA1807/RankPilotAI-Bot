// The new read-only history routes (summary, stats, one audit) on the real Express app and a seeded database.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signInForTests } from "./authHelper.js";

const PORT = 5073;
const BASE = `http://127.0.0.1:${PORT}/api/history`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-hist-"));
const DB_PATH = path.join(tmp, "audits.db");

const issue = (id, severity, category) => ({ id, severity, category, title: id, description: "d", fix: "f" });
const record = (url, score, issues, scoreMethod = "deterministic-v1") => ({ url, score, issues, passed: ["ok"], stats: {}, scoreMethod, extracted: { title: "t" } });
const ROWS = [
  ["https://a.com/", 50, "2026-01-01T10:00:00.000Z", record("https://a.com/", 50, [issue("x1", "critical", "Meta"), issue("x2", "warning", "Content")])],
  ["https://a.com/", 80, "2026-01-02T10:00:00.000Z", record("https://a.com/", 80, [issue("x2", "warning", "Content")])],
  ["https://b.com/", 65, "2026-01-03T10:00:00.000Z", record("https://b.com/", 65, [issue("y1", "critical", "Technical"), issue("y2", "info", "Schema")])],
  ["https://old.com/", 12, "2026-01-04T10:00:00.000Z", { url: "https://old.com/", score: 12, issues: [issue("z1", "warning", "Performance")] }], // saved by the old AI-scored version
];

before(async () => {
  const seed = new DatabaseSync(DB_PATH);
  seed.exec(`CREATE TABLE audits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL, result TEXT NOT NULL)`);
  const ins = seed.prepare("INSERT INTO audits (url, score, created_at, result) VALUES (?, ?, ?, ?)");
  for (const [url, score, at, rec] of ROWS) ins.run(url, score, at, JSON.stringify(rec));
  seed.close();
  Object.assign(process.env, { PORT: String(PORT), HOST: "127.0.0.1", DB_PATH, TRUST_PROXY: "1" });
  process.env.GROQ_API_KEY = ""; // empty, not deleted: dotenv never overrides an existing variable
  delete process.env.AI_PROVIDER;
  await import("../index.js");
  await new Promise((r) => setTimeout(r, 300));
  await signInForTests(`http://127.0.0.1:${PORT}`, { dbPath: DB_PATH });
});

after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the SQLite file open */ }
  setTimeout(() => process.exit(0), 50).unref();
});

const get = (p) => fetch(`${BASE}${p}`);

test("summary: light rows, newest first, with counts and the comparable flag", async () => {
  const res = await get("/summary");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 4);
  assert.equal(body.truncated, false);
  assert.deepEqual(body.audits.map((a) => a.id), [4, 3, 2, 1]);
  const b = body.audits.find((a) => a.id === 3);
  assert.equal(b.hostname, "b.com");
  assert.deepEqual(b.stats, { critical: 1, warning: 0, info: 1 });
  assert.equal(b.issueCount, 2);
  assert.equal(b.comparable, true);
  assert.equal(body.audits.find((a) => a.id === 4).comparable, false);
  assert.ok(!("full" in b) && !("issues" in b), "the summary must not carry the full audit");
});

test("summary: limit is respected and truncation is reported; bad limits fall back safely", async () => {
  const body = await (await get("/summary?limit=2")).json();
  assert.equal(body.audits.length, 2);
  assert.equal(body.truncated, true);
  assert.equal((await (await get("/summary?limit=abc")).json()).audits.length, 4);
  assert.equal((await (await get("/summary?limit=-5")).json()).audits.length, 1);
});

test("stats: every number comes from the stored audits", async () => {
  const s = await (await get("/stats")).json();
  assert.deepEqual(s.totals, { audits: 4, websites: 3, scoredAudits: 3, legacyAudits: 1 });
  assert.equal(s.averageScore, 65); // (50 + 80 + 65) / 3
  // latest a.com (1 warning) + b.com (1 critical, 1 info) + old.com (1 warning); a.com's first audit is not counted again
  assert.deepEqual(s.latestIssues, { critical: 1, warning: 2, info: 1, total: 4 });
  assert.equal(s.recent.length, 4);
  assert.deepEqual(s.trend.map((t) => t.id), [1, 2, 3]);
  assert.deepEqual(s.improvement.sites.map((x) => [x.hostname, x.change]), [["a.com", 30]]);
  assert.equal(s.truncated, false);
  assert.equal(s.storedAudits, 4);
});

test("one audit by id returns the stored record, unknown and malformed ids are handled", async () => {
  const res = await get("/3");
  assert.equal(res.status, 200);
  const a = await res.json();
  assert.equal(a.id, 3);
  assert.equal(a.url, "https://b.com/");
  assert.equal(a.full.issues.length, 2);
  assert.equal((await get("/999")).status, 404);
  assert.equal((await get("/abc")).status, 404);
});

test("the existing history routes keep their contract", async () => {
  const list = await (await get("")).json();
  assert.equal(list.length, 4);
  assert.deepEqual(Object.keys(list[0]).sort(), ["createdAt", "full", "id", "score", "url"]);
  const cmp = await (await get("/2/compare")).json();
  assert.equal(cmp.comparison.previousScore, 50);
  assert.equal(cmp.comparison.scoreChange, 30);
  assert.equal((await get("/999/compare")).status, 404);
});

test("deleting an audit changes the stats; with nothing left they are all zero", async () => {
  assert.equal((await fetch(`${BASE}/4`, { method: "DELETE" })).status, 200);
  let s = await (await get("/stats")).json();
  assert.equal(s.totals.audits, 3);
  assert.equal(s.totals.legacyAudits, 0);
  for (const id of [1, 2, 3]) await fetch(`${BASE}/${id}`, { method: "DELETE" });
  s = await (await get("/stats")).json();
  assert.deepEqual(s.totals, { audits: 0, websites: 0, scoredAudits: 0, legacyAudits: 0 });
  assert.equal(s.averageScore, null);
  assert.deepEqual((await (await get("/summary")).json()).audits, []);
});
