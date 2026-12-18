import { Router } from "express";
import { listAudits, getAudit, getPreviousAudit, deleteAudit } from "../db.js";
import { compareAudits } from "../utils/issueKeys.js";

const router = Router();

router.get("/", (req, res) => res.json(listAudits(10)));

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
