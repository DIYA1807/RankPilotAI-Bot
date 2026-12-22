// Gives audits saved before accounts existed (no owner) to one existing user.
// Usage (from the server folder):  node scripts/claim-legacy-audits.js you@example.com
import "dotenv/config";
import { claimLegacyAudits } from "../db.js";
import { getUserWithHash } from "../auth/store.js";

const email = String(process.argv[2] || "").trim().toLowerCase();
const user = email && getUserWithHash(email);
if (!user) {
  console.error(email ? `No account found for ${email}. Sign up in the app first.` : "Usage: node scripts/claim-legacy-audits.js you@example.com");
  process.exit(1);
}
console.log(`Assigned ${claimLegacyAudits(user.id)} old audit(s) to ${user.email}.`);
