// Backend URL: set VITE_API_URL in .env (e.g. VITE_API_URL=https://api.yoursite.com) for production
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

export async function runSeoAudit(url) {
  const response = await fetch(`${API_URL}/api/audit`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ url }),
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    // non-JSON response (proxy error page etc.)
  }

  if (!response.ok) {
    const msg = data?.error || `HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) throw new Error("auth:" + msg);
    if (response.status === 429) throw new Error("ratelimit:" + msg);
    throw new Error(msg);
  }

  return data;
}
