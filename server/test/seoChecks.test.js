import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHtml, scoreIssues, SCORE_METHOD } from "../utils/seoChecks.js";

const SITE = "https://example.com/";

const GOOD_HEAD = `<title>Acme Widgets – Buy Quality Widgets Online Today</title>
<meta name="description" content="Acme sells durable widgets with free shipping and a 2-year warranty on every order we ship.">
<link rel="canonical" href="https://example.com/">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="Acme"><meta property="og:description" content="Widgets"><meta property="og:image" content="https://example.com/i.jpg">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>`;
const GOOD_BODY = '<h1>Widgets</h1><h2>Why us</h2><a href="/shop">Shop widgets</a>';

const page = ({ head = GOOD_HEAD, body = GOOD_BODY, lang = ' lang="en"' } = {}) =>
  `<!doctype html><html${lang}><head>${head}</head><body>${body}</body></html>`;
const run = (html, opts = {}) => analyzeHtml(html, { finalUrl: SITE, ...opts });
const ids = (r) => r.issues.map((i) => i.id);
const find = (r, id) => r.issues.find((i) => i.id === id);
const headWithout = (re) => GOOD_HEAD.replace(re, "");

// ---------- Baseline ----------

test("a well-formed page has no findings and scores 100", () => {
  const r = run(page());
  assert.deepEqual(ids(r), []);
  assert.equal(r.score, 100);
  assert.deepEqual(r.stats, { critical: 0, warning: 0, info: 0 });
  assert.ok(r.passed.length >= 8);
});

test("the same HTML always gives the same result", () => {
  const html = page({ head: headWithout(/<title>.*<\/title>/), body: '<h1></h1><img src="a.jpg">' });
  assert.deepEqual(run(html), run(html));
});

test("empty or head-less HTML does not throw", () => {
  const r = run("");
  assert.ok(ids(r).includes("title-missing"));
  assert.ok(ids(r).includes("h1-missing"));
  assert.doesNotThrow(() => run("<p>just text"));
});

test("result keeps every field the first audit version stored (history compatibility)", () => {
  const e = run(page()).extracted;
  for (const key of ["title", "metaDescription", "canonical", "ogTitle", "ogDescription", "ogImage", "twitterCard",
    "viewport", "robotsMeta", "h1Count", "h1Text", "h2Count", "totalImages", "imagesWithoutAlt", "hasSchema",
    "internalLinks", "isHttps"]) {
    assert.ok(key in e, `missing extracted.${key}`);
  }
});

// ---------- Title ----------

test("missing title is critical and costs 15 points", () => {
  const r = run(page({ head: headWithout(/<title>.*<\/title>/) }));
  assert.equal(find(r, "title-missing").severity, "critical");
  assert.equal(r.score, 85);
});

test("an inline SVG <title> is not mistaken for the page title", () => {
  const withBoth = run(page({ body: `${GOOD_BODY}<svg><title>menu icon</title></svg>` }));
  assert.equal(withBoth.extracted.title, "Acme Widgets – Buy Quality Widgets Online Today");
  const svgOnly = run(page({ head: headWithout(/<title>.*<\/title>/), body: `${GOOD_BODY}<svg><title>menu icon</title></svg>` }));
  assert.ok(ids(svgOnly).includes("title-missing"));
});

test("title length thresholds", () => {
  const withTitle = (t) => run(page({ head: GOOD_HEAD.replace(/<title>.*<\/title>/, `<title>${t}</title>`) }));
  assert.equal(find(withTitle("Short"), "title-short").severity, "info");
  assert.equal(find(withTitle("x".repeat(65)), "title-long").severity, "info");
  assert.equal(find(withTitle("x".repeat(80)), "title-long").severity, "warning");
  const ok = withTitle("x".repeat(45));
  assert.ok(!ids(ok).includes("title-long") && !ids(ok).includes("title-short"));
  assert.equal(ok.extracted.titleLength, 45);
});

test("multiple title tags are flagged", () => {
  const r = run(page({ head: `${GOOD_HEAD}<title>Another title that is long enough here</title>` }));
  assert.equal(find(r, "title-multiple").severity, "warning");
});

// ---------- Meta description ----------

test("missing, short, long and conflicting meta descriptions", () => {
  const desc = (c) => GOOD_HEAD.replace(/<meta name="description"[^>]*>/, c);
  assert.equal(find(run(page({ head: headWithout(/<meta name="description"[^>]*>/) })), "description-missing").severity, "warning");
  assert.ok(ids(run(page({ head: desc('<meta name="description" content="Too short.">') }))).includes("description-short"));
  assert.ok(ids(run(page({ head: desc(`<meta name="description" content="${"y".repeat(200)}">`) }))).includes("description-long"));
  const conflicting = run(page({ head: `${GOOD_HEAD}<meta name="description" content="A completely different description of the page.">` }));
  assert.equal(find(conflicting, "description-multiple").title, "Conflicting meta descriptions");
});

test("identical title and description are reported", () => {
  const same = "Acme widgets with free shipping, built to last for years and years";
  const head = GOOD_HEAD
    .replace(/<title>.*<\/title>/, `<title>${same}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${same}">`);
  assert.ok(ids(run(page({ head }))).includes("title-description-identical"));
});

// ---------- Canonical ----------

test("canonical: missing, other page, http on https, relative, multiple", () => {
  const canon = (tag) => GOOD_HEAD.replace(/<link rel="canonical"[^>]*>/, tag);
  assert.equal(find(run(page({ head: canon("") })), "canonical-missing").severity, "warning");
  assert.ok(ids(run(page({ head: canon('<link rel="canonical" href="https://example.com/other">') }))).includes("canonical-other"));
  assert.equal(find(run(page({ head: canon('<link rel="canonical" href="http://example.com/">') })), "canonical-http").severity, "warning");
  assert.ok(ids(run(page({ head: canon('<link rel="canonical" href="/">') }))).includes("canonical-relative"));
  const multi = run(page({ head: canon('<link rel="canonical" href="https://example.com/a"><link rel="canonical" href="https://example.com/b">') }));
  assert.ok(ids(multi).includes("canonical-multiple"));
});

test("canonical that only differs by trailing slash, fragment or host case is treated as the same page", () => {
  const canon = (href) => GOOD_HEAD.replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${href}">`);
  const r = analyzeHtml(page({ head: canon("https://EXAMPLE.com/blog/post/#top") }), { finalUrl: "https://example.com/blog/post" });
  assert.ok(!ids(r).includes("canonical-other"));
  assert.ok(r.passed.includes("Canonical URL points to this page"));
});

// ---------- Robots / indexing ----------

test("noindex in meta robots is critical", () => {
  const r = run(page({ head: `${GOOD_HEAD}<meta name="robots" content="noindex, follow">` }));
  assert.equal(find(r, "robots-noindex").severity, "critical");
  assert.ok(!r.passed.some((p) => p.startsWith("No noindex")));
  assert.equal(r.extracted.robotsMeta, "noindex, follow");
});

test("noindex in the X-Robots-Tag header is detected (plain object and Headers-like)", () => {
  assert.ok(ids(run(page(), { headers: { "X-Robots-Tag": "noindex" } })).includes("robots-noindex"));
  const headers = new Map([["x-robots-tag", "noindex, nofollow"]]);
  const r = run(page(), { headers });
  assert.ok(ids(r).includes("robots-noindex") && ids(r).includes("robots-nofollow"));
});

test("X-Robots-Tag directives for other bots are ignored, googlebot ones are not", () => {
  assert.ok(!ids(run(page(), { headers: { "x-robots-tag": "otherbot: noindex" } })).includes("robots-noindex"));
  assert.ok(ids(run(page(), { headers: { "x-robots-tag": "googlebot: noindex" } })).includes("robots-noindex"));
});

test("'none' counts as noindex and nofollow; harmless directives do not", () => {
  const none = run(page({ head: `${GOOD_HEAD}<meta name="robots" content="none">` }));
  assert.ok(ids(none).includes("robots-noindex") && ids(none).includes("robots-nofollow"));
  const fine = run(page({ head: `${GOOD_HEAD}<meta name="robots" content="index, follow, max-snippet:-1">` }));
  assert.deepEqual(ids(fine), []);
});

// ---------- HTTPS, viewport, lang ----------

test("HTTPS is judged on the final URL, not the URL that was typed", () => {
  const http = analyzeHtml(page(), { finalUrl: "http://example.com/" });
  assert.equal(find(http, "https-missing").severity, "critical");
  const redirected = analyzeHtml(page(), { finalUrl: "https://example.com/" });
  assert.ok(!ids(redirected).includes("https-missing"));
  assert.equal(redirected.extracted.isHttps, true);
});

test("viewport: missing and without device-width", () => {
  assert.equal(find(run(page({ head: headWithout(/<meta name="viewport"[^>]*>/) })), "viewport-missing").severity, "warning");
  const fixed = run(page({ head: GOOD_HEAD.replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=1024">') }));
  assert.ok(ids(fixed).includes("viewport-fixed-width"));
});

test("html lang: missing and invalid", () => {
  assert.equal(find(run(page({ lang: "" })), "lang-missing").severity, "warning");
  assert.ok(ids(run(page({ lang: ' lang="en_US"' }))).includes("lang-invalid"));
  assert.ok(!ids(run(page({ lang: ' lang="en-US"' }))).some((i) => i.startsWith("lang-")));
});

// ---------- Headings ----------

test("missing H1", () => {
  const r = run(page({ body: "<h2>Only a subheading</h2><a href='/a'>Alpha page</a>" }));
  assert.equal(find(r, "h1-missing").title, "Missing H1 heading");
  assert.equal(find(r, "h1-missing").severity, "warning");
});

test("multiple H1 headings are reported as info, not an error", () => {
  const r = run(page({ body: "<h1>One</h1><h1>Two</h1><h2>Sub</h2><a href='/a'>Alpha page</a>" }));
  assert.equal(find(r, "h1-multiple").severity, "info");
  assert.equal(r.extracted.h1Count, 2);
});

test("an empty H1 counts as a missing H1 and as an empty heading", () => {
  const r = run(page({ body: "<h1>  </h1><h2>Sub</h2><a href='/a'>Alpha page</a>" }));
  assert.equal(find(r, "h1-missing").title, "H1 heading is empty");
  assert.equal(find(r, "headings-empty").severity, "warning");
  assert.equal(r.extracted.h1Count, 1);
});

test("a heading that only contains an image with alt text is not empty", () => {
  const r = run(page({ body: '<h1><img src="logo.png" alt="Acme"></h1><h2>Sub</h2><a href="/a">Alpha page</a>' }));
  assert.ok(!ids(r).includes("headings-empty"));
});

test("skipped heading levels and missing H2s", () => {
  const skipped = run(page({ body: "<h1>Top</h1><h3>Deep</h3><a href='/a'>Alpha page</a>" }));
  assert.equal(skipped.extracted.headingSkipCount, 1);
  assert.deepEqual(skipped.extracted.headingSkips[0].from, "H1");
  assert.ok(ids(skipped).includes("headings-skipped") && ids(skipped).includes("h2-none"));
  assert.ok(!ids(run(page({ body: "<h1>Top</h1><h2>A</h2><h3>B</h3><h2>C</h2><a href='/a'>Alpha page</a>" }))).includes("headings-skipped"));
});

// ---------- Images ----------

test("images: missing alt is a warning, empty alt is only info", () => {
  const r = run(page({ body: `${GOOD_BODY}<img src="a.jpg"><img src="b.jpg" alt=""><img src="c.jpg" alt="A red widget on a desk">` }));
  assert.equal(find(r, "images-alt-missing").severity, "warning");
  assert.match(find(r, "images-alt-missing").title, /1 of 3/);
  assert.equal(find(r, "images-alt-empty").severity, "info");
  assert.equal(r.extracted.totalImages, 3);
  assert.equal(r.extracted.imagesWithoutAlt, 1);
  assert.equal(r.extracted.emptyAltImages, 1);
  assert.deepEqual(r.extracted.missingAltExamples, ["a.jpg"]);
});

test("filename-style and generic alt text is flagged as not descriptive", () => {
  const r = run(page({ body: `${GOOD_BODY}<img src="x.jpg" alt="IMG_2041.jpg"><img src="y.jpg" alt="image"><img src="z.jpg" alt="Team at the 2026 summit">` }));
  assert.equal(r.extracted.weakAltImages, 2);
  assert.ok(ids(r).includes("images-alt-weak"));
});

test("all images with alt gives a passed check; inline images are labelled, not dumped", () => {
  assert.ok(run(page({ body: `${GOOD_BODY}<img src="a.jpg" alt="A widget">` })).passed.includes("All 1 images have an alt attribute"));
  const r = run(page({ body: `${GOOD_BODY}<img src="data:image/png;base64,${"A".repeat(5000)}">` }));
  assert.deepEqual(r.extracted.missingAltExamples, ["(inline data image)"]);
});

// ---------- Links ----------

test("internal vs external links are resolved against the final URL", () => {
  const body = `${GOOD_BODY.replace('<a href="/shop">Shop widgets</a>', "")}
    <a href="/a">Alpha</a><a href="https://www.example.com/b">Beta</a><a href="c">Gamma</a><a href="#top">Top</a>
    <a href="https://blog.example.com/">Blog</a><a href="//other.test/x">Other</a><a href="https://news.test/">News</a>
    <a href="mailto:hi@example.com">Mail</a><a href="tel:+100">Call</a><a href="javascript:void(0)">JS</a>`;
  const e = run(page({ body })).extracted;
  assert.equal(e.internalLinks, 4); // /a, www host, relative c, #top
  assert.equal(e.externalLinks, 3); // subdomain, protocol-relative other host, news.test
  assert.equal(e.uniqueInternalLinks, 3); // #top is the page itself
});

test("links without accessible text are warned about; aria-label, title and image alt count as text", () => {
  const body = `${GOOD_BODY}<a href="/icon"><svg></svg></a><a href="/b" aria-label="Pricing"><svg></svg></a>
    <a href="/c" title="Contact us"></a><a href="/d"><img src="d.png" alt="Docs"></a><a href="/e">  </a>`;
  const r = run(page({ body }));
  assert.equal(r.extracted.emptyAnchorLinks, 2);
  assert.equal(find(r, "links-empty-text").severity, "warning");
});

test("generic anchor text and nofollow links", () => {
  const r = run(page({ body: `${GOOD_BODY}<a href="/x">Click here</a><a href="/y">read more</a><a href="https://o.test/" rel="nofollow ugc">Partner site</a>` }));
  assert.equal(r.extracted.genericAnchorLinks, 2);
  assert.equal(r.extracted.nofollowLinks, 1);
});

test("a page with no links gets an info finding that mentions JavaScript", () => {
  const r = run(page({ body: "<h1>Hi</h1><h2>There</h2>" }));
  assert.equal(find(r, "links-internal-none").severity, "info");
  assert.match(find(r, "links-internal-none").description, /JavaScript/);
});

// ---------- Structured data ----------

test("JSON-LD types are found in arrays and @graph", () => {
  const head = `${GOOD_HEAD}<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":["Article","BlogPosting"]}]}</script>`;
  const e = run(page({ head })).extracted;
  assert.equal(e.schemaBlocks, 2);
  assert.deepEqual(e.schemaTypes.sort(), ["Article", "BlogPosting", "Organization", "WebSite"]);
});

test("invalid JSON-LD is a warning; missing JSON-LD is info", () => {
  const broken = run(page({ head: `${headWithout(/<script type="application\/ld\+json">.*<\/script>/s)}<script type="application/ld+json">{ "@type": "Organization", }</script>` }));
  assert.equal(find(broken, "schema-invalid").severity, "warning");
  assert.equal(broken.extracted.hasSchema, true);
  const none = run(page({ head: headWithout(/<script type="application\/ld\+json">.*<\/script>/s) }));
  assert.equal(find(none, "schema-missing").severity, "info");
  assert.equal(none.extracted.hasSchema, false);
  assert.match(find(none, "schema-missing").description, /Microdata/);
});

// ---------- Open Graph / Twitter ----------

test("Open Graph and Twitter Card findings list exactly what is missing", () => {
  const head = headWithout(/<meta property="og:image"[^>]*>/).replace(/<meta name="twitter:card"[^>]*>/, "");
  const r = run(page({ head }));
  assert.match(find(r, "opengraph-missing").title, /og:image\)$/);
  assert.ok(!find(r, "opengraph-missing").title.includes("og:title"));
  assert.ok(ids(r).includes("twitter-card-missing"));
});

// ---------- Scoring and honesty ----------

test("score = 100 minus 15 per critical, 7 per warning, 2 per info, never below 0", () => {
  const mk = (severity, n) => Array.from({ length: n }, () => ({ severity }));
  const s = scoreIssues([...mk("critical", 1), ...mk("warning", 2), ...mk("info", 3)]);
  assert.equal(s.score, 100 - 15 - 14 - 6);
  assert.deepEqual(s.stats, { critical: 1, warning: 2, info: 3 });
  assert.equal(scoreIssues(mk("critical", 10)).score, 0);
});

test("every issue is complete and uses a real category; performance is never reported", () => {
  const worst = run("<html><body><h1></h1><img src=a><a href='/x'></a></body></html>", { finalUrl: "http://example.com/" });
  const categories = new Set(["Meta", "Content", "OpenGraph", "Schema", "Technical", "Accessibility"]);
  const seen = new Set();
  for (const i of worst.issues) {
    assert.ok(!seen.has(i.id), `duplicate id ${i.id}`);
    seen.add(i.id);
    assert.ok(categories.has(i.category), `unexpected category ${i.category}`);
    assert.ok(["critical", "warning", "info"].includes(i.severity));
    assert.ok(i.title && i.description && i.fix);
    assert.ok(i.code === null || typeof i.code === "string");
  }
  assert.ok(worst.issues.length >= 8);
});

test("the result says what was not measured and how it was scored", () => {
  const r = run(page());
  assert.equal(r.scoreMethod, SCORE_METHOD);
  assert.ok(r.notMeasured.some((n) => /Core Web Vitals/.test(n)));
  assert.ok(r.notMeasured.some((n) => /Broken links/.test(n)));
  assert.ok(r.notMeasured.some((n) => /JavaScript/.test(n)));
  assert.equal(r.scoreBreakdown.start, 100);
});

// ---------- Large pages ----------

test("a very large page is processed quickly and stored data stays bounded", () => {
  const links = Array.from({ length: 4000 }, (_, i) => `<a href="/p/${i}"></a>`).join("");
  const imgs = Array.from({ length: 3000 }, (_, i) => `<img src="/i/${i}.jpg">`).join("");
  const heads = Array.from({ length: 300 }, (_, i) => `<h2>Section ${i}</h2>`).join("");
  const started = Date.now();
  const r = run(page({ body: `<h1>Big</h1>${heads}${links}${imgs}` }));
  assert.ok(Date.now() - started < 3000, "took too long");
  assert.equal(r.extracted.emptyAnchorLinks, 4000);
  assert.equal(r.extracted.headingOutline.length, 50);
  assert.equal(r.extracted.emptyAnchorExamples.length, 5);
  assert.equal(r.extracted.missingAltExamples.length, 5);
  assert.ok(JSON.stringify(r).length < 60_000, "result is too large to store comfortably");
});
