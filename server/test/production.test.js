// Production readiness: configuration checks, safe request logging, backups and restore, and a real
// production-mode server (health check, HTTPS guard, clean shutdown, refusing to start unsafely).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { checkProductionConfig } from "../utils/prodChecks.js";
import { requestLog, safePath } from "../utils/requestLog.js";
import { createBackup, pruneBackups, listBackups, verifyBackup, restoreDatabase, startAutoBackup } from "../utils/autoBackup.js";
import { runMigrations } from "../migrate.js";

const SERVER_DIR = fileURLToPath(new URL("..", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-prod-"));
const running = new Set();
after(() => { for (const p of running) p.kill("SIGKILL"); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------------- configuration checks ----------------

const good = { NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com", DB_PATH: "/data/rankpilot.db", TRUST_PROXY: "1", BACKUP_DIR: "/data/backups" };

test("outside production nothing is checked", () => {
  assert.deepEqual(checkProductionConfig({ NODE_ENV: "development" }), { errors: [], warnings: [] });
});

test("a complete production configuration has no errors and no warnings", () => {
  assert.deepEqual(checkProductionConfig(good), { errors: [], warnings: [] });
});

test("production refuses a missing database path (temporary filesystem), missing origins and missing proxy setting", () => {
  const { errors } = checkProductionConfig({ NODE_ENV: "production" });
  assert.equal(errors.length, 3);
  assert.match(errors.join("\n"), /ALLOWED_ORIGINS is required/);
  assert.match(errors.join("\n"), /DB_PATH is required/);
  assert.match(errors.join("\n"), /TRUST_PROXY is required/);
});

test("ALLOW_EPHEMERAL_DB downgrades the database error to a loud warning", () => {
  const r = checkProductionConfig({ ...good, DB_PATH: "", ALLOW_EPHEMERAL_DB: "true" });
  assert.equal(r.errors.length, 0);
  assert.match(r.warnings.join("\n"), /ERASED on every redeploy/);
});

test("wildcard origins and bad TRUST_PROXY values are errors; http and relative paths are warnings", () => {
  assert.match(checkProductionConfig({ ...good, ALLOWED_ORIGINS: "*" }).errors.join(), /must not be "\*"/);
  assert.match(checkProductionConfig({ ...good, TRUST_PROXY: "yes" }).errors.join(), /whole number/);
  const w = checkProductionConfig({ ...good, ALLOWED_ORIGINS: "http://staging.example.com,https://app.example.com/", DB_PATH: "data/x.db" }).warnings.join("\n");
  assert.match(w, /non-HTTPS origin/);
  assert.match(w, /ends with "\/"/);
  assert.match(w, /relative path/);
});

test("config messages never contain secret values", () => {
  const out = JSON.stringify(checkProductionConfig({ NODE_ENV: "production", RAZORPAY_KEY_SECRET: "s3cr3t-value", GROQ_API_KEY: "gsk_secret" }));
  assert.ok(!out.includes("s3cr3t-value") && !out.includes("gsk_secret"));
});

// ---------------- request log ----------------

test("request log writes method, path, status and time only; query strings, tokens and cookies never appear", () => {
  const lines = [];
  const mw = requestLog({ NODE_ENV: "production" }, (l) => lines.push(l));
  const listeners = {};
  const req = { method: "GET", baseUrl: "/api/reports", path: "/abcdefghijklmnopqrstuvwxyz0123456789", url: "/x?token=SECRET", headers: { cookie: "rp_session=SECRETCOOKIE" } };
  const res = { statusCode: 200, on: (e, f) => { listeners[e] = f; } };
  mw(req, res, () => {});
  listeners.finish();
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.method, "GET");
  assert.equal(entry.path, "/api/reports/:redacted");
  assert.equal(entry.status, 200);
  assert.equal(typeof entry.ms, "number");
  assert.ok(!lines[0].includes("SECRET"));
  assert.equal(safePath("/api/history/12"), "/api/history/12");
});

test("request log is off in development unless LOG_REQUESTS=true, and never logs /health", () => {
  const lines = [];
  let called = false;
  requestLog({ NODE_ENV: "development" }, (l) => lines.push(l))({}, { on: () => { throw new Error("should not listen"); } }, () => { called = true; });
  assert.ok(called && lines.length === 0);
  const on = requestLog({ LOG_REQUESTS: "true" }, (l) => lines.push(l));
  const l = {};
  on({ method: "GET", baseUrl: "", path: "/health" }, { statusCode: 200, on: (e, f) => { l[e] = f; } }, () => {});
  l.finish();
  assert.equal(lines.length, 0);
});

// ---------------- backups and restore ----------------

function realisticDb(file) {
  const db = new DatabaseSync(file);
  runMigrations(db, { log: () => {} });
  db.exec("CREATE TABLE marker (v TEXT)");
  return db;
}
const markers = (file) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare("SELECT v FROM marker ORDER BY rowid").all().map((r) => r.v); } finally { d.close(); } };

test("backup is a verified copy, listed newest first, and old ones are pruned", () => {
  const dir = path.join(tmp, "b1");
  const db = realisticDb(path.join(tmp, "b1.db"));
  db.exec("INSERT INTO marker VALUES ('one')");
  const files = [0, 1, 2, 3].map((i) => createBackup(db, dir, new Date(Date.UTC(2026, 11, 24, 10, 0, i))));
  assert.equal(listBackups(dir).length, 4);
  assert.equal(listBackups(dir)[0], files[3]);
  assert.match(path.basename(files[0]), /^rankpilot-20261224-100000\.db$/);
  assert.ok(verifyBackup(files[0]).migrations >= 4);
  assert.deepEqual(markers(files[0]), ["one"]);
  assert.equal(pruneBackups(dir, 2), 2);
  assert.deepEqual(listBackups(dir), [files[3], files[2]]);
  assert.equal(pruneBackups(dir, 0), 1, "at least the newest backup is always kept");
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 0);
  if (process.platform !== "win32") assert.equal(fs.statSync(files[3]).mode & 0o077, 0, "backups are private to the server user");
  db.close();
});

test("restore: backup, change the data, restore, and the old data is back (current database kept aside)", () => {
  const dbFile = path.join(tmp, "r1.db");
  const db = realisticDb(dbFile);
  db.exec("INSERT INTO marker VALUES ('before')");
  const backup = createBackup(db, path.join(tmp, "r1-backups"));
  db.exec("INSERT INTO marker VALUES ('after-the-mistake')");
  db.close();
  assert.deepEqual(markers(dbFile), ["before", "after-the-mistake"]);

  const result = restoreDatabase({ backup, dbPath: dbFile, now: new Date(Date.UTC(2026, 11, 24, 11, 0, 0)) });
  assert.deepEqual(markers(dbFile), ["before"]);
  assert.ok(result.migrations >= 4);
  assert.equal(result.saved.length, 1);
  assert.deepEqual(markers(result.saved[0]), ["before", "after-the-mistake"], "the pre-restore database is kept, so a restore can be undone");
  assert.equal(verifyBackup(dbFile).migrations, result.migrations);
});

test("restore refuses a corrupt or foreign file and leaves the current database untouched", () => {
  const dbFile = path.join(tmp, "r2.db");
  const db = realisticDb(dbFile);
  db.exec("INSERT INTO marker VALUES ('keep-me')");
  db.close();
  const garbage = path.join(tmp, "garbage.db");
  fs.writeFileSync(garbage, "this is not a database ".repeat(100));
  assert.throws(() => restoreDatabase({ backup: garbage, dbPath: dbFile }));
  const empty = new DatabaseSync(path.join(tmp, "no-migrations.db")); // valid SQLite, but not a RankPilot database
  empty.close();
  assert.throws(() => restoreDatabase({ backup: path.join(tmp, "no-migrations.db"), dbPath: dbFile }));
  assert.deepEqual(markers(dbFile), ["keep-me"]);
});

test("scheduled backup runs, logs without secrets, and does nothing without BACKUP_DIR", async () => {
  assert.equal(startAutoBackup({ db: null, dir: "" }), null);
  const dir = path.join(tmp, "sched");
  const db = realisticDb(path.join(tmp, "sched.db"));
  const logs = [];
  const job = startAutoBackup({ db, dir, intervalHours: 24, keep: 3, firstRunDelayMs: 20, log: { log: (m) => logs.push(m), error: (m) => logs.push(m) } });
  await new Promise((r) => setTimeout(r, 400));
  job.stop();
  assert.equal(listBackups(dir).length, 1);
  assert.ok(logs.some((l) => /\[backup\] wrote rankpilot-/.test(l)));
  // a failing backup is reported, not thrown
  const broken = startAutoBackup({ db: { prepare: () => { throw new Error("disk full"); } }, dir: path.join(tmp, "sched2"), log: { log: () => {}, error: (m) => logs.push(m) } });
  assert.equal(broken.runNow(), null);
  broken.stop();
  assert.ok(logs.some((l) => /FAILED: disk full/.test(l)));
  db.close();
});

// ---------------- a real production-mode server ----------------

function run(env) {
  const base = { ...process.env, HOST: "127.0.0.1", GROQ_API_KEY: "", NODE_ENV: "production" };
  delete base.DB_PATH; delete base.BACKUP_DIR; delete base.ALLOWED_ORIGINS; delete base.TRUST_PROXY;
  const proc = spawn(process.execPath, ["--no-warnings", "index.js"], { cwd: SERVER_DIR, env: { ...base, ...env } });
  running.add(proc);
  let output = "";
  proc.stdout.on("data", (d) => { output += d; });
  proc.stderr.on("data", (d) => { output += d; });
  const exited = new Promise((resolve) => proc.once("exit", (code, signal) => { running.delete(proc); resolve({ code, signal }); }));
  const started = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no start:\n${output}`)), 15000);
    const check = setInterval(() => { if (output.includes("Server running")) { clearInterval(check); clearTimeout(timer); resolve(); } }, 50);
    exited.then(() => { clearInterval(check); clearTimeout(timer); resolve(); });
  });
  return { proc, output: () => output, exited, started };
}

test("production server will not start without DB_PATH, and says why", async () => {
  const s = run({ PORT: "5086", ALLOWED_ORIGINS: "https://app.example.com", TRUST_PROXY: "1" });
  await Promise.race([s.exited, s.started]); // a server that wrongly starts must fail the test, not hang it
  const startedAnyway = s.output().includes("Server running");
  if (startedAnyway) s.proc.kill("SIGKILL");
  assert.ok(!startedAnyway, "the server started without DB_PATH");
  const { code } = await s.exited;
  assert.notEqual(code, 0);
  assert.match(s.output(), /DB_PATH is required/);
});

test("production server: health works over plain HTTP, the app demands HTTPS, logs are clean, SIGTERM exits cleanly", async () => {
  const dbPath = path.join(tmp, "live.db");
  const backups = path.join(tmp, "live-backups");
  const s = run({ PORT: "5087", ALLOWED_ORIGINS: "https://app.example.com", TRUST_PROXY: "1", DB_PATH: dbPath, BACKUP_DIR: backups });
  await s.started;
  const base = "http://127.0.0.1:5087";

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.status, "ok");
  assert.equal(body.db, "ok");
  assert.deepEqual(Object.keys(body).sort(), ["db", "status", "uptimeSeconds"], "health reveals nothing else");
  assert.equal((await fetch(`${base}/api/health`)).status, 200);

  assert.equal((await fetch(`${base}/api/auth/config?secret=abc123`)).status, 426, "plain HTTP without X-Forwarded-Proto is refused");
  const viaProxy = await fetch(`${base}/api/auth/config?secret=abc123`, { headers: { "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9" } });
  assert.equal(viaProxy.status, 200);
  assert.match(viaProxy.headers.get("strict-transport-security") || "", /max-age/);

  // cross-origin requests from an unlisted site get no CORS permission
  const evil = await fetch(`${base}/api/auth/config`, { headers: { "x-forwarded-proto": "https", origin: "https://evil.example.com" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
  const ok = await fetch(`${base}/api/auth/config`, { headers: { "x-forwarded-proto": "https", origin: "https://app.example.com" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://app.example.com");

  const log = s.output();
  assert.match(log, /"type":"request".*"path":"\/api\/auth\/config".*"status":200/);
  assert.ok(!log.includes("abc123") && !log.includes("203.0.113.9"), "no query strings or IP addresses in the log");
  assert.ok(!log.includes('"path":"/health"'), "health checks are not logged");
  assert.match(log, /\[backup\] every 24h/);

  s.proc.kill("SIGTERM");
  const { code } = await s.exited;
  assert.equal(code, 0);
  assert.match(s.output(), /SIGTERM received: shutting down/);
  assert.ok(fs.existsSync(dbPath));
});
