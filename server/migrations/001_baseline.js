// The schema as it was at the end of Phase 4. Safe on every kind of existing database:
// brand new, one from Phases 1-3 (audits only), or one from Phase 4 (audits + accounts).
export const id = 1;
export const name = "baseline: audits, users, sessions, reset_tokens";

export function up(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS audits (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    url         TEXT NOT NULL,
    score       INTEGER NOT NULL,
    created_at  TEXT NOT NULL,
    result      TEXT NOT NULL
  )`);
  if (!db.prepare("PRAGMA table_info(audits)").all().some((c) => c.name === "user_id")) {
    db.exec("ALTER TABLE audits ADD COLUMN user_id INTEGER");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_audits_user ON audits (user_id, id)");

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
}
