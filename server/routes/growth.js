import { Router } from "express";
import { rateLimit } from "../utils/rateLimit.js";
import { recordEvent, addFeedback, PAGE_PATTERN, FEEDBACK_CATEGORIES } from "../growth.js";

// Two small public endpoints (mounted at /api):
//   POST /api/analytics/pageview  {page}      counts a page view. Honours Do Not Track and Global Privacy Control.
//   POST /api/feedback            {category, message, rating?, contact?, page?}
const router = Router();

router.post("/analytics/pageview", rateLimit({ max: 120, windowMs: 60 * 1000, message: "Too many requests." }), (req, res) => {
  const page = typeof req.body?.page === "string" ? req.body.page : "";
  if (!PAGE_PATTERN.test(page)) return res.status(400).json({ error: "Unknown page.", code: "bad_request" });
  const optedOut = req.get("dnt") === "1" || req.get("sec-gpc") === "1";
  if (!optedOut) recordEvent("pageview", page, { ip: req.ip, agent: req.get("user-agent") });
  res.status(204).end();
});

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

router.post("/feedback", rateLimit({ max: 8, windowMs: 60 * 60 * 1000, message: "You have sent a lot of feedback just now. Please try again later." }), (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const category = FEEDBACK_CATEGORIES.includes(body.category) ? body.category : null;
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!category) return res.status(400).json({ error: `category must be one of: ${FEEDBACK_CATEGORIES.join(", ")}.`, code: "bad_request" });
  if (message.length < 5 || message.length > 1000) return res.status(400).json({ error: "Please write between 5 and 1000 characters.", code: "bad_request" });
  let rating = null;
  if (body.rating !== undefined && body.rating !== null && body.rating !== "") {
    rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: "rating must be a whole number from 1 to 5.", code: "bad_request" });
  }
  const contact = typeof body.contact === "string" && body.contact.trim() ? body.contact.trim() : null;
  if (contact && !EMAIL.test(contact)) return res.status(400).json({ error: "That email address does not look right. Leave it empty if you do not want a reply.", code: "bad_request" });
  const page = typeof body.page === "string" && PAGE_PATTERN.test(body.page) ? body.page : null;
  addFeedback({ userId: req.user?.id ?? null, category, rating, message, contact, page });
  res.status(201).json({ ok: true });
});

export default router;
