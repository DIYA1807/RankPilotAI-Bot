// Parsing limits: deeply nested, oversized, slow and malformed HTML must end in a controlled error,
// and the main thread must stay free while a page is being parsed.
import test from "node:test";
import assert from "node:assert/strict";
import { parseHtml, workersStarted, PARSE_LIMITS } from "../utils/parsePool.js";
import { analyzeHtml } from "../utils/seoChecks.js";
import { extractContent } from "../utils/pageContent.js";

const URL_ = "https://example.com/";
const PAGE = `<!doctype html><html lang="en"><head><title>A normal page title for testing</title></head>
<body><h1>Hello</h1><p>Some text. <a href="/a">A link</a></p><img src="x.png"></body></html>`;
const nested = (n) => "<div>".repeat(n) + "x";
const rejectsWith = (promise, code, status) => assert.rejects(promise, (e) => e.code === code && e.status === status);
// Lifts the complexity limits so that only the time limit can stop the page
const NO_COMPLEXITY_LIMIT = { maxDepth: 1e9, maxElements: 1e9 };

test("the worker returns exactly what the direct functions return", async () => {
  const headers = { "x-robots-tag": "noindex" };
  assert.deepEqual(await parseHtml("audit", PAGE, { finalUrl: URL_, headers }), analyzeHtml(PAGE, { finalUrl: URL_, headers }));
  const opts = { url: URL_, keyword: "text", title: "A normal page title for testing" };
  assert.deepEqual(await parseHtml("content", PAGE, opts), extractContent(PAGE, opts));
});

test("a worker is reused between pages, including after a refused page", async () => {
  await parseHtml("audit", PAGE, { finalUrl: URL_ });
  const before = workersStarted();
  await parseHtml("audit", PAGE, { finalUrl: URL_ });
  await assert.rejects(parseHtml("audit", nested(1000), { finalUrl: URL_ }));
  await parseHtml("content", PAGE);
  assert.equal(workersStarted(), before);
});

test("deeply nested HTML is refused quickly", async () => {
  const start = Date.now();
  await rejectsWith(parseHtml("audit", nested(60_000), { finalUrl: URL_ }), "PARSE_TOO_COMPLEX", 422);
  await rejectsWith(parseHtml("content", nested(60_000)), "PARSE_TOO_COMPLEX", 422);
  assert.ok(Date.now() - start < 4000);
});

test("the depth limit sits above real pages and counts depth, not repetition", async () => {
  await parseHtml("audit", nested(PARSE_LIMITS.maxDepth), { finalUrl: URL_ });
  await rejectsWith(parseHtml("audit", nested(PARSE_LIMITS.maxDepth + 1), { finalUrl: URL_ }), "PARSE_TOO_COMPLEX", 422);
  // Many siblings, void elements and unclosed <p>/<li> are ordinary HTML and do not add depth
  await parseHtml("audit", "<ul>" + "<li>a<br><img src=a>".repeat(3000) + "</ul>" + "<p>b".repeat(3000), { finalUrl: URL_ });
});

test("too many elements are refused", async () => {
  await rejectsWith(parseHtml("audit", "<br>".repeat(PARSE_LIMITS.maxElements + 1), { finalUrl: URL_ }), "PARSE_TOO_COMPLEX", 422);
});

test("oversized HTML is refused before any parsing", async () => {
  await rejectsWith(parseHtml("audit", "a".repeat(PARSE_LIMITS.maxHtmlChars + 1)), "PARSE_TOO_LARGE", 413);
});

test("a slow parse is really stopped at the time limit and the main thread keeps running", async () => {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 50);
  const start = Date.now();
  try {
    await rejectsWith(parseHtml("audit", nested(60_000), { finalUrl: URL_ }, { ...NO_COMPLEXITY_LIMIT, timeoutMs: 1500 }), "PARSE_TIMEOUT", 422);
  } finally {
    clearInterval(timer);
  }
  assert.ok(Date.now() - start < 4000, "stopped near the limit, not after the full parse");
  assert.ok(ticks >= 15, `main thread was blocked (only ${ticks} ticks)`);
  await parseHtml("audit", PAGE, { finalUrl: URL_ }); // and the next job works
});

test("a full queue answers busy, and every slot is given back afterwards", async () => {
  const slow = () => parseHtml("audit", nested(60_000), { finalUrl: URL_ }, { ...NO_COMPLEXITY_LIMIT, timeoutMs: 500, concurrency: 1, maxQueue: 1 });
  const results = await Promise.allSettled([slow(), slow(), slow()]);
  assert.deepEqual(results.map((r) => r.reason.code), ["PARSE_TIMEOUT", "PARSE_TIMEOUT", "PARSE_BUSY"]);
  assert.equal(results[2].reason.status, 503);
  await parseHtml("audit", PAGE, { finalUrl: URL_ }, { concurrency: 1, maxQueue: 0 });
});

test("malformed HTML is handled, not crashed on", async () => {
  for (const html of ["", "<", "<div <p>></span></div></div><!--", "\u0000\ufffd<a href='>x", "<svg><p></svg></p><table></div>"]) {
    const r = await parseHtml("audit", html, { finalUrl: URL_ });
    assert.equal(typeof r.score, "number");
  }
  await rejectsWith(parseHtml("audit", undefined), "PARSE_FAILED", 422);
});
