// Test helper (not a test). Loaded with --import into a real server or script: it stops the process in the
// middle of its backup (after VACUUM INTO) until the test creates the "go" file. Does nothing otherwise.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const dir = process.env.PAUSE_BACKUP_DIR;
if (dir) {
  const prepare = DatabaseSync.prototype.prepare;
  DatabaseSync.prototype.prepare = function (sql) {
    const statement = prepare.call(this, sql);
    if (!sql.startsWith("VACUUM INTO")) return statement;
    return {
      run: (...args) => {
        const result = statement.run(...args);
        fs.writeFileSync(path.join(dir, "paused"), "");
        while (!fs.existsSync(path.join(dir, "go"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        return result;
      },
    };
  };
}
