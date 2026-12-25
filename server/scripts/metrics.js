// Founder dashboard in the terminal: traffic, signups, activation, returning users, paid conversion,
// cancellations and feedback. Read-only. Usage:
//   npm run metrics                 last 30 days
//   npm run metrics -- --days 7
//   npm run metrics -- --feedback   also print the 20 newest feedback messages (these can contain emails the senders typed)
import { funnel, listFeedback } from "../growth.js";

const args = process.argv.slice(2);
const i = args.indexOf("--days");
const days = i >= 0 ? Math.min(Math.max(parseInt(args[i + 1], 10) || 30, 1), 365) : 30;
const f = funnel(days);
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "n/a");

console.log(`RankPilot metrics, last ${days} days (since ${f.since.slice(0, 10)})\n`);
console.log("TRAFFIC (page views are exact, visitors are an estimate)");
if (!f.traffic.pages.length) console.log("  no page views recorded");
for (const p of f.traffic.pages) console.log(`  ${p.page.padEnd(28)} views ${String(p.views).padStart(6)}   visitors ~${p.visitors}`);
console.log(`  audits run without an account: ${f.traffic.anonymousAudits}, by signed-in members: ${f.traffic.memberAudits}`);

console.log("\nUSERS");
console.log(`  signups:                 ${f.users.signups}   (all-time accounts: ${f.users.totalUsers})`);
console.log(`  first audit completed:   ${f.users.activated} of ${f.users.signups} signups (${pct(f.users.activated, f.users.signups)})`);
console.log(`  active (audited):        ${f.users.activeUsers}`);
console.log(`  returning (audits on 2+ different days): ${f.users.returning} (${pct(f.users.returning, f.users.activeUsers)} of active)`);

console.log("\nMONEY (live payments only; test payments are shown separately)");
console.log(`  free to paid, all time:  ${f.revenue.everPaidLive} of ${f.users.totalUsers} accounts (${pct(f.revenue.everPaidLive, f.users.totalUsers)})`);
console.log(`  new paying customers:    ${f.revenue.newPaidLive} in window   (test-mode payers: ${f.revenue.newPaidTest})`);
console.log(`  paying subscriptions now: ${f.revenue.activePaying}   (plans given by hand with grant-plan: ${f.revenue.manualGrants}, not counted as paying)`);
console.log(`  cancellations requested: ${f.revenue.cancellations}   lapsed without renewing: ${f.revenue.lapsed}`);
console.log(`  revenue collected:       ${f.revenue.liveRevenue.length ? f.revenue.liveRevenue.map((r) => `${r.currency} ${r.amount} (${r.payments} payments)`).join(", ") : "none"}`);

console.log("\nFEEDBACK");
if (!f.feedback.length) console.log("  none");
for (const r of f.feedback) console.log(`  ${r.category.padEnd(11)} ${r.count}${r.averageRating !== null ? `   average rating ${r.averageRating}` : ""}`);

if (args.includes("--feedback")) {
  console.log("\nNEWEST FEEDBACK");
  for (const r of listFeedback(20)) console.log(`  #${r.id} ${r.created_at.slice(0, 10)} [${r.category}${r.rating ? ` ${r.rating}/5` : ""}]${r.page ? ` on ${r.page}` : ""}${r.contact ? ` (${r.contact})` : ""}: ${r.message.replace(/\s+/g, " ")}`);
}
