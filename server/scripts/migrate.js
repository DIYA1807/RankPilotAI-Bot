// Applies pending database migrations (and shows the status).
//   npm run migrate            apply what is pending
//   npm run migrate -- --status   only list applied / pending migrations
import "dotenv/config";

const statusOnly = process.argv.includes("--status");
if (statusOnly) process.env.AUTO_MIGRATE = "false"; // do not apply anything just by looking
const { db } = await import("../db.js").catch((err) => {
  if (statusOnly && /needs \d+ migration/.test(err.message)) return { db: null };
  throw err;
});
const { DatabaseSync } = await import("node:sqlite");
const { migrationStatus } = await import("../migrate.js");
const { fileURLToPath } = await import("node:url");
const file = process.env.DB_PATH || fileURLToPath(new URL("../audits.db", import.meta.url));
const handle = db || new DatabaseSync(file);
console.log(`Database: ${file}`);
for (const m of migrationStatus(handle)) console.log(`${m.applied ? "applied " : "PENDING "} ${String(m.id).padStart(3, "0")} ${m.name}${m.appliedAt ? `  (${m.appliedAt})` : ""}`);
