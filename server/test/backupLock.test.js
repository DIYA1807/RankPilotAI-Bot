// A restore must be refused while any real backup is running, and allowed again once it has finished or failed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runMigrations } from "../migrate.js";
import { createBackup, startAutoBackup, restoreDatabase, listBackups } from "../utils/autoBackup.js";
import { acquireDbLock } from "../utils/dbLock.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rp-backuplock-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const server = fileURLToPath(new URL("..", import.meta.url));
const pause = pathToFileURL(path.join(server, "test", "pauseBackup.js")).href;
const quiet = { log() {}, warn() {}, error() {} };

const marker = (file) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare("SELECT v FROM marker").get().v; } finally { d.close(); } };
function make(file, value) {
  const d = new DatabaseSync(file);
  runMigrations(d, { log: () => {} });
  d.exec(`CREATE TABLE marker (v TEXT); INSERT INTO marker VALUES ('${value}')`);
  return d;
}
function scene(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const dbPath = path.join(dir, "live.db");
  make(dbPath, "live").close();
  const source = make(path.join(dir, "source.db"), "restored");
  const backup = createBackup(source, path.join(dir, "old-backups"));
  source.close();
  return { dir, dbPath, backup, out: path.join(dir, "backups"), env: { ...process.env, DB_PATH: dbPath, GROQ_API_KEY: "" } };
}

// The real restore command, in its own process.
const restoreCli = (s) => spawnSync(process.execPath, ["scripts/restore-db.js", s.backup, "--yes"], { cwd: server, env: s.env, encoding: "utf8" });
const assertRefused = (s) => {
  const run = restoreCli(s);
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /in use/);
  assert.equal(marker(s.dbPath), "live");
};
const assertRestores = (s) => {
  const run = restoreCli(s);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(marker(s.dbPath), "restored");
};

// A handle that nobody locked, with something happening in the middle of VACUUM INTO.
const handle = (s, during) => {
  const real = new DatabaseSync(s.dbPath);
  return { real, prepare: (sql) => (sql.startsWith("VACUUM INTO") ? { run: (...a) => { during(); return real.prepare(sql).run(...a); } } : real.prepare(sql)) };
};

test("createBackup locks the database itself and releases it after success", () => {
  const s = scene("direct");
  let checked = false;
  const db = handle(s, () => { assertRefused(s); checked = true; });
  createBackup(db, s.out);
  assert.ok(checked);
  db.real.close(); // Windows cannot replace a file that is still open; the lock is a separate file
  assertRestores(s); // while the process that took the backup is still alive
});

test("createBackup releases the lock when the backup fails", () => {
  const s = scene("direct-fails");
  const db = handle(s, () => { assertRefused(s); throw new Error("disk full"); });
  assert.throws(() => createBackup(db, s.out), /disk full/);
  assert.equal(listBackups(s.out).length, 0);
  db.real.close();
  assertRestores(s);
});

test("scheduled backup: restore is refused during a run, allowed after it, and after a failed run", async () => {
  const s = scene("scheduled");
  let fail = false;
  let runs = 0;
  const db = handle(s, () => { runs++; assertRefused(s); if (fail) throw new Error("disk full"); });
  const job = startAutoBackup({ db, dir: s.out, keep: 1, log: quiet, firstRunDelayMs: 3_600_000 });
  try {
    assert.ok(job.runNow());
    fail = true;
    await new Promise((r) => setTimeout(r, 1100)); // backup file names have one-second steps
    assert.equal(job.runNow(), null);
    assert.equal(runs, 2);
    assert.equal(listBackups(s.out).length, 1, "retention is unchanged: the good backup is still there");
  } finally {
    job.stop();
    db.real.close();
  }
  assertRestores(s);
});

test("a backup is refused while a restore is running, and nothing is written or pruned", () => {
  const s = scene("during-restore");
  let checked = false;
  restoreDatabase({ backup: s.backup, dbPath: s.dbPath, log: quiet, onStage: (stage) => {
    if (stage !== "staged") return;
    const db = new DatabaseSync(s.dbPath);
    try { assert.throws(() => createBackup(db, s.out), /restore is running/); } finally { db.close(); }
    checked = true;
  } });
  assert.ok(checked);
  assert.equal(listBackups(s.out).length, 0);
});

test("releasing a backup lock keeps the process-long lock (nested locks)", () => {
  const s = scene("nested");
  const release = acquireDbLock(s.dbPath, "shared"); // what db.js holds
  const db = new DatabaseSync(s.dbPath);
  createBackup(db, s.out);
  assertRefused(s);
  db.close();
  release();
  assertRestores(s);
});

// ---- the real programs, stopped in the middle of their backup ----
async function whilePaused(s, args, extraEnv, check) {
  const child = spawn(process.execPath, ["--import", pause, ...args], { cwd: server, env: { ...s.env, ...extraEnv, PAUSE_BACKUP_DIR: s.dir } });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    const until = Date.now() + 45_000;
    while (!fs.existsSync(path.join(s.dir, "paused"))) {
      assert.ok(child.exitCode === null && Date.now() < until, `no backup started: ${output}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    check();
    fs.writeFileSync(path.join(s.dir, "go"), "");
    return { child, exited, output: () => output };
  } catch (err) {
    child.kill("SIGKILL");
    await exited;
    throw err;
  }
}

test("manual backup script: restore refused while it runs, allowed after it", async () => {
  const s = scene("manual");
  const target = path.join(s.dir, "manual.db");
  const run = await whilePaused(s, ["scripts/backup-db.js", target], {}, () => assertRefused(s));
  assert.equal(await run.exited, 0, run.output());
  assert.equal(marker(target), "live");
  assertRestores(s);
});

test("manual backup script that fails leaves no lock behind", () => {
  const s = scene("manual-fails");
  const run = spawnSync(process.execPath, ["scripts/backup-db.js", s.backup], { cwd: server, env: s.env, encoding: "utf8" }); // target exists
  assert.notEqual(run.status, 0);
  assertRestores(s);
});

test("migration backup: restore refused while scripts/migrate.js is making it", async () => {
  const s = scene("migrate");
  const db = new DatabaseSync(s.dbPath); // make the last migration pending again
  db.exec("DROP TABLE events_daily; DROP TABLE feedback; DELETE FROM schema_migrations WHERE id = 5");
  db.close();
  const run = await whilePaused(s, ["scripts/migrate.js"], {}, () => assertRefused(s));
  assert.equal(await run.exited, 0, run.output());
  assertRestores(s);
});

test("running server: restore refused during its scheduled backup and until the server stops", async () => {
  const s = scene("server");
  const run = await whilePaused(s, ["index.js"], { PORT: "0", HOST: "127.0.0.1", BACKUP_DIR: s.out }, () => assertRefused(s));
  try {
    const until = Date.now() + 10_000;
    while (!run.output().includes("[backup] wrote") && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.match(run.output(), /\[backup\] wrote/);
    assertRefused(s); // the backup is over, but the server still uses the database
  } finally {
    run.child.kill("SIGKILL");
    await run.exited;
  }
  assertRestores(s);
});
