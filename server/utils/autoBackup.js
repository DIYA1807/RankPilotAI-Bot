// Automatic database backups and restore.
//
// A backup is a consistent copy made with SQLite's VACUUM INTO (safe while the server is running).
// Each file is written under a temporary name, checked (PRAGMA integrity_check + the migrations table
// must be readable) and only then renamed, so a half-written file never looks like a valid backup.
// Files are named rankpilot-YYYYMMDD-HHMMSS.db and the oldest ones beyond BACKUP_KEEP are deleted.
//
// IMPORTANT: a backup folder on the SAME disk as the database protects against mistakes and corruption,
// not against losing the disk. Keep an off-site copy too (see docs/PRODUCTION.md).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const BACKUP_NAME = /^rankpilot-\d{8}-\d{6}\.db$/;
const stamp = (d = new Date()) => d.toISOString().replace(/\.\d+Z$/, "").replace(/[-:]/g, "").replace("T", "-");

export function verifyBackup(file) {
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = copy.prepare("PRAGMA integrity_check").all();
    if (rows.length !== 1 || rows[0].integrity_check !== "ok") throw new Error("integrity_check failed");
    const { n } = copy.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get();
    return { migrations: Number(n) };
  } finally {
    copy.close();
  }
}

export function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => BACKUP_NAME.test(f)).sort().reverse().map((f) => path.join(dir, f)); // newest first
}

export function createBackup(db, dir, now = new Date()) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, `rankpilot-${stamp(now)}.db`);
  if (fs.existsSync(target)) throw new Error("A backup with this timestamp already exists.");
  const tmp = `${target}.tmp`;
  fs.rmSync(tmp, { force: true });
  try {
    db.prepare("VACUUM INTO ?").run(tmp);
    verifyBackup(tmp);
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return target;
}

export function pruneBackups(dir, keep) {
  const old = listBackups(dir).slice(Math.max(1, keep)); // always keep at least the newest one
  for (const f of old) fs.rmSync(f, { force: true });
  return old.length;
}

// Starts the schedule. Returns null when BACKUP_DIR is not set.
export function startAutoBackup({ db, dir, intervalHours = 24, keep = 7, log = console, firstRunDelayMs = 15000 } = {}) {
  if (!dir) return null;
  const intervalMs = Math.max(60_000, Number(intervalHours) * 3_600_000 || 24 * 3_600_000);
  const run = () => {
    try {
      const file = createBackup(db, dir);
      const removed = pruneBackups(dir, keep);
      log.log(`[backup] wrote ${path.basename(file)}${removed ? `, removed ${removed} old` : ""}`);
      return file;
    } catch (err) {
      log.error(`[backup] FAILED: ${err?.message || err}`);
      return null;
    }
  };
  // Back up soon after start-up when the newest backup is missing or older than one interval.
  const newest = listBackups(dir)[0];
  const age = newest ? Date.now() - fs.statSync(newest).mtimeMs : Infinity;
  const first = age >= intervalMs ? setTimeout(run, firstRunDelayMs) : null;
  const timer = setInterval(run, intervalMs);
  first?.unref();
  timer.unref();
  log.log(`[backup] every ${Math.round(intervalMs / 3_600_000 * 10) / 10}h to ${dir}, keeping ${keep}`);
  return { runNow: run, stop: () => { clearTimeout(first); clearInterval(timer); } };
}

// Replaces the database file with a verified backup. The server must be stopped first.
// The current database is kept next to it as <db>.before-restore-<timestamp> (and its -wal/-shm files).
export function restoreDatabase({ backup, dbPath, now = new Date() }) {
  const info = verifyBackup(backup);
  const saved = [];
  if (fs.existsSync(dbPath)) {
    const suffix = `.before-restore-${stamp(now)}`;
    for (const ext of ["", "-wal", "-shm"]) {
      if (fs.existsSync(dbPath + ext)) { fs.copyFileSync(dbPath + ext, dbPath + ext + suffix); saved.push(dbPath + ext + suffix); }
    }
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const incoming = `${dbPath}.restoring`;
  fs.copyFileSync(backup, incoming);
  for (const ext of ["-wal", "-shm"]) fs.rmSync(dbPath + ext, { force: true }); // stale journal of the OLD database
  fs.renameSync(incoming, dbPath);
  verifyBackup(dbPath);
  return { ...info, saved };
}
