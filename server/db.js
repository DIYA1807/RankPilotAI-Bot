import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DB_PATH = process.env.DB_PATH || fileURLToPath(new URL("./audits.db", import.meta.url));
export const db = new DatabaseSync(DB_PATH);

db.exec(`CREATE TABLE IF NOT EXISTS audits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  url         TEXT NOT NULL,
  score       INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  result      TEXT NOT NULL
)`);

// Phase 4 migration: audits belong to a user. Old rows keep user_id NULL and are never deleted;
// nobody can see them until they are claimed (scripts/claim-legacy-audits.js).
if (!db.prepare("PRAGMA table_info(audits)").all().some((c) => c.name === "user_id")) {
  db.exec("ALTER TABLE audits ADD COLUMN user_id INTEGER");
}
db.exec("CREATE INDEX IF NOT EXISTS idx_audits_user ON audits (user_id, id)");

// Every read and write below is scoped to one user, so a route cannot forget the check.
const needUser = (userId) => {
  if (!Number.isInteger(userId)) throw new Error("userId is required");
  return userId;
};

export function saveAudit(result, userId) {
  const info = db
    .prepare("INSERT INTO audits (url, score, created_at, result, user_id) VALUES (?, ?, ?, ?, ?)")
    .run(result.url, Math.round(Number(result.score) || 0), new Date().toISOString(), JSON.stringify(result), needUser(userId));
  return Number(info.lastInsertRowid);
}

const toAudit = (row) => ({
  id: row.id,
  url: row.url,
  score: row.score,
  createdAt: row.created_at,
  full: JSON.parse(row.result),
});

export function listAudits(userId, limit = 10) {
  return db.prepare("SELECT * FROM audits WHERE user_id = ? ORDER BY id DESC LIMIT ?").all(needUser(userId), limit).map(toAudit);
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
  return db.prepare("DELETE FROM audits WHERE id = ? AND user_id = ?").run(id, needUser(userId)).changes > 0;
}

// Gives audits saved before accounts existed to one user. Returns how many were assigned.
export function claimLegacyAudits(userId) {
  return db.prepare("UPDATE audits SET user_id = ? WHERE user_id IS NULL").run(needUser(userId)).changes;
}
