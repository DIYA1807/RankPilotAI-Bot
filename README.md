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

## AI assistant (optional)

Under every audit, the **AI assistant** section offers five tools. Nothing is sent to a model until you press a Generate button.

| Tool | What you get |
|---|---|
| Fix assistant | Each audit finding explained in plain language, a recommendation written for this page, and a copyable code snippet where useful. Severity (Critical / Warning / Info) comes from the audit, not from the AI. |
| Title ideas | Up to 5 meta titles. Character counts are measured by the server. Duplicates, keyword-stuffed and over-long options are dropped. |
| Description ideas | The same for meta descriptions. |
| Content analysis | Measured by code: word count, Flesch readability (English only), headings, most-used words, where your optional keyword appears. Commented on by the AI: readability, keyword use, headings, strengths, weaknesses, content gaps. |
| Improvement plan | One prioritised list (max 10 steps) that combines the audit findings with the content analysis. Impact and effort are AI estimates. |

The audit score is still produced only by the deterministic engine. The AI never changes it.

### Choosing a provider

The provider is an environment setting, not code. All options use the same OpenAI-style chat API.

| Option | Cost | Where your page text goes |
|---|---|---|
| **Ollama** (`AI_PROVIDER=ollama`) | Free, uses your own hardware | Stays on your network |
| **Groq** (`GROQ_API_KEY`) | Has a free tier | Sent to Groq |
| **Any OpenAI-compatible service** (`AI_PROVIDER=openai-compatible`) | Depends on the service | Sent to that service |

Free tiers have rate limits and can change or end, so check the provider's current terms. With a cloud provider, generating sends the page's address (without query string), title, description, headings and up to 2,500 characters of its text to that provider. The interface states this before you generate. With no provider configured, the section shows a setup guide and the rest of the app works as before.

```bash
# Example: local and free
ollama pull llama3.1
# server/.env
AI_PROVIDER=ollama
AI_MODEL=llama3.1
```

AI output is treated as untrusted: the server validates the structure, takes severity and issue ids from the audit, measures lengths itself, and drops unsafe code snippets. Suggestions can still be wrong, so review them before publishing. Nothing here measures Google rankings, search volume or keyword difficulty. The provider layer is tested against a fake OpenAI-compatible server, not against live Groq or Ollama.

## Dashboard

Pages (sidebar, hash routes): Overview, Website Audit, AI SEO Assistant, SEO Analytics, Audit History, Reports, Settings. Every number comes from `/api/history/stats` and saved audits; nothing is hardcoded. Websites are grouped by hostname (without `www.`). Scores, averages and trends use only audits made with the rule-based engine (`deterministic-v1`); older AI-scored audits are listed but left out of scores. Charts are plain SVG, so there are no new dependencies.

## Architecture

| Part | Technology |
|---|---|
| Frontend | React 18 + Vite, jsPDF for PDF export |
| Backend | Node.js + Express 5 |
| HTML parsing | Cheerio |
| AI summary | Groq API (`groq-sdk`), model set by `GROQ_MODEL` |
| Database | SQLite via Node's built-in `node:sqlite` (needs Node 22+) |

```
src/                       React app: App.jsx (hash routing), pages/ (7 dashboard pages), components/, hooks/, api/, utils/, styles.css
server/index.js            Express app, POST /api/audit, cache, CORS
server/routes/history.js   History endpoints (list, summary, stats, get, compare, delete)
server/utils/stats.js      Dashboard statistics computed from saved audits
server/db.js               SQLite access (all queries parameterized, ownership checks)
server/migrate.js          Migration runner; server/migrations/ holds 001-003
server/routes/reports.js   Export activity metadata
server/billing/            plans.js (plans, prices, limits), store.js (subscriptions, payments, usage), entitlements.js, providers/ (Razorpay)
server/routes/billing.js   Billing API and webhook
server/utils/seoChecks.js  Deterministic extraction, checks and scoring
server/utils/aiSummary.js  Groq summary with timeout and fallback
server/ai/provider.js      Replaceable AI provider (Groq, Ollama, OpenAI-compatible)
server/ai/service.js       AI feature functions with output validation
server/routes/ai.js        /api/ai/* routes, caching, limits
server/utils/pageContent.js  Measured content metrics (words, readability, headings)
src/components/AiAssistant.jsx  AI assistant section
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
| `AI_PROVIDER` | `groq`, `ollama` or `openai-compatible`. Optional: `GROQ_API_KEY` alone selects Groq. |
| `AI_BASE_URL` | Endpoint for `openai-compatible` (for example `https://host/v1`). Presets exist for Groq and Ollama. |
| `AI_API_KEY` | Provider key. Server only. Overrides `GROQ_API_KEY`. |
| `AI_MODEL` | Model name. Required for Ollama and openai-compatible. Overrides `GROQ_MODEL`. |
| `PORT` | Server port. Default `5000`. |
| `HOST` | Default `localhost`. Use `0.0.0.0` in Docker or on a host such as Render. |
| `ALLOWED_ORIGINS` | Comma-separated frontend origins allowed by CORS. Required in production; unset allows any localhost port. |
| `TRUST_PROXY` | Number of proxies in front of the server (for example `1`). Needed for correct per-client rate limiting behind a proxy. |
| `DB_PATH` | SQLite file location. Default `server/audits.db`. In production it is **required** and must point at a persistent disk or volume: the server refuses to start without it. |
| `DB_JOURNAL_MODE` | `delete` (default, one file, safest in OneDrive or synced folders) or `wal` (faster under heavy concurrent use; adds `-wal` and `-shm` files). |
| `ALLOW_EPHEMERAL_DB` | `true` lets a production server start without `DB_PATH` (demo only: the database is erased on every redeploy). |
| `BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP` | Automatic verified database backups (off when `BACKUP_DIR` is empty). Defaults: every 24 h, keep 7. |
| `LOG_REQUESTS` | One log line per request (method, path, status, time; no query, IP, cookies or bodies). On in production; `true`/`false` overrides. |
| `AUTO_MIGRATE` | Default on. Set `false` to apply migrations yourself with `npm run migrate`. |
| `NODE_ENV` | Set `production` on a real deployment: cookies become `Secure`, every request must arrive over HTTPS (set `TRUST_PROXY`), and the server refuses to start without `ALLOWED_ORIGINS`, `DB_PATH` and `TRUST_PROXY`. |
| `COOKIE_SAMESITE` | `lax` (default), `strict` or `none`. Use `none` only when the frontend and API are on different sites; it forces `Secure`. |
| `COOKIE_SECURE` | `true` forces the `Secure` flag outside production (for example HTTPS on localhost). |
| `SESSION_TTL_HOURS` | How long an idle session lasts. Default 168 (7 days). It renews while in use and never lasts more than 30 days. |
| `APP_URL` | Frontend address used in password reset links. Default `http://localhost:5173`. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay API keys. `rzp_test_` = test mode, `rzp_live_` = live. Payments stay off until both are set. Server only. |
| `RAZORPAY_WEBHOOK_SECRET` | Secret you type into Razorpay's webhook settings. Webhooks are rejected without it. |
| `BILLING_LIVE_ENABLED` | Must be `true` (and `NODE_ENV=production`) before live keys are accepted. Default off. |
| `BILLING_ALLOW_TEST_IN_PRODUCTION` | `true` lets a staging server in production mode use test keys. Never for real customers. |
| `BILLING_PRICES_JSON`, `BILLING_LIMITS_JSON`, `BILLING_CURRENCIES` | Your prices (paise/cents), monthly limits and offered currencies. See `server/billing/plans.js` for the shape and the placeholder defaults. |

Frontend (`.env` in the repository root): `VITE_API_URL`, the backend URL. Default `http://localhost:5000`.

## Accounts and privacy

- Sign up, sign in, sign out, profile (name, company) and change password. Passwords are hashed with scrypt (`node:crypto`, no extra dependency) and never stored or logged. Sessions are server-side, in an HttpOnly cookie; only a hash of the token is stored.
- Strong passwords: at least 10 characters with an uppercase letter, a lowercase letter and a number.
- CSRF: every state-changing request from a signed-in session must send the session's `X-CSRF-Token`, and requests from origins outside `ALLOWED_ORIGINS` are refused.
- Rate limits: failed sign-ins (5 per 15 minutes per client and email), sign-ups, reset requests and password changes.
- Forgot password gives the same answer whether or not the email has an account. Reset links work once and expire after 30 minutes. **No email provider is configured, so no email is sent.** In development the link is printed in the server terminal; in production nothing is printed. To send real email, replace `sendResetLink` in `server/auth/mailer.js` (a mail service may cost money).
- The Website Audit page works without an account, but the audit is not saved. History, analytics, reports and the AI assistant need an account, and each account only ever sees its own audits.
- Audits saved before accounts existed have no owner and stay hidden. After creating your account, claim them with `cd server` then `node scripts/claim-legacy-audits.js you@example.com`.

## Plans and billing

Three plans (Free, Pro, Business). Prices, limits and the feature list live in **one file**, `server/billing/plans.js`, and can be overridden with environment variables; the frontend gets them from `GET /api/billing/plans`. **The prices in the code are placeholders.** Set your own before you sell anything.

| | Free | Pro | Business |
|---|---|---|---|
| Audits per month | 5 | 100 | 500 |
| AI generations per month | none | 100 | 400 |
| Audit history | newest 10 (older ones are kept, hidden) | all | all |
| Basic report, copy summary | yes | yes | yes |
| Comparison with previous audit | no | yes | yes |
| PDF, HTML, JSON exports | no | yes | yes |
| AI fix assistant, title and description generator | no | yes | yes |
| Content analysis and optimisation plan ("advanced analysis") | no | no | yes |
| Priority access to new features | no | no | label only |

"Priority access" is a label: there is no separate queue or faster infrastructure for Business.

**Enforced on the server:** audit and AI allowances, AI features, comparison, history visibility and recording of exports are all checked in the API from the subscription stored in the database (HTTP 402 with a `code`). **Not enforceable on the server:** PDF, HTML and JSON files are built in the browser from an audit the user is allowed to read, so locking them is a frontend lock plus the server refusing to log the export. Moving that generation to the server would be a follow-up.

### How a payment works
1. The user picks a plan. `POST /api/billing/checkout` prices it **on the server** (the browser sends only plan, cycle and currency) and creates a Razorpay order.
2. Razorpay's checkout window opens in the browser. Card, UPI and netbanking details are typed into Razorpay's window and never reach this server.
3. The browser sends back the order id, payment id and signature to `POST /api/billing/verify`. The server checks the signature, then **asks Razorpay for the payment** and compares order, amount and currency with its own record. Only a `captured` payment starts the plan.
4. `POST /api/billing/webhook/razorpay` repeats this from Razorpay's side (signature over the raw body, each event id handled once). It finishes pending payments and covers a customer who closed the tab after paying.
5. A payment that is authorized but not yet captured stays **pending**, a failed one is recorded as **failed**; neither changes the plan.

Plans are **prepaid for one period (month or year) and do not renew automatically**. The renewal date is the end of the paid period; the customer pays again to continue (renewing early adds the new period after the running one). Auto-debit needs Razorpay Subscriptions and mandate rules for Indian cards and is not built. Upgrades (Pro to Business) take the unused part of what was paid off the new price. Downgrades and cancellations take effect at the end of the paid period; nothing is refunded automatically. When a period ends the account is on Free from that moment (checked whenever the plan is read, no background job needed) and the audits are kept.

### Test mode and live mode
Test keys (`rzp_test_`) work only outside production, and live keys (`rzp_live_`) only in production **and** with `BILLING_LIVE_ENABLED=true`, so pretend payments can never unlock a plan for real customers and live money is never taken by accident. Without keys the pricing page works and the buy buttons are disabled with a clear message.

### Setting up Razorpay (manual steps)
1. Create a Razorpay account and complete business KYC (needed for live mode, not for test mode).
2. Dashboard in **Test mode** > API Keys > generate a key pair, put them in `server/.env`.
3. Dashboard > Webhooks > add `https://YOUR-API/api/billing/webhook/razorpay` with a secret of your choice and the events `payment.captured`, `payment.failed`, `payment.authorized`, `order.paid`. For local testing use a tunnel to port 5000.
4. To accept USD from international customers, ask Razorpay to enable international payments on the account, then keep `USD` in `BILLING_CURRENCIES`. Otherwise set `BILLING_CURRENCIES=INR`.
5. Pay with Razorpay's test cards/UPI from the pricing page. When you are happy, switch to live keys on the production server and set `BILLING_LIVE_ENABLED=true`.

### Why Razorpay
It is built for Indian businesses (UPI, cards, netbanking, wallets), opens to Indian companies without an invitation, has a free test mode, and can also take international cards (about "up to 3%" for international cards plus 18% GST on the fee, per Razorpay's own pricing blog; check the current rates in your dashboard before you set prices, domestic rates were not verified here). Stripe supports many countries, but its accounts in India are currently **invite-only**, so an Indian business cannot simply sign up. The payment code is behind a small interface (`server/billing/providers/index.js`), so a Stripe adapter can be added later without touching the billing routes; it is not built.

### Giving someone a plan by hand
`cd server` then `npm run grant-plan -- you@example.com business 30`. It is recorded as provider `manual` and never as a payment.

### Billing limitations
No automatic renewal, no invoices or GST invoices, no refunds or chargeback handling in the app (do them in the Razorpay dashboard; the webhook ignores refund events), no coupons, and all existing accounts start on Free after this upgrade (use `grant-plan` for anyone who should keep paid features).

## API

| Method and path | Description |
|---|---|
| `POST /api/auth/register`, `/login`, `/logout`, `/forgot`, `/reset`, `/change-password`; `PATCH /api/auth/profile`; `GET /api/auth/me`, `/config` | Accounts (see above). `/me` returns `{ user: null }` when signed out. |
| `POST /api/audit` | Body `{ "url": "https://example.com" }`. Returns the audit. Limited to 10 requests per minute per client. |
| `GET /api/history` (all `/api/history` and AI feature routes need a session) | The 10 most recent audits. |
| `GET /api/history/summary?limit=&offset=` | Light list of saved audits (id, url, score, date, issue counts, scoring method), newest first. Default limit 200, max 1000. Returns `total`, `hasMore` and `nextOffset` for paging (`truncated` is kept for older clients). |
| `GET /api/history/stats` | Dashboard numbers computed from saved audits: totals, average score, critical issues, trend, improvement, category health. Looks at the newest 1000 audits. |
| `GET /api/history/:id` | One full saved audit (404 if missing). |
| `GET /api/history/:id/compare` | Comparison of an audit with the previous audit of the same URL (`comparison` is `null` for the first one). |
| `DELETE /api/history/:id` | Delete your own audit (its report activity is removed with it). |
| `GET /api/reports?limit=&offset=` | Your export activity (`id`, `auditId`, `format`, `createdAt`, `url`, `score`). |
| `POST /api/reports` | Body `{ "auditId": 1, "format": "json" \| "html" \| "pdf" \| "summary" }`. Records that you exported an audit. 404 for audits that are not yours. |
| `DELETE /api/reports/:id` | Delete one of your activity entries. |
| `GET /api/billing/plans` | Public. Plans, limits, prices per currency and whether payments are available (no secrets). |
| `GET /api/billing/me` | The signed-in user's plan, subscription (cycle, renewal date, cancel state), limits and usage. |
| `POST /api/billing/checkout`, `/verify`; `GET /api/billing/orders/:orderId` | Start a payment, verify it on the server, poll a pending one. |
| `GET /api/billing/payments?limit=&offset=` | Billing history (your own payments). |
| `POST /api/billing/cancel`, `/resume`, `/downgrade` | Cancel at the end of the period, undo that, or schedule Business to Pro. |
| `POST /api/billing/webhook/razorpay` | Razorpay webhook (signature required, no session). |
| `GET /api/ai/status` | Whether an AI provider is configured, which one, whether it is local, the privacy notice, and the setup guide when it is off. |
| `POST /api/ai/fix-assistant`, `/titles`, `/descriptions`, `/content-analysis`, `/plan` | Body `{ "auditId": 1, "keyword": "optional", "fresh": false }`. The server reloads the saved audit and re-fetches the page through the same SSRF guard. Results are reused for 1 hour unless `fresh` is true. 12 requests per minute per client. Errors carry a `code` such as `ai_not_configured` (503), `ai_timeout`, `ai_rate_limited`, `ai_bad_output`, `audit_not_found`. |

## Database

**SQLite** (Node's built-in `node:sqlite`) is used and kept. It already stores users, sessions and audits, needs no separate server, no account and no cost, and fits a single-server deployment. If you later need several server instances, the migration files are plain SQL and the data access is in one file (`server/db.js`), so moving to PostgreSQL is a contained job.

Tables (all queries are parameterized; foreign keys are enforced):

| Table | Holds |
|---|---|
| `users`, `sessions`, `reset_tokens` | Accounts, hashed session tokens, single-use reset tokens |
| `audits` | One row per saved audit: `user_id` (owner, cascade delete), `url`, `hostname`, `score`, `score_method`, issue counts by severity, `created_at`, and the full audit as JSON in `result` (a snapshot, so comparison works even if the rules change later) |
| `subscriptions`, `payments`, `webhook_events`, `usage_counters` | One subscription per user; every payment attempt (ids, amount, status, no card data); processed webhook ids; monthly usage |
| `reports` | Export activity metadata per user and audit: `format` (`json`, `html`, `pdf`, `summary`) and `created_at`. **The files themselves are not stored.** |
| `schema_migrations` | Which migrations were applied and when |

Indexes: `audits(user_id, id DESC)`, `audits(user_id, url, id)`, `audits(user_id, hostname)`, `reports(user_id, id DESC)`, `reports(audit_id)`, plus the account indexes.

### Migrations

Migrations live in `server/migrations/` and run **automatically when the server starts**. Each one runs in a transaction and is rolled back if it fails. Before upgrading an existing database a copy is saved next to it as `audits.db.pre-migration-<id>-<time>.bak`.

```bash
cd server
npm run migrate -- --status   # list applied and pending migrations (changes nothing)
npm run migrate               # apply pending migrations
npm run backup                # copy the database (npm run backup -- path/to/file.db)
```

To stop automatic migration in production, set `AUTO_MIGRATE=false`; the server then refuses to start while migrations are pending and tells you to run `npm run migrate`.

Production: put `DB_PATH` on a **persistent disk** (for example `/var/data/rankpilot.db`). On hosts with an ephemeral filesystem the file is lost at every deploy. Back it up with `npm run backup` (one-off) or set `BACKUP_DIR` for automatic backups; restore with `npm run restore -- <file>` (see `docs/PRODUCTION.md`).

## Deployment

Recommended low-cost setup: frontend on **Cloudflare Pages** (free), backend on **Fly.io** with a persistent volume for the SQLite file, and one domain with `app.` and `api.` subdomains (same site, so the login cookie stays `SameSite=Lax`). Render's free web service is not suitable because its filesystem is temporary and disks need a paid instance.

- Backend files: `server/Dockerfile`, `server/fly.toml`, `server/.dockerignore`. Health check: `GET /health` (`{"status":"ok","db":"ok"}`, or 503 if the database is unreachable).
- Frontend: build command `npm run build`, output `dist`, one variable `VITE_API_URL=https://api.yourdomain` (public, never a secret). `public/_headers` adds security headers; the app uses `#/` routes so refresh needs no rewrite rules.
- In production the server **refuses to start** without `ALLOWED_ORIGINS`, `DB_PATH` and `TRUST_PROXY`, so user data cannot silently end up on a temporary disk.
- Backups: `BACKUP_DIR=/data/backups` writes a verified copy every 24 h; `npm run restore -- <file> [--yes]` restores one (server stopped). Keep an off-site copy too.
- Full step-by-step guide, verified costs, environment variables, rollback and troubleshooting: **[docs/PRODUCTION.md](docs/PRODUCTION.md)**. Nothing is deployed by merely merging this code; you create the hosting accounts yourself.

## Growth, marketing and analytics (Phase 8)

Plans and drafts live in `docs/growth/` (nothing in them has been sent, posted or paid for):
[positioning](docs/growth/01-positioning.md), [SEO and content](docs/growth/02-seo-and-content.md), [acquisition and validation](docs/growth/03-acquisition-and-validation.md), [launch and 30-day calendar](docs/growth/04-launch-and-calendar.md), [revenue, budget and KPIs](docs/growth/05-revenue-budget-kpis.md).

What was added to the app:
- A public landing page at `/` for signed-out visitors (signed-in users still land on Overview). It uses live prices from `/api/billing/plans` and contains no testimonials, user counts or performance numbers.
- A public feedback page (`#/feedback`) stored in the `feedback` table.
- Cookieless analytics: `POST /api/analytics/pageview` increments a daily counter per page name (no IP, cookie or user agent is stored; Do Not Track and Global Privacy Control are respected). Audits are counted as `audit_anonymous` or `audit_member`.
- `cd server && npm run metrics -- --days 30 [--feedback]` prints visitors, signups, first audits, returning users, free-to-paid conversion, cancellations, revenue (live payments only) and feedback.
- `npm run build` also writes static pages for search engines, `robots.txt` and, when `SITE_URL` is set, `sitemap.xml` (`scripts/generate-seo.mjs`).
- Migration 005 adds `events_daily` and `feedback`.

## Security notes

- Only public `http` / `https` URLs on the default port are fetched. Private, loopback, link-local and similar addresses are rejected, the address is checked at connection time, and every redirect is validated again (max 5).
- Requests time out after 10 seconds and pages larger than 3 MB are rejected.
- The audit summary request contains only the host name, the score and the issue titles. No page content or full URL is sent.
- The AI assistant sends more (see above), only when you press Generate, and the page text is wrapped as untrusted data in the prompt. Keyword input is limited to 80 characters.
- The API key stays on the server.

## Known limitations

- Single-page audits only. Accounts are email and password only (no email verification, no two-factor sign-in), and registering with an existing email reveals that the email is taken.
- Pages that build their content with JavaScript are audited from the HTML the server sends, not the rendered page.
- AI results depend on the model you choose and can be wrong. Content analysis sees at most 2,500 characters of text, and readability is English only. The plan makes two model calls when no content analysis was generated first.
- SQLite is a single file with one writer: fine for one server, not for several instances sharing a database. Statistics look at the newest 1000 audits.
- Audit history is stored per account. Deleting an account is not offered in the app yet (the database already cascades if you remove a user).
- The rate limiter and cache are in memory, so they reset on restart and are not shared between several server instances.
- `npm audit` is clean for the frontend. The server still reports advisories in the HTML-parsing libraries behind `cheerio` (CPU cost on deeply nested pages); no non-breaking fix exists yet, so page size, timeout and rate limits are the mitigation.

## About

Built by Diya Bisht — [@DIYA1807](https://github.com/DIYA1807)
