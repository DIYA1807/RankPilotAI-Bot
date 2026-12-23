import { useEffect, useState } from "react";
import { runSeoAudit, getComparison } from "../api/claude";
import { validateUrl, friendlyError } from "../utils/validateUrl";

// The audit flow that used to live inside App.jsx. It lives above the pages, so the current
// result survives while you move between pages (for example Audit -> AI Assistant -> Audit).
export function useAudit() {
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [log, setLog] = useState([]);
  const [comparison, setComparison] = useState(null);
  const [comparisonLocked, setComparisonLocked] = useState(false); // the plan does not include comparison

  const addLog = (msg) => setLog((prev) => [...prev, msg]);

  useEffect(() => {
    setComparison(null);
    setComparisonLocked(false);
    if (!result?.auditId) return undefined;
    let active = true;
    getComparison(result.auditId)
      .then((d) => active && setComparison(d.comparison))
      .catch((err) => { if (err.code === "plan_required") setComparisonLocked(true); else console.error("Could not compare:", err); });
    return () => { active = false; };
  }, [result?.auditId]);

  const run = async () => {
    const validation = validateUrl(url);
    if (!validation.ok) { setUrlError(validation.msg); return null; }

    const cleanUrl = validation.normalized;
    setLoading(true);
    setResult(null);
    setError(null);
    setUrlError(null);
    setLog([]);

    try {
      addLog("⟳ Initializing Rankpilot engine...");
      addLog(`⟳ Target: ${cleanUrl}`);
      addLog("⟳ Fetching the page and running SEO checks...");

      const data = await runSeoAudit(cleanUrl);

      addLog("✓ Analysis complete");
      addLog(`✓ Issues found: ${data.issues.length}`);
      addLog(`✓ SEO Score: ${data.score}/100`);

      setResult(data);
      return data;
    } catch (err) {
      const friendly = friendlyError(err);
      addLog("✗ " + friendly.message);
      setError(friendly);
      return null;
    } finally {
      setLoading(false);
    }
  };

  // Show a stored audit (from History, Reports or Overview)
  const open = (full) => {
    setResult(full);
    setUrl(full.url);
    setLog([]);
    setError(null);
    setUrlError(null);
  };

  // Signed out or another account signed in: drop the result so it is not shown to the next person
  const reset = () => {
    setResult(null); setLog([]); setError(null); setUrlError(null); setUrl(""); setComparison(null);
  };

  // An audit was deleted elsewhere: do not keep showing it
  const forget = (ids) => {
    const list = Array.isArray(ids) ? ids : [ids];
    if (result?.auditId && list.includes(result.auditId)) { setResult(null); setLog([]); }
  };

  return {
    url, setUrl: (v) => { setUrl(v); if (urlError) setUrlError(null); },
    urlError, loading, result, error, log, comparison, comparisonLocked, run, open, forget, reset,
  };
}
