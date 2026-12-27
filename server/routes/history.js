import { Router } from "express";
import { listAudits, listAuditSummaries, getAudit, getPreviousAudit, deleteAudit, countAudits } from "../db.js";
import { compareAudits } from "../utils/issueKeys.js";
import { buildStats } from "../utils/stats.js";
import { requireAuth } from "../auth/middleware.js";
import { loadPlan, requireFeature } from "../billing/entitlements.js";
import { limitsFor } from "../billing/plans.js";
import { isWithinHistory } from "../billing/store.js";

const router = Router();
router.use(requireAuth); // private history: every route below only sees the signed-in user's audits
router.use(loadPlan); // req.plan; the Free plan keeps the newest audits viewable, paid plans keep all

const MAX_ROWS = 1000; // stats and summaries look at the newest 1000 audits

// How many of the newest audits this plan may see (null = all). Older audits stay stored and return with a paid plan.
const visibleLimit = (req) => limitsFor(req.plan).history;
const historyLocked = (res, limit) =>
  res.status(402).json({ error: `Your plan shows your newest ${limit} audits. Upgrade to open older ones.`, code: "history_limit", limit, requiredPlan: "pro" });

router.get("/", (req, res) => res.json(listAudits(req.user.id, Math.min(10, visibleLimit(req) ?? 10))));

// Light list for the History and Reports pages, read from columns (no stored reports are parsed).
// Pagination: ?limit= (default 200, max 1000) and ?offset= (default 0). hasMore tells you to ask for the next page.
router.get("/summary", (req, res) => {
  const cap = visibleLimit(req);
  let limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), MAX_ROWS);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const stored = countAudits(req.user.id);
  const total = cap == null ? stored : Math.min(stored, cap);
  if (cap != null) limit = Math.min(limit, Math.max(cap - offset, 0));
  const audits = limit > 0 ? listAuditSummaries(req.user.id, limit, offset) : [];
  const hasMore = offset + audits.length < total;
  res.json({ total, truncated: hasMore, hasMore, offset, nextOffset: hasMore ? offset + audits.length : null, historyLimit: cap, hiddenCount: stored - total, audits });
});

// Numbers for the dashboard and analytics, computed from stored audits only.
router.get("/stats", (req, res) => {
  const cap = visibleLimit(req);
  const stored = countAudits(req.user.id);
  const total = cap == null ? stored : Math.min(stored, cap);
  res.json({ ...buildStats(listAudits(req.user.id, Math.min(MAX_ROWS, cap ?? MAX_ROWS))), truncated: total > MAX_ROWS, storedAudits: total, hiddenCount: stored - total, historyLimit: cap });
});

router.get("/:id", (req, res) => {
  const audit = getAudit(Number(req.params.id) || 0, req.user.id);
  if (!audit) return res.status(404).json({ error: "Audit not found" });
  if (!isWithinHistory(req.user.id, audit.id, visibleLimit(req))) return historyLocked(res, visibleLimit(req));
  res.json(audit);
});

router.get("/:id/compare", requireFeature("compare"), (req, res) => {
  const latest = getAudit(Number(req.params.id) || 0, req.user.id);
  if (!latest) return res.status(404).json({ error: "Audit not found" });
  const previous = getPreviousAudit(latest.url, latest.id, req.user.id);
  res.json({ comparison: previous ? compareAudits(previous, latest) : null });
});

router.delete("/:id", (req, res) => {
  if (!deleteAudit(Number(req.params.id) || 0, req.user.id)) return res.status(404).json({ error: "Audit not found" });
  res.json({ ok: true });
});

export default router;
