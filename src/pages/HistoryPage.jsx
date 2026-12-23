import { useEffect, useMemo, useState } from "react";
import { getHistorySummary, deleteHistoryItem } from "../api/claude";
import { UpgradeNote } from "../components/PlanUi";
import { useAsync } from "../hooks/useAsync";
import { hrefFor } from "../hooks/useHashRoute";
import { PageHeader, Card, EmptyState, ErrorState, LoadingBlock, Chip, ConfirmDialog, scoreTone, formatDateTime } from "../components/ui";

const PAGE = 25;
const DAY = 24 * 60 * 60 * 1000;
const BANDS = { all: () => true, good: (s) => s >= 80, fair: (s) => s >= 50 && s < 80, poor: (s) => s < 50 };
const SORTS = {
  newest: (a, b) => b.id - a.id,
  oldest: (a, b) => a.id - b.id,
  best: (a, b) => b.score - a.score || b.id - a.id,
  worst: (a, b) => a.score - b.score || b.id - a.id,
  issues: (a, b) => b.issueCount - a.issueCount || b.id - a.id,
};

export default function HistoryPage({ onOpen, onDeleted }) {
  const { data, loading, error, reload } = useAsync(() => getHistorySummary(500), []);
  const [q, setQ] = useState("");
  const [band, setBand] = useState("all");
  const [sev, setSev] = useState("all");
  const [range, setRange] = useState("all");
  const [sort, setSort] = useState("newest");
  const [limit, setLimit] = useState(PAGE);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(null);
  const [actionError, setActionError] = useState(null);

  // The first 500 audits load at once; older ones are fetched page by page when asked for.
  const [older, setOlder] = useState({ audits: [], fetched: false, nextOffset: null, loading: false, error: null });
  useEffect(() => { setOlder({ audits: [], fetched: false, nextOffset: null, loading: false, error: null }); }, [data]);
  const nextOffset = older.fetched ? older.nextOffset : data?.nextOffset ?? null;
  const loadOlder = async () => {
    setOlder((o) => ({ ...o, loading: true, error: null }));
    try {
      const page = await getHistorySummary(500, nextOffset);
      setOlder((o) => ({ audits: [...o.audits, ...page.audits], fetched: true, nextOffset: page.nextOffset, loading: false, error: null }));
    } catch (err) {
      setOlder((o) => ({ ...o, loading: false, error: err.message }));
    }
  };

  const all = useMemo(() => [...(data?.audits || []), ...older.audits], [data, older.audits]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const since = range === "all" ? 0 : Date.now() - Number(range) * DAY;
    return all
      .filter((r) => (!needle || r.url.toLowerCase().includes(needle))
        && BANDS[band](r.score)
        && (sev === "all" || r.stats.critical > 0)
        && new Date(r.createdAt).getTime() >= since)
      .sort(SORTS[sort]);
  }, [all, q, band, sev, range, sort]);

  const filtersOn = q || band !== "all" || sev !== "all" || range !== "all";
  const reset = () => { setQ(""); setBand("all"); setSev("all"); setRange("all"); setLimit(PAGE); };

  const view = async (id) => { setOpening(id); try { await onOpen(id); } finally { setOpening(null); } };
  const remove = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await deleteHistoryItem(confirm.id);
      onDeleted(confirm.id);
      setConfirm(null);
      await reload();
    } catch (err) {
      setActionError(`Could not delete: ${err.message}`);
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Audit History" subtitle="Every audit saved on the server." />

      {loading && !data && <LoadingBlock label="Loading history" rows={4} />}
      {error && !data && <ErrorState message={`Could not load history: ${error.message}`} onRetry={reload} />}
      {actionError && <div style={{ marginBottom: 12 }}><ErrorState message={actionError} /></div>}

      {data && all.length === 0 && (
        <Card><EmptyState icon="☰" title="No saved audits" action={<a className="btn primary" href={hrefFor("audit")}>Run an audit</a>}>Audits you run are saved here automatically.</EmptyState></Card>
      )}

      {all.length > 0 && (
        <Card>
          <div className="row" style={{ marginBottom: 14 }}>
            <input className="input grow" style={{ minWidth: 180 }} type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Search by URL" aria-label="Search audits by URL" />
            <select className="select" value={band} onChange={(e) => { setBand(e.target.value); setLimit(PAGE); }} aria-label="Filter by score">
              <option value="all">Any score</option><option value="good">Good (80+)</option><option value="fair">Fair (50–79)</option><option value="poor">Poor (under 50)</option>
            </select>
            <select className="select" value={sev} onChange={(e) => { setSev(e.target.value); setLimit(PAGE); }} aria-label="Filter by issues">
              <option value="all">Any issues</option><option value="critical">Has critical issues</option>
            </select>
            <select className="select" value={range} onChange={(e) => { setRange(e.target.value); setLimit(PAGE); }} aria-label="Filter by date">
              <option value="all">Any date</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
            </select>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort audits">
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="best">Highest score</option><option value="worst">Lowest score</option><option value="issues">Most issues</option>
            </select>
            {filtersOn && <button className="btn sm ghost" onClick={reset}>Clear filters</button>}
          </div>

          {data.hiddenCount > 0 && <div style={{ marginBottom: 12 }}><UpgradeNote feature={`Your ${data.hiddenCount} older audit${data.hiddenCount === 1 ? "" : "s"}`}>They are safely stored and open again with a paid plan.</UpgradeNote></div>}
          <div className="faint small" style={{ marginBottom: 6 }}>
            Showing {Math.min(limit, rows.length)} of {rows.length}{filtersOn ? ` matching (${all.length} saved)` : ""}
            {nextOffset != null ? ` · newest ${all.length} of ${data.total} are loaded` : ""}
          </div>

          {rows.length === 0 ? (
            <EmptyState icon="⌕" title="No audits match" action={<button className="btn" onClick={reset}>Clear filters</button>}>Try a different search or filter.</EmptyState>
          ) : (
            <div role="list">
              <div className="list-row head" aria-hidden="true"><span>Website</span><span>Score</span><span>Issues</span><span>Date</span><span /></div>
              {rows.slice(0, limit).map((r) => (
                <div className="list-row" role="listitem" key={r.id}>
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate" title={r.url}>{r.url}</div>
                    {!r.comparable && <Chip kind="neutral">old scoring</Chip>}
                  </div>
                  <span className="score-pill" style={{ color: r.comparable ? scoreTone(r.score).color : "var(--muted)" }}><span className="cell-label">Score</span>{r.score}</span>
                  <span className="muted"><span className="cell-label">Issues</span>{r.issueCount}{r.stats.critical > 0 && <span style={{ color: "var(--crit)" }}> · {r.stats.critical} critical</span>}</span>
                  <span className="faint small">{formatDateTime(r.createdAt)}</span>
                  <div className="actions">
                    <button className="btn sm primary" onClick={() => view(r.id)} disabled={opening === r.id}>{opening === r.id ? "Opening…" : "View report"}</button>
                    <button className="btn sm danger" onClick={() => setConfirm(r)} aria-label={`Delete audit of ${r.hostname}`}>Delete</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {nextOffset != null && (
            <div style={{ textAlign: "center", marginTop: 14 }}>
              <button className="btn" onClick={loadOlder} disabled={older.loading}>{older.loading ? "Loading…" : `Load older audits (${data.total - all.length} more)`}</button>
              {older.error && <div className="notice error" role="alert" style={{ marginTop: 8 }}>✗ {older.error}</div>}
            </div>
          )}
          {rows.length > limit && <div style={{ textAlign: "center", marginTop: 14 }}><button className="btn" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</button></div>}
        </Card>
      )}

      {confirm && (
        <ConfirmDialog title="Delete this audit?" confirmLabel="Delete audit" danger busy={busy} onConfirm={remove} onCancel={() => setConfirm(null)}>
          The audit of <b style={{ color: "var(--text)" }}>{confirm.url}</b> from {formatDateTime(confirm.createdAt)} will be removed permanently. This cannot be undone.
        </ConfirmDialog>
      )}
    </>
  );
}
