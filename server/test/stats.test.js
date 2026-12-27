import test from "node:test";
import assert from "node:assert/strict";
import { buildStats, summarizeAudit, hostnameOf } from "../utils/stats.js";

const issue = (severity, category) => ({ id: `${category}-${severity}`, severity, category, title: "t" });
// Audits are newest first, like db.listAudits returns them. Pass ids high to low.
const mk = (id, url, score, issues = [], scoreMethod = "deterministic-v1", day = id) => ({
  id, url, score, createdAt: new Date(Date.UTC(2026, 0, day)).toISOString(), full: { issues, scoreMethod },
});

test("no audits: every total is zero and every list is empty, nothing is invented", () => {
  const s = buildStats([]);
  assert.deepEqual(s.totals, { audits: 0, websites: 0, scoredAudits: 0, legacyAudits: 0 });
  assert.equal(s.averageScore, null);
  assert.deepEqual(s.latestIssues, { critical: 0, warning: 0, info: 0, total: 0 });
  assert.deepEqual(s.recent, []);
  assert.deepEqual(s.trend, []);
  assert.equal(s.improvement.sitesTracked, 0);
  assert.equal(s.improvement.averageChange, null);
  assert.ok(s.categories.every((c) => c.issues === 0 && c.health === null));
});

test("totals count audits and distinct websites (www and path are ignored)", () => {
  const s = buildStats([
    mk(4, "https://www.a.com/", 80), mk(3, "https://a.com/pricing", 70), mk(2, "https://b.com/", 60), mk(1, "https://a.com/", 50),
  ]);
  assert.equal(s.totals.audits, 4);
  assert.equal(s.totals.websites, 2);
  assert.equal(hostnameOf("https://www.Example.com/x"), "example.com");
});

test("average score uses only audits scored by the current engine; old AI-scored audits are counted separately", () => {
  const s = buildStats([mk(3, "https://a.com/", 90), mk(2, "https://a.com/", 70), mk(1, "https://old.com/", 10, [], null)]);
  assert.equal(s.averageScore, 80);
  assert.equal(s.totals.scoredAudits, 2);
  assert.equal(s.totals.legacyAudits, 1);
  assert.deepEqual(s.trend.map((t) => t.id), [2, 3]); // oldest first, no legacy
});

test("critical issues come from the latest audit of each website, not from every audit", () => {
  const s = buildStats([
    mk(3, "https://a.com/", 85, [issue("critical", "Meta"), issue("warning", "Content")]),
    mk(2, "https://a.com/", 40, [issue("critical", "Meta"), issue("critical", "Technical"), issue("critical", "Schema")]),
    mk(1, "https://b.com/", 70, [issue("critical", "Meta"), issue("info", "Meta")]),
  ]);
  assert.deepEqual(s.latestIssues, { critical: 2, warning: 1, info: 1, total: 4 });
});

test("improvement compares the first and latest score of each website with two or more audits", () => {
  const s = buildStats([
    mk(5, "https://a.com/", 90), mk(4, "https://b.com/", 50), mk(3, "https://a.com/", 70), mk(2, "https://b.com/", 60), mk(1, "https://c.com/", 99),
  ]);
  const { improvement: i } = s;
  assert.equal(i.sitesTracked, 2); // c.com has one audit
  assert.equal(i.improved, 1);
  assert.equal(i.declined, 1);
  assert.equal(i.averageChange, 5); // (+20 and -10) / 2
  assert.deepEqual(i.sites.map((x) => [x.hostname, x.firstScore, x.latestScore, x.change]), [["a.com", 70, 90, 20], ["b.com", 60, 50, -10]]);
});

test("category health = 100 minus weighted penalties in that category, averaged over each site's latest audit", () => {
  const s = buildStats([
    mk(2, "https://a.com/", 70, [issue("critical", "Meta"), issue("warning", "Meta")]), // Meta penalty 22
    mk(1, "https://b.com/", 98, [issue("info", "Meta")]), // Meta penalty 2
  ]);
  const meta = s.categories.find((c) => c.category === "Meta");
  assert.equal(meta.health, 88); // 100 - (22 + 2) / 2
  assert.deepEqual([meta.issues, meta.critical, meta.warning, meta.info], [3, 1, 1, 1]);
  assert.equal(s.categories.find((c) => c.category === "Content").health, 100);
  assert.equal(s.categories[0].category, "Meta"); // weakest first
});

test("a category penalty never goes below zero health", () => {
  const s = buildStats([mk(1, "https://a.com/", 0, Array.from({ length: 10 }, () => issue("critical", "Meta")))]);
  assert.equal(s.categories.find((c) => c.category === "Meta").health, 0);
});

test("legacy audits add issue counts but no category health; unknown categories are kept", () => {
  const s = buildStats([mk(1, "https://old.com/", 30, [issue("warning", "Performance")], null)]);
  const perf = s.categories.find((c) => c.category === "Performance");
  assert.equal(perf.issues, 1);
  assert.equal(perf.health, null);
  assert.equal(s.averageScore, null);
});

test("a category seen only in an old audit stays unscored even when other audits are scored", () => {
  const s = buildStats([
    mk(2, "https://new.com/", 90, [issue("info", "Meta")]),
    mk(1, "https://old.com/", 30, [issue("warning", "Performance")], null),
  ]);
  const perf = s.categories.find((c) => c.category === "Performance");
  assert.equal(perf.issues, 1);
  assert.equal(perf.health, null);
  assert.equal(s.categories.find((c) => c.category === "Meta").health, 98);
});

test("recent and trend lists are capped", () => {
  const audits = Array.from({ length: 40 }, (_, k) => mk(40 - k, "https://a.com/", 50, [], "deterministic-v1", ((40 - k) % 28) + 1));
  const s = buildStats(audits);
  assert.equal(s.recent.length, 8);
  assert.equal(s.recent[0].id, 40);
  assert.equal(s.trend.length, 30);
  assert.equal(s.trend[s.trend.length - 1].id, 40); // newest last
});

test("summarizeAudit tolerates damaged or old records", () => {
  const sum = summarizeAudit({ id: 1, url: "not a url", score: 10, createdAt: "2026-01-01T00:00:00.000Z", full: {} });
  assert.deepEqual(sum.stats, { critical: 0, warning: 0, info: 0 });
  assert.equal(sum.issueCount, 0);
  assert.equal(sum.comparable, false);
  assert.equal(sum.hostname, "not a url");
});
