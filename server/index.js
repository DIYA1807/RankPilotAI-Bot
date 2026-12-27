import "./preflight.js"; // must stay first: refuses to start a misconfigured production server before the database is opened
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import Groq from "groq-sdk";
import { db, saveAudit } from "./db.js";
import { requestLog } from "./utils/requestLog.js";
import { startAutoBackup } from "./utils/autoBackup.js";
import { parseHtml, ParseError } from "./utils/parsePool.js";
import { generateSummary } from "./utils/aiSummary.js";
import historyRoutes from "./routes/history.js";
import reportsRoutes from "./routes/reports.js";
import growthRoutes from "./routes/growth.js";
import { recordEvent } from "./growth.js";
import { createProvider } from "./ai/provider.js";
import { createAiRouter } from "./routes/ai.js";
import { safeFetch, UnsafeUrlError } from "./utils/safeFetch.js";
import { rateLimit } from "./utils/rateLimit.js";
import { createAuthRouter } from "./routes/auth.js";
import { createBillingRouter, handleWebhook } from "./routes/billing.js";
import { getProvider, paymentsStatus } from "./billing/providers/index.js";
import { quotaExceeded, countUse } from "./billing/entitlements.js";
import { attachUser, csrfGuard, originGuard, httpsOnlyInProduction, securityHeaders } from "./auth/middleware.js";

dotenv.config();

const app = express();

// Only when the server runs behind a proxy (Render, Railway, Nginx...). Example: TRUST_PROXY=1
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));

// Production: ALLOWED_ORIGINS=https://yoursite.com (comma separated).
// Default (development): any localhost port.
const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
    : /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;
// Production settings (ALLOWED_ORIGINS, DB_PATH, TRUST_PROXY) are checked in preflight.js before anything starts.
const isAllowedOrigin = (origin) => (Array.isArray(allowedOrigins) ? allowedOrigins.includes(origin) : allowedOrigins.test(origin));
app.use(securityHeaders);
// Health check for the hosting platform and uptime monitors. It sits before the HTTPS guard and CORS because
// platform checks reach the app over plain HTTP, directly. It reveals nothing but "up" and "database reachable".
app.get(["/health", "/api/health"], (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        db.prepare("SELECT 1").get();
        res.json({ status: "ok", db: "ok", uptimeSeconds: Math.round(process.uptime()) });
    } catch (err) {
        console.error("Health check: database error:", err?.message);
        res.status(503).json({ status: "unavailable", db: "error" });
    }
});
app.use(requestLog()); // method, path, status, duration only (production or LOG_REQUESTS=true)
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(httpsOnlyInProduction);
// Payment webhooks need the exact raw bytes (the signature is calculated over them), so this route comes
// before the JSON parser. It has no session: it is trusted only when the provider's signature is valid.
app.post("/api/billing/webhook/:provider", express.raw({ type: "*/*", limit: "200kb" }), handleWebhook);
app.use(express.json({ limit: "10kb" }));
app.use(attachUser); // sets req.user when a valid session cookie is present (never rejects)
app.use(originGuard(isAllowedOrigin));
app.use(csrfGuard);

// The audit itself is deterministic (utils/seoChecks.js). Groq only writes the summary,
// so the server also starts and audits without a key; summaries then use built-in fallback text.
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;
if (!groq) console.warn("GROQ_API_KEY is not set: audits still run, but summaries use the fallback text.");

// Cache lives OUTSIDE the route handler so it persists across requests
const cache = new Map();
const CACHE_DURATION = 60 * 60 * 1000; // 1 hour in milliseconds
const CACHE_MAX_ENTRIES = 500;

function setCache(key, data) {
    if (cache.size >= CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value); // drop the oldest entry
    }
    cache.set(key, { data, timestamp: Date.now() });
}

app.use("/api/auth", createAuthRouter());
app.use("/api/history", historyRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/billing", createBillingRouter());
app.use("/api", growthRoutes); // page-view counter and feedback form (see growth.js)

// AI assistant features (provider is chosen from the environment; see ai/provider.js)
const aiProvider = createProvider();
if (!aiProvider.configured) console.warn(`AI assistant is off: ${aiProvider.info.reason}`);
app.use("/api/ai", createAiRouter({ provider: aiProvider }));

{
    const payments = paymentsStatus(getProvider());
    console.log(payments.available ? `Payments: ${getProvider().name} in ${payments.mode} mode.` : `Payments are off: ${payments.reason}`);
}

app.post("/api/audit", rateLimit({ max: 10, windowMs: 60 * 1000 }), async (req, res) => {
    const { url } = req.body;
    if (!url || typeof url !== "string" || url.length > 2000) return res.status(400).json({ error: "URL is required" });

    try {
        // The cache is per user: a cached result carries that user's own auditId.
        const cacheKey = `${req.user?.id ?? "anon"}:${url}`;
        const cached = cache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
            return res.json({ ...cached.data, fromCache: true });
        }
        // Signed-in users have a monthly audit allowance (cached repeats and failed audits do not use it up).
        if (req.user && quotaExceeded(req, res, "audit")) return;
        const pageRes = await safeFetch(url);

        if (!pageRes.ok) {
            return res.status(400).json({ error: `Could not fetch URL (HTTP ${pageRes.status})` });
        }

        const contentType = pageRes.headers.get("content-type") || "";
        if (!contentType.includes("html")) {
            return res.status(400).json({ error: "That URL did not return an HTML page." });
        }

        const html = await pageRes.text();
        // finalUrl = the page that was actually returned after any redirects
        const finalUrl = pageRes.url || url;

        // Score, issues and passed checks are computed from the real HTML (no AI involved).
        // Parsing runs in a worker thread with a time limit, so a hostile page cannot freeze the server.
        // Only the one response header the checks read is passed across (Headers cannot be copied to a thread).
        const headers = { "x-robots-tag": pageRes.headers.get("x-robots-tag") };
        const analysis = await parseHtml("audit", html, { finalUrl, headers });

        // The AI only writes the short summary; if it fails, a plain summary is used instead.
        const { summary, source } = await generateSummary({
            client: groq,
            model: GROQ_MODEL,
            url: finalUrl,
            score: analysis.score,
            stats: analysis.stats,
            issues: analysis.issues,
        });

        const parsed = {
            score: analysis.score,
            url,
            finalUrl,
            summary,
            summarySource: source,
            issues: analysis.issues,
            passed: analysis.passed,
            stats: analysis.stats,
            extracted: analysis.extracted,
            scoreMethod: analysis.scoreMethod,
            scoreBreakdown: analysis.scoreBreakdown,
            notMeasured: analysis.notMeasured,
        };

        // Only signed-in users get the audit saved (private history, AI assistant).
        // A database problem must not fail an audit that already worked.
        if (req.user) {
            try {
                parsed.auditId = saveAudit({ ...parsed, url }, req.user.id);
            } catch (dbErr) {
                console.error("Could not save audit:", dbErr);
            }
        }

        if (req.user) countUse(req, "audit");
        recordEvent(req.user ? "audit_member" : "audit_anonymous"); // anonymous counter only, never throws
        setCache(cacheKey, parsed);

        res.json(parsed);
    } catch (err) {
        if (err instanceof ParseError) return res.status(err.status).json({ error: err.message, code: err.code });
        console.error(err);
        const unsafe = err instanceof UnsafeUrlError ? err : err.cause instanceof UnsafeUrlError ? err.cause : null;
        if (unsafe || err.message?.includes("Private or internal")) {
            return res.status(400).json({ error: "This URL can't be audited. Use a public website." });
        }
        if (err.name === "AbortError" || err.name === "TimeoutError") {
            return res.status(504).json({ error: "The site took too long to respond (10s limit)." });
        }
        if (err.type === "max-size") {
            return res.status(413).json({ error: "Page is too large to audit (max 3 MB)." });
        }
        if (err.name === "FetchError") {
            return res.status(400).json({ error: "Could not reach that URL." });
        }
        res.status(500).json({ error: "Something went wrong. Please try again." });
    }
});

// Unknown API paths and any error end here, always as JSON. Details (SQL, file paths, stack traces)
// are written to the server log only and never sent to the browser.
app.use("/api", (req, res) => res.status(404).json({ error: "Not found", code: "not_found" }));
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Request body is not valid JSON.", code: "bad_json" });
    if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large.", code: "too_large" });
    console.error("Unhandled error:", err?.name || "Error", "-", err?.message);
    res.status(500).json({ error: "Something went wrong. Please try again.", code: "server_error" });
});

const PORT = process.env.PORT || 5000;
// Set HOST=0.0.0.0 when deploying (Render, Railway, Docker...). Default: localhost only.
const HOST = process.env.HOST || "localhost";
const server = app.listen(PORT, HOST, () => console.log(`Server running on http://${HOST}:${PORT}`));

// Automatic backups: only when BACKUP_DIR is set (see docs/PRODUCTION.md).
const backups = startAutoBackup({
    db,
    dir: process.env.BACKUP_DIR,
    intervalHours: process.env.BACKUP_INTERVAL_HOURS,
    keep: Number(process.env.BACKUP_KEEP) || 7,
});

// Hosting platforms send SIGTERM on every deploy. Stop taking new requests, let running ones finish,
// close the database cleanly, then exit; after 10 seconds exit anyway.
let stopping = false;
function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received: shutting down.`);
    backups?.stop();
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => {
        try { db.close(); } catch { /* already closed */ }
        process.exit(0);
    });
    server.closeIdleConnections?.();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => console.error("Unhandled promise rejection:", reason?.message || reason));
