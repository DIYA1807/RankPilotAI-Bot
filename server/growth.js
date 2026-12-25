// Privacy-friendly growth measurement and feedback storage. Used by routes/growth.js, index.js and scripts/metrics.js.
//
// Visitors: page views of the public pages are counted per day. To estimate "different visitors" without cookies,
// the server remembers a one-way hash of (random secret + IP + browser string) in MEMORY only, for the current day.
// The secret is created at start-up and never stored, so the hashes cannot be reversed or linked across days, and
// nothing identifying ever reaches the database. After a restart the same person can be counted twice that day, so
// treat "visitors" as an estimate and "views" as exact.
import crypto from "node:crypto";
import { db } from "./db.js";

export const PAGE_PATTERN = /^(home|pricing|audit|signup|login|feedback|seo:[a-z0-9-]{1,60})$/;
export const FEEDBACK_CATEGORIES = ["bug", "idea", "question", "praise", "cancelling", "other"];
export const SERVER_EVENTS = ["audit_anonymous", "audit_member"];

const MAX_REMEMBERED = 50_000;
let secret = crypto.randomBytes(16);
let rememberedDay = "";
const remembered = new Set();

const today = () => new Date().toISOString().slice(0, 10);

function isNewVisitor(day, name, path, ip, agent) {
  if (!ip) return false;
  if (day !== rememberedDay) { remembered.clear(); rememberedDay = day; secret = crypto.randomBytes(16); }
  if (remembered.size >= MAX_REMEMBERED) return false; // protect memory; counts stay exact, visitors stop growing
  const key = crypto.createHash("sha256").update(secret).update(`${ip}|${agent || ""}|${name}|${path}`).digest("hex");
  if (remembered.has(key)) return false;
  remembered.add(key);
  return true;
}

// Never throws: measuring must not break the feature it measures.
export function recordEvent(name, path = "", visitor = null) {
  try {
    const day = today();
    const fresh = visitor ? isNewVisitor(day, name, path, visitor.ip, visitor.agent) : false;
    db.prepare(`INSERT INTO events_daily (day, name, path, count, visitors) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT (day, name, path) DO UPDATE SET count = count + 1, visitors = visitors + excluded.visitors`).run(day, name, path, fresh ? 1 : 0);
  } catch (err) {
    console.error("Could not record event:", err?.message);
  }
}

export function addFeedback({ userId = null, category, rating = null, message, contact = null, page = null }) {
  const info = db.prepare("INSERT INTO feedback (user_id, category, rating, message, contact, page, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(userId, category, rating, message, contact, page, new Date().toISOString());
  return Number(info.lastInsertRowid);
}

export const listFeedback = (limit = 20) =>
  db.prepare("SELECT id, user_id, category, rating, message, contact, page, created_at FROM feedback ORDER BY id DESC LIMIT ?").all(limit);

const major = (minor) => Math.round(minor) / 100;

// Everything the founder needs to see the funnel, calculated from existing tables. `days` = size of the window.
export function funnel(days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const sinceDay = since.slice(0, 10);
  const nowIso = now.toISOString();
  const one = (sql, ...p) => Number(db.prepare(sql).get(...p).n);

  const views = db.prepare("SELECT path, SUM(count) AS views, SUM(visitors) AS visitors FROM events_daily WHERE name = 'pageview' AND day >= ? GROUP BY path ORDER BY views DESC").all(sinceDay)
    .map((r) => ({ page: r.path, views: Number(r.views), visitors: Number(r.visitors) }));
  const ev = (name) => one("SELECT COALESCE(SUM(count), 0) AS n FROM events_daily WHERE name = ? AND day >= ?", name, sinceDay);

  const signups = one("SELECT COUNT(*) AS n FROM users WHERE created_at >= ?", since);
  const activated = one("SELECT COUNT(*) AS n FROM users u WHERE u.created_at >= ? AND EXISTS (SELECT 1 FROM audits a WHERE a.user_id = u.id)", since);
  const returning = one(`SELECT COUNT(*) AS n FROM (SELECT user_id FROM audits WHERE user_id IS NOT NULL AND created_at >= ?
    GROUP BY user_id HAVING COUNT(DISTINCT substr(created_at, 1, 10)) >= 2)`, since);
  const activeUsers = one("SELECT COUNT(DISTINCT user_id) AS n FROM audits WHERE user_id IS NOT NULL AND created_at >= ?", since);

  const totalUsers = one("SELECT COUNT(*) AS n FROM users");
  const everPaidLive = one("SELECT COUNT(DISTINCT user_id) AS n FROM payments WHERE status = 'paid' AND mode = 'live'");
  const newPaidLive = one(`SELECT COUNT(*) AS n FROM (SELECT user_id, MIN(paid_at) AS first FROM payments WHERE status = 'paid' AND mode = 'live' GROUP BY user_id) WHERE first >= ?`, since);
  const newPaidTest = one(`SELECT COUNT(*) AS n FROM (SELECT user_id, MIN(paid_at) AS first FROM payments WHERE status = 'paid' AND mode = 'test' GROUP BY user_id) WHERE first >= ?`, since);
  const activePaying = one("SELECT COUNT(*) AS n FROM subscriptions WHERE status = 'active' AND current_period_end > ? AND provider != 'manual'", nowIso);
  const manualGrants = one("SELECT COUNT(*) AS n FROM subscriptions WHERE status = 'active' AND current_period_end > ? AND provider = 'manual'", nowIso);
  const cancellations = one("SELECT COUNT(*) AS n FROM subscriptions WHERE canceled_at IS NOT NULL AND canceled_at >= ?", since);
  const lapsed = one("SELECT COUNT(*) AS n FROM subscriptions WHERE status = 'expired' AND current_period_end >= ?", since);
  const revenue = db.prepare("SELECT currency, SUM(amount) AS total, COUNT(*) AS payments FROM payments WHERE status = 'paid' AND mode = 'live' AND paid_at >= ? GROUP BY currency").all(since)
    .map((r) => ({ currency: r.currency, amount: major(Number(r.total)), payments: Number(r.payments) }));

  const fb = db.prepare("SELECT category, COUNT(*) AS n, AVG(rating) AS avg FROM feedback WHERE created_at >= ? GROUP BY category").all(since)
    .map((r) => ({ category: r.category, count: Number(r.n), averageRating: r.avg === null ? null : Math.round(Number(r.avg) * 10) / 10 }));

  return {
    windowDays: days, since,
    traffic: { pages: views, anonymousAudits: ev("audit_anonymous"), memberAudits: ev("audit_member") },
    users: { totalUsers, signups, activated, returning, activeUsers },
    revenue: { everPaidLive, newPaidLive, newPaidTest, activePaying, manualGrants, cancellations, lapsed, liveRevenue: revenue },
    feedback: fb,
  };
}
