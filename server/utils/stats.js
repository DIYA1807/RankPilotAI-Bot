// Dashboard and analytics numbers, computed only from audits stored in the database.
// Nothing here is estimated or invented: with no audits, every total is 0 and every list is empty.
import { SCORE_METHOD } from "./seoChecks.js";

const PENALTY = { critical: 15, warning: 7, info: 2 }; // same weights as the audit score
const SEVERITIES = ["critical", "warning", "info"];
// Categories the deterministic engine can report. Others (e.g. "Performance" in old AI-scored audits) are added if present.
const BASE_CATEGORIES = ["Meta", "Content", "OpenGraph", "Schema", "Technical", "Accessibility"];

export function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return String(url || "");
  }
}

const countBySeverity = (issues) => {
  const out = { critical: 0, warning: 0, info: 0 };
  for (const i of issues) if (out[i?.severity] !== undefined) out[i.severity] += 1;
  return out;
};

// Audits saved before the deterministic engine were scored by an AI model, so their scores are not comparable.
export const isComparable = (audit) => audit.full?.scoreMethod === SCORE_METHOD;

export function summarizeAudit(audit) {
  const issues = Array.isArray(audit.full?.issues) ? audit.full.issues : [];
  return {
    id: audit.id,
    url: audit.url,
    hostname: hostnameOf(audit.url),
    score: audit.score,
    createdAt: audit.createdAt,
    stats: countBySeverity(issues),
    issueCount: issues.length,
    comparable: isComparable(audit),
  };
}

const round1 = (n) => Math.round(n * 10) / 10;
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

/**
 * @param audits stored audits, newest first (as returned by db.listAudits)
 */
export function buildStats(audits, { recentLimit = 8, trendLimit = 30, siteLimit = 8 } = {}) {
  const rows = audits.map((a) => ({ audit: a, sum: summarizeAudit(a) }));
  const comparable = rows.filter((r) => r.sum.comparable);

  // Latest audit of each website (rows are newest first, so the first one seen wins)
  const latestBySite = new Map();
  for (const r of rows) if (!latestBySite.has(r.sum.hostname)) latestBySite.set(r.sum.hostname, r);

  const latestIssues = { critical: 0, warning: 0, info: 0, total: 0 };
  for (const { sum } of latestBySite.values()) {
    for (const s of SEVERITIES) latestIssues[s] += sum.stats[s];
    latestIssues.total += sum.issueCount;
  }

  // Category view: issue counts from the latest audit of each site, health only from comparable audits
  const catMap = new Map(BASE_CATEGORIES.map((c) => [c, { category: c, issues: 0, critical: 0, warning: 0, info: 0, penalties: [] }]));
  const latestComparable = [...latestBySite.values()].filter((r) => r.sum.comparable);
  for (const { audit } of latestBySite.values()) {
    for (const issue of audit.full?.issues || []) {
      if (!SEVERITIES.includes(issue?.severity) || !issue.category) continue;
      if (!catMap.has(issue.category)) catMap.set(issue.category, { category: issue.category, issues: 0, critical: 0, warning: 0, info: 0, penalties: [] });
      const c = catMap.get(issue.category);
      c.issues += 1;
      c[issue.severity] += 1;
    }
  }
  // A category only gets a health score if the current engine can report it or has reported it.
  // A category that appears only in old AI-scored audits (e.g. "Performance") stays unscored instead of looking perfect.
  const scoredCats = new Set(BASE_CATEGORIES);
  for (const { audit } of latestComparable) for (const issue of audit.full?.issues || []) if (issue?.category) scoredCats.add(issue.category);
  for (const { audit } of latestComparable) {
    const perCat = new Map();
    for (const issue of audit.full?.issues || []) {
      if (!SEVERITIES.includes(issue?.severity) || !issue.category) continue;
      perCat.set(issue.category, (perCat.get(issue.category) || 0) + PENALTY[issue.severity]);
    }
    for (const c of catMap.values()) if (scoredCats.has(c.category)) c.penalties.push(Math.min(100, perCat.get(c.category) || 0));
  }
  const categories = [...catMap.values()]
    .filter((c) => c.issues > 0 || BASE_CATEGORIES.includes(c.category))
    .map(({ penalties, ...c }) => ({ ...c, health: penalties.length ? Math.round(100 - mean(penalties)) : null }))
    .sort((a, b) => (a.health ?? 101) - (b.health ?? 101) || a.category.localeCompare(b.category));

  // Improvement: first vs latest comparable score of each website with at least two comparable audits
  const bySite = new Map();
  for (const r of [...comparable].reverse()) { // oldest first
    if (!bySite.has(r.sum.hostname)) bySite.set(r.sum.hostname, []);
    bySite.get(r.sum.hostname).push(r.sum);
  }
  const tracked = [];
  for (const [hostname, list] of bySite) {
    if (list.length < 2) continue;
    const first = list[0];
    const latest = list[list.length - 1];
    tracked.push({ hostname, audits: list.length, firstScore: first.score, latestScore: latest.score, change: latest.score - first.score, firstDate: first.createdAt, latestDate: latest.createdAt });
  }
  tracked.sort((a, b) => b.change - a.change || a.hostname.localeCompare(b.hostname));
  const improvement = {
    sitesTracked: tracked.length,
    improved: tracked.filter((s) => s.change > 0).length,
    declined: tracked.filter((s) => s.change < 0).length,
    unchanged: tracked.filter((s) => s.change === 0).length,
    averageChange: tracked.length ? round1(mean(tracked.map((s) => s.change))) : null,
    sites: tracked.slice(0, siteLimit),
  };

  const scores = comparable.map((r) => r.sum.score);
  return {
    generatedAt: new Date().toISOString(),
    totals: {
      audits: rows.length,
      websites: latestBySite.size,
      scoredAudits: comparable.length,
      legacyAudits: rows.length - comparable.length,
    },
    averageScore: scores.length ? Math.round(mean(scores)) : null,
    latestIssues,
    recent: rows.slice(0, recentLimit).map((r) => r.sum),
    trend: comparable.slice(0, trendLimit).reverse().map((r) => ({ id: r.sum.id, hostname: r.sum.hostname, url: r.sum.url, score: r.sum.score, createdAt: r.sum.createdAt })),
    improvement,
    categories,
  };
}
