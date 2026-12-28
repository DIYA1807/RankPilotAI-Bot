import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { runMigrations, pendingMigrations } from "./migrate.js";
import { acquireDbLock } from "./utils/dbLock.js";
import { recoverInterruptedRestore } from "./utils/autoBackup.js";

// Database: SQLite (node:sqlite), one file. Location comes from DB_PATH; nothing secret is needed to open it.
// The schema is created and upgraded by the versioned migrations in ./migrations (see migrate.js).
const DB_PATH = process.env.DB_PATH || fileURLToPath(new URL("./audits.db", import.meta.url));
// Held as long as this process runs, so a restore cannot replace the file underneath it.
if (DB_PATH !== ":memory:") {
  acquireDbLock(DB_PATH, "shared", { waitMs: 2000 });
  recoverInterruptedRestore(DB_PATH);
}
export const db = new DatabaseSync(DB_PATH);

// DB_JOURNAL_MODE: "delete" (default, one file, safest on synced folders such as OneDrive) or "wal" (faster
// with several readers; keeps two extra files next to the database).
const journal = String(process.env.DB_JOURNAL_MODE || "delete").toLowerCase();
db.exec(`PRAGMA journal_mode = ${journal === "wal" ? "WAL" : "DELETE"}`);
db.exec("PRAGMA busy_timeout = 5000"); // wait for a lock instead of failing at once
db.exec("PRAGMA foreign_keys = ON");

if (process.env.AUTO_MIGRATE === "false") {
  // Production setups that prefer to migrate explicitly: run `npm run migrate` first.
  const pending = pendingMigrations(db);
  if (pending.length) throw new Error(`The database needs ${pending.length} migration(s). Run "npm run migrate" in the server folder, then start the server again.`);
} else {
  runMigrations(db, { log: (msg) => console.log(`[db] ${msg}`) });
}

const needUser = (userId) => {
  if (!Number.isInteger(userId)) throw new Error("userId is required");
  return userId;
};

const hostnameOf = (url) => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return String(url || "").toLowerCase(); }
};
const COMPARABLE = "deterministic-v1";

// ---------------- audits (every read and write is scoped to one user) ----------------

export function saveAudit(result, userId) {
  const issues = Array.isArray(result.issues) ? result.issues : [];
  const count = (sev) => issues.filter((i) => i?.severity === sev).length;
  const info = db
    .prepare(`INSERT INTO audits (user_id, url, hostname, score, score_method, issue_count, critical_count, warning_count, info_count, created_at, result)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      needUser(userId), result.url, hostnameOf(result.url), Math.round(Number(result.score) || 0),
      typeof result.scoreMethod === "string" ? result.scoreMethod : null, issues.length,
      count("critical"), count("warning"), count("info"), new Date().toISOString(), JSON.stringify(result),
    );
  return Number(info.lastInsertRowid);
}

const toAudit = (row) => ({
  id: row.id,
  url: row.url,
  score: row.score,
  createdAt: row.created_at,
  full: JSON.parse(row.result),
});

export function listAudits(userId, limit = 10, offset = 0) {
  return db.prepare("SELECT * FROM audits WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?").all(needUser(userId), limit, offset).map(toAudit);
}

// Light rows for lists: answered from columns, so the stored reports are not read or parsed.
export function listAuditSummaries(userId, limit = 200, offset = 0) {
  return db
    .prepare(`SELECT id, url, hostname, score, score_method, issue_count, critical_count, warning_count, info_count, created_at
              FROM audits WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(needUser(userId), limit, offset)
    .map((r) => ({
      id: r.id,
      url: r.url,
      hostname: r.hostname,
      score: r.score,
      createdAt: r.created_at,
      stats: { critical: r.critical_count, warning: r.warning_count, info: r.info_count },
      issueCount: r.issue_count,
      comparable: r.score_method === COMPARABLE,
    }));
}

export function countAudits(userId) {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM audits WHERE user_id = ?").get(needUser(userId)).n);
}

export function getAudit(id, userId) {
  const row = db.prepare("SELECT * FROM audits WHERE id = ? AND user_id = ?").get(id, needUser(userId));
  return row ? toAudit(row) : null;
}

export function getPreviousAudit(url, beforeId, userId) {
  const row = db
    .prepare("SELECT * FROM audits WHERE url = ? AND id < ? AND user_id = ? ORDER BY id DESC LIMIT 1")
    .get(url, beforeId, needUser(userId));
  return row ? toAudit(row) : null;
}

export function deleteAudit(id, userId) {
  return db.prepare("DELETE FROM audits WHERE id = ? AND user_id = ?").run(id, needUser(userId)).changes > 0; // reports of this audit go with it
}

// Gives audits saved before accounts existed to one user. Returns how many were assigned.
export function claimLegacyAudits(userId) {
  return db.prepare("UPDATE audits SET user_id = ? WHERE user_id IS NULL").run(needUser(userId)).changes;
}

// ---------------- reports (metadata only; files are generated on demand) ----------------

export const REPORT_FORMATS = ["json", "html", "pdf", "summary"];

export function recordReport(userId, auditId, format) {
  needUser(userId);
  if (!REPORT_FORMATS.includes(format)) throw new Error("unknown report format");
  if (!getAudit(auditId, userId)) return null; // not this user's audit
  const createdAt = new Date().toISOString();
  const info = db.prepare("INSERT INTO reports (user_id, audit_id, format, created_at) VALUES (?, ?, ?, ?)").run(userId, auditId, format, createdAt);
  return { id: Number(info.lastInsertRowid), auditId, format, createdAt };
}

export function listReports(userId, limit = 50, offset = 0) {
  return db
    .prepare(`SELECT r.id, r.audit_id, r.format, r.created_at, a.url, a.score
              FROM reports r JOIN audits a ON a.id = r.audit_id
              WHERE r.user_id = ? ORDER BY r.id DESC LIMIT ? OFFSET ?`)
    .all(needUser(userId), limit, offset)
    .map((r) => ({ id: r.id, auditId: r.audit_id, format: r.format, createdAt: r.created_at, url: r.url, score: r.score }));
}

export const countReports = (userId) => Number(db.prepare("SELECT COUNT(*) AS n FROM reports WHERE user_id = ?").get(needUser(userId)).n);

export const deleteReport = (id, userId) => db.prepare("DELETE FROM reports WHERE id = ? AND user_id = ?").run(id, needUser(userId)).changes > 0;
