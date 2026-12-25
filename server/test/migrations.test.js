// Database migrations on fresh databases and on databases left behind by earlier phases.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations, migrationStatus, pendingMigrations, MIGRATIONS } from "../migrate.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rankpilot-mig-"));
let n = 0;
const open = () => {
  const file = path.join(tmp, `db${n++}.db`);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON");
  return { db, file };
};
const names = (db, type) => db.prepare("SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'").all(type).map((r) => r.name);
const record = (url, score, issues = [], extra = {}) => JSON.stringify({ url, score, issues, passed: ["ok"], ...extra });
const issue = (severity) => ({ id: severity, severity, category: "Meta", title: "t", description: "d", fix: "f" });

test("a new database gets every table and index, and running again does nothing", () => {
  const { db } = open();
  assert.deepEqual(runMigrations(db), MIGRATIONS.map((m) => m.id));
  for (const t of ["audits", "users", "sessions", "reset_tokens", "reports", "subscriptions", "payments", "webhook_events", "usage_counters", "schema_migrations"]) assert.ok(names(db, "table").includes(t), t);
  for (const i of ["idx_audits_user_id", "idx_audits_user_url", "idx_audits_user_host", "idx_reports_user", "idx_reports_audit", "idx_sessions_user"]) {
    assert.ok(names(db, "index").includes(i), i);
  }
  assert.deepEqual(runMigrations(db), []);
  assert.equal(pendingMigrations(db).length, 0);
  assert.ok(migrationStatus(db).every((m) => m.applied && m.appliedAt));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get().n, MIGRATIONS.length);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("upgrading a Phase 1-3 database keeps every audit and fills the new columns", () => {
  const { db, file } = open();
  db.exec("CREATE TABLE audits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL, result TEXT NOT NULL)");
  const ins = db.prepare("INSERT INTO audits (id, url, score, created_at, result) VALUES (?, ?, ?, ?, ?)");
  const rows = [
    [3, "https://www.Example.com/a", 61, "2026-01-01T10:00:00.000Z", record("https://www.Example.com/a", 61, [issue("critical"), issue("warning"), issue("warning"), issue("info")], { scoreMethod: "deterministic-v1" })],
    [7, "https://old.test/", 55, "2025-06-01T10:00:00.000Z", record("https://old.test/", 55, [issue("warning")])], // saved by the AI-scored version: no scoreMethod
    [9, "https://broken.test/", 10, "2025-07-01T10:00:00.000Z", "{not json"], // unreadable snapshot must not stop the upgrade
  ];
  for (const r of rows) ins.run(...r);
  const before = db.prepare("SELECT * FROM audits ORDER BY id").all();

  assert.deepEqual(runMigrations(db), [1, 2, 3, 4, 5]);

  const after = db.prepare("SELECT * FROM audits ORDER BY id").all();
  assert.equal(after.length, 3);
  for (let i = 0; i < before.length; i++) {
    for (const col of ["id", "url", "score", "created_at", "result"]) assert.equal(after[i][col], before[i][col], `${col} of row ${before[i].id}`);
    assert.equal(after[i].user_id, null); // still unowned until claimed
  }
  assert.deepEqual([after[0].hostname, after[0].score_method, after[0].issue_count, after[0].critical_count, after[0].warning_count, after[0].info_count],
    ["example.com", "deterministic-v1", 4, 1, 2, 1]);
  assert.deepEqual([after[1].score_method, after[1].issue_count, after[1].warning_count], [null, 1, 1]);
  assert.deepEqual([after[2].issue_count, after[2].hostname], [0, "broken.test"]);

  db.prepare("INSERT INTO audits (url, score, created_at, result) VALUES ('https://n.test/', 1, 'x', '{}')").run();
  assert.equal(db.prepare("SELECT MAX(id) AS id FROM audits").get().id, 10); // numbering continues after the old ids

  const backup = fs.readdirSync(tmp).find((f) => f.startsWith(path.basename(file)) && f.includes(".pre-migration-1-") && f.endsWith(".bak"));
  assert.ok(backup, "a backup was saved before migrating");
  const old = new DatabaseSync(path.join(tmp, backup));
  assert.equal(old.prepare("SELECT COUNT(*) AS n FROM audits").get().n, 3);
  assert.equal(names(old, "table").includes("reports"), false); // the backup is the state before
  old.close();
});

test("upgrading a Phase 4 database keeps users, sessions and owned audits", () => {
  const { db } = open();
  runMigrations(db); // build the final schema, then rewind it to what Phase 4 had
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("DROP TABLE feedback; DROP TABLE events_daily; DROP TABLE usage_counters; DROP TABLE webhook_events; DROP TABLE payments; DROP TABLE subscriptions; DROP TABLE reports; DROP TABLE audits; DROP TABLE schema_migrations");
  db.exec("CREATE TABLE audits (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL, score INTEGER NOT NULL, created_at TEXT NOT NULL, result TEXT NOT NULL, user_id INTEGER)");
  db.exec("CREATE INDEX idx_audits_user ON audits (user_id, id)");
  db.prepare("INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (1, 'a@x.com', 'A', 'h', 't', 't')").run();
  db.prepare("INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES ('s1', 1, 'c', 1, 9999999999999)").run();
  const ins = db.prepare("INSERT INTO audits (url, score, created_at, result, user_id) VALUES (?, ?, ?, ?, ?)");
  ins.run("https://a.test/", 70, "2026-01-01T00:00:00.000Z", record("https://a.test/", 70, [issue("info")], { scoreMethod: "deterministic-v1" }), 1);
  ins.run("https://ghost.test/", 20, "2026-01-02T00:00:00.000Z", record("https://ghost.test/", 20), 99); // owner no longer exists
  db.exec("PRAGMA foreign_keys = ON");

  assert.deepEqual(runMigrations(db), [1, 2, 3, 4, 5]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 1);
  assert.equal(db.prepare("SELECT user_id FROM audits WHERE url = 'https://a.test/'").get().user_id, 1);
  assert.equal(db.prepare("SELECT user_id FROM audits WHERE url = 'https://ghost.test/'").get().user_id, null);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("relationships are enforced, and deleting a user or an audit removes what belongs to it", () => {
  const { db } = open();
  runMigrations(db);
  const user = (id) => db.prepare("INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, 'n', 'h', 't', 't')").run(id, `u${id}@x.com`);
  user(1); user(2);
  assert.throws(() => db.prepare("INSERT INTO audits (user_id, url, score, created_at, result) VALUES (42, 'u', 1, 't', '{}')").run(), /FOREIGN KEY/);
  const audit = (uid) => Number(db.prepare("INSERT INTO audits (user_id, url, score, created_at, result) VALUES (?, 'https://x.test/', 1, 't', '{}')").run(uid).lastInsertRowid);
  const a1 = audit(1), a2 = audit(2);
  const report = (uid, aid, fmt = "pdf") => db.prepare("INSERT INTO reports (user_id, audit_id, format, created_at) VALUES (?, ?, ?, 't')").run(uid, aid, fmt);
  report(1, a1); report(2, a2);
  assert.throws(() => report(1, a1, "docx"), /CHECK/);
  assert.throws(() => report(1, 9999), /FOREIGN KEY/);

  db.prepare("DELETE FROM audits WHERE id = ?").run(a1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reports WHERE audit_id = ?").get(a1).n, 0);
  db.prepare("INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES ('s', 2, 'c', 1, 2)").run();
  db.prepare("DELETE FROM users WHERE id = 2").run();
  for (const t of ["audits", "reports", "sessions"]) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
});

test("a migration that fails is rolled back completely and is not recorded", () => {
  const { db } = open();
  runMigrations(db);
  db.exec("DROP TABLE reports; DELETE FROM schema_migrations WHERE id = 3");
  db.exec("CREATE TABLE reports (something_else TEXT)"); // makes migration 3 fail: the table already exists
  db.exec("INSERT INTO reports VALUES ('keep me')");
  assert.throws(() => runMigrations(db), /Migration 3 .* rolled back/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE id = 3").get().n, 0);
  assert.equal(db.prepare("SELECT something_else FROM reports").get().something_else, "keep me");
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1); // restored even after a failure
});

test("the common lookups use the indexes", () => {
  const { db } = open();
  runMigrations(db);
  const plan = (sql, ...args) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(" | ");
  assert.match(plan("SELECT * FROM audits WHERE user_id = ? ORDER BY id DESC LIMIT 10", 1), /idx_audits_user_id/);
  assert.match(plan("SELECT * FROM audits WHERE url = ? AND id < ? AND user_id = ? ORDER BY id DESC LIMIT 1", "u", 5, 1), /idx_audits_user_url/);
  assert.match(plan("SELECT * FROM reports WHERE user_id = ? ORDER BY id DESC", 1), /idx_reports_user/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps files open */ } });
