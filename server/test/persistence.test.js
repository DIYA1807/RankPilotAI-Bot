// Data must survive a real restart of the backend: the server process is stopped and started again.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const PORT = 5077;
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER_DIR = fileURLToPath(new URL("..", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-persist-"));
const DB_PATH = path.join(tmp, "audits.db");
const PW = "Str0ngPassw0rd!";

const running = new Set();
after(() => { for (const p of running) p.kill("SIGKILL"); }); // a failed assertion must never leave a server behind

async function startServer() {
  const proc = spawn(process.execPath, ["--no-warnings", "index.js"], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DB_PATH, TRUST_PROXY: "1", GROQ_API_KEY: "", NODE_ENV: "development" },
  });
  running.add(proc);
  proc.once("exit", () => running.delete(proc));
  let output = "";
  proc.stdout.on("data", (d) => { output += d; });
  proc.stderr.on("data", (d) => { output += d; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output}`)), 15000);
    const check = setInterval(() => {
      if (output.includes("Server running")) { clearInterval(check); clearTimeout(timer); resolve(); }
    }, 50);
    proc.on("exit", () => { clearInterval(check); clearTimeout(timer); reject(new Error(`server exited early:\n${output}`)); });
  });
  return {
    output: () => output,
    stop: () => new Promise((resolve) => { proc.removeAllListeners("exit"); proc.once("exit", resolve); proc.kill("SIGTERM"); }),
  };
}

let ip = 0;
async function call(method, route, { body, session } = {}) {
  const headers = { "x-forwarded-for": `10.70.0.${(ip++ % 250) + 1}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf) headers["x-csrf-token"] = session.csrf;
  const res = await fetch(`${BASE}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, res };
}

const issue = (id, severity) => ({ id, severity, category: "Meta", title: id, description: "d", fix: "f" });
const extracted = (extra) => ({ title: "Acme", metaDescription: "x".repeat(120), canonical: "https://persist.test/", ogTitle: "a", ogDescription: "b", ogImage: "c", twitterCard: "s", viewport: "w", h1Count: 1, imagesWithoutAlt: 0, hasSchema: true, isHttps: true, ...extra });

test("accounts, sessions, audits, comparisons and reports all survive restarting the backend", async () => {
  // ---- first run: create everything ----
  let server = await startServer();
  assert.match(server.output(), /Applied migration 5/); // a new database is created and migrated on first start
  const reg = await call("POST", "/api/auth/register", { body: { name: "Persist Tester", email: "persist@example.com", password: PW } });
  assert.equal(reg.status, 201);
  const session = { cookie: reg.res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: reg.json.csrfToken };
  { // history comparison is a Pro feature: give this account Business directly in the database file
    const d = new DatabaseSync(DB_PATH);
    const t = new Date().toISOString();
    d.prepare(`INSERT INTO subscriptions (user_id, plan, status, billing_cycle, currency, amount_paid, provider, started_at, current_period_start, current_period_end, created_at, updated_at)
      VALUES (?, 'business', 'active', 'monthly', 'INR', 0, 'manual', ?, ?, ?, ?, ?)`).run(reg.json.user.id, t, t, new Date(Date.now() + 30 * 86400000).toISOString(), t, t);
    d.close();
  }
  assert.equal((await call("PATCH", "/api/auth/profile", { session, body: { name: "Persist Tester", company: "Acme" } })).status, 200);

  // audits come from the audit engine in real use; here two are written straight into the database
  const writer = new DatabaseSync(DB_PATH);
  writer.exec("PRAGMA busy_timeout = 5000");
  const add = (score, ex) => Number(writer.prepare(
    `INSERT INTO audits (user_id, url, hostname, score, score_method, issue_count, critical_count, warning_count, info_count, created_at, result)
     VALUES (?, 'https://persist.test/', 'persist.test', ?, 'deterministic-v1', 0, 0, 0, 0, ?, ?)`)
    .run(reg.json.user.id, score, new Date().toISOString(), JSON.stringify({ url: "https://persist.test/", score, issues: [issue("x", "info")], passed: ["ok"], scoreMethod: "deterministic-v1", extracted: ex })).lastInsertRowid);
  const first = add(40, extracted({ title: "" }));
  const second = add(80, extracted({}));
  writer.close();
  assert.equal((await call("POST", "/api/reports", { session, body: { auditId: second, format: "pdf" } })).status, 201);
  await server.stop();

  // ---- second run: everything is still there ----
  server = await startServer();
  assert.doesNotMatch(server.output(), /Applied migration/); // nothing left to migrate
  const me = await call("GET", "/api/auth/me", { session });
  assert.equal(me.json.user.email, "persist@example.com");
  assert.equal(me.json.user.company, "Acme"); // profile
  assert.equal(me.json.csrfToken, session.csrf); // the old session is still valid

  const summary = (await call("GET", "/api/history/summary", { session })).json;
  assert.deepEqual(summary.audits.map((a) => a.id), [second, first]);
  const cmp = (await call("GET", `/api/history/${second}/compare`, { session })).json.comparison;
  assert.deepEqual([cmp.previousScore, cmp.scoreChange, cmp.resolved], [40, 40, ["Missing title"]]);
  assert.equal((await call("GET", "/api/reports", { session })).json.total, 1);
  assert.equal((await call("GET", "/api/history/stats", { session })).json.totals.audits, 2);

  // signing out and in again after the restart still shows the history
  await call("POST", "/api/auth/logout", { session });
  const login = await call("POST", "/api/auth/login", { body: { email: "persist@example.com", password: PW } });
  assert.equal(login.status, 200); // the stored password hash still verifies
  const session2 = { cookie: login.res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), csrf: login.json.csrfToken };
  assert.equal((await call("GET", "/api/history/summary", { session: session2 })).json.total, 2);

  // a deletion is also permanent
  assert.equal((await call("DELETE", `/api/history/${first}`, { session: session2 })).status, 200);
  await server.stop();

  // ---- third run ----
  server = await startServer();
  const after = (await call("GET", "/api/history/summary", { session: session2 })).json;
  assert.deepEqual(after.audits.map((a) => a.id), [second]);
  assert.equal((await call("GET", `/api/history/${first}`, { session: session2 })).status, 404);
  assert.equal((await call("GET", `/api/history/${second}/compare`, { session: session2 })).json.comparison, null);
  await server.stop();
});

after(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps files open for a moment */ }
});
