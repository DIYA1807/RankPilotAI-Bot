import { useAuth } from "../hooks/useAuth";
import { useEffect, useState } from "react";
import ScoreRing from "../components/ScoreRing";
import IssueCard from "../components/IssueCard";
import ExportBar from "../components/ExportBar";
import ComparisonPanel from "../components/ComparisonPanel";
import { UpgradeNote } from "../components/PlanUi";
import ErrorBanner from "../components/ErrorBanner";
import { PageHeader, Card, EmptyState } from "../components/ui";

// "Performance" is kept only so audits saved before the deterministic engine can still be filtered.
const CATEGORIES = ["Meta", "Content", "OpenGraph", "Schema", "Technical", "Accessibility", "Performance"];
const SEVERITIES = [
  { key: "critical", label: "Critical", color: "var(--crit)" },
  { key: "warning", label: "Warning", color: "var(--warn)" },
  { key: "info", label: "Info", color: "var(--info)" },
];

export default function AuditPage({ audit, navigate }) {
  const { user } = useAuth();
  const { url, setUrl, urlError, loading, result, error, log, comparison, run } = audit;
  const [filter, setFilter] = useState("All");
  useEffect(() => { setFilter("All"); }, [result?.auditId, result?.url]);

  const issues = result?.issues || [];
  const shown = issues.filter((i) => (filter === "All" ? true : i.category === filter || i.severity === filter));
  const count = (key) => result?.stats?.[key] ?? issues.filter((i) => i.severity === key).length;

  return (
    <>
      <PageHeader title="Website Audit" subtitle="Check one page for technical SEO problems. The score comes from fixed rules, so the same page always gets the same score." />

      <Card>
        <form className="audit-form" onSubmit={(e) => { e.preventDefault(); if (!loading) run(); }}>
          <input
            className={`input ${urlError ? "invalid" : ""}`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://yoursite.com"
            aria-label="Website URL to audit"
            aria-invalid={!!urlError}
            disabled={loading}
          />
          <button className="btn primary" type="submit" disabled={loading} style={{ minWidth: 130 }}>
            {loading ? <><span className="spinner" aria-hidden="true" /> Scanning…</> : "Run audit"}
          </button>
        </form>
        {urlError && <div style={{ color: "var(--crit)", fontSize: 12, marginTop: 8 }} role="alert">✗ {urlError}</div>}
      </Card>

      {loading && (
        <Card className="stack">
          <div className="scan" role="progressbar" aria-label="Audit in progress" />
          <div className="log" role="status">{log.map((l, i) => <div key={i}>{l}</div>)}</div>
        </Card>
      )}

      {error && <div style={{ marginTop: 16 }}><ErrorBanner message={error.message} hint={error.hint} /></div>}

      {!result && !loading && !error && (
        <Card><EmptyState title="Enter a URL to start">RankPilot fetches the page, runs the checks and lists what to fix.</EmptyState></Card>
      )}

      {result && !loading && (
        <div className="stack" style={{ marginTop: 16 }}>
          <div className="row spread">
            <ExportBar result={result} />
            {user ? (
              <button
                className="btn"
                style={{ borderColor: "var(--ai)", color: "var(--ai)" }}
                disabled={!result.auditId}
                title={result.auditId ? "Open the AI assistant for this audit" : "This audit could not be saved, so AI features are unavailable"}
                onClick={() => navigate("assistant", { audit: result.auditId })}
              >
                ✦ Improve with AI
              </button>
            ) : (
              <a className="btn" style={{ borderColor: "var(--ai)", color: "var(--ai)" }} href="#/signup?next=assistant" title="Audits are saved and the AI assistant is available with an account">
                Sign in to save and use AI
              </a>
            )}
          </div>

          {audit.comparisonLocked ? <UpgradeNote feature="Comparing with your previous audit">Your score history is kept and shows once you upgrade.</UpgradeNote> : <ComparisonPanel comparison={comparison} />}

          <Card>
            <div className="hero-score">
              <ScoreRing score={result.score} />
              <div className="grow" style={{ minWidth: 200 }}>
                <div className="faint small" style={{ letterSpacing: "0.06em" }}>SEO HEALTH SCORE</div>
                <p className="muted" style={{ margin: "6px 0" }}>{result.summary}</p>
                <div className="faint small truncate" title={result.url}>↳ {result.url}</div>
              </div>
              <div className="sev-cards">
                {SEVERITIES.map((s) => (
                  <button key={s.key} className="sev-card" aria-pressed={filter === s.key} style={{ borderLeft: `3px solid ${s.color}` }}
                    onClick={() => setFilter(filter === s.key ? "All" : s.key)}>
                    <span style={{ color: s.color, fontSize: 12, fontWeight: 600 }}>{s.label}</span>
                    <span className="n">{count(s.key)}</span>
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <Card title="Issues and recommendations" aside={`Showing ${shown.length} of ${issues.length}`}>
            <div className="row" style={{ marginBottom: 14 }}>
              {["All", ...CATEGORIES.filter((c) => issues.some((i) => i.category === c))].map((f) => (
                <button key={f} className="btn sm" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>
              ))}
            </div>
            {shown.length === 0
              ? <EmptyState icon="✓" title={issues.length ? "No issues in this filter" : "No issues found"}>{issues.length ? "Try another category or severity." : "Every check passed on this page."}</EmptyState>
              : shown.map((issue, idx) => <IssueCard key={issue.id ?? idx} issue={issue} />)}
          </Card>

          {result.passed?.length > 0 && (
            <Card title={`Passed checks (${result.passed.length})`}>
              {result.passed.map((p, i) => <div key={i} className="muted small" style={{ marginBottom: 4 }}><span style={{ color: "var(--accent)" }}>✓ </span>{p}</div>)}
            </Card>
          )}

          {result.notMeasured?.length > 0 && (
            <div className="notice">
              <b>Not measured by this audit:</b>
              {result.notMeasured.map((n, i) => <div key={i}>• {n}</div>)}
            </div>
          )}
        </div>
      )}
    </>
  );
}
