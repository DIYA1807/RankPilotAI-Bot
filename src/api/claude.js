// Backend URL: set VITE_API_URL in .env (e.g. VITE_API_URL=https://api.yoursite.com) for production
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
export const API_BASE_URL = API_URL; // shown on the Settings page

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null; // non-JSON response (proxy error page etc.)
  }
}

export async function runSeoAudit(url) {
  const response = await fetch(`${API_URL}/api/audit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url }),
  });

  const data = await readJson(response);

  if (!response.ok) {
    const msg = data?.error || `HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) throw new Error("auth:" + msg);
    if (response.status === 429) throw new Error("ratelimit:" + msg);
    throw new Error(msg);
  }

  if (!data) throw new Error("empty:No response from server");
  return data;
}

async function request(path = "", options) {
  const response = await fetch(`${API_URL}/api/history${path}`, options);
  const data = await readJson(response);
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}

// ---- AI assistant (the server holds the provider key; nothing secret is ever sent to the browser) ----
async function aiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}/api/ai${path}`, { ...options, signal: AbortSignal.timeout(90000) });
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    throw Object.assign(new Error(timedOut ? "The AI took too long to answer. Try again." : "Could not reach the server."), { code: timedOut ? "ai_timeout" : "network" });
  }
  const data = await readJson(response);
  if (!response.ok) throw Object.assign(new Error(data?.error || `HTTP ${response.status}`), { code: data?.code || "error", setup: data?.setup });
  if (!data) throw Object.assign(new Error("No response from server"), { code: "error" });
  return data;
}

export const getAiStatus = () => aiRequest("/status");
export const runAi = (feature, body) =>
  aiRequest(`/${feature}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const getHistory = () => request();
export const deleteHistoryItem = (id) => request(`/${id}`, { method: "DELETE" });
export const getComparison = (id) => request(`/${id}/compare`);

// ---- dashboard data (read-only, computed by the server from stored audits) ----
export const getStats = () => request("/stats");
export const getHistorySummary = (limit = 500) => request(`/summary?limit=${limit}`);
// One stored audit, in the same shape the Audit page uses for a fresh result
export const getAuditById = async (id) => {
  const row = await request(`/${id}`);
  return { ...row.full, auditId: row.id, createdAt: row.createdAt };
};
