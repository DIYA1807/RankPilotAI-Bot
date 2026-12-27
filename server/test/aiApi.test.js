// End-to-end test of the AI routes: the real Express app and the real provider layer talk to a fake
// OpenAI-compatible server on localhost. Only the outbound page fetch (node-fetch) is stubbed.
import test, { before, after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { signInForTests } from "./authHelper.js";

const APP_PORT = 5072;
const AI_PORT = 5081;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const SECRET = "sk-test-secret-key";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-ai-"));
const DB_PATH = path.join(tmp, "audits.db");

const PARA = "Sharp pruning shears make clean cuts on roses and small branches. Choose blades that stay sharp and handles that fit your hand. ";
const BODY = `<h1>Pruning Shears Guide</h1><h2>Choosing blades</h2>${Array.from({ length: 30 }, () => `<p>${PARA}</p>`).join("")}<a href="/care">Care guide</a>`;
const HEAD = `<title>Pruning Shears Guide</title><meta name="description" content="A short guide.">`;
const pageHtml = (body = BODY) => `<!doctype html><html lang="en"><head>${HEAD}</head><body>${body}</body></html>`;

// ---- stubbed internet (page fetches) ----
const pages = new Map();
const fakeFetch = async (target) => {
  const href = String(target);
  const page = pages.get(href);
  if (page instanceof Error) throw page;
  const p = page || { status: 404 };
  return { ok: (p.status || 200) < 300, status: p.status || 200, url: href, headers: new Map([["content-type", "text/html"]]), text: async () => p.body || "" };
};

// ---- fake AI provider ----
const aiRequests = [];
let aiMode = "ok";
const pageData = (req) => JSON.parse(req.body.messages[1].content.split("<page_data>\n")[1].split("\n</page_data>")[0]);
function aiReply(req) {
  const prompt = req.body.messages[1].content;
  if (prompt.includes("Explain each audit finding")) {
    const ids = pageData(req).issues.map((i) => i.id);
    return { items: [...ids.map((id) => ({ id, severity: "info", explanation: `Why ${id} matters.`, recommendation: `Do this for ${id}.` })), { id: "invented-id", explanation: "x", recommendation: "y" }] };
  }
  if (prompt.includes("meta title options")) return { suggestions: [{ text: "Pruning Shears Guide: How to Choose the Best Pair", reason: "Clear." }, { text: "Pruning Pruning Pruning shears pruning", reason: "stuffed" }, { text: "Pruning Shears Guide", reason: "same as the current title" }] };
  if (prompt.includes("meta description options")) return { suggestions: [{ text: "Learn how to choose pruning shears with sharp blades and comfortable handles, plus simple tips for clean cuts on roses.", reason: "Accurate." }] };
  if (prompt.includes("Review this page's content")) return { summary: "A useful guide.", readability: { assessment: "Easy.", suggestions: ["Keep sentences short"] }, keywordRelevance: { assessment: "Fine.", observations: ["shears is in the title"] }, headingStructure: { assessment: "Good.", suggestions: [] }, contentQuality: { strengths: ["Specific"], weaknesses: ["Repetitive"] }, missingOpportunities: [{ topic: "Blade care", why: "Readers ask" }], improvements: [{ priority: "high", action: "Add a comparison table", reason: "Helps buyers" }] };
  if (prompt.includes("prioritised SEO improvement plan")) return { summary: "Start with metadata.", steps: [{ title: "Rewrite the title", why: "w", how: "h", impact: "high", effort: "low", relatedIssueIds: [pageData(req).issues[0]?.id, "bogus"] }] };
  return {};
}
const aiServer = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    aiRequests.push({ headers: req.headers, body, url: req.url });
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (aiMode === "429") return send(429, { error: "rate limit" });
    if (aiMode === "401") return send(401, { error: "bad key" });
    if (aiMode === "500") return send(500, { error: "boom" });
    if (aiMode === "empty") return send(200, { choices: [] });
    if (aiMode === "garbage") return send(200, { choices: [{ message: { content: "I am sorry, I cannot do that." } }] });
    send(200, { choices: [{ message: { content: JSON.stringify(aiReply({ body })) } }] });
  });
});

let ip = 0;
const post = (route, payload, ipOverride) => fetch(`${BASE}/api/ai/${route}`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-forwarded-for": ipOverride || `10.2.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}` },
  body: JSON.stringify(payload),
});
const audit = (url) => fetch(`${BASE}/api/audit`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.3.0.${(ip++ % 250) + 1}` }, body: JSON.stringify({ url }) }).then((r) => r.json());

let auditId;
let privateAuditId;

before(async () => {
  const seed = new DatabaseSync(DB_PATH);
  seed.exec(`CREATE TABLE audits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL, result TEXT NOT NULL)`);
  // An audit record that points at an internal address (e.g. a tampered database): the AI routes must refuse to fetch it
  const priv = { url: "http://127.0.0.1/admin", score: 50, issues: [{ id: "x", severity: "info", category: "Meta", title: "t", description: "d", fix: "f", code: null }], extracted: { title: "t" } };
  seed.prepare("INSERT INTO audits (url, score, created_at, result) VALUES (?, ?, ?, ?)").run(priv.url, 50, "2026-01-01T00:00:00.000Z", JSON.stringify(priv));
  privateAuditId = 1;
  seed.close();

  await new Promise((r) => aiServer.listen(AI_PORT, "127.0.0.1", r));
  mock.module("node-fetch", { defaultExport: fakeFetch });
  Object.assign(process.env, {
    PORT: String(APP_PORT), HOST: "127.0.0.1", DB_PATH, TRUST_PROXY: "1",
    AI_PROVIDER: "openai-compatible", AI_BASE_URL: `http://127.0.0.1:${AI_PORT}/v1`, AI_API_KEY: SECRET, AI_MODEL: "fake-model",
  });
  process.env.GROQ_API_KEY = "";
  await import("../index.js");
  await new Promise((r) => setTimeout(r, 300));
  await signInForTests(BASE, { dbPath: DB_PATH });

  pages.set("https://blog.example.com/shears?ref=SECRETREF", { body: pageHtml() });
  const result = await audit("https://blog.example.com/shears?ref=SECRETREF");
  auditId = result.auditId;
});

after(() => {
  aiServer.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore on Windows */ }
  setTimeout(() => process.exit(0), 50).unref();
});

const calls = () => aiRequests.length;

test("setup: the audit worked and returned an id", () => {
  assert.ok(Number.isInteger(auditId) && auditId > 1);
});

test("status reports the provider, that it is local, and never the API key", async () => {
  const body = await (await fetch(`${BASE}/api/ai/status`)).json();
  assert.equal(body.configured, true);
  assert.equal(body.provider, "OpenAI-compatible");
  assert.equal(body.model, "fake-model");
  assert.equal(body.local, true);
  assert.match(body.privacy, /own network/);
  assert.deepEqual(body.features, ["fix-assistant", "titles", "descriptions", "content-analysis", "plan"]);
  assert.ok(!JSON.stringify(body).includes(SECRET));
});

test("fix assistant: grouped by the audit's severity, invented ids dropped, key sent only in the header", async () => {
  const res = await post("fix-assistant", { auditId });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.feature, "fix-assistant");
  assert.ok(body.items.length >= 3);
  assert.ok(!body.items.some((i) => i.id === "invented-id"));
  const order = { critical: 0, warning: 1, info: 2 };
  const ranks = body.items.map((i) => order[i.severity]);
  assert.deepEqual(ranks, [...ranks].sort());
  assert.ok(body.items.every((i) => i.explanation && i.recommendation));
  const sent = aiRequests.at(-1);
  assert.equal(sent.headers.authorization, `Bearer ${SECRET}`);
  assert.equal(sent.url, "/v1/chat/completions");
  assert.ok(!JSON.stringify(sent.body).includes(SECRET));
  assert.ok(!JSON.stringify(body).includes(SECRET));
});

test("results are cached for the same audit, and fresh:true asks the model again", async () => {
  const before = calls();
  const again = await (await post("fix-assistant", { auditId })).json();
  assert.equal(again.fromCache, true);
  assert.equal(calls(), before);
  const fresh = await (await post("fix-assistant", { auditId, fresh: true })).json();
  assert.equal(fresh.fromCache, undefined);
  assert.equal(calls(), before + 1);
});

test("titles: measured lengths, stuffed and unchanged options removed, privacy of the prompt", async () => {
  const res = await post("titles", { auditId, keyword: "pruning shears" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.keyword, "pruning shears");
  assert.deepEqual(body.suggestions.map((s) => s.text), ["Pruning Shears Guide: How to Choose the Best Pair"]);
  assert.equal(body.suggestions[0].length, 49);
  assert.equal(body.suggestions[0].status, "ok");
  assert.equal(body.current.text, "Pruning Shears Guide");

  const prompt = aiRequests.at(-1).body.messages[1].content;
  assert.ok(!prompt.includes("SECRETREF") && !prompt.includes("ref="), "query string must not reach the AI provider");
  const data = pageData(aiRequests.at(-1));
  assert.equal(data.page.url, "https://blog.example.com/shears");
  assert.ok(data.page.excerpt.length <= 2500 && data.page.excerpt.length > 1000);
  assert.equal(data.targetKeyword, "pruning shears");
});

test("descriptions: usable suggestion with a measured length", async () => {
  const body = await (await post("descriptions", { auditId })).json();
  assert.equal(body.suggestions.length, 1);
  assert.equal(body.suggestions[0].status, "ok");
  assert.equal(body.suggestions[0].length, [...body.suggestions[0].text].length);
});

test("content analysis: measured metrics are separate from AI comments, the raw excerpt is not returned", async () => {
  const res = await post("content-analysis", { auditId, keyword: "pruning shears" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.metrics.wordCount > 300);
  assert.equal(body.metrics.thinContent, false);
  assert.equal(body.metrics.readability.applicable, true);
  assert.ok(Number.isFinite(body.metrics.readability.fleschReadingEase));
  assert.equal(body.metrics.keywordUsage.keyword, "pruning shears");
  assert.equal(body.metrics.keywordUsage.inTitle, true);
  assert.equal(body.metrics.excerpt, undefined);
  assert.equal(body.analysis.improvements[0].priority, "high");
  assert.match(body.notMeasured, /search volume/);
});

test("plan: reuses a recent content analysis, so it costs one AI call; without one it costs two", async () => {
  const before = calls();
  const plan = await (await post("plan", { auditId, keyword: "pruning shears" })).json(); // analysis exists from the previous test
  assert.equal(calls(), before + 1);
  assert.equal(plan.steps[0].priority, 1);
  assert.ok(plan.steps[0].relatedIssueIds.every((id) => id !== "bogus"));
  assert.match(plan.basedOn, /content analysis/);

  const mid = calls();
  const other = await post("plan", { auditId, keyword: "garden tools" });
  assert.equal(other.status, 200);
  assert.equal(calls(), mid + 2);
});

test("input validation: bad auditId, bad keyword type, unknown audit, over-long keyword", async () => {
  const before = calls();
  assert.equal((await post("titles", {})).status, 400);
  assert.equal((await post("titles", { auditId: "abc" })).status, 400);
  assert.equal((await post("titles", { auditId: -3 })).status, 400);
  assert.equal((await post("titles", { auditId: 1.5 })).status, 400);
  assert.equal((await post("titles", { auditId, keyword: 42 })).status, 400);
  assert.equal((await post("titles", { auditId, keyword: { a: 1 } })).status, 400);
  const missing = await post("titles", { auditId: 99999 });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).code, "audit_not_found");
  const long = await (await post("titles", { auditId, keyword: "k".repeat(500) })).json();
  assert.equal(long.keyword.length, 80);
  assert.equal(calls(), before + 1, "only the valid request may reach the AI provider");
});

test("oversized request bodies are rejected", async () => {
  const res = await fetch(`${BASE}/api/ai/titles`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.7.7.7" }, body: JSON.stringify({ auditId, keyword: "x".repeat(20000) }) });
  assert.ok(res.status === 413 || res.status === 400);
});

test("a stored audit pointing at an internal address is refused before any AI call", async () => {
  const before = calls();
  const res = await post("titles", { auditId: privateAuditId });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "page_unavailable");
  assert.equal(calls(), before);
});

test("page no longer reachable: clear error, no AI call", async () => {
  pages.set("https://blog.example.com/shears?ref=SECRETREF", Object.assign(new Error("gone"), { name: "FetchError" }));
  const before = calls();
  const res = await post("descriptions", { auditId, keyword: "uncached keyword" });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "page_unavailable");
  assert.equal(calls(), before);
  pages.set("https://blog.example.com/shears?ref=SECRETREF", { body: pageHtml() });
});

test("provider failures become clear errors and never leak the key", async () => {
  const cases = [["429", 429, "ai_rate_limited"], ["401", 502, "ai_auth"], ["500", 502, "ai_unavailable"], ["empty", 502, "ai_bad_output"], ["garbage", 502, "ai_bad_output"]];
  const quiet = console.error;
  console.error = () => { };
  try {
    for (const [mode, status, code] of cases) {
      aiMode = mode;
      const res = await post("fix-assistant", { auditId, fresh: true });
      const text = await res.text();
      assert.equal(res.status, status, `${mode}: status`);
      assert.equal(JSON.parse(text).code, code, `${mode}: code`);
      assert.ok(!text.includes(SECRET), `${mode}: key leaked`);
    }
  } finally {
    aiMode = "ok";
    console.error = quiet;
  }
  assert.equal((await post("fix-assistant", { auditId, fresh: true })).status, 200, "recovers once the provider is back");
});

test("failed generations are not cached", async () => {
  aiMode = "garbage";
  const quiet = console.error;
  console.error = () => { };
  const failed = await post("descriptions", { auditId, keyword: "never cached" });
  console.error = quiet;
  aiMode = "ok";
  assert.equal(failed.status, 502);
  const retry = await post("descriptions", { auditId, keyword: "never cached" });
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).fromCache, undefined);
});

test("AI routes are rate limited per client (12 per minute)", async () => {
  let limited = 0;
  for (let i = 0; i < 15; i++) if ((await post("titles", {}, "10.9.9.9")).status === 429) limited++;
  assert.ok(limited >= 3, `expected at least 3 rejections, got ${limited}`);
});

test("the existing audit and history endpoints still work next to the AI routes", async () => {
  pages.set("https://still.example.com/", { body: pageHtml() });
  const a = await audit("https://still.example.com/");
  assert.equal(a.scoreMethod, "deterministic-v1");
  assert.ok(a.score >= 0 && a.score <= 100);
  const history = await (await fetch(`${BASE}/api/history`)).json();
  assert.ok(history.some((h) => h.id === a.auditId));
});
