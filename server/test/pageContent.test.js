import test from "node:test";
import assert from "node:assert/strict";
import { extractContent, cleanKeyword, EXCERPT_CHARS } from "../utils/pageContent.js";

const SIMPLE = "The cat sat on the mat. The dog ran to the park. We like to play and eat. It is fun to run and jump. The sun is hot and the sky is blue. ";
const HARD = "Notwithstanding the aforementioned considerations, organizational responsibilities necessitate comprehensive interdepartmental evaluation procedures. Consequently, administrative stakeholders systematically operationalize multidimensional implementation methodologies. ";
const page = (body, head = "<title>T</title>") => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
const paragraphs = (text, n) => Array.from({ length: n }, () => `<p>${text}</p>`).join("");

test("word count ignores scripts, styles, nav, footer and hidden content", () => {
  const html = page(`<nav>Home About Contact</nav><script>var x = "ignore me";</script><style>.a{color:red}</style>
    <main><h1>Garden tools</h1><p>Sharp pruning shears make clean cuts.</p></main><footer>Copyright notice here</footer><div hidden>secret hidden words</div>`);
  const c = extractContent(html);
  assert.equal(c.wordCount, 8); // Garden tools + Sharp pruning shears make clean cuts
  assert.ok(!c.excerpt.includes("ignore me") && !c.excerpt.includes("Copyright") && !c.excerpt.includes("Home About") && !c.excerpt.includes("secret"));
});

test("block elements are separated, so words do not run together", () => {
  const c = extractContent(page("<div>alpha</div><div>beta</div><li>gamma</li><li>delta</li>"));
  assert.equal(c.excerpt, "alpha beta gamma delta");
});

test("easy text scores higher than hard text, both inside 0-100, English only", () => {
  const easy = extractContent(page(paragraphs(SIMPLE, 4))).readability;
  const hard = extractContent(page(paragraphs(HARD, 4))).readability;
  assert.equal(easy.applicable, true);
  assert.ok(easy.fleschReadingEase > hard.fleschReadingEase + 30, `${easy.fleschReadingEase} vs ${hard.fleschReadingEase}`);
  assert.ok(easy.fleschReadingEase <= 100 && hard.fleschReadingEase >= 0);
  assert.equal(easy.label, easy.fleschReadingEase >= 80 ? easy.label : "easy"); // label exists
  assert.ok(easy.label && hard.label);
  assert.match(easy.note, /English only/);
});

test("non-English pages and very short pages get no readability score, with a reason", () => {
  const fr = extractContent(page(paragraphs(SIMPLE, 4)), { lang: "fr" }).readability;
  assert.equal(fr.applicable, false);
  assert.equal(fr.fleschReadingEase, null);
  assert.match(fr.note, /English/);
  const short = extractContent(page("<p>Just a few words.</p>")).readability;
  assert.equal(short.fleschReadingEase, null);
  assert.match(short.note, /Too little/);
});

test("top terms drop stop words and short words, and are sorted by count", () => {
  const c = extractContent(page(paragraphs("Pruning shears and pruning saws help pruning trees with shears.", 3)));
  assert.deepEqual(c.topTerms.slice(0, 2), [{ term: "pruning", count: 9 }, { term: "shears", count: 6 }]);
  assert.ok(!c.topTerms.some((t) => ["and", "with", "help"].includes(t.term) && t.term !== "help"));
  assert.ok(!c.topTerms.some((t) => ["and", "with"].includes(t.term)));
  assert.ok(c.topPhrases.some((p) => p.term === "pruning shears"));
});

test("keyword usage reports where the keyword appears and how often", () => {
  const html = page("<h1>Pruning Shears Guide</h1><p>Pruning shears are the best tool for clean cuts. Choose pruning shears by blade type.</p>",
    '<title>Best Pruning Shears 2026</title><meta name="description" content="How to pick pruning shears.">');
  const c = extractContent(html, { title: "Best Pruning Shears 2026", metaDescription: "How to pick pruning shears.", h1: "Pruning Shears Guide", url: "https://x.test/pruning-shears/", keyword: "pruning shears" });
  const k = c.keywordUsage;
  assert.deepEqual([k.inTitle, k.inMetaDescription, k.inH1, k.inUrl, k.inFirst100Words], [true, true, true, true, true]);
  assert.equal(k.occurrences, 3); // the H1 plus two in the paragraph
  assert.ok(k.densityPercent > 0);
  const missing = extractContent(html, { title: "Best Tools", metaDescription: "", h1: "Guide", url: "https://x.test/a", keyword: "lawn mower" }).keywordUsage;
  assert.deepEqual([missing.inTitle, missing.inH1, missing.inUrl, missing.occurrences], [false, false, false, 0]);
});

test("without a keyword the three top terms are checked against title, H1 and description", () => {
  const c = extractContent(page(paragraphs("Pruning shears for roses.", 3)), { title: "Pruning guide", h1: "Roses", metaDescription: "" });
  assert.equal(c.keywordUsage, null);
  const pruning = c.topTermPlacement.find((t) => t.term === "pruning");
  assert.deepEqual([pruning.inTitle, pruning.inH1, pruning.inMetaDescription], [true, false, false]);
});

test("the excerpt is capped at the amount that may be sent to an AI provider", () => {
  const long = extractContent(page(paragraphs("word ".repeat(200), 20)));
  assert.equal(long.excerpt.length, EXCERPT_CHARS);
  assert.equal(long.excerptTruncated, true);
  assert.equal(EXCERPT_CHARS, 2500);
  const small = extractContent(page("<p>tiny page</p>"));
  assert.equal(small.excerptTruncated, false);
});

test("thin content is flagged below 300 words", () => {
  assert.equal(extractContent(page("<p>Short.</p>")).thinContent, true);
  assert.equal(extractContent(page(paragraphs("word ".repeat(100), 4))).thinContent, false);
});

test("headings are collected in order, empty ones skipped", () => {
  const c = extractContent(page("<h1>One</h1><h2></h2><h2>Two</h2><h3>Three</h3>"));
  assert.deepEqual(c.headings, [{ level: 1, text: "One" }, { level: 2, text: "Two" }, { level: 3, text: "Three" }]);
});

test("same input, same output; empty and broken HTML do not throw", () => {
  const html = page(paragraphs(SIMPLE, 3));
  assert.deepEqual(extractContent(html), extractContent(html));
  assert.doesNotThrow(() => extractContent(""));
  assert.doesNotThrow(() => extractContent("<p>unclosed <b>tags"));
  assert.equal(extractContent("").wordCount, 0);
});

test("cleanKeyword trims, strips control characters and angle brackets, and caps length", () => {
  assert.equal(cleanKeyword("  pruning   shears \n"), "pruning shears");
  assert.equal(cleanKeyword("<script>alert(1)</script>"), "scriptalert(1)/script");
  assert.equal(cleanKeyword("a".repeat(300)).length, 80);
  for (const empty of ["", "   ", null, undefined, 42]) assert.ok(cleanKeyword(empty) === null || typeof cleanKeyword(empty) === "string");
  assert.equal(cleanKeyword(""), null);
  assert.equal(cleanKeyword(null), null);
});

test("a very large page is processed quickly", () => {
  const started = Date.now();
  const c = extractContent(page(paragraphs(SIMPLE, 6000)));
  assert.ok(Date.now() - started < 4000, "took too long");
  assert.ok(c.wordCount > 100000);
  assert.equal(c.excerpt.length, EXCERPT_CHARS);
});
