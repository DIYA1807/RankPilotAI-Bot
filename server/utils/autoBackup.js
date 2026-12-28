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
import crypto from "node:crypto";
import { MIGRATIONS } from "../migrate.js";
import { acquireDbLock, withBackupLock } from "./dbLock.js";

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
    withBackupLock(db, () => db.prepare("VACUUM INTO ?").run(tmp));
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

// ---------------- restore ----------------
//
// Order of work (nothing touches the current database until step 4):
//   1. take the exclusive lock, so no server, backup or other restore is using the database
//   2. copy the backup next to the database and check that copy
//   3. save a consistent copy of the current database as <db>.before-restore-<timestamp>
//   4. let SQLite finish the current database's own crash recovery, so no -journal or -wal file is left that
//      could later be applied to the restored file
//   5. write a marker, then swap the checked copy in with one atomic rename, and check the result
// A process that dies at any step leaves either the old or the new database in place, never a mix.

const SIDECARS = ["-journal", "-wal", "-shm"];
const stagedPath = (dbPath) => `${dbPath}.restoring`;
const markerPath = (dbPath) => `${dbPath}.restore-state.json`;
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export class RestoreError extends Error {
  // state: "unchanged" | "original-recovered" (put back after a failed check) | "uncertain"
  constructor(message, state, saved = []) {
    super(message);
    this.state = state;
    this.saved = saved;
  }
}

function syncToDisk(target, flags = "r+") {
  let fd;
  try { fd = fs.openSync(target, flags); fs.fsyncSync(fd); }
  catch (err) { if (flags === "r+") throw err; } // folders cannot be synced on every system (Windows)
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function checkHandle(db) {
  const rows = db.prepare("PRAGMA integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") throw new Error("integrity_check failed");
  const ids = db.prepare("SELECT id FROM schema_migrations").all().map((r) => Number(r.id));
  const newest = Math.max(...MIGRATIONS.map((m) => m.id));
  if (ids.some((id) => id > newest)) throw new Error("the backup comes from a newer version of the app; update the code first");
  if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("foreign key check failed");
  return { migrations: ids.length };
}

// Checks that a file can be restored, without changing it. Used by the dry run and by the restore itself.
export function checkRestorable(backup) {
  if (!fs.existsSync(backup)) throw new Error("backup file not found");
  for (const ext of ["-journal", "-wal"]) {
    if (fs.existsSync(backup + ext) && fs.statSync(backup + ext).size > 0) {
      throw new Error(`the backup has a ${ext} file beside it, so the file alone is not complete; use a file made by the backup command`);
    }
  }
  const db = new DatabaseSync(backup, { readOnly: true });
  try { return checkHandle(db); } finally { db.close(); }
}

// Saves what is in the current database (including its -journal / -wal) without opening the original.
// Returns the saved database file, or null when there is nothing to save.
function preserveCurrent(dbPath, now, log) {
  const parts = ["", ...SIDECARS].filter((ext) => fs.existsSync(dbPath + ext));
  if (!parts.length) return null;
  const base = `${dbPath}.before-restore-${stamp(now)}`;
  let target = base;
  for (let i = 2; fs.existsSync(target) || fs.existsSync(`${target}.raw`); i++) target = `${base}-${i}`; // never overwrite an earlier copy

  const raw = `${target}.raw`; // exact copies of the files, under their original names
  const work = `${target}.work`; // a second set that SQLite is allowed to recover
  const name = path.basename(dbPath);
  try {
    for (const dir of [raw, work]) {
      fs.mkdirSync(dir, { mode: 0o700 });
      for (const ext of parts) {
        fs.copyFileSync(dbPath + ext, path.join(dir, name + ext));
        syncToDisk(path.join(dir, name + ext));
      }
      syncToDisk(dir, "r");
    }
  } catch (err) { // for example a full disk: remove the half-made copies and stop
    for (const dir of [raw, work]) fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  if (!parts.includes("")) { // only stray side files: keep them, there is no database to bring back
    fs.rmSync(work, { recursive: true, force: true });
    log.warn(`[restore] there was no database file; stray files are kept in ${raw}`);
    return null;
  }
  try {
    const copy = new DatabaseSync(path.join(work, name));
    try { copy.prepare("VACUUM INTO ?").run(`${target}.partial`); } finally { copy.close(); }
    const saved = new DatabaseSync(`${target}.partial`, { readOnly: true });
    try {
      if (saved.prepare("PRAGMA integrity_check").all()[0].integrity_check !== "ok") throw new Error("integrity_check failed");
    } finally { saved.close(); }
    fs.chmodSync(`${target}.partial`, 0o600);
    syncToDisk(`${target}.partial`);
    fs.renameSync(`${target}.partial`, target);
    syncToDisk(path.dirname(target), "r");
    fs.rmSync(raw, { recursive: true, force: true });
    return target;
  } catch (err) {
    fs.rmSync(`${target}.partial`, { force: true });
    log.warn(`[restore] the current database could not be read (${err.message}). Its files are kept unchanged in ${raw}`);
    return path.join(raw, name);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Leaves the current database as one complete file with no -journal or -wal beside it.
// preserveCurrent() must have run first: a damaged database has its side files removed here.
function settleCurrent(dbPath) {
  if (fs.existsSync(dbPath)) {
    let db;
    try {
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA busy_timeout = 0");
      db.exec("BEGIN EXCLUSIVE"); // fails if an older server or another tool is writing right now
      db.prepare("SELECT COUNT(*) FROM sqlite_master").get(); // rolls back a journal left by a crash
      db.exec("COMMIT");
      const { journal_mode: mode } = db.prepare("PRAGMA journal_mode = DELETE").get(); // folds in a -wal
      if (mode !== "delete") throw new Error("the database is still open somewhere else");
    } catch (err) {
      const damaged = [11, 26].includes((err?.errcode ?? 0) & 0xff); // SQLITE_CORRUPT, SQLITE_NOTADB
      if (!damaged) throw err;
    } finally {
      db?.close();
    }
  }
  for (const ext of SIDECARS) fs.rmSync(dbPath + ext, { force: true });
}

// Cleans up after a restore that was cut off. Call only while holding the database lock.
export function recoverInterruptedRestore(dbPath, { log = console } = {}) {
  const marker = markerPath(dbPath);
  fs.rmSync(stagedPath(dbPath), { force: true }); // our own temporary copy, never a backup
  fs.rmSync(`${marker}.tmp`, { force: true });
  if (!fs.existsSync(marker)) return null;
  let info = {};
  try { info = JSON.parse(fs.readFileSync(marker, "utf8")); } catch { /* unreadable marker: still report it */ }
  const replaced = fs.existsSync(dbPath) && sha256(dbPath) === info.sha256;
  try {
    const db = new DatabaseSync(dbPath);
    try {
      if (db.prepare("PRAGMA integrity_check").all()[0].integrity_check !== "ok") throw new Error("integrity_check failed");
    } finally { db.close(); }
  } catch (err) {
    throw new Error(`A restore was interrupted and the database fails its check (${err.message}). Previous copy: ${info.saved || "see the database folder"}. Run the restore again.`);
  }
  fs.rmSync(marker, { force: true });
  log.warn(`[restore] a restore was interrupted: the database was ${replaced ? "ALREADY replaced by the backup" : "NOT replaced; run the restore again if you still want it"}.${info.saved ? ` Previous copy: ${info.saved}` : ""}`);
  return { replaced, saved: info.saved || null };
}

// Replaces the database with a checked backup. Refuses while the server or a backup is using it.
// onStage and rename exist so tests can stop or break a restore at an exact point.
export function restoreDatabase({ backup, dbPath, now = new Date(), log = console, onStage = () => {}, rename = fs.renameSync }) {
  const target = fs.existsSync(dbPath) ? fs.realpathSync(dbPath) : path.resolve(dbPath);
  let release;
  try {
    release = acquireDbLock(target, "exclusive");
  } catch (err) {
    log.error(`[restore] refused: ${err.message}`);
    throw new RestoreError(err.message, "unchanged");
  }
  const staged = stagedPath(target);
  let step = "preparing";
  let saved = null;
  let swapped = false;
  const list = () => (saved ? [saved] : []);
  try {
    // A damaged database left by an earlier attempt must not block the restore that repairs it.
    try { recoverInterruptedRestore(target, { log }); } catch (err) { log.warn(`[restore] ${err.message}`); }
    step = "checking the backup";
    if (fs.existsSync(backup) && fs.realpathSync(backup) === target) throw new Error("the backup and the database are the same file");
    checkRestorable(backup);
    fs.copyFileSync(backup, staged);
    fs.chmodSync(staged, 0o600);
    const incoming = new DatabaseSync(staged);
    let info;
    try {
      incoming.exec("PRAGMA journal_mode = DELETE"); // one self-contained file
      info = checkHandle(incoming);
    } finally { incoming.close(); }
    syncToDisk(staged);
    onStage("staged");

    step = "saving the current database";
    saved = preserveCurrent(target, now, log);
    onStage("saved");

    step = "closing the current database";
    settleCurrent(target);
    onStage("settled");

    step = "replacing the database";
    const marker = markerPath(target);
    fs.writeFileSync(`${marker}.tmp`, JSON.stringify({ startedAt: now.toISOString(), backup: path.basename(backup), saved, sha256: sha256(staged) }), { mode: 0o600 });
    syncToDisk(`${marker}.tmp`);
    fs.renameSync(`${marker}.tmp`, marker);
    syncToDisk(path.dirname(target), "r");
    rename(staged, target); // atomic: the path always holds a complete database
    swapped = true;
    syncToDisk(path.dirname(target), "r");
    onStage("swapped");

    step = "checking the restored database";
    checkRestorable(target);
    fs.rmSync(marker, { force: true });
    return { ...info, saved: list() };
  } catch (err) {
    let state = "unchanged";
    if (swapped) {
      state = "uncertain";
      try {
        if (saved) {
          fs.copyFileSync(saved, staged);
          syncToDisk(staged);
          for (const ext of SIDECARS) fs.rmSync(target + ext, { force: true });
          // an unreadable original was kept together with its side files: put those back too
          for (const ext of SIDECARS) if (fs.existsSync(saved + ext)) fs.copyFileSync(saved + ext, target + ext);
          fs.renameSync(staged, target);
          state = "original-recovered";
        }
      } catch (again) {
        log.error(`[restore] could not put the previous database back: ${again.code || again.message}`);
      }
    }
    fs.rmSync(staged, { force: true });
    if (state !== "uncertain") fs.rmSync(markerPath(target), { force: true });
    log.error(`[restore] FAILED while ${step}: ${err.code ? `${err.code} ` : ""}${err.message} (database ${state})`);
    throw new RestoreError(err.message, state, list());
  } finally {
    release();
  }
}
