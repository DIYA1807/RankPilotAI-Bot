// One lock per database, shared between processes. It is an empty SQLite file (<db>.lock) whose file locks
// the operating system releases by itself when a process dies, so a crash never leaves a stale lock behind.
//   shared    - the server and every script that opens the database (many at once, backups included)
//   exclusive - a restore (only when nobody else holds the lock)
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export class DatabaseBusyError extends Error {}

const held = new Set(); // keeps lifetime locks from being garbage collected

export function acquireDbLock(dbPath, mode = "shared", { waitMs = 0 } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  // the same database must give the same lock file, also through a symlink and before the file exists
  const target = fs.existsSync(dbPath) ? fs.realpathSync(dbPath) : path.join(fs.realpathSync(path.dirname(path.resolve(dbPath))), path.basename(dbPath));
  const lock = new DatabaseSync(`${target}.lock`);
  try {
    lock.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(waitMs))}`);
    if (mode === "exclusive") lock.exec("BEGIN EXCLUSIVE");
    else {
      lock.exec("BEGIN");
      lock.prepare("SELECT COUNT(*) FROM sqlite_master").get(); // takes the shared lock and keeps it
    }
  } catch (err) {
    lock.close();
    if (err?.errcode !== 5) throw err; // 5 = SQLITE_BUSY
    throw new DatabaseBusyError(mode === "exclusive"
      ? "The database is in use (server, backup, migration or another restore). Stop it and try again."
      : "A database restore is running. Start this again when it has finished.");
  }
  held.add(lock);
  return () => {
    if (!held.delete(lock)) return;
    lock.close();
  };
}

// Runs one backup (synchronous work) under the shared lock of the database behind this handle, so that a
// restore cannot replace the file meanwhile, also when the caller never locked it. Shared locks stack: a
// process that already holds one (db.js does) keeps it after this one is released.
export function withBackupLock(db, work) {
  const file = db.prepare("PRAGMA database_list").all().find((d) => d.name === "main")?.file;
  if (!file) return work(); // in-memory database
  const release = acquireDbLock(file, "shared", { waitMs: 2000 });
  try {
    return work();
  } finally {
    release();
  }
}
