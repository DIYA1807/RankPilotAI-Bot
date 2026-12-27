import { Router } from "express";
import { recordReport, listReports, countReports, deleteReport, REPORT_FORMATS } from "../db.js";
import { requireAuth } from "../auth/middleware.js";
import { rateLimit } from "../utils/rateLimit.js";
import { loadPlan, planRequired } from "../billing/entitlements.js";
import { hasFeature } from "../billing/plans.js";

// Report metadata only: who exported which audit, in which format, when. The files themselves are made
// in the browser from the saved audit, so nothing is stored twice.
const router = Router();
router.use(requireAuth);
router.use(loadPlan);

router.get("/", (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  const total = countReports(req.user.id);
  const reports = listReports(req.user.id, limit, offset);
  const hasMore = offset + reports.length < total;
  res.json({ total, hasMore, offset, nextOffset: hasMore ? offset + reports.length : null, reports });
});

router.post("/", rateLimit({ max: 60, windowMs: 60 * 1000, key: (req) => `u:${req.user.id}`, message: "Too many exports. Please wait a minute." }), (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const auditId = Number(body.auditId);
  if (!Number.isInteger(auditId) || auditId < 1) return res.status(400).json({ error: "auditId is required.", code: "bad_request" });
  if (!REPORT_FORMATS.includes(body.format)) return res.status(400).json({ error: `format must be one of: ${REPORT_FORMATS.join(", ")}.`, code: "bad_request" });
  // Free accounts keep the on-screen report and "copy summary"; report files (PDF, HTML, JSON) are a paid feature.
  if (body.format !== "summary" && !hasFeature(req.plan, "export")) return planRequired(res, "export");
  const report = recordReport(req.user.id, auditId, body.format);
  if (!report) return res.status(404).json({ error: "Audit not found", code: "audit_not_found" }); // also the answer for someone else's audit
  res.status(201).json(report);
});

router.delete("/:id", (req, res) => {
  if (!deleteReport(Number(req.params.id) || 0, req.user.id)) return res.status(404).json({ error: "Report not found" });
  res.json({ ok: true });
});

export default router;
