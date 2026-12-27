import { getHistorySummary, getAuditById } from "../api/claude";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import AiAssistant from "../components/AiAssistant";
import { PageHeader, Card, EmptyState, ErrorState, LoadingBlock, formatDate } from "../components/ui";

// The AI tools work on a saved audit. Pick which one here (defaults to the audit you just ran or opened).
export default function AssistantPage({ currentAuditId, params, navigate }) {
  const list = useAsync(() => getHistorySummary(100), []);
  const audits = list.data?.audits || [];
  const wanted = Number(params.audit) || currentAuditId || null;
  const selectedId = audits.some((a) => a.id === wanted) ? wanted : audits[0]?.id ?? null;

  const full = useAsync(() => (selectedId ? getAuditById(selectedId) : Promise.resolve(null)), [selectedId]);

  return (
    <>
      <PageHeader title="AI SEO Assistant" subtitle="Plain-language fixes, title and description ideas, content analysis and a prioritised plan for one saved audit." />

      {list.loading && !list.data && <LoadingBlock label="Loading audits" rows={2} />}
      {list.error && !list.data && <ErrorState message={`Could not load your audits: ${list.error.message}`} onRetry={list.reload} />}

      {list.data && audits.length === 0 && (
        <Card>
          <EmptyState icon="✦" title="Run an audit first" action={<a className="btn primary" href={hrefFor("audit")}>Go to Website Audit</a>}>
            The assistant works from a saved audit of a page.
          </EmptyState>
        </Card>
      )}

      {audits.length > 0 && (
        <>
          <Card>
            <label className="row" style={{ gap: 12 }}>
              <span className="muted">Audit</span>
              <select className="select grow" value={selectedId ?? ""} onChange={(e) => navigate("assistant", { audit: e.target.value })} aria-label="Choose the audit to work on">
                {audits.map((a) => <option key={a.id} value={a.id}>{a.hostname} · {formatDate(a.createdAt)} · score {a.score}</option>)}
              </select>
            </label>
          </Card>

          {full.loading && !full.data && <div style={{ marginTop: 16 }}><LoadingBlock label="Loading audit" rows={2} /></div>}
          {full.error && <div style={{ marginTop: 16 }}><ErrorState message={`Could not load that audit: ${full.error.message}`} onRetry={full.reload} /></div>}
          {full.data && <AiAssistant key={selectedId} auditId={selectedId} issues={full.data.issues || []} />}
        </>
      )}
    </>
  );
}
