// Saves a consistent copy of the database (safe while the server is running).
//   npm run backup                 -> audits.db.backup-<timestamp>.db next to the database
//   npm run backup -- D:\backups\rankpilot.db   -> to a path you choose
import "dotenv/config";
import { db } from "../db.js";
import { withBackupLock } from "../utils/dbLock.js";
import { fileURLToPath } from "node:url";

const file = process.env.DB_PATH || fileURLToPath(new URL("../audits.db", import.meta.url));
const target = process.argv[2] || `${file}.backup-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
withBackupLock(db, () => db.prepare("VACUUM INTO ?").run(target));
console.log(`Backup written to ${target}`);
