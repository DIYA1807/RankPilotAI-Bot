// Restores the database from a backup file. STOP THE SERVER FIRST.
//   npm run restore -- /data/backups/rankpilot-20261224-101400.db          (checks the backup, changes nothing)
//   npm run restore -- /data/backups/rankpilot-20261224-101400.db --yes    (does it)
// The current database is kept as <db>.before-restore-<timestamp>, so a restore can itself be undone.
// It refuses to run while the server, a backup or another restore is using the database (see utils/dbLock.js).
import "dotenv/config";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { restoreDatabase, checkRestorable } from "../utils/autoBackup.js";

const args = process.argv.slice(2);
const backup = args.find((a) => !a.startsWith("--"));
const confirmed = args.includes("--yes");
const dbPath = process.env.DB_PATH || fileURLToPath(new URL("../audits.db", import.meta.url));

if (!backup) {
  console.error("Usage: npm run restore -- <backup-file> [--yes]");
  process.exit(1);
}
if (!fs.existsSync(backup)) {
  console.error(`Backup file not found: ${backup}`);
  process.exit(1);
}
try {
  if (!confirmed) {
    const info = checkRestorable(backup);
    console.log(`Backup is valid (integrity ok, ${info.migrations} migrations applied).`);
    console.log(`Dry run: nothing changed. With --yes this would replace ${dbPath}. Stop the server first.`);
    process.exit(0);
  }
  const result = restoreDatabase({ backup, dbPath });
  console.log(`Restored ${dbPath} from ${backup} (integrity ok, ${result.migrations} migrations applied).`);
  for (const f of result.saved) console.log(`Previous database kept as ${f}`);
  console.log("Start the server again. Pending newer migrations (if any) are applied on start.");
} catch (err) {
  const outcome = {
    unchanged: "The database was not replaced.",
    "original-recovered": "The previous database was put back.",
    uncertain: "The state of the database is NOT certain: do not start the server before checking it.",
  }[err.state] || "Nothing was changed.";
  console.error(`Restore failed: ${err.message}. ${outcome}`);
  for (const f of err.saved || []) console.error(`Previous database saved as ${f}`);
  process.exit(1);
}
