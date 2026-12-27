// Fixed rules on the extracted page data, so comparison does not depend on AI wording.
const RULES = [
  ["Missing title", (d) => !d.title?.trim()],
  ["Missing meta description", (d) => !d.metaDescription?.trim()],
  ["Short meta description", (d) => d.metaDescription?.trim() && d.metaDescription.trim().length < 70],
  ["Missing canonical URL", (d) => !d.canonical],
  ["Missing og:title", (d) => !d.ogTitle],
  ["Missing og:description", (d) => !d.ogDescription],
  ["Missing og:image", (d) => !d.ogImage],
  ["Missing Twitter Card", (d) => !d.twitterCard],
  ["Missing viewport", (d) => !d.viewport],
  ["Missing H1", (d) => d.h1Count === 0],
  ["Multiple H1", (d) => d.h1Count > 1],
  ["Images without alt", (d) => d.imagesWithoutAlt > 0],
  ["Missing JSON-LD schema", (d) => !d.hasSchema],
  ["Not using HTTPS", (d) => !d.isHttps],
];

export const findProblems = (data) => RULES.filter(([, test]) => test(data)).map(([name]) => name);

export function compareAudits(previous, latest) {
  const a = previous.full.extracted;
  const b = latest.full.extracted;
  if (!a || !b) return null;
  const before = findProblems(a);
  const after = findProblems(b);
  return {
    previousDate: previous.createdAt,
    previousScore: previous.score,
    scoreChange: latest.score - previous.score,
    // Audits saved before deterministic-v1 were scored by the AI, so their scores can't be compared.
    scoreComparable: (previous.full.scoreMethod || "ai") === (latest.full.scoreMethod || "ai"),
    resolved: before.filter((p) => !after.includes(p)),
    added: after.filter((p) => !before.includes(p)),
  };
}
