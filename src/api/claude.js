// Backend URL: set VITE_API_URL in .env (e.g. VITE_API_URL=https://api.yoursite.com) for production
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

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

export const getHistory = () => request();
export const deleteHistoryItem = (id) => request(`/${id}`, { method: "DELETE" });
export const getComparison = (id) => request(`/${id}/compare`);
