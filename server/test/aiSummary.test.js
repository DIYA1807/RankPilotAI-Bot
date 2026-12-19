import test from "node:test";
import assert from "node:assert/strict";
import { generateSummary, fallbackSummary } from "../utils/aiSummary.js";

const base = {
  model: "test-model",
  url: "https://example.com/page",
  score: 72,
  stats: { critical: 1, warning: 1, info: 2 },
  issues: [
    { severity: "critical", title: "Missing title tag" },
    { severity: "warning", title: "Missing meta description" },
    { severity: "info", title: "Missing Twitter Card tag" },
  ],
};
const VALID = "A valid summary of at least twenty characters.";
const clientReturning = (content) => ({ chat: { completions: { create: async () => ({ choices: [{ message: { content } }] }) } } });
const clientThrowing = (err) => ({ chat: { completions: { create: async () => { throw err; } } } });
const quiet = async (fn) => {
  const orig = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = orig; }
};

test("uses the AI summary when it is valid", async () => {
  const text = "The page is missing a title and a meta description, which weakens how it appears in search results.";
  const r = await generateSummary({ ...base, client: clientReturning(text) });
  assert.equal(r.source, "ai");
  assert.equal(r.summary, text);
});

test("strips code fences and collapses whitespace in the AI reply", async () => {
  const r = await generateSummary({ ...base, client: clientReturning("```\nThe page   needs a title\nand a description to rank well.\n```") });
  assert.equal(r.source, "ai");
  assert.equal(r.summary, "The page needs a title and a description to rank well.");
});

test("falls back when no client is configured (no API key)", async () => {
  const r = await generateSummary({ ...base, client: null });
  assert.equal(r.source, "fallback");
  assert.match(r.summary, /example\.com scored 72\/100/);
});

test("falls back when the provider throws (rate limit, outage, timeout)", async () => {
  for (const err of [Object.assign(new Error("rate"), { status: 429 }), new Error("socket hang up"), Object.assign(new Error("t"), { name: "APIConnectionTimeoutError" })]) {
    const r = await quiet(() => generateSummary({ ...base, client: clientThrowing(err) }));
    assert.equal(r.source, "fallback");
  }
});

test("falls back on empty, too short, too long or missing replies", async () => {
  for (const content of ["", "ok", "x".repeat(700), null, undefined]) {
    assert.equal((await generateSummary({ ...base, client: clientReturning(content) })).source, "fallback");
  }
  const noChoices = { chat: { completions: { create: async () => ({}) } } };
  assert.equal((await generateSummary({ ...base, client: noChoices })).source, "fallback");
});

test("the prompt only contains the host, score and issue titles, not the full URL or page content", async () => {
  let sent;
  const client = { chat: { completions: { create: async (body) => { sent = JSON.stringify(body); return { choices: [{ message: { content: VALID } }] }; } } } };
  await generateSummary({ ...base, url: "https://example.com/private/path?token=SECRET123", client });
  assert.ok(sent.includes("example.com"));
  assert.ok(!sent.includes("SECRET123"));
  assert.ok(!sent.includes("/private/path"));
});

test("the request has a timeout and no retries", async () => {
  let opts;
  const client = { chat: { completions: { create: async (_body, o) => { opts = o; return { choices: [{ message: { content: VALID } }] }; } } } };
  await generateSummary({ ...base, client });
  assert.equal(opts.timeout, 15000);
  assert.equal(opts.maxRetries, 0);
});

test("fallback summary reflects the real counts and top issues", () => {
  const s = fallbackSummary(base);
  assert.match(s, /1 critical, 1 warning and 2 info/);
  assert.match(s, /missing title tag; missing meta description/);
  assert.match(fallbackSummary({ ...base, score: 100, stats: { critical: 0, warning: 0, info: 0 }, issues: [] }), /No on-page SEO issues/);
});
