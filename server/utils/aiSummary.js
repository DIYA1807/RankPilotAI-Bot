// The audit score and issues come from seoChecks.js. The AI model only writes the short summary.
// If the AI is unavailable, slow or returns something unusable, a plain summary is built from the
// same findings, so an audit never fails because of the AI provider.

const SUMMARY_MIN = 20;
const SUMMARY_MAX = 600;

export function fallbackSummary({ url, score, stats, issues }) {
  let host = url;
  try { host = new URL(url).hostname; } catch { /* keep the raw value */ }
  const { critical = 0, warning = 0, info = 0 } = stats || {};
  const total = critical + warning + info;
  if (total === 0) return `${host} scored ${score}/100. No on-page SEO issues were detected in the HTML that was checked.`;
  const top = (issues || [])
    .filter((i) => i.severity === "critical" || i.severity === "warning")
    .slice(0, 3)
    .map((i) => i.title.toLowerCase());
  const parts = [`${host} scored ${score}/100 with ${critical} critical, ${warning} warning and ${info} info findings.`];
  if (top.length) parts.push(`Main things to fix: ${top.join("; ")}.`);
  return parts.join(" ");
}

function buildPrompt({ url, score, stats, issues }) {
  let host = url;
  try { host = new URL(url).hostname; } catch { /* keep the raw value */ }
  const list = (issues || []).slice(0, 15).map((i) => `- [${i.severity}] ${i.title}`).join("\n") || "- none";
  return `You are an SEO consultant. An automated checker audited the page on ${host}.
Score: ${score}/100. Critical: ${stats.critical}, warnings: ${stats.warning}, info: ${stats.info}.
Findings:
${list}

Write a 2-3 sentence plain-language summary of the page's SEO health for a website owner. Use only the facts above. Do not invent data, do not mention speed, rankings or traffic, and do not use markdown. Reply with the summary text only.`;
}

export async function generateSummary({ client, model, url, score, stats, issues, timeoutMs = 15000 }) {
  const fallback = () => ({ summary: fallbackSummary({ url, score, stats, issues }), source: "fallback" });
  if (!client) return fallback();
  try {
    const completion = await client.chat.completions.create(
      { model, messages: [{ role: "user", content: buildPrompt({ url, score, stats, issues }) }] },
      { timeout: timeoutMs, maxRetries: 0 },
    );
    const text = String(completion?.choices?.[0]?.message?.content ?? "")
      .replace(/```[a-z]*|```/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length < SUMMARY_MIN || text.length > SUMMARY_MAX) return fallback();
    return { summary: text, source: "ai" };
  } catch (err) {
    // Log the kind of failure only, never the request (it holds the API key header).
    console.error("AI summary unavailable, using fallback:", err?.status ?? err?.name ?? "error");
    return fallback();
  }
}
