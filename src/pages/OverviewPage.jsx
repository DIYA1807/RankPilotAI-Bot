import { getStats } from "../api/claude";
import { useBilling } from "../hooks/useBilling";
import { PLAN_NAME, UsageMeters, StatusChip } from "../components/PlanUi";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import { PageHeader, Card, StatCard, EmptyState, ErrorState, LoadingBlock, Chip, scoreTone, formatDateTime, formatDate } from "../components/ui";

export default function OverviewPage({ onOpen }) {
  const { data: s, loading, error, reload } = useAsync(getStats, []);
  const { billing } = useBilling();

  return (
    <>
      <PageHeader title="Overview" subtitle="What your saved audits show, straight from the database.">
        <a className="btn primary" href={hrefFor("audit")}>＋ Run new audit</a>
      </PageHeader>

      {billing && (
        <Card title="Your plan" aside={<StatusChip billing={billing} />} className="plan-summary">
          <div className="row spread" style={{ alignItems: "flex-start", gap: 24 }}>
            <div style={{ minWidth: 160 }}>
              <div className="plan-price">{PLAN_NAME[billing.plan]}</div>
              <div className="faint small" style={{ margin: "4px 0 10px" }}>{billing.subscription && billing.plan !== "free" ? `Until ${formatDate(billing.subscription.renewalDate)}` : "Upgrade for AI, comparison and exports"}</div>
              <a className="btn sm primary" href={hrefFor(billing.plan === "free" ? "pricing" : "billing")}>{billing.plan === "free" ? "Upgrade" : "Manage plan"}</a>
            </div>
            <div style={{ flex: "1 1 260px", minWidth: 220 }}><UsageMeters billing={billing} /></div>
          </div>
        </Card>
      )}
      {loading && !s && <LoadingBlock label="Loading dashboard" rows={4} />}
      {error && !s && <ErrorState message={`Could not load the dashboard: ${error.message}`} onRetry={reload} />}

      {s && s.totals.audits === 0 && (
        <Card>
          <EmptyState icon="◎" title="No audits yet" action={<a className="btn primary" href={hrefFor("audit")}>Audit your first website</a>}>
            Run an audit and this page will fill with your real numbers. Nothing is shown until there is data.
          </EmptyState>
        </Card>
      )}

      {s && s.totals.audits > 0 && <Dashboard s={s} onOpen={onOpen} />}
    </>
  );
}

function Dashboard({ s, onOpen }) {
  const { totals: t, latestIssues: li, improvement: imp } = s;
  return (
    <>
      <div className="grid stats">
        <StatCard label="Websites audited" value={t.websites} note="Distinct domains" />
        <StatCard label="Audits completed" value={t.audits} note={s.truncated ? `Newest 1,000 of ${s.storedAudits} are counted in the charts` : undefined} />
        <StatCard
          label="Average SEO score"
          value={s.averageScore ?? "—"}
          tone={s.averageScore == null ? undefined : scoreTone(s.averageScore).color}
          note={s.averageScore == null
            ? "No audit scored by the current engine yet"
            : `Across ${t.scoredAudits} audit${t.scoredAudits === 1 ? "" : "s"}${t.legacyAudits ? ` · ${t.legacyAudits} older AI-scored not included` : ""}`}
        />
        <StatCard label="Critical issues" value={li.critical} tone={li.critical ? "var(--crit)" : "var(--accent)"} note="In the latest audit of each website" />
      </div>

      <div className="grid two">
        <Card title="Recent audit activity" aside={`${s.recent.length} latest`}>
          {s.recent.map((r) => (
            <div className="item" key={r.id}>
              <div className="grow">
                <div className="truncate" title={r.url}>{r.hostname}</div>
                <div className="faint small">{formatDateTime(r.createdAt)}</div>
              </div>
              {r.stats.critical > 0 && <Chip kind="crit">{r.stats.critical} critical</Chip>}
              {!r.comparable && <Chip kind="neutral">old scoring</Chip>}
              <span className="score-pill" style={{ color: r.comparable ? scoreTone(r.score).color : "var(--muted)", minWidth: 28, textAlign: "right" }}>{r.score}</span>
              <button className="btn sm" onClick={() => onOpen(r.id)}>View</button>
            </div>
          ))}
          <div style={{ marginTop: 12 }}><a href={hrefFor("history")} className="small">See all audits →</a></div>
        </Card>

        <Card title="SEO improvement overview" aside="first vs latest audit">
          {imp.sitesTracked === 0 ? (
            <EmptyState icon="↗" title="Not enough data yet">
              Audit the same website at least twice to see whether its score is improving.
            </EmptyState>
          ) : (
            <>
              <div className="row" style={{ marginBottom: 12 }}>
                <Chip kind="good">{imp.improved} improved</Chip>
                <Chip kind="crit">{imp.declined} declined</Chip>
                <Chip kind="neutral">{imp.unchanged} unchanged</Chip>
                <span className="muted small">Average change {imp.averageChange > 0 ? "+" : ""}{imp.averageChange} points</span>
              </div>
              {imp.sites.map((x) => (
                <div className="item" key={x.hostname}>
                  <div className="grow">
                    <div className="truncate">{x.hostname}</div>
                    <div className="faint small">{x.audits} audits · {formatDate(x.firstDate)} → {formatDate(x.latestDate)}</div>
                  </div>
                  <span className="muted">{x.firstScore} → <b style={{ color: "var(--text)" }}>{x.latestScore}</b></span>
                  <Chip kind={x.change > 0 ? "good" : x.change < 0 ? "crit" : "neutral"}>{x.change > 0 ? "+" : ""}{x.change}</Chip>
                </div>
              ))}
            </>
          )}
        </Card>
      </div>

      {t.legacyAudits > 0 && (
        <div className="notice">
          {t.legacyAudits} audit{t.legacyAudits === 1 ? " was" : "s were"} saved before scores were calculated by fixed rules. They stay in your history and issue counts, but their scores are left out of averages and trends because they cannot be compared.
        </div>
      )}
    </>
  );
}
