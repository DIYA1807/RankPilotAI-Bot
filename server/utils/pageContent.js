// Deterministic content metrics for a page. No AI, no network: the same HTML always gives the same numbers.
// These feed the AI Content Analyzer so its comments rest on measured facts, and they are returned to the
// user as-is. Nothing here says anything about rankings or search volume.
import * as cheerio from "cheerio";

const MAX_TEXT_CHARS = 200_000; // bounds CPU on very large pages
export const EXCERPT_CHARS = 2500; // the most page text that is ever sent to an AI provider

const STOPWORDS = new Set((
  "a about above after again all also am an and any are as at be because been before being below between both but by " +
  "can could did do does doing down during each few for from further had has have having he her here hers him his how " +
  "i if in into is it its just me more most my no nor not now of off on once only or other our out over own same she " +
  "should so some such than that the their them then there these they this those through to too under until up very " +
  "was we were what when where which while who whom why will with would you your yours get got make made one two new " +
  "use used using can't don't it's that's"
).split(/\s+/));

const NOISE = "script,style,noscript,svg,template,iframe,canvas,nav,footer,aside,form,[aria-hidden='true'],[hidden]";
const BLOCKS = "p,li,h1,h2,h3,h4,h5,h6,div,section,article,td,th,tr,br,blockquote,figcaption,dt,dd";

const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];

function syllables(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const groups = w.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function fleschLabel(score) {
  if (score >= 90) return "very easy";
  if (score >= 80) return "easy";
  if (score >= 70) return "fairly easy";
  if (score >= 60) return "plain English";
  if (score >= 50) return "fairly difficult";
  if (score >= 30) return "difficult";
  return "very difficult";
}

function readability(prose, applicable) {
  const base = { applicable, fleschReadingEase: null, label: null, basis: "paragraph text" };
  if (!applicable) return { ...base, note: "The Flesch formula is only valid for English, so no score is given." };
  const sentences = prose.split(/[.!?]+(?:\s|$)/).map(squash).filter((s) => words(s).length >= 3);
  const ws = words(prose);
  if (sentences.length < 3 || ws.length < 50) return { ...base, note: "Too little paragraph text to estimate readability." };
  const syl = ws.reduce((n, w) => n + syllables(w), 0);
  const raw = 206.835 - 1.015 * (ws.length / sentences.length) - 84.6 * (syl / ws.length);
  const score = Math.round(Math.max(0, Math.min(100, raw)));
  return { ...base, fleschReadingEase: score, label: fleschLabel(score), sentences: sentences.length, avgSentenceLength: Math.round((ws.length / sentences.length) * 10) / 10, note: "Estimate from the page's paragraph text (English only)." };
}

function countTerms(tokens) {
  const single = new Map();
  const pairs = new Map();
  let prev = null;
  for (const t of tokens) {
    const keep = t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t);
    if (keep) single.set(t, (single.get(t) || 0) + 1);
    if (keep && prev) pairs.set(`${prev} ${t}`, (pairs.get(`${prev} ${t}`) || 0) + 1);
    prev = keep ? t : null;
  }
  const top = (m, min, n) => [...m].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([term, count]) => ({ term, count }));
  return { topTerms: top(single, 2, 10), topPhrases: top(pairs, 2, 6) };
}

const includesTerm = (haystack, term) => squash(haystack).toLowerCase().includes(term.toLowerCase());

export function cleanKeyword(raw) {
  const k = squash(String(raw ?? "").replace(/[\u0000-\u001F\u007F<>]/g, "")).slice(0, 80);
  return k || null;
}

export function extractContent(html, { lang = null, title = "", metaDescription = "", h1 = "", url = "", keyword = null } = {}) {
  const $ = cheerio.load(html);

  const headings = $("h1,h2,h3,h4,h5,h6").map((_, el) => ({ level: Number(el.name[1]), text: squash($(el).text()).slice(0, 120) })).get()
    .filter((h) => h.text).slice(0, 40);

  const main = $("main, article, [role='main']").first();
  const root = main.length && squash(main.text()).length > 200 ? main : $("body").length ? $("body") : $.root();
  const clone = root.clone();
  clone.find(NOISE).remove();
  clone.find(BLOCKS).each((_, el) => { $(el).append(" "); });
  const fullText = squash(clone.text());
  const text = fullText.slice(0, MAX_TEXT_CHARS);

  const prose = squash(clone.find("p").map((_, el) => $(el).text()).get().join(" "));
  const proseForScore = words(prose).length >= 50 ? prose : text;

  const isEnglish = !lang || /^en(\b|-|_)/i.test(lang);
  const tokens = words(text);
  // Term analysis is capped for CPU, but the word count covers the whole page
  const wordCount = fullText.length === text.length ? tokens.length : words(fullText).length;
  const { topTerms, topPhrases } = countTerms(tokens);

  const first100 = tokens.slice(0, 100).join(" ");
  const keywordUsage = keyword ? (() => {
    const occurrences = text.toLowerCase().split(keyword.toLowerCase()).length - 1;
    let readableUrl = url;
    try { readableUrl = decodeURIComponent(url); } catch { /* keep raw */ }
    return {
      keyword,
      inTitle: includesTerm(title, keyword),
      inMetaDescription: includesTerm(metaDescription, keyword),
      inH1: includesTerm(h1, keyword),
      inUrl: includesTerm(readableUrl.replace(/[-_/+]/g, " "), keyword),
      inFirst100Words: includesTerm(first100, keyword),
      occurrences,
      densityPercent: wordCount ? Math.round(((occurrences * words(keyword).length) / wordCount) * 1000) / 10 : 0,
    };
  })() : null;
  const topTermPlacement = topTerms.slice(0, 3).map(({ term, count }) => ({
    term, count, inTitle: includesTerm(title, term), inH1: includesTerm(h1, term), inMetaDescription: includesTerm(metaDescription, term),
  }));

  return {
    language: lang || null,
    wordCount,
    paragraphCount: $("p").length,
    thinContent: wordCount < 300,
    readability: readability(proseForScore, isEnglish),
    headings,
    topTerms,
    topPhrases,
    topTermPlacement,
    keywordUsage,
    excerpt: text.slice(0, EXCERPT_CHARS),
    excerptTruncated: text.length > EXCERPT_CHARS,
  };
}
