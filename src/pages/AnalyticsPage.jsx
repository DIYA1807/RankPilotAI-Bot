import { useMemo, useState } from "react";
import { getStats, getHistorySummary, getComparison } from "../api/claude";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import ComparisonPanel from "../components/ComparisonPanel";
import { UpgradeNote } from "../components/PlanUi";
import { LineChart, Donut, Legend, HBars } from "../components/charts";
import { PageHeader, Card, EmptyState, ErrorState, LoadingBlock, Chip, scoreTone, formatDateTime } from "../components/ui";

const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

export default function AnalyticsPage() {
  const stats = useAsync(getStats, []);
  const s = stats.data;

  return (
    <>
      <PageHeader title="SEO Analytics" subtitle="Charts drawn from your saved audits. Scores are comparable only between audits made with the current rule-based engine." />
      {stats.loading && !s && <LoadingBlock label="Loading analytics" rows={4} />}
      {stats.error && !s && <ErrorState message={`Could not load analytics: ${stats.error.message}`} onRetry={stats.reload} />}
      {s && s.totals.audits === 0 && (
        <Card><EmptyState icon="◔" title="No data to chart yet" action={<a className="btn primary" href={hrefFor("audit")}>Run an audit</a>}>Charts appear after your first audit.</EmptyState></Card>
      )}
      {s && s.totals.audits > 0 && (
        <>
          <Trend s={s} />
          <div className="grid two">
            <Distribution s={s} />
            <Categories s={s} />
          </div>
          <Compare />
        </>
      )}
    </>
  );
}

function Trend({ s }) {
  const [site, setSite] = useState("all");
  const sites = [...new Set(s.trend.map((t) => t.hostname))];
  const rows = s.trend.filter((t) => site === "all" || t.hostname === site);
  const points = rows.map((t) => ({ label: shortDate(t.createdAt), score: t.score, title: `${t.hostname} · ${formatDateTime(t.createdAt)} · score ${t.score}` }));
  return (
    <Card title="SEO score trend" aside={`${rows.length} audit${rows.length === 1 ? "" : "s"}, newest ${s.trend.length} scored audits`}>
      {s.trend.length === 0 ? (
        <EmptyState icon="↗" title="No scored audits yet">Only audits scored by the current engine appear here.{s.totals.legacyAudits ? ` ${s.totals.legacyAudits} older AI-scored audit(s) are left out.` : ""}</EmptyState>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <label className="muted small" htmlFor="trend-site">Website</label>
            <select id="trend-site" className="select" value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="all">All websites</option>
              {sites.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
          </div>
          <LineChart points={points} />
          {points.length === 1 && <div className="faint small" style={{ marginTop: 6 }}>One audit so far. Run another to see a trend line.</div>}
        </>
      )}
    </Card>
  );
}

function Distribution({ s }) {
  const li = s.latestIssues;
  const segs = [
    { label: "Critical", value: li.critical, color: "#f87171" },
    { label: "Warning", value: li.warning, color: "#fbbf24" },
    { label: "Info", value: li.info, color: "#38bdf8" },
  ];
  return (
    <Card title="Issue distribution" aside="latest audit of each website">
      {li.total === 0 ? <EmptyState icon="✓" title="No open issues">The latest audits have no findings.</EmptyState> : (
        <>
          <Donut segments={segs} centerValue={li.total} centerLabel="issues" />
          <Legend items={segs} />
        </>
      )}
    </Card>
  );
}

function Categories({ s }) {
  const scored = s.categories.filter((c) => c.health != null);
  const rows = scored.map((c) => ({
    label: c.category, value: c.health, display: c.health,
    title: `${c.issues} issue${c.issues === 1 ? "" : "s"}: ${c.critical} critical, ${c.warning} warning, ${c.info} info`,
  }));
  const legacyOnly = s.categories.filter((c) => c.health == null && c.issues > 0);
  return (
    <Card title="Category performance" aside="100 = no issues">
      {rows.length === 0 ? (
        <EmptyState icon="◔" title="No scored audits yet">Category health needs at least one audit from the current engine.</EmptyState>
      ) : (
        <>
          <HBars rows={rows} />
          <div className="faint small" style={{ marginTop: 14 }}>
            Health = 100 minus 15 per critical, 7 per warning and 2 per info issue in that category, averaged over the latest audit of each website.
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            {s.categories.filter((c) => c.issues > 0).map((c) => <Chip key={c.category} kind="neutral">{c.category}: {c.issues}</Chip>)}
          </div>
          {legacyOnly.length > 0 && <div className="faint small" style={{ marginTop: 8 }}>{legacyOnly.map((c) => c.category).join(", ")}: only in older audits, not scored.</div>}
        </>
      )}
    </Card>
  );
}

// Compare an audit with the previous audit of the same website (server: GET /api/history/:id/compare)
function Compare() {
  const list = useAsync(() => getHistorySummary(500), []);
  const [siteChoice, setSiteChoice] = useState(null);
  const [auditChoice, setAuditChoice] = useState(null);

  const sites = useMemo(() => {
    const m = new Map();
    for (const a of list.data?.audits || []) {
      if (!m.has(a.hostname)) m.set(a.hostname, []);
      m.get(a.hostname).push(a);
    }
    return [...m].filter(([, v]) => v.length >= 2);
  }, [list.data]);

  const site = sites.some(([h]) => h === siteChoice) ? siteChoice : sites[0]?.[0];
  const audits = sites.find(([h]) => h === site)?.[1] || [];
  const auditId = audits.some((a) => a.id === auditChoice) ? auditChoice : audits[0]?.id;
  const current = audits.find((a) => a.id === auditId);
  const cmp = useAsync(() => (auditId ? getComparison(auditId) : Promise.resolve(null)), [auditId]);
  const c = cmp.data?.comparison;

  return (
    <Card title="Audit comparison" aside="an audit vs the one before it">
      {list.loading && !list.data && <LoadingBlock label="Loading audits" rows={2} />}
      {list.error && !list.data && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {list.data && sites.length === 0 && <EmptyState icon="⇄" title="Nothing to compare yet">Audit the same website twice and the two audits can be compared here.</EmptyState>}
      {sites.length > 0 && (
        <>
          <div className="row" style={{ marginBottom: 14 }}>
            <select className="select" value={site} onChange={(e) => { setSiteChoice(e.target.value); setAuditChoice(null); }} aria-label="Website to compare">
              {sites.map(([h, v]) => <option key={h} value={h}>{h} ({v.length} audits)</option>)}
            </select>
            <select className="select" value={auditId} onChange={(e) => setAuditChoice(Number(e.target.value))} aria-label="Audit to compare with its previous one">
              {audits.map((a) => <option key={a.id} value={a.id}>{formatDateTime(a.createdAt)} · score {a.score}</option>)}
            </select>
          </div>
          {cmp.loading && <LoadingBlock label="Comparing" rows={2} />}
          {cmp.error?.code === "plan_required" && <UpgradeNote feature="Audit comparison" />}
          {cmp.error && cmp.error.code !== "plan_required" && <ErrorState message={cmp.error.message} onRetry={cmp.reload} />}
          {!cmp.loading && !cmp.error && (c ? (
            <>
              {current && c.scoreComparable !== false && (
                <div className="row" style={{ marginBottom: 14, gap: 18 }}>
                  <div><div className="faint small">Previous</div><div className="score-pill" style={{ fontSize: 24, color: scoreTone(c.previousScore).color }}>{c.previousScore}</div></div>
                  <span className="muted" aria-hidden="true">→</span>
                  <div><div className="faint small">This audit</div><div className="score-pill" style={{ fontSize: 24, color: scoreTone(current.score).color }}>{current.score}</div></div>
                  <Chip kind={c.scoreChange > 0 ? "good" : c.scoreChange < 0 ? "crit" : "neutral"}>{c.scoreChange > 0 ? "+" : ""}{c.scoreChange} points</Chip>
                </div>
              )}
              <ComparisonPanel comparison={c} />
            </>
          ) : <div className="notice">This is the first audit of that page, so there is nothing earlier to compare it with.</div>)}
        </>
      )}
    </Card>
  );
}
