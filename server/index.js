import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import Groq from "groq-sdk";
import { saveAudit } from "./db.js";
import { analyzeHtml } from "./utils/seoChecks.js";
import { generateSummary } from "./utils/aiSummary.js";
import historyRoutes from "./routes/history.js";
import { createProvider } from "./ai/provider.js";
import { createAiRouter } from "./routes/ai.js";
import { safeFetch, UnsafeUrlError } from "./utils/safeFetch.js";
import { rateLimit } from "./utils/rateLimit.js";

dotenv.config();

const app = express();

// Only when the server runs behind a proxy (Render, Railway, Nginx...). Example: TRUST_PROXY=1
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));

// Production: ALLOWED_ORIGINS=https://yoursite.com (comma separated).
// Default (development): any localhost port.
const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
    : /^http:\/\/(localhost|127\.0\.0\.1):\d+$/;
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: "10kb" }));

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

app.use("/api/history", historyRoutes);

// AI assistant features (provider is chosen from the environment; see ai/provider.js)
const aiProvider = createProvider();
if (!aiProvider.configured) console.warn(`AI assistant is off: ${aiProvider.info.reason}`);
app.use("/api/ai", createAiRouter({ provider: aiProvider }));

app.post("/api/audit", rateLimit({ max: 10, windowMs: 60 * 1000 }), async (req, res) => {
    const { url } = req.body;
    if (!url || typeof url !== "string" || url.length > 2000) return res.status(400).json({ error: "URL is required" });

    try {
        const cached = cache.get(url);
        if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
            return res.json({ ...cached.data, fromCache: true });
        }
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
        const analysis = analyzeHtml(html, { finalUrl, headers: pageRes.headers });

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

        // A database problem must not fail an audit that already worked
        try {
            parsed.auditId = saveAudit({ ...parsed, url });
        } catch (dbErr) {
            console.error("Could not save audit:", dbErr);
        }

        setCache(url, parsed);

        res.json(parsed);
    } catch (err) {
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

const PORT = process.env.PORT || 5000;
// Set HOST=0.0.0.0 when deploying (Render, Railway, Docker...). Default: localhost only.
const HOST = process.env.HOST || "localhost";
app.listen(PORT, HOST, () => console.log(`Server running on http://${HOST}:${PORT}`));
