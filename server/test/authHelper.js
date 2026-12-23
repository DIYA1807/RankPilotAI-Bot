// Test helper (not a test): signs a user up against the running test server and makes every later
// fetch() to that server carry the session cookie and CSRF token, like a logged-in browser.
// Rows that were seeded before the app started (no owner yet) are given to this user.
import { DatabaseSync } from "node:sqlite";

export async function signInForTests(base, { dbPath, email = "tester@example.com", plan = "business" } = {}) {
  const realFetch = globalThis.fetch;
  const res = await realFetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "10.200.0.1" },
    body: JSON.stringify({ name: "Test User", email, password: "Str0ngPassw0rd!" }),
  });
  if (res.status !== 201) throw new Error(`test sign-up failed: ${res.status} ${await res.text()}`);
  const { user, csrfToken } = await res.json();
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (dbPath) {
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE audits SET user_id = ? WHERE user_id IS NULL").run(user.id);
    // Older tests exercise paid features, so test users are on Business unless a test asks for plan: "free".
    if (plan !== "free") {
      const t = new Date().toISOString();
      db.prepare(`INSERT INTO subscriptions (user_id, plan, status, billing_cycle, currency, amount_paid, provider, started_at, current_period_start, current_period_end, created_at, updated_at)
        VALUES (?, ?, 'active', 'monthly', 'INR', 0, 'manual', ?, ?, ?, ?, ?)`).run(user.id, plan, t, t, new Date(Date.now() + 30 * 86400000).toISOString(), t, t);
    }
    db.close();
  }
  globalThis.fetch = (url, opts = {}) => {
    if (!String(url).startsWith(base)) return realFetch(url, opts);
    const headers = new Headers(opts.headers);
    if (!headers.has("cookie")) headers.set("cookie", cookie);
    if (!headers.has("x-csrf-token")) headers.set("x-csrf-token", csrfToken);
    return realFetch(url, { ...opts, headers });
  };
  return { user, cookie, csrfToken, realFetch };
}
