import { useState } from "react";
import { API_BASE_URL, getStats, getAiStatus, getHistorySummary, deleteHistoryItem } from "../api/claude";
import { useAsync } from "../hooks/useAsync";
import { version } from "../../package.json";
import { PageHeader, Card, Chip, ConfirmDialog, ErrorState, LoadingBlock } from "../components/ui";

const CHUNK = 20;

// Removes every saved audit, a few at a time. Returns the ids that were deleted.
async function deleteEverything() {
  const removed = [];
  for (let round = 0; round < 25; round += 1) {
    const { audits } = await getHistorySummary(1000);
    if (audits.length === 0) return removed;
    let progress = 0;
    for (let i = 0; i < audits.length; i += CHUNK) {
      const results = await Promise.allSettled(audits.slice(i, i + CHUNK).map((a) => deleteHistoryItem(a.id).then(() => a.id)));
      for (const r of results) if (r.status === "fulfilled") { removed.push(r.value); progress += 1; }
    }
    if (progress === 0) throw new Error("The server refused to delete the audits.");
  }
  return removed;
}

export default function SettingsPage({ onCleared }) {
  const stats = useAsync(getStats, []);
  const ai = useAsync(getAiStatus, []);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const clearAll = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const removed = await deleteEverything();
      onCleared(removed);
      setMessage({ ok: true, text: `Deleted ${removed.length} audit${removed.length === 1 ? "" : "s"}.` });
      stats.reload();
    } catch (err) {
      setMessage({ ok: false, text: `Could not delete everything: ${err.message}` });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const s = stats.data;
  const a = ai.data;
  return (
    <>
      <PageHeader title="Settings" subtitle="Connection, AI provider and your saved data. Server settings are changed in server/.env." />

      <div className="stack">
        <Card title="Server connection">
          <div className="row spread">
            <div><div className="faint small">API address</div><div className="mono">{API_BASE_URL}</div></div>
            {stats.loading && !s ? <span className="muted small"><span className="spinner" /> Checking…</span>
              : stats.error ? <Chip kind="crit">Not reachable</Chip> : <Chip kind="good">Connected</Chip>}
          </div>
          {stats.error && !s && <div style={{ marginTop: 12 }}><ErrorState message={`Can't reach the server: ${stats.error.message}. Check that it is running and that VITE_API_URL is correct.`} onRetry={stats.reload} /></div>}
        </Card>

        <Card title="AI provider">
          {ai.loading && !a && <LoadingBlock label="Checking AI" rows={2} />}
          {ai.error && !a && <ErrorState message={`Could not check the AI setup: ${ai.error.message}`} onRetry={ai.reload} />}
          {a?.configured && (
            <>
              <div className="row"><Chip kind="good">On</Chip><span>{a.provider} · <span className="mono">{a.model}</span></span><Chip kind={a.local ? "good" : "warn"}>{a.local ? "runs locally" : "external service"}</Chip></div>
              <p className="muted small" style={{ marginBottom: 0 }}>{a.privacy}</p>
            </>
          )}
          {a && !a.configured && (
            <>
              <div className="row"><Chip kind="warn">Off</Chip><span className="muted">{a.reason}</span></div>
              <ul className="muted small" style={{ paddingLeft: 18 }}>{(a.setup || []).map((l, i) => <li key={i}>{l}</li>)}</ul>
              <div className="faint small">Audits, history and exports work without AI.</div>
            </>
          )}
        </Card>

        <Card title="Saved data">
          {stats.loading && !s && <LoadingBlock label="Loading" rows={1} />}
          {s && (
            <div className="muted">
              {s.storedAudits} audit{s.storedAudits === 1 ? "" : "s"} saved on the server{s.totals.legacyAudits ? `, ${s.totals.legacyAudits} of them scored by the older AI method` : ""}.
            </div>
          )}
          {message && <div className={`notice ${message.ok ? "ok" : "error"}`} role="status" style={{ marginTop: 12 }}>{message.text}</div>}
          <div style={{ marginTop: 14 }}>
            <button className="btn danger" disabled={!s || s.storedAudits === 0 || busy} onClick={() => setConfirm(true)}>Delete all audit history</button>
          </div>
        </Card>

        <Card title="About">
          <div className="muted">RankPilot AI {version}. Scores come from fixed rules applied to the page HTML. The AI only writes summaries and suggestions, never the score.</div>
        </Card>
      </div>

      {confirm && (
        <ConfirmDialog title="Delete all audit history?" confirmLabel="Delete everything" danger busy={busy} onConfirm={clearAll} onCancel={() => setConfirm(false)}>
          All {s?.storedAudits} saved audits and their reports will be removed from the server permanently. This cannot be undone.
        </ConfirmDialog>
      )}
    </>
  );
}
