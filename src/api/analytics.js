// Cookieless page-view counter and the feedback form. Both are best-effort and never block the app.
// Nothing here sends an ID, cookie or fingerprint: the server only increments a daily counter for a named page
// (see server/growth.js). Visitors who send Do Not Track or Global Privacy Control are not counted at all.
import { API_URL, apiFetch } from "./http";

const TRACKED = /^(home|pricing|audit|signup|login|feedback|seo:[a-z0-9-]{1,60})$/;
const optedOut = () => navigator.doNotTrack === "1" || navigator.globalPrivacyControl === true;

export function trackPageview(page) {
  if (!TRACKED.test(page) || optedOut()) return;
  try {
    fetch(`${API_URL}/api/analytics/pageview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page }),
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  } catch { /* measuring must never break the page */ }
}

export async function sendFeedback({ category, message, rating, contact, page }) {
  const response = await apiFetch(`${API_URL}/api/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, message, rating: rating || undefined, contact: contact || undefined, page }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
  return data;
}
