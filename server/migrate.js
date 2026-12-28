// Versioned database migrations. Each file in ./migrations exports { id, name, up(db) }.
// Applied migrations are recorded in the schema_migrations table, so every one runs exactly once.
// Each migration runs in its own transaction: if it fails, it is rolled back and nothing is half-applied.
// Before the first pending migration touches an existing database, a copy is saved next to it (*.bak).
import { withBackupLock } from "./utils/dbLock.js";
import * as m001 from "./migrations/001_baseline.js";
import * as m002 from "./migrations/002_audit_snapshots.js";
import * as m003 from "./migrations/003_reports.js";
import * as m004 from "./migrations/004_billing.js";
import * as m005 from "./migrations/005_growth.js";

export const MIGRATIONS = [m001, m002, m003, m004, m005].sort((a, b) => a.id - b.id);

const ensureTable = (db) =>
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");

export function migrationStatus(db) {
  ensureTable(db);
  const applied = new Map(db.prepare("SELECT id, name, applied_at FROM schema_migrations").all().map((r) => [r.id, r]));
  return MIGRATIONS.map((m) => ({ id: m.id, name: m.name, applied: applied.has(m.id), appliedAt: applied.get(m.id)?.applied_at || null }));
}

export const pendingMigrations = (db) => migrationStatus(db).filter((m) => !m.applied);

function backupBeforeMigrating(db, nextId) {
  const file = db.prepare("PRAGMA database_list").all().find((d) => d.name === "main")?.file;
  if (!file) return null; // in-memory database
  const hasData = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('audits', 'users')").get().n > 0;
  if (!hasData) return null; // brand-new database: nothing to protect
  const target = `${file}.pre-migration-${nextId}-${new Date().toISOString().replace(/[:.]/g, "-")}.bak`;
  withBackupLock(db, () => db.prepare("VACUUM INTO ?").run(target));
  return target;
}

// Applies every pending migration in order. Returns the ids that were applied.
export function runMigrations(db, { log = () => {} } = {}) {
  ensureTable(db);
  const pending = pendingMigrations(db);
  if (pending.length === 0) return [];

  const backup = backupBeforeMigrating(db, pending[0].id);
  if (backup) log(`Database backup saved: ${backup}`);

  db.exec("PRAGMA foreign_keys = OFF"); // table rebuilds need this; it is checked again below
  try {
    for (const { id } of pending) {
      const migration = MIGRATIONS.find((m) => m.id === id);
      db.exec("BEGIN");
      try {
        migration.up(db);
        db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)").run(id, migration.name, new Date().toISOString());
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw new Error(`Migration ${id} (${migration.name}) failed and was rolled back: ${err.message}`);
      }
      log(`Applied migration ${id}: ${migration.name}`);
    }
    const broken = db.prepare("PRAGMA foreign_key_check").all();
    if (broken.length > 0) throw new Error(`Foreign key check failed after migrating (${broken.length} problem rows). Restore the backup and report this.`);
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
  return pending.map((m) => m.id);
}
