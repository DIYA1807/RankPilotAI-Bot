// One place that talks to the server with the session cookie (credentials) and the CSRF token.
// Backend URL: set VITE_API_URL in .env (e.g. VITE_API_URL=https://api.yoursite.com) for production
export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

let csrfToken = null;
let onUnauthorized = null;

export const setCsrfToken = (token) => { csrfToken = token || null; };
// Called when the server says the session is gone (expired, signed out elsewhere, password reset).
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

const send = (url, options = {}) => {
  const method = String(options.method || "GET").toUpperCase();
  const headers = { ...options.headers };
  if (method !== "GET" && method !== "HEAD" && csrfToken) headers["X-CSRF-Token"] = csrfToken;
  return fetch(url, { ...options, method, headers, credentials: "include" });
};

export async function apiFetch(url, options) {
  let response = await send(url, options);

  if (response.status === 403) {
    const body = await response.clone().json().catch(() => null);
    if (body?.code === "csrf") {
      // The CSRF token is out of date (for example after a server restart): get a fresh one and retry once.
      try {
        const me = await (await send(`${API_URL}/api/auth/me`)).json();
        if (me?.csrfToken) {
          csrfToken = me.csrfToken;
          response = await send(url, options);
        } else if (me && !me.user) {
          onUnauthorized?.();
        }
      } catch { /* keep the original 403 */ }
    }
  } else if (response.status === 401) {
    const body = await response.clone().json().catch(() => null);
    if (body?.code === "unauthenticated") onUnauthorized?.();
  }
  return response;
}
