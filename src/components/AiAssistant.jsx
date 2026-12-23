import { useEffect, useRef, useState } from "react";
import { getAiStatus, runAi } from "../api/claude";
import { useHasFeature } from "../hooks/useBilling";
import { UpgradeNote } from "./PlanUi";

const AI = "#a78bfa";
const SEV = { critical: "#f87171", warning: "#fbbf24", info: "#38bdf8" };
const LEVEL = { high: "#f87171", medium: "#fbbf24", low: "#38bdf8" };
const EFFORT = { low: "#34d399", medium: "#fbbf24", high: "#f87171" };
const LENGTH = { ok: "#34d399", short: "#fbbf24", long: "#fbbf24" };

const TABS = [
  { id: "fix-assistant", label: "Fix assistant", blurb: "Explains each audit finding in plain language and suggests a fix written for this page.", keyword: false },
  { id: "titles", label: "Title ideas", blurb: "Several meta title options based on what the page actually says.", keyword: true },
  { id: "descriptions", label: "Description ideas", blurb: "Several meta description options based on the page's real content.", keyword: true },
  { id: "content-analysis", label: "Content analysis", blurb: "Readability, keyword use, headings and content gaps. Numbers are measured; comments are AI.", keyword: true },
  { id: "plan", label: "Improvement plan", blurb: "One prioritised to-do list that combines the audit findings with the content analysis.", keyword: true },
];

const box = { background: "#111826", border: "1px solid #1f2a3d", borderRadius: "6px", padding: "12px 16px" };
const label = { color: "#8f9ab0", fontSize: "10px", letterSpacing: "1px", marginBottom: "6px" };
const chip = (color) => ({ color, border: `1px solid ${color}44`, borderRadius: "3px", padding: "2px 7px", fontSize: "10px", textTransform: "uppercase" });

function CopyButton({ text, name = "COPY" }) {
  const [state, setState] = useState("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      try { // non-secure pages / older browsers
        const area = Object.assign(document.createElement("textarea"), { value: text });
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        setState(ok ? "done" : "failed");
      } catch { setState("failed"); }
    }
    setTimeout(() => setState("idle"), 1600);
  };
  const color = state === "failed" ? "#f87171" : "#34d399";
  return (
    <button onClick={copy} aria-label={`${name} to clipboard`} style={{ background: "transparent", color, border: `1px solid ${color}55`, borderRadius: "4px", padding: "3px 9px", fontSize: "10px", fontFamily: "inherit", cursor: "pointer", whiteSpace: "nowrap" }}>
      {state === "done" ? "✓ COPIED" : state === "failed" ? "COPY FAILED" : name}
    </button>
  );
}

const Snippet = ({ code }) => (
  <div style={{ position: "relative", marginTop: "8px" }}>
    <pre style={{ background: "#0e1420", color: "#7dd3fc", fontSize: "11px", fontFamily: "monospace", padding: "10px 12px", paddingRight: "70px", borderRadius: "4px", overflowX: "auto", whiteSpace: "pre-wrap", border: "1px solid #1e3a5a", margin: 0 }}>{code}</pre>
    <div style={{ position: "absolute", top: "6px", right: "6px" }}><CopyButton text={code} /></div>
  </div>
);

function FixResults({ data }) {
  const groups = ["critical", "warning", "info"].map((s) => [s, data.items.filter((i) => i.severity === s)]).filter(([, items]) => items.length);
  if (!groups.length) return <div style={{ color: "#34d399", fontSize: "12px" }}>✓ The audit found nothing to fix on this page.</div>;
  return (
    <div>
      {groups.map(([sev, items]) => (
        <div key={sev} style={{ marginBottom: "14px" }}>
          <div style={{ color: SEV[sev], fontSize: "11px", letterSpacing: "1px", marginBottom: "8px" }}>{sev.toUpperCase()} · {items.length}</div>
          {items.map((i) => (
            <div key={i.id} style={{ ...box, borderLeft: `3px solid ${SEV[sev]}`, marginBottom: "8px" }}>
              <div style={{ color: "#e0e0e0", fontSize: "13px", marginBottom: "6px" }}>{i.title}</div>
              <p style={{ color: "#aaa", fontSize: "12px", lineHeight: "1.7", margin: "0 0 8px" }}>{i.explanation}</p>
              <div style={{ background: "#0a1a10", border: "1px solid #34d39922", borderRadius: "4px", padding: "8px 12px" }}>
                <span style={{ color: "#34d399", fontSize: "11px" }}>✦ FOR THIS PAGE: </span>
                <span style={{ color: "#ccc", fontSize: "11px", lineHeight: "1.7" }}>{i.recommendation}</span>
              </div>
              {i.snippet && <Snippet code={i.snippet} />}
            </div>
          ))}
        </div>
      ))}
      {data.unexplained?.length > 0 && <div style={{ color: "#8f9ab0", fontSize: "11px" }}>{data.unexplained.length} finding(s) got no AI explanation. Their standard fixes are in the issue list above.</div>}
    </div>
  );
}

function MetaResults({ data, unit }) {
  return (
    <div>
      {data.current && (
        <div style={{ ...box, marginBottom: "10px" }}>
          <div style={label}>CURRENT {unit.toUpperCase()} · {data.current.length} CHARACTERS</div>
          <div style={{ color: "#aaa", fontSize: "12px", lineHeight: "1.7" }}>{data.current.text}</div>
        </div>
      )}
      {data.suggestions.map((s, i) => (
        <div key={i} style={{ ...box, borderLeft: `3px solid ${AI}`, marginBottom: "8px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "flex-start" }}>
            <div style={{ color: "#e0e0e0", fontSize: "13px", lineHeight: "1.6" }}>{s.text}</div>
            <CopyButton text={s.text} />
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", marginTop: "8px", flexWrap: "wrap" }}>
            <span style={chip(LENGTH[s.status])}>{s.length} characters{s.status === "ok" ? "" : ` · ${s.status}`}</span>
            {s.reason && <span style={{ color: "#8f9ab0", fontSize: "11px" }}>{s.reason}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

const Fact = ({ name, value, note }) => (
  <div style={{ ...box, flex: "1 1 150px" }}>
    <div style={label}>{name}</div>
    <div style={{ color: "#fff", fontSize: "18px", fontWeight: "bold" }}>{value}</div>
    {note && <div style={{ color: "#8590a3", fontSize: "10px", marginTop: "4px", lineHeight: "1.5" }}>{note}</div>}
  </div>
);

const Bullets = ({ items }) => items?.length ? <ul style={{ margin: "4px 0 0", paddingLeft: "18px", color: "#aaa", fontSize: "12px", lineHeight: "1.8" }}>{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : null;

function ContentResults({ data }) {
  const { metrics: m, analysis: a } = data;
  const r = m.readability;
  const k = m.keywordUsage;
  const yes = (v) => (v ? "✓" : "✗");
  return (
    <div>
      <div style={{ color: "#34d399", fontSize: "11px", letterSpacing: "1px", marginBottom: "8px" }}>MEASURED FROM THE PAGE</div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" }}>
        <Fact name="WORDS" value={m.wordCount.toLocaleString()} note={m.thinContent ? "Under 300 words: thin content" : null} />
        <Fact name="READABILITY" value={r.fleschReadingEase ?? "n/a"} note={r.fleschReadingEase != null ? `Flesch score, ${r.label}` : r.note} />
        <Fact name="HEADINGS" value={m.headings.length} note={`${m.headings.filter((h) => h.level === 2).length} H2 · ${m.headings.filter((h) => h.level === 3).length} H3`} />
      </div>
      {k && (
        <div style={{ ...box, marginBottom: "10px", fontSize: "12px", color: "#aaa", lineHeight: "1.8" }}>
          <div style={label}>KEYWORD "{k.keyword}" ON THIS PAGE</div>
          Title {yes(k.inTitle)} · Description {yes(k.inMetaDescription)} · H1 {yes(k.inH1)} · URL {yes(k.inUrl)} · First 100 words {yes(k.inFirst100Words)} · Used {k.occurrences}× ({k.densityPercent}% of words)
        </div>
      )}
      {m.topTerms.length > 0 && (
        <div style={{ ...box, marginBottom: "14px" }}>
          <div style={label}>MOST USED WORDS</div>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>{m.topTerms.map((t) => <span key={t.term} style={chip("#888")}>{t.term} · {t.count}</span>)}</div>
        </div>
      )}

      <div style={{ color: AI, fontSize: "11px", letterSpacing: "1px", marginBottom: "8px" }}>✦ AI COMMENTS</div>
      {a.summary && <div style={{ ...box, borderLeft: `3px solid ${AI}`, marginBottom: "8px", color: "#ccc", fontSize: "12px", lineHeight: "1.7" }}>{a.summary}</div>}
      {[
        ["READABILITY", a.readability.assessment, a.readability.suggestions],
        ["KEYWORD USE", a.keywordRelevance.assessment, a.keywordRelevance.observations],
        ["HEADING STRUCTURE", a.headingStructure.assessment, a.headingStructure.suggestions],
      ].filter(([, text, list]) => text || list.length).map(([name, text, list]) => (
        <div key={name} style={{ ...box, marginBottom: "8px" }}>
          <div style={label}>{name}</div>
          {text && <div style={{ color: "#bbb", fontSize: "12px", lineHeight: "1.7" }}>{text}</div>}
          <Bullets items={list} />
        </div>
      ))}
      {(a.contentQuality.strengths.length > 0 || a.contentQuality.weaknesses.length > 0) && (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
          <div style={{ ...box, flex: "1 1 240px" }}><div style={{ ...label, color: "#34d399" }}>STRENGTHS</div><Bullets items={a.contentQuality.strengths} /></div>
          <div style={{ ...box, flex: "1 1 240px" }}><div style={{ ...label, color: "#fbbf24" }}>WEAKNESSES</div><Bullets items={a.contentQuality.weaknesses} /></div>
        </div>
      )}
      {a.missingOpportunities.length > 0 && (
        <div style={{ ...box, marginBottom: "8px" }}>
          <div style={label}>CONTENT OPPORTUNITIES</div>
          {a.missingOpportunities.map((o, i) => <div key={i} style={{ fontSize: "12px", lineHeight: "1.7", color: "#aaa", marginTop: "4px" }}><span style={{ color: "#e0e0e0" }}>{o.topic}</span> — {o.why}</div>)}
        </div>
      )}
      {a.improvements.map((o, i) => (
        <div key={i} style={{ ...box, borderLeft: `3px solid ${LEVEL[o.priority]}`, marginBottom: "8px" }}>
          <span style={chip(LEVEL[o.priority])}>{o.priority} priority</span>
          <div style={{ color: "#e0e0e0", fontSize: "12px", margin: "8px 0 4px" }}>{o.action}</div>
          <div style={{ color: "#888", fontSize: "11px", lineHeight: "1.6" }}>{o.reason}</div>
        </div>
      ))}
      <div style={{ color: "#8590a3", fontSize: "11px", marginTop: "8px" }}>{data.notMeasured}</div>
    </div>
  );
}

function PlanResults({ data, issuesById }) {
  return (
    <div>
      {data.summary && <div style={{ ...box, borderLeft: `3px solid ${AI}`, marginBottom: "10px", color: "#ccc", fontSize: "12px", lineHeight: "1.7" }}>{data.summary}</div>}
      {data.steps.map((s) => (
        <div key={s.priority} style={{ ...box, marginBottom: "8px", display: "flex", gap: "14px" }}>
          <div style={{ color: AI, fontSize: "20px", fontWeight: "bold", minWidth: "26px" }}>{s.priority}</div>
          <div style={{ flex: 1 }}>
            <div style={{ color: "#e0e0e0", fontSize: "13px", marginBottom: "6px" }}>{s.title}</div>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" }}>
              <span style={chip(LEVEL[s.impact])}>impact {s.impact}</span>
              <span style={chip(EFFORT[s.effort])}>effort {s.effort}</span>
              {s.relatedIssueIds.map((id) => <span key={id} style={chip(SEV[issuesById[id]?.severity] || "#888")}>{issuesById[id]?.title || id}</span>)}
            </div>
            {s.why && <div style={{ color: "#888", fontSize: "11px", lineHeight: "1.7", marginBottom: "4px" }}>Why: {s.why}</div>}
            <div style={{ color: "#bbb", fontSize: "12px", lineHeight: "1.7" }}>{s.how}</div>
          </div>
        </div>
      ))}
      <div style={{ color: "#8590a3", fontSize: "11px" }}>Impact and effort are the AI's estimates, not measurements, and say nothing about search rankings.</div>
    </div>
  );
}

function SetupCard({ status }) {
  const [intro, ...options] = status.setup || [];
  return (
    <div style={{ ...box, borderLeft: "3px solid #fbbf24" }}>
      <div style={{ color: "#fbbf24", fontSize: "12px", marginBottom: "8px" }}>AI features are switched off on this server</div>
      <div style={{ color: "#888", fontSize: "11px", marginBottom: "8px" }}>{status.reason}</div>
      <div style={{ color: "#aaa", fontSize: "12px", marginBottom: "6px" }}>{intro}</div>
      {options.map((o, i) => <div key={i} style={{ color: "#999", fontSize: "11px", lineHeight: "1.8", marginTop: "4px" }}>• {o}</div>)}
      <div style={{ color: "#8590a3", fontSize: "11px", marginTop: "10px" }}>The audit, history and exports above work without it.</div>
    </div>
  );
}

export default function AiAssistant({ auditId, issues = [] }) {
  const [status, setStatus] = useState({ state: "loading" });
  const [tab, setTab] = useState("fix-assistant");
  const [keyword, setKeyword] = useState("");
  const [runs, setRuns] = useState({});
  const alive = useRef(true);
  const current_audit = useRef(auditId);
  const issuesById = Object.fromEntries(issues.map((i) => [i.id, i]));

  useEffect(() => {
    alive.current = true;
    getAiStatus()
      .then((data) => alive.current && setStatus({ state: "ready", data }))
      .catch((err) => alive.current && setStatus({ state: "error", message: err.message }));
    return () => { alive.current = false; };
  }, []);

  // A new audit means old AI results no longer apply
  useEffect(() => {
    current_audit.current = auditId;
    setRuns({});
  }, [auditId]);

  const generate = async (id, fresh = false) => {
    const forAudit = auditId;
    setRuns((r) => ({ ...r, [id]: { loading: true, data: r[id]?.data, error: null } }));
    try {
      const data = await runAi(id, { auditId, keyword: keyword.trim() || undefined, fresh: fresh || undefined });
      if (alive.current && current_audit.current === forAudit) setRuns((r) => ({ ...r, [id]: { loading: false, data, error: null } }));
    } catch (err) {
      if (alive.current && current_audit.current === forAudit) setRuns((r) => ({ ...r, [id]: { loading: false, data: r[id]?.data, error: err } }));
    }
  };

  const current = TABS.find((t) => t.id === tab);
  const neededFeature = tab === "content-analysis" || tab === "plan" ? "ai_advanced" : "ai_basic";
  const allowed = useHasFeature(neededFeature); // null while loading, false when the plan does not include it
  const run = runs[tab] || {};
  const info = status.data;
  const unavailable = !auditId;

  return (
    <section aria-label="AI assistant" style={{ marginTop: "28px", border: `1px solid ${AI}33`, borderRadius: "10px", padding: "18px 20px", background: "#0e1420" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
        <div>
          <div style={{ color: AI, fontSize: "11px", letterSpacing: "3px" }}>✦ AI ASSISTANT</div>
          <div style={{ color: "#8590a3", fontSize: "11px", marginTop: "3px" }}>Suggestions written by an AI model from this page's audit and content</div>
        </div>
        {info?.configured && <span style={chip(info.local ? "#34d399" : "#fbbf24")}>{info.provider} · {info.model} · {info.local ? "local" : "external"}</span>}
      </div>

      {status.state === "loading" && <div style={{ color: "#8f9ab0", fontSize: "12px" }}>Checking AI setup…</div>}
      {status.state === "error" && <div role="alert" style={{ color: "#f87171", fontSize: "12px" }}>✗ Could not check the AI setup: {status.message}</div>}
      {info && !info.configured && <SetupCard status={info} />}
      {unavailable && info?.configured && <div style={{ color: "#fbbf24", fontSize: "12px" }}>AI features need a saved audit, and this one could not be saved. Run the audit again.</div>}

      {info?.configured && !unavailable && (
        <>
          <div style={{ ...box, marginBottom: "14px", color: "#888", fontSize: "11px", lineHeight: "1.7" }}>
            <span style={{ color: "#ccc" }}>What is sent: </span>{info.privacy} Nothing is sent until you press a Generate button.
          </div>

          <div role="tablist" aria-label="AI tools" style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "14px" }}>
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                style={{ background: tab === t.id ? AI : "#111826", color: tab === t.id ? "#0b0f17" : "#888", border: "1px solid #1f2a3d", borderRadius: "4px", padding: "5px 12px", fontSize: "11px", fontFamily: "inherit", cursor: "pointer", fontWeight: tab === t.id ? "bold" : "normal" }}>
                {t.label}{runs[t.id]?.data ? " ✓" : ""}
              </button>
            ))}
          </div>

          <div role="tabpanel">
            <div style={{ color: "#888", fontSize: "12px", lineHeight: "1.7", marginBottom: "10px" }}>{current.blurb}</div>
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
              {current.keyword && (
                <input value={keyword} maxLength={80} onChange={(e) => setKeyword(e.target.value)} placeholder="Target keyword (optional)" aria-label="Target keyword (optional)"
                  style={{ flex: "1 1 220px", background: "#111826", border: "1px solid #1f2a3d", borderRadius: "6px", color: "#e0e0e0", padding: "9px 12px", fontSize: "12px", fontFamily: "inherit", outline: "none" }} />
              )}
              <button onClick={() => generate(tab, !!run.data)} disabled={run.loading || allowed === false}
                style={{ background: run.loading ? "#1f2a3d" : AI, color: run.loading ? "#7d889c" : "#0b0f17", border: "none", borderRadius: "6px", padding: "9px 20px", fontSize: "12px", fontWeight: "bold", fontFamily: "inherit", cursor: run.loading ? "not-allowed" : "pointer" }}>
                {run.loading ? "GENERATING…" : allowed === false ? "🔒 LOCKED" : run.data ? "↻ REGENERATE" : "✦ GENERATE"}
              </button>
            </div>

            {allowed === false && <div style={{ marginBottom: "12px" }}><UpgradeNote feature={current.label || "This AI feature"} plan={neededFeature === "ai_advanced" ? "Business" : "Pro"} /></div>}
            {run.loading && <div role="status" style={{ color: "#8f9ab0", fontSize: "12px", marginBottom: "10px" }}>The AI is working on this. It can take up to 30 seconds{tab === "plan" ? " (the plan may also run the content analysis)" : ""}.</div>}
            {run.error && (
              <div role="alert" style={{ ...box, borderLeft: "3px solid #f87171", marginBottom: "10px" }}>
                <div style={{ color: "#f87171", fontSize: "12px" }}>✗ {run.error.message}</div>
                {["plan_required", "limit_reached"].includes(run.error.code) && <div style={{ fontSize: "11px", marginTop: "6px" }}><a href="#/pricing" style={{ color: AI }}>See plans</a></div>}
                {run.error.code === "ai_not_configured" && <div style={{ color: "#888", fontSize: "11px", marginTop: "6px" }}>Ask the server administrator to set up an AI provider.</div>}
                {["ai_rate_limited", "ai_timeout", "ai_unavailable", "ai_bad_output", "network"].includes(run.error.code) && <div style={{ color: "#888", fontSize: "11px", marginTop: "6px" }}>Press the button to try again.</div>}
              </div>
            )}

            {run.data && (
              <div>
                <div style={{ color: "#8590a3", fontSize: "10px", marginBottom: "10px" }}>
                  Generated by {run.data.provider} ({run.data.model}){run.data.keyword ? ` for keyword "${run.data.keyword}"` : ""}{run.data.fromCache ? " · saved result: press Regenerate for new ideas" : ""}
                </div>
                {tab === "fix-assistant" && <FixResults data={run.data} />}
                {tab === "titles" && <MetaResults data={run.data} unit="title" />}
                {tab === "descriptions" && <MetaResults data={run.data} unit="description" />}
                {tab === "content-analysis" && <ContentResults data={run.data} />}
                {tab === "plan" && <PlanResults data={run.data} issuesById={issuesById} />}
              </div>
            )}
          </div>

          <div style={{ color: "#7d889c", fontSize: "10px", lineHeight: "1.7", marginTop: "16px" }}>
            AI suggestions can be wrong. Check them against your page before publishing. They are not measurements and do not predict search rankings.
          </div>
        </>
      )}
    </section>
  );
}
