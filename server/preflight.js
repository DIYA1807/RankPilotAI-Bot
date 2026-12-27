// Imported FIRST by index.js, so it runs before the database file is opened.
// Loads .env (development), then refuses to start a production server that would lose user data
// or be unreachable. Messages never contain secret values.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { checkProductionConfig } from "./utils/prodChecks.js";

const { errors, warnings } = checkProductionConfig(process.env);

// The database folder must exist and be writable. On Linux, a folder that sits on the same filesystem as "/"
// is usually NOT a mounted volume (in a container that means the temporary filesystem), so say so loudly.
if (process.env.NODE_ENV === "production" && process.env.DB_PATH) {
  const dir = path.dirname(process.env.DB_PATH);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    if (process.platform === "linux" && fs.statSync(dir).dev === fs.statSync("/").dev) {
      warnings.push(`The database folder ${dir} is on the same filesystem as the container's root, so it does not look like a mounted persistent volume. If this is a container, check the volume is attached at that path, or user data will be lost on redeploy.`);
    }
  } catch (err) {
    errors.push(`The database folder ${dir} cannot be created or written to (${err.code || err.message}). Mount the persistent volume there and check its permissions.`);
  }
}

for (const w of warnings) console.warn(`[config] warning: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`[config] error: ${e}`);
  throw new Error(`Refusing to start: ${errors.length} production configuration problem(s) (see above).`);
}
