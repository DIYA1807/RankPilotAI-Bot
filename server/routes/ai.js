import { Router } from "express";
import { getAudit } from "../db.js";
import { safeFetch, UnsafeUrlError } from "../utils/safeFetch.js";
import { rateLimit } from "../utils/rateLimit.js";
import { requireAuth } from "../auth/middleware.js";
import { requireFeature, quotaExceeded, countUse } from "../billing/entitlements.js";
import { cleanKeyword } from "../utils/pageContent.js";
import { parseHtml, ParseError } from "../utils/parsePool.js";
import { AiError } from "../ai/provider.js";
import { explainIssues, suggestTitles, suggestDescriptions, analyzeContent, buildPlan } from "../ai/service.js";

const RESULT_TTL = 60 * 60 * 1000; // generated results are reused for 1 hour unless the user asks for fresh ones
const CONTENT_TTL = 5 * 60 * 1000;
const MAX_ENTRIES = 200;

class Cache {
  constructor(ttl) { this.ttl = ttl; this.map = new Map(); }
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > this.ttl) { this.map.delete(key); return null; }
    return hit.value;
  }
  set(key, value) {
    if (this.map.size >= MAX_ENTRIES) this.map.delete(this.map.keys().next().value);
    this.map.set(key, { value, at: Date.now() });
  }
}

const FEATURES = ["fix-assistant", "titles", "descriptions", "content-analysis", "plan"];

export function createAiRouter({ provider }) {
  const router = Router();
  const results = new Cache(RESULT_TTL);
  const contents = new Cache(CONTENT_TTL);

  // The AI never sees a page the server could not fetch publicly: content is re-fetched with the same SSRF guard as audits.
  async function loadContent(audit, keyword) {
    const key = `${audit.id}:${keyword || ""}`;
    const cached = contents.get(key);
    if (cached) return cached;
    const url = audit.full.finalUrl || audit.url;
    const page = await safeFetch(url);
    if (!page.ok) throw new AiError("page_unavailable", `The page could not be fetched again (HTTP ${page.status}).`, 400);
    if (!(page.headers.get("content-type") || "").includes("html")) throw new AiError("page_unavailable", "That URL did not return an HTML page.", 400);
    const e = audit.full.extracted || {};
    const content = await parseHtml("content", await page.text(), {
      lang: e.lang || null, title: e.title || "", metaDescription: e.metaDescription || "", h1: e.h1Text || "", url, keyword,
    });
    contents.set(key, content);
    return content;
  }

  function fail(res, err) {
    if (err instanceof ParseError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof AiError) return res.status(err.status).json({ error: err.message, code: err.code });
    const unsafe = err instanceof UnsafeUrlError ? err : err?.cause instanceof UnsafeUrlError ? err.cause : null;
    if (unsafe || err?.message?.includes("Private or internal")) return res.status(400).json({ error: "This page can't be analysed. Use a public website.", code: "page_unavailable" });
    if (err?.name === "AbortError" || err?.name === "TimeoutError") return res.status(504).json({ error: "The page took too long to respond.", code: "page_unavailable" });
    if (err?.type === "max-size") return res.status(413).json({ error: "Page is too large to analyse (max 3 MB).", code: "page_unavailable" });
    if (err?.name === "FetchError") return res.status(400).json({ error: "Could not reach the page again.", code: "page_unavailable" });
    console.error("AI route error:", err?.name || "error");
    return res.status(500).json({ error: "Something went wrong. Please try again.", code: "server_error" });
  }

  const meta = () => ({ provider: provider.info.provider, model: provider.info.model, local: provider.info.local, generatedAt: new Date().toISOString() });

  // Shared request handling: validate, find the audit, reuse recent results, run, validate output (inside service.js).
  const feature = (name, run) => async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const auditId = Number(body.auditId);
      if (!Number.isInteger(auditId) || auditId < 1) return res.status(400).json({ error: "auditId is required.", code: "bad_request" });
      if (body.keyword !== undefined && body.keyword !== null && typeof body.keyword !== "string") return res.status(400).json({ error: "keyword must be text.", code: "bad_request" });
      const keyword = cleanKeyword(body.keyword);
      if (!provider.configured) return res.status(503).json({ error: "No AI provider is configured on the server.", code: "ai_not_configured", setup: provider.info.setup });

      const audit = getAudit(auditId, req.user.id); // only the owner's audits are visible
      if (!audit) return res.status(404).json({ error: "Audit not found. Run the audit again.", code: "audit_not_found" });

      const cacheKey = `${name}:${auditId}:${keyword || ""}`;
      const fresh = body.fresh === true;
      if (!fresh) {
        const hit = results.get(cacheKey);
        if (hit) return res.json({ ...hit, fromCache: true });
      }
      if (quotaExceeded(req, res, "ai")) return; // monthly AI allowance of the plan (reused results do not count)
      const payload = { feature: name, auditId, keyword, ...meta(), ...(await run({ audit, keyword, fresh })) };
      countUse(req, "ai");
      results.set(cacheKey, payload);
      res.json(payload);
    } catch (err) {
      fail(res, err);
    }
  };

  const limit = rateLimit({ max: 12, windowMs: 60 * 1000 });

  router.get("/status", (req, res) => {
    const info = provider.info;
    res.json({
      ...info,
      features: FEATURES,
      privacy: info.configured
        ? info.local
          ? "Generating runs on a model on this server's own network. The page's text is not sent to an outside service."
          : `Generating sends the page's address (without query string), title, description, headings and up to 2,500 characters of its text to ${info.provider}, an outside service.`
        : null,
    });
  });

  router.post("/fix-assistant", requireAuth, requireFeature("ai_basic"), limit, feature("fix-assistant", ({ audit }) => explainIssues({ provider, audit })));
  router.post("/titles", requireAuth, requireFeature("ai_basic"), limit, feature("titles", async ({ audit, keyword }) => suggestTitles({ provider, audit, content: await loadContent(audit, keyword), keyword })));
  router.post("/descriptions", requireAuth, requireFeature("ai_basic"), limit, feature("descriptions", async ({ audit, keyword }) => suggestDescriptions({ provider, audit, content: await loadContent(audit, keyword), keyword })));
  router.post("/content-analysis", requireAuth, requireFeature("ai_advanced"), limit, feature("content-analysis", async ({ audit, keyword }) => {
    const content = await loadContent(audit, keyword);
    const analysis = await analyzeContent({ provider, audit, content, keyword });
    results.set(`analysis:${audit.id}:${keyword || ""}`, analysis); // lets the plan reuse it
    // Measured numbers are returned next to the AI comments so the user can tell them apart. The excerpt is not sent back.
    const { excerpt, ...metrics } = content;
    return { metrics, analysis, notMeasured: "Rankings, search volume and keyword difficulty are not measured." };
  }));
  router.post("/plan", requireAuth, requireFeature("ai_advanced"), limit, feature("plan", async ({ audit, keyword, fresh }) => {
    const content = await loadContent(audit, keyword);
    let analysis = fresh ? null : results.get(`analysis:${audit.id}:${keyword || ""}`);
    if (!analysis) {
      analysis = await analyzeContent({ provider, audit, content, keyword });
      results.set(`analysis:${audit.id}:${keyword || ""}`, analysis);
    }
    return { ...(await buildPlan({ provider, audit, content, analysis })), basedOn: "audit findings and content analysis" };
  }));

  return router;
}
