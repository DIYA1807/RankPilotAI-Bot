// Account endpoints (/api/auth/*). The session lives in an HttpOnly cookie the browser handles itself;
// the only thing kept in JavaScript is the CSRF token, which is not a secret login credential.
import { apiFetch, API_URL, setCsrfToken } from "./http";

async function call(method, path, body) {
  let response;
  try {
    response = await apiFetch(`${API_URL}/api/auth${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error("Can't reach the RankPilot server. Make sure it is running."), { code: "network" });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || `HTTP ${response.status}`), { code: data?.code || "error", status: response.status });
  return data;
}

export async function fetchMe() {
  const data = await call("GET", "/me");
  setCsrfToken(data.csrfToken);
  return data.user; // null when signed out
}

export async function signUp(details) {
  const data = await call("POST", "/register", details);
  setCsrfToken(data.csrfToken);
  return data.user;
}

export async function signIn(email, password) {
  const data = await call("POST", "/login", { email, password });
  setCsrfToken(data.csrfToken);
  return data.user;
}

export async function signOut() {
  try {
    await call("POST", "/logout");
  } finally {
    setCsrfToken(null);
  }
}

export const saveProfile = (details) => call("PATCH", "/profile", details).then((d) => d.user);
export const changePassword = (currentPassword, newPassword) => call("POST", "/change-password", { currentPassword, newPassword });
export const requestPasswordReset = (email) => call("POST", "/forgot", { email });
export const resetPassword = (token, newPassword) => call("POST", "/reset", { token, newPassword });
