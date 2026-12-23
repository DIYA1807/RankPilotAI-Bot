import { apiFetch, API_URL } from "./http"; // sends the session cookie and CSRF token; backend URL is set in http.js
export const API_BASE_URL = API_URL; // shown on the Settings page

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null; // non-JSON response (proxy error page etc.)
  }
}

export async function runSeoAudit(url) {
  const response = await apiFetch(`${API_URL}/api/audit`, {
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
    if (response.status === 402) throw new Error("limit:" + msg); // monthly allowance used up
    throw new Error(msg);
  }

  if (!data) throw new Error("empty:No response from server");
  return data;
}

async function request(path = "", options) {
  const response = await apiFetch(`${API_URL}/api/history${path}`, options);
  const data = await readJson(response);
  if (!response.ok) throw Object.assign(new Error(data?.error || `HTTP ${response.status}`), { code: data?.code, status: response.status, requiredPlan: data?.requiredPlan });
  return data;
}

// ---- AI assistant (the server holds the provider key; nothing secret is ever sent to the browser) ----
async function aiRequest(path, options = {}) {
  let response;
  try {
    response = await apiFetch(`${API_URL}/api/ai${path}`, { ...options, signal: AbortSignal.timeout(90000) });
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

// ---- report activity: only who exported which audit and when (the files are made in the browser) ----
const REPORT_HEADERS = { "Content-Type": "application/json" };
// Never throws: a failed log entry must not break the export the person just made.
export const recordExport = async (auditId, format) => {
  if (!auditId) return false;
  try {
    const response = await apiFetch(`${API_URL}/api/reports`, { method: "POST", headers: REPORT_HEADERS, body: JSON.stringify({ auditId, format }) });
    return response.ok;
  } catch {
    return false;
  }
};
export const getReports = async (limit = 100) => {
  const response = await apiFetch(`${API_URL}/api/reports?limit=${limit}`);
  const data = await readJson(response);
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
};

// ---- dashboard data (read-only, computed by the server from stored audits) ----
export const getStats = () => request("/stats");
export const getHistorySummary = (limit = 500, offset = 0) => request(`/summary?limit=${limit}&offset=${offset}`);
// One stored audit, in the same shape the Audit page uses for a fresh result
export const getAuditById = async (id) => {
  const row = await request(`/${id}`);
  return { ...row.full, auditId: row.id, createdAt: row.createdAt };
};
