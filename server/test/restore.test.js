// Restore safety: real processes are killed at exact points, and every test checks that no rows are lost.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runMigrations } from "../migrate.js";
import { createBackup, restoreDatabase, checkRestorable } from "../utils/autoBackup.js";
import { acquireDbLock } from "../utils/dbLock.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rp-restore-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const server = fileURLToPath(new URL("..", import.meta.url));
const url = (f) => JSON.stringify(pathToFileURL(path.join(server, f)).href);
const quiet = { log() {}, warn() {}, error() {} };
const ROWS = 2000;

const query = (file, sql) => { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare(sql).all(); } finally { d.close(); } };
// "live:2000" means 2000 untouched rows of the current database
const content = (file) => query(file, "SELECT substr(v,1,4) AS k, COUNT(*) AS n FROM marker GROUP BY k ORDER BY k").map((r) => `${r.k}:${r.n}`).join(" ");
const healthy = (file) => assert.equal(query(file, "PRAGMA integrity_check")[0].integrity_check, "ok");

function make(file, tag, rows) {
  const d = new DatabaseSync(file);
  runMigrations(d, { log: () => {} });
  d.exec("CREATE TABLE marker (v TEXT)");
  const insert = d.prepare("INSERT INTO marker VALUES (?)");
  d.exec("BEGIN");
  for (let i = 0; i < rows; i++) insert.run(tag + "x".repeat(300));
  d.exec("COMMIT");
  return d;
}

function scene(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const dbPath = path.join(dir, "live.db");
  make(dbPath, "live", ROWS).close();
  const source = make(path.join(dir, "source.db"), "bkup", 100);
  const backup = createBackup(source, path.join(dir, "backups"));
  source.close();
  return { dir, dbPath, backup, bytes: fs.readFileSync(backup) };
}

const node = (code) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: server, encoding: "utf8" });
const restoreKilledAt = ({ backup, dbPath }, stage) => node(`
  const { restoreDatabase } = await import(${url("utils/autoBackup.js")});
  restoreDatabase({ backup: ${JSON.stringify(backup)}, dbPath: ${JSON.stringify(dbPath)}, log: { warn() {}, error() {} },
    onStage: (s) => { if (s === ${JSON.stringify(stage)}) process.kill(process.pid, "SIGKILL"); } });
  console.log("finished");`);

// A writer killed in the middle of a transaction leaves a half-written file and a -journal (the audit's crash).
function crashWriter(dbPath) {
  node(`
    const { DatabaseSync } = await import("node:sqlite");
    const d = new DatabaseSync(${JSON.stringify(dbPath)});
    d.exec("PRAGMA cache_size = 1; BEGIN; UPDATE marker SET v = 'torn' || substr(v, 5)");
    process.kill(process.pid, "SIGKILL");`);
  assert.ok(fs.existsSync(`${dbPath}-journal`), "the crash left a journal");
}

const savedCopies = (dir) => fs.readdirSync(dir).filter((f) => /\.before-restore-\d{8}-\d{6}(-\d+)?$/.test(f));
const leftovers = (dir) => fs.readdirSync(dir).filter((f) => /\.(restoring|work|partial|raw)$|restore-state/.test(f));

test("valid backup: restored, previous database saved, backup file untouched", () => {
  const s = scene("valid");
  const result = restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100");
  assert.equal(content(result.saved[0]), `live:${ROWS}`);
  assert.deepEqual(fs.readFileSync(s.backup), s.bytes);
  assert.deepEqual(leftovers(s.dir), []);
  healthy(s.dbPath);
});

test("the audit's crash: a leftover journal is not applied to the restored file", () => {
  const s = scene("journal");
  crashWriter(s.dbPath);
  const result = restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100", "all backup rows survive");
  assert.equal(content(result.saved[0]), `live:${ROWS}`, "the saved copy has the last committed data, nothing half-written");
  assert.ok(!fs.existsSync(`${s.dbPath}-journal`));
});

test("WAL database after a crash: rows that were only in the -wal are in the saved copy", () => {
  const s = scene("wal");
  node(`
    const { DatabaseSync } = await import("node:sqlite");
    const d = new DatabaseSync(${JSON.stringify(s.dbPath)});
    d.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; INSERT INTO marker VALUES ('wal1')");
    process.kill(process.pid, "SIGKILL");`);
  assert.ok(fs.statSync(`${s.dbPath}-wal`).size > 0);
  const result = restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100");
  assert.equal(content(result.saved[0]), `live:${ROWS} wal1:1`);
});

test("missing, corrupted, newer or incomplete backups change nothing", () => {
  const s = scene("bad");
  const before = fs.readFileSync(s.dbPath);
  const bad = {
    missing: path.join(s.dir, "nope.db"),
    garbage: path.join(s.dir, "garbage.db"),
    truncated: path.join(s.dir, "truncated.db"),
    damaged: path.join(s.dir, "damaged.db"),
    newer: path.join(s.dir, "newer.db"),
    withJournal: path.join(s.dir, "sidecar.db"),
    itself: s.dbPath,
  };
  fs.writeFileSync(bad.garbage, "not a database ".repeat(500));
  fs.writeFileSync(bad.truncated, s.bytes.subarray(0, s.bytes.length / 2));
  const damaged = Buffer.from(s.bytes);
  damaged.fill(0xab, damaged.length - 12288, damaged.length - 4096);
  fs.writeFileSync(bad.damaged, damaged);
  fs.copyFileSync(s.backup, bad.newer);
  const d = new DatabaseSync(bad.newer);
  d.exec("INSERT INTO schema_migrations (id, name, applied_at) VALUES (999, 'future', 'now')");
  d.close();
  fs.copyFileSync(s.backup, bad.withJournal);
  fs.writeFileSync(`${bad.withJournal}-journal`, "x");
  for (const [name, backup] of Object.entries(bad)) {
    assert.throws(() => restoreDatabase({ backup, dbPath: s.dbPath, log: quiet }), (e) => e.state === "unchanged", name);
    assert.deepEqual(fs.readFileSync(s.dbPath), before, name);
  }
  assert.deepEqual(savedCopies(s.dir), []);
  assert.deepEqual(leftovers(s.dir), []);
});

test("failed replacement keeps the original database and reports it truthfully", () => {
  const s = scene("rename-fails");
  const rename = () => { throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); };
  assert.throws(() => restoreDatabase({ ...s, log: quiet, rename }), (e) => e.state === "unchanged" && content(e.saved[0]) === `live:${ROWS}`);
  assert.equal(content(s.dbPath), `live:${ROWS}`);
  assert.deepEqual(leftovers(s.dir), []);
});

test("a restored file that fails its check is replaced by the original again", () => {
  const s = scene("bad-after-swap");
  const onStage = (stage) => { if (stage === "swapped") fs.writeFileSync(s.dbPath, "broken ".repeat(1000)); };
  assert.throws(() => restoreDatabase({ ...s, log: quiet, onStage }), (e) => e.state === "original-recovered");
  assert.equal(content(s.dbPath), `live:${ROWS}`);
  healthy(s.dbPath);
});

for (const [stage, expected] of [["staged", "live"], ["saved", "live"], ["settled", "live"], ["swapped", "bkup"]]) {
  test(`process killed after "${stage}": complete ${expected === "live" ? "original" : "restored"} database, and a retry works`, () => {
    const s = scene(`kill-${stage}`);
    crashWriter(s.dbPath); // the hardest starting point: a crashed database
    const run = restoreKilledAt(s, stage);
    assert.ok(!run.stdout.includes("finished"), "the process really died");

    // a real server start: db.js takes the lock, recovers and opens the database
    const start = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${url("db.js")});`], { cwd: server, env: { ...process.env, DB_PATH: s.dbPath }, encoding: "utf8" });
    assert.equal(start.status, 0, start.stderr);
    if (stage === "swapped") assert.match(start.stderr, /ALREADY replaced/);
    healthy(s.dbPath);
    assert.equal(content(s.dbPath), expected === "live" ? `live:${ROWS}` : "bkup:100");
    if (stage !== "staged") assert.equal(content(path.join(s.dir, savedCopies(s.dir)[0])), `live:${ROWS}`);
    assert.deepEqual(fs.readFileSync(s.backup), s.bytes);

    restoreDatabase({ ...s, log: quiet });
    assert.equal(content(s.dbPath), "bkup:100");
  });
}

test("repeated restores never overwrite an earlier saved copy, and the original can be brought back", () => {
  const s = scene("repeat");
  const now = new Date(Date.UTC(2026, 11, 28, 10, 0, 0));
  const first = restoreDatabase({ ...s, now, log: quiet }).saved[0];
  const second = restoreDatabase({ ...s, now, log: quiet }).saved[0];
  const third = restoreDatabase({ ...s, now, log: quiet }).saved[0];
  assert.equal(new Set([first, second, third]).size, 3);
  assert.equal(content(first), `live:${ROWS}`);
  restoreDatabase({ backup: first, dbPath: s.dbPath, log: quiet }); // recovery of the original
  assert.equal(content(s.dbPath), `live:${ROWS}`);
  assert.equal(content(first), `live:${ROWS}`);
  assert.equal(savedCopies(s.dir).length, 4);
});

test("a copy that fails (full disk) stops the restore before anything changes", () => {
  const s = scene("disk-full");
  const real = fs.copyFileSync;
  fs.copyFileSync = (from, to) => { if (String(to).includes(".raw")) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); return real(from, to); };
  try { assert.throws(() => restoreDatabase({ ...s, log: quiet }), (e) => e.state === "unchanged"); }
  finally { fs.copyFileSync = real; }
  assert.equal(content(s.dbPath), `live:${ROWS}`);
  assert.deepEqual(leftovers(s.dir), []);
});

test("a damaged current database is kept byte for byte and can still be replaced", () => {
  const s = scene("damaged-live");
  const broken = Buffer.from("this used to be a database ".repeat(400));
  fs.writeFileSync(s.dbPath, broken);
  const result = restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100");
  assert.deepEqual(fs.readFileSync(result.saved[0]), broken);
});

test("an interrupted restore that left a damaged database stops the server but not the next restore", () => {
  const s = scene("stuck");
  fs.writeFileSync(s.dbPath, "half a database ".repeat(500));
  fs.writeFileSync(`${s.dbPath}.restore-state.json`, "{}");
  const start = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${url("db.js")});`], { cwd: server, env: { ...process.env, DB_PATH: s.dbPath }, encoding: "utf8" });
  assert.notEqual(start.status, 0);
  assert.match(start.stderr, /restore was interrupted/);
  const broken = fs.readFileSync(s.dbPath);
  const result = restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100");
  assert.deepEqual(fs.readFileSync(result.saved[0]), broken, "the damaged file is kept byte for byte");
  assert.ok(!fs.existsSync(`${s.dbPath}.restore-state.json`));
});

test("restore is refused while another process holds the database, and works after it dies", async () => {
  const s = scene("in-use");
  const holder = spawn(process.execPath, ["--input-type=module", "-e",
    `const { acquireDbLock } = await import(${url("utils/dbLock.js")}); acquireDbLock(${JSON.stringify(s.dbPath)}, "shared"); console.log("ready"); setInterval(() => {}, 1000);`], { cwd: server });
  try {
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    assert.throws(() => restoreDatabase({ ...s, log: quiet }), /in use/);
    assert.equal(content(s.dbPath), `live:${ROWS}`);
    const backupWhileHeld = acquireDbLock(s.dbPath, "shared"); // backups run alongside the server
    backupWhileHeld();
  } finally {
    const gone = new Promise((resolve) => holder.once("exit", resolve));
    holder.kill("SIGKILL");
    await gone;
  }
  restoreDatabase({ ...s, log: quiet });
  assert.equal(content(s.dbPath), "bkup:100");
});

test("while a restore runs, a second restore and a server or backup are both refused", () => {
  const s = scene("exclusive");
  let checked = false;
  restoreDatabase({ ...s, log: quiet, onStage: (stage) => {
    if (stage !== "staged") return;
    const second = node(`const { restoreDatabase } = await import(${url("utils/autoBackup.js")});
      try { restoreDatabase({ backup: ${JSON.stringify(s.backup)}, dbPath: ${JSON.stringify(s.dbPath)}, log: { error() {} } }); console.log("ran"); } catch (e) { console.log(e.state, e.message); }`);
    assert.match(second.stdout, /unchanged .*in use/);
    const app = node(`const { acquireDbLock } = await import(${url("utils/dbLock.js")});
      try { acquireDbLock(${JSON.stringify(s.dbPath)}, "shared"); console.log("got it"); } catch (e) { console.log(e.message); }`);
    assert.match(app.stdout, /restore is running/);
    checked = true;
  } });
  assert.ok(checked);
});

test("the real commands: db.js holds the lock, and the CLI refuses then succeeds", async () => {
  const s = scene("cli");
  const env = { ...process.env, DB_PATH: s.dbPath };
  const cli = (...args) => spawnSync(process.execPath, ["scripts/restore-db.js", s.backup, ...args], { cwd: server, env, encoding: "utf8" });
  const app = spawn(process.execPath, ["--input-type=module", "-e", `await import(${url("db.js")}); console.log("ready"); setInterval(() => {}, 1000);`], { cwd: server, env });
  try {
    await new Promise((resolve) => app.stdout.on("data", (d) => String(d).includes("ready") && resolve()));
    const refused = cli("--yes");
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /in use.*was not replaced/s);
    assert.equal(content(s.dbPath), `live:${ROWS}`);
    assert.equal(cli().status, 0, "the dry run works while the server is up");
  } finally {
    const gone = new Promise((resolve) => app.once("exit", resolve));
    app.kill("SIGKILL");
    await gone;
  }
  const done = cli("--yes");
  assert.equal(done.status, 0, done.stderr);
  assert.equal(content(s.dbPath), "bkup:100");
  assert.equal(checkRestorable(s.dbPath).migrations, 5);
});
