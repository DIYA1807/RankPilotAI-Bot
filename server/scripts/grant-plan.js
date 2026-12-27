// Gives an account a paid plan by hand, for example for a tester, a partner or a refund goodwill gesture.
// It is recorded as provider "manual" (never as a payment).
//   cd server && node scripts/grant-plan.js you@example.com business 30
import { getUserWithHash } from "../auth/store.js";
import { grantPlan, resolveSubscription } from "../billing/store.js";

const [email, plan, daysArg] = process.argv.slice(2);
if (!email || !["pro", "business"].includes(plan)) {
  console.error("Usage: node scripts/grant-plan.js <email> <pro|business> [days=30]");
  process.exit(1);
}
const user = getUserWithHash(email.trim().toLowerCase());
if (!user) {
  console.error("No account with that email.");
  process.exit(1);
}
const days = Math.min(Math.max(parseInt(daysArg, 10) || 30, 1), 3650);
grantPlan(user.id, plan, { days });
const { row } = resolveSubscription(user.id);
console.log(`${email} is now on ${plan} until ${row.current_period_end} (granted by hand, no payment recorded).`);
