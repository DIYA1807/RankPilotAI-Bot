import { Router } from "express";
import { listAudits, getAudit, getPreviousAudit, deleteAudit, countAudits } from "../db.js";
import { compareAudits } from "../utils/issueKeys.js";
import { buildStats, summarizeAudit } from "../utils/stats.js";

const router = Router();

const MAX_ROWS = 1000; // stats and summaries look at the newest 1000 audits

router.get("/", (req, res) => res.json(listAudits(10)));

// Light list for the History and Reports pages: no issue lists, so it stays small.
router.get("/summary", (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), MAX_ROWS);
  const total = countAudits();
  res.json({ total, truncated: total > limit, audits: listAudits(limit).map(summarizeAudit) });
});

// Numbers for the dashboard and analytics, computed from stored audits only.
router.get("/stats", (req, res) => {
  const total = countAudits();
  res.json({ ...buildStats(listAudits(MAX_ROWS)), truncated: total > MAX_ROWS, storedAudits: total });
});

router.get("/:id", (req, res) => {
  const audit = getAudit(Number(req.params.id) || 0);
  if (!audit) return res.status(404).json({ error: "Audit not found" });
  res.json(audit);
});

router.get("/:id/compare", (req, res) => {
  const latest = getAudit(Number(req.params.id) || 0);
  if (!latest) return res.status(404).json({ error: "Audit not found" });
  const previous = getPreviousAudit(latest.url, latest.id);
  res.json({ comparison: previous ? compareAudits(previous, latest) : null });
});

router.delete("/:id", (req, res) => {
  if (!deleteAudit(Number(req.params.id) || 0)) return res.status(404).json({ error: "Audit not found" });
  res.json({ ok: true });
});

export default router;
