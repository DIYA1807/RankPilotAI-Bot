import { useEffect, useRef, useState } from "react";
import { getHistorySummary, getAuditById, getReports, recordExport } from "../api/claude";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import ExportBar from "../components/ExportBar";
import { buildSummaryText, copyText } from "../utils/exportHelpers";
import { PageHeader, Card, EmptyState, ErrorState, LoadingBlock, Chip, scoreTone, formatDateTime } from "../components/ui";

const FORMAT_LABEL = { pdf: "PDF", html: "HTML", json: "JSON", summary: "Copied summary" };

export default function ReportsPage({ params, navigate, onOpen }) {
  const list = useAsync(() => getHistorySummary(200), []);
  const [q, setQ] = useState("");
  const all = list.data?.audits || [];
  const rows = all.filter((r) => !q.trim() || r.url.toLowerCase().includes(q.trim().toLowerCase()));
  const wanted = Number(params.id) || null;
  const selectedId = all.some((a) => a.id === wanted) ? wanted : all[0]?.id ?? null;

  // On phones the detail sits below the list, so bring it into view after picking a report
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (window.innerWidth <= 860) document.getElementById("report-detail")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [params.id]);

  return (
    <>
      <PageHeader title="Reports" subtitle="Open a saved report, then download it or copy a summary." />

      {list.loading && !list.data && <LoadingBlock label="Loading reports" rows={4} />}
      {list.error && !list.data && <ErrorState message={`Could not load reports: ${list.error.message}`} onRetry={list.reload} />}
      {list.data && all.length === 0 && (
        <Card><EmptyState icon="⎘" title="No reports yet" action={<a className="btn primary" href={hrefFor("audit")}>Run an audit</a>}>Every audit you run becomes a report you can export.</EmptyState></Card>
      )}

      {all.length > 0 && (
        <div className="split">
          <Card title="Saved reports" aside={`${rows.length} of ${all.length}`}>
            <input className="input" style={{ width: "100%", marginBottom: 10 }} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by URL" aria-label="Search reports" />
            <div className="scroll-list">
              {rows.length === 0 && <div className="muted small" style={{ padding: 10 }}>No reports match.</div>}
              {rows.map((r) => (
                <button key={r.id} className="pick" aria-current={r.id === selectedId} onClick={() => navigate("reports", { id: r.id })}>
                  <div className="row spread" style={{ flexWrap: "nowrap" }}>
                    <span className="truncate" title={r.url}>{r.hostname}</span>
                    <span className="score-pill" style={{ color: r.comparable ? scoreTone(r.score).color : "var(--muted)" }}>{r.score}</span>
                  </div>
                  <div className="faint small">{formatDateTime(r.createdAt)}</div>
                </button>
              ))}
            </div>
          </Card>

          <div id="report-detail"><ReportDetail id={selectedId} onOpen={onOpen} /></div>
        </div>
      )}
    </>
  );
}

function ReportDetail({ id, onOpen }) {
  const { data: r, loading, error, reload } = useAsync(() => (id ? getAuditById(id) : Promise.resolve(null)), [id]);
  const [copy, setCopy] = useState("idle");
  const activity = useAsync(() => getReports(200), []);

  useEffect(() => { setCopy("idle"); }, [id]);
  if (loading && !r) return <Card><LoadingBlock label="Loading report" rows={4} /></Card>;
  if (error) return <ErrorState message={`Could not load this report: ${error.message}`} onRetry={reload} />;
  if (!r) return null;

  const issues = r.issues || [];
  const n = (s) => issues.filter((i) => i.severity === s).length;
  const tone = scoreTone(r.score);
  const copySummary = async () => {
    const ok = await copyText(buildSummaryText(r));
    if (ok && (await recordExport(r.auditId, "summary"))) activity.reload();
    setCopy(ok ? "done" : "failed");
    setTimeout(() => setCopy("idle"), 2000);
  };

  return (
    <Card>
      <div className="row spread" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="truncate" style={{ fontSize: 17, fontWeight: 600 }} title={r.url}>{r.url}</div>
          <div className="faint small">{formatDateTime(r.createdAt)}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="score-pill" style={{ fontSize: 34, color: r.scoreMethod === "deterministic-v1" ? tone.color : "var(--muted)", lineHeight: 1 }}>{r.score}</div>
          <div className="faint small">{r.scoreMethod === "deterministic-v1" ? tone.label : "old AI scoring"}</div>
        </div>
      </div>

      <div className="row" style={{ margin: "14px 0" }}>
        <Chip kind="crit">{n("critical")} critical</Chip>
        <Chip kind="warn">{n("warning")} warning</Chip>
        <Chip kind="info">{n("info")} info</Chip>
        <Chip kind="good">{(r.passed || []).length} passed</Chip>
      </div>

      {r.summary && <p className="muted" style={{ marginTop: 0 }}>{r.summary}</p>}

      {issues.filter((i) => i.severity === "critical").slice(0, 5).length > 0 && (
        <div style={{ margin: "14px 0" }}>
          <div className="faint small" style={{ marginBottom: 6 }}>TOP CRITICAL ISSUES</div>
          {issues.filter((i) => i.severity === "critical").slice(0, 5).map((i, k) => <div key={i.id ?? k} className="small" style={{ marginBottom: 4 }}>• {i.title}</div>)}
        </div>
      )}

      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 16 }}>
        <ExportBar result={r} onExported={activity.reload} />
        <div className="row">
          <button className="btn" onClick={copySummary} style={copy === "done" ? { color: "var(--accent)" } : copy === "failed" ? { color: "var(--crit)" } : undefined}>
            {copy === "done" ? "✓ Summary copied" : copy === "failed" ? "Copy failed" : "⎘ Copy summary"}
          </button>
          <button className="btn primary" onClick={() => onOpen(id)}>Open full report</button>
        </div>
        {(() => {
          const mine = (activity.data?.reports || []).filter((x) => x.auditId === r.auditId).slice(0, 5);
          return mine.length > 0 ? (
            <div style={{ marginTop: 16 }}>
              <div className="faint small" style={{ marginBottom: 6 }}>EXPORT ACTIVITY</div>
              {mine.map((x) => <div key={x.id} className="small muted">{FORMAT_LABEL[x.format] || x.format} · {formatDateTime(x.createdAt)}</div>)}
            </div>
          ) : null;
        })()}
      </div>
    </Card>
  );
}
