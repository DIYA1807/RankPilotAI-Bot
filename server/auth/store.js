// Users, sessions and password-reset tokens in the same SQLite database as the audits.
// Session and reset tokens are random; only their SHA-256 hash is stored, so a copy of
// the database cannot be used to sign in or reset a password.
import crypto from "node:crypto";
import { db } from "../db.js";

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  company       TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash     TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS reset_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);
`);
db.exec("PRAGMA foreign_keys = ON");

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");

export const SESSION_TTL_MS = (Number(process.env.SESSION_TTL_HOURS) || 24 * 7) * 3600 * 1000; // idle lifetime, renewed while in use
export const SESSION_MAX_MS = 30 * 24 * 3600 * 1000; // never longer than this, however active
export const RESET_TTL_MS = 30 * 60 * 1000;

const publicUser = (row) => (row ? { id: row.id, email: row.email, name: row.name, company: row.company, createdAt: row.created_at } : null);

// ---- users ----
export function createUser({ email, name, passwordHash }) {
  const now = new Date().toISOString();
  const info = db
    .prepare("INSERT INTO users (email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, name, passwordHash, now, now);
  return getUserById(Number(info.lastInsertRowid));
}
export const getUserById = (id) => publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
export const getUserWithHash = (email) => db.prepare("SELECT * FROM users WHERE email = ?").get(email) || null;
export const getUserHashById = (id) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) || null;
export function updateProfile(id, { name, company }) {
  db.prepare("UPDATE users SET name = ?, company = ?, updated_at = ? WHERE id = ?").run(name, company, new Date().toISOString(), id);
  return getUserById(id);
}
export function setPasswordHash(id, passwordHash) {
  db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(passwordHash, new Date().toISOString(), id);
}
export const isEmailTaken = (err) => /UNIQUE constraint failed: users\.email/.test(err?.message || "");

// ---- sessions ----
export function createSession(userId) {
  const token = newToken();
  const csrfToken = newToken();
  const now = Date.now();
  db.prepare("INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(sha256(token), userId, csrfToken, now, now + SESSION_TTL_MS);
  return { token, csrfToken, maxAgeMs: SESSION_TTL_MS };
}

// Returns { user, csrfToken, hash, maxAgeMs, renewed } for a valid, unexpired session, else null.
export function readSession(token) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  const hash = sha256(token);
  const row = db.prepare("SELECT * FROM sessions WHERE id_hash = ?").get(hash);
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at <= now || row.created_at + SESSION_MAX_MS <= now) {
    db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(hash);
    return null;
  }
  const user = getUserById(row.user_id);
  if (!user) return null;
  // Sliding expiry: renew when less than half the idle lifetime is left.
  let maxAgeMs = row.expires_at - now;
  let renewed = false;
  if (maxAgeMs < SESSION_TTL_MS / 2) {
    renewed = true;
    const expiresAt = Math.min(now + SESSION_TTL_MS, row.created_at + SESSION_MAX_MS);
    db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").run(expiresAt, hash);
    maxAgeMs = expiresAt - now;
  }
  return { user, csrfToken: row.csrf_token, hash, maxAgeMs, renewed };
}

export const deleteSession = (token) => db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(sha256(token));
export const deleteUserSessions = (userId, exceptHash = "") =>
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").run(userId, exceptHash);
export const purgeExpired = () => {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("DELETE FROM reset_tokens WHERE expires_at <= ? OR used_at IS NOT NULL").run(Date.now());
};

// ---- password reset ----
export function createResetToken(userId) {
  const token = newToken();
  db.prepare("DELETE FROM reset_tokens WHERE user_id = ?").run(userId); // only the newest link works
  db.prepare("INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(sha256(token), userId, Date.now() + RESET_TTL_MS);
  return token;
}

// Marks the token used and returns its user id, or null when it is unknown, expired or already used.
// The UPDATE is the single-use guard: two requests with the same token cannot both succeed.
export function consumeResetToken(token) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  const hash = sha256(token);
  const row = db.prepare("SELECT * FROM reset_tokens WHERE token_hash = ?").get(hash);
  if (!row || row.used_at || row.expires_at <= Date.now()) return null;
  const done = db.prepare("UPDATE reset_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL").run(Date.now(), hash);
  return done.changes === 1 ? row.user_id : null;
}
