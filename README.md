# RankPilot AI

A web app that audits the on-page SEO of a public web page. Enter a URL and it fetches the page, runs a fixed set of checks on the HTML, and returns a 0–100 score with prioritised issues, fixes and copyable code snippets.

The score and every finding come from deterministic code in `server/utils/seoChecks.js`, so the same page always gets the same result. The AI model (Groq) is used only to write a 2–3 sentence summary; if it is unavailable the app uses a plain-text summary built from the same findings.

## What it does

- Audits one URL at a time: title, meta description, canonical, robots (meta tag and `X-Robots-Tag` header), `html lang`, viewport, HTTPS, headings (H1 / skipped levels / empty), images (missing, empty and non-descriptive alt text), links (internal, external, empty or generic anchor text), Open Graph, Twitter Card and JSON-LD.
- Classifies findings as Critical, Warning or Info, with a fix and, where useful, a code snippet. Passed checks are listed too.
- Filters by category and severity, copies a text report, exports JSON, HTML and PDF.
- Saves each audit in SQLite, lists recent audits and compares an audit with the previous one for the same URL.
- Caches results per URL for 1 hour, limits audits to 10 per minute per client, and blocks private and internal addresses (SSRF protection).

### How the score works

`score = 100 − 15 per critical − 7 per warning − 2 per info`, never below 0. The exact deductions are returned with every audit (`scoreBreakdown`). Audits saved before this scoring was introduced were scored by the AI, so comparing them with a new audit shows "not comparable" instead of a score change.

### What it does not measure

Each result lists this under "Not measured by this audit":

- Page speed and Core Web Vitals
- Broken links (links are counted, not requested)
- `robots.txt` and `sitemap.xml`
- Search rankings, keyword volume or competition
- Content added by JavaScript after the page loads (only the HTML the server returns is read)

Title and description lengths (30–60 and 70–160 characters) are guidelines, not limits set by search engines, which truncate by pixel width.

## Architecture

| Part | Technology |
|---|---|
| Frontend | React 18 + Vite, jsPDF for PDF export |
| Backend | Node.js + Express 5 |
| HTML parsing | Cheerio |
| AI summary | Groq API (`groq-sdk`), model set by `GROQ_MODEL` |
| Database | SQLite via Node's built-in `node:sqlite` (needs Node 22+) |

```
src/                       React app (App.jsx, components/, api/, utils/)
server/index.js            Express app, POST /api/audit, cache, CORS
server/routes/history.js   History endpoints
server/db.js               SQLite access
server/utils/seoChecks.js  Deterministic extraction, checks and scoring
server/utils/aiSummary.js  Groq summary with timeout and fallback
server/utils/safeFetch.js  SSRF-safe page fetching
server/utils/rateLimit.js  In-memory rate limiter
server/utils/issueKeys.js  Audit-to-audit comparison
server/test/               Automated tests
```

## Run locally

Requirements: Node.js 22 or newer.

```bash
# 1. Backend
cd server
cp .env.example .env        # add GROQ_API_KEY (optional, see below)
npm install
npm run dev                 # http://localhost:5000

# 2. Frontend (new terminal, from the repository root)
npm install
npm run dev                 # http://localhost:5173
```

Without `GROQ_API_KEY` the server still starts and audits normally; only the summary text falls back to the built-in version. Get a key at https://console.groq.com.

### Tests

```bash
cd server
npm test
```

The tests cover the check engine, the AI fallback paths and the Express API (validation, SSRF rejection, redirects, unreachable and non-HTML pages, history, old-record compatibility and rate limiting). They use a stubbed page fetch, a temporary database and no network or API key.

## Environment variables

Backend (`server/.env`):

| Variable | Purpose |
|---|---|
| `GROQ_API_KEY` | Groq key for the summary. Optional. Never put it in frontend code. |
| `GROQ_MODEL` | Groq model name. Default `openai/gpt-oss-120b`. |
| `PORT` | Server port. Default `5000`. |
| `HOST` | Default `localhost`. Use `0.0.0.0` in Docker or on a host such as Render. |
| `ALLOWED_ORIGINS` | Comma-separated frontend origins allowed by CORS. Required in production; unset allows any localhost port. |
| `TRUST_PROXY` | Number of proxies in front of the server (for example `1`). Needed for correct per-client rate limiting behind a proxy. |
| `DB_PATH` | SQLite file location. Default `server/audits.db`. |

Frontend (`.env` in the repository root): `VITE_API_URL`, the backend URL. Default `http://localhost:5000`.

## API

| Method and path | Description |
|---|---|
| `POST /api/audit` | Body `{ "url": "https://example.com" }`. Returns the audit. Limited to 10 requests per minute per client. |
| `GET /api/history` | The 10 most recent audits. |
| `GET /api/history/:id/compare` | Comparison of an audit with the previous audit of the same URL (`comparison` is `null` for the first one). |
| `DELETE /api/history/:id` | Delete an audit. |

## Database

One table, `audits` (`id`, `url`, `score`, `created_at`, `result` as JSON). It is created automatically on first start. No migration is needed for this version: new fields are stored inside the JSON `result`, and older records still load.

## Security notes

- Only public `http` / `https` URLs on the default port are fetched. Private, loopback, link-local and similar addresses are rejected, the address is checked at connection time, and every redirect is validated again (max 5).
- Requests time out after 10 seconds and pages larger than 3 MB are rejected.
- The AI request contains only the host name, the score and the issue titles. No page content or full URL is sent.
- The API key stays on the server.

## Known limitations

- Single-page audits only. There are no user accounts, plans or usage limits yet, and history is shared by everyone using the same server.
- Pages that build their content with JavaScript are audited from the HTML the server sends, not the rendered page.
- The rate limiter and cache are in memory, so they reset on restart and are not shared between several server instances.
- Dependency audits currently report vulnerabilities in the server's production dependencies. They are tracked for a follow-up and are not fixed in this change.

## About

Built by Diya Bisht — [@DIYA1807](https://github.com/DIYA1807)
