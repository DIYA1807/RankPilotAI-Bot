import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DB_PATH = process.env.DB_PATH || fileURLToPath(new URL("./audits.db", import.meta.url));
const db = new DatabaseSync(DB_PATH);

db.exec(`CREATE TABLE IF NOT EXISTS audits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  url         TEXT NOT NULL,
  score       INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  result      TEXT NOT NULL
)`);

export function saveAudit(result) {
  const info = db
    .prepare("INSERT INTO audits (url, score, created_at, result) VALUES (?, ?, ?, ?)")
    .run(result.url, Math.round(Number(result.score) || 0), new Date().toISOString(), JSON.stringify(result));
  return Number(info.lastInsertRowid);
}

const toAudit = (row) => ({
  id: row.id,
  url: row.url,
  score: row.score,
  createdAt: row.created_at,
  full: JSON.parse(row.result),
});

export function listAudits(limit = 10) {
  return db.prepare("SELECT * FROM audits ORDER BY id DESC LIMIT ?").all(limit).map(toAudit);
}

export function countAudits() {
  return Number(db.prepare("SELECT COUNT(*) AS n FROM audits").get().n);
}

export function getAudit(id) {
  const row = db.prepare("SELECT * FROM audits WHERE id = ?").get(id);
  return row ? toAudit(row) : null;
}

export function getPreviousAudit(url, beforeId) {
  const row = db.prepare("SELECT * FROM audits WHERE url = ? AND id < ? ORDER BY id DESC LIMIT 1").get(url, beforeId);
  return row ? toAudit(row) : null;
}

export function deleteAudit(id) {
  return db.prepare("DELETE FROM audits WHERE id = ?").run(id).changes > 0;
}
