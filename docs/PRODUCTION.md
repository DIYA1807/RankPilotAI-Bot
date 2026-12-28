# RankPilot AI: production setup, troubleshooting and rollback

**Status: nothing is deployed yet.** This repository contains everything needed to deploy, and the deployment was
rehearsed locally (see section 9), but no hosting account has been created and no public URL exists. Do not
call the app "live" until you have deployed it and run the checklist in section 7 against the real URL.

## 1. The setup this guide uses

| Part | Where | Why |
|---|---|---|
| Frontend (React build, static files) | Cloudflare Pages (free) | Static hosting is free there; the app uses `#/` routes, so refresh and deep links need no server rules |
| Backend (Express + SQLite) | Fly.io, one machine + one volume | The database is a file, so it needs a **persistent volume**. Render's free web service has an ephemeral filesystem (data would be lost on every deploy), and Render disks need a paid instance |
| Domain | any registrar, e.g. a `.in` domain | `app.yourdomain` (frontend) and `api.yourdomain` (backend) are **the same site**, so the session cookie works with the safest setting (`SameSite=Lax`) |

SQLite means exactly **one backend machine**. Do not scale the backend to 2+ machines.

## 2. Costs (checked on the providers' own pages on 2026-12-24; prices change, re-check before you pay)

| Item | Verified price | Source |
|---|---|---|
| Cloudflare Pages Free plan | $0. Limits: 500 builds/month, 20,000 files/site, 25 MiB/file, 100 custom domains/project (bandwidth limit not stated on the page I read) | developers.cloudflare.com/pages/platform/limits |
| Fly.io Free plan | No monthly platform fee. Card required; includes $5 of usage per month (limits: 3 Machines, 5 GB volumes). New accounts get a $1 credit that expires in 7 days | docs.fly.io/about/pricing |
| Fly machine `shared-cpu-1x` | 256 MB $2.19/mo, 512 MB $3.69/mo (Ashburn/Secaucus); 1 GB $6.70 (Ashburn) vs $8.50 (Singapore). **512 MB in Singapore is not listed**; at the 1 GB ratio (+27%) I estimate about $4.7 (an estimate, not a quote) | same |
| Fly volume | $0.15 per GB per month (1 GB = $0.15). Snapshots $0.08/GB/month, first 10 GB free | same |
| Render (alternative) | Free web service: ephemeral filesystem, no disks. Smallest paid instance (<1 CPU, 512 MB) $7/mo, disk $0.25/GB/mo, so about $7.25/mo | render.com/docs/free, render.com/pricing, render.com/docs/disks |
| `.in` domain | Hostinger: renewal ₹899/year (first year ₹1 only with a 3-year term, ₹1,799 due today, promotional). Namecheap: $11.98/year renewal ($9.98 on sale) | hostinger.com/in/tld/in-domain, namecheap.com |

**Expected monthly cost:** roughly $0–5 for hosting (the Fly $5 allowance covers about this much; the exact amount depends on the
region and size Fly shows you when you deploy) plus the domain (about ₹75/month if you pay ₹899/year). Razorpay has no
monthly fee but charges per transaction (see the Phase 6 notes in the README). Groq/other AI providers: separate and optional.
Nothing is started until you run the commands below; Fly shows the price before it creates anything.

## 3. Environment variables

**Backend (non-secrets are already in `server/fly.toml`; secrets via `fly secrets set`).** Full list with comments: `server/.env.example`.

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV=production` | yes | Secure cookies, HTTPS only, strict start-up checks |
| `ALLOWED_ORIGINS` | yes | e.g. `https://app.yourdomain.in`. Exact origin, no trailing slash, never `*` |
| `DB_PATH` | yes | `/data/rankpilot.db` (on the volume). The server refuses to start without it |
| `TRUST_PROXY=1` | yes | Fly terminates HTTPS in front of the app |
| `HOST=0.0.0.0`, `PORT=8080` | yes on Fly | already in `fly.toml` |
| `APP_URL` | yes | `https://app.yourdomain.in` (used in links) |
| `BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP` | recommended | `/data/backups`, 24, 7 |
| `GROQ_API_KEY` (or `AI_*`) | optional | AI summaries/assistant. Without it audits still work |
| `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET` | optional | Payments are off until set. Use **test** keys first |
| `BILLING_ALLOW_TEST_IN_PRODUCTION=true` | only for staging with test keys | never for real customers |
| `BILLING_LIVE_ENABLED=true` | only when YOU decide to take real money | not before end-to-end tests |

**Frontend (Cloudflare Pages build settings):** `VITE_API_URL=https://api.yourdomain.in`. It is public by design; never put secrets in it.

## 4. Deploy steps (you run these; none of them has been run for you)

### 4.1 Push the code
Apply the patch, push the branch, open the pull request and merge it (your normal Git steps). The branch is `feature/phase7-deployment`.

### 4.2 Backend on Fly.io
1. Create a Fly.io account and add a card (needed for the free allowance). Install `flyctl` (see fly.io/docs/flyctl/install) and run `fly auth login`.
2. In PowerShell: `cd C:\Users\asd\OneDrive\Desktop\PROJECT\rankpilot\server`
3. Edit `fly.toml`: change `app = "rankpilot-api-CHANGE-ME"` to a unique name. Region `sin` (Singapore) is the closest India-side region listed in Fly's docs.
4. `fly launch --no-deploy --copy-config` (answer **No** to databases/Redis; keep the existing `fly.toml`).
5. `fly volumes create rankpilot_data --size 1 --region sin` (this is the persistent disk).
6. Secrets (replace the values; Fly stores them encrypted, they never go in Git):
   `fly secrets set ALLOWED_ORIGINS=https://app.yourdomain.in APP_URL=https://app.yourdomain.in GROQ_API_KEY=...`
   (add the `RAZORPAY_*` test keys later, see 4.5)
7. `fly deploy`.
8. Verify: open `https://<your-app>.fly.dev/health`. You must see `{"status":"ok","db":"ok",...}`. Only then continue.
9. Make sure there is exactly one machine (`fly status`) and that `fly logs` shows `[backup] every 24h to /data/backups`.

### 4.3 Frontend on Cloudflare Pages
1. Create a free Cloudflare account, Workers & Pages, Create, Pages, Connect to Git, choose the GitHub repo `DIYA1807/RankPilotAI-Bot`, branch `main`.
2. Build command `npm run build`, build output directory `dist`, root directory `/` (repo root).
3. Environment variables: `VITE_API_URL=https://api.yourdomain.in` (or temporarily your `fly.dev` URL) and `NODE_VERSION=22`.
4. Deploy. Open the `*.pages.dev` URL, then test refresh on `/#/pricing`.

### 4.4 Domain and HTTPS
1. Buy a domain at a registrar (costs in section 2).
2. Pages: Custom domains, add `app.yourdomain.in` (Cloudflare shows the DNS record; HTTPS is automatic).
3. Fly: `fly certs add api.yourdomain.in`, then create the DNS record Fly shows (usually a CNAME to `<your-app>.fly.dev`). The HTTPS certificate is automatic. Check with `fly certs show api.yourdomain.in`.
4. Make sure `ALLOWED_ORIGINS`/`APP_URL` (Fly secrets) and `VITE_API_URL` (Pages) use the final `https://` addresses, then redeploy both.
5. Keep `COOKIE_SAMESITE` unset: `app.` and `api.` of one domain are the same site, so the default `lax` works. (A frontend on `*.pages.dev` with a backend on `*.fly.dev` is **cross-site**; browsers may then block the login cookie. Use the custom domain for real users.)

### 4.5 Payments (stay in test mode)
Add Razorpay **test** keys as Fly secrets and set `BILLING_ALLOW_TEST_IN_PRODUCTION=true`, then in the Razorpay dashboard add the webhook
`https://api.yourdomain.in/api/billing/webhook/razorpay` with the same webhook secret. Test with Razorpay's test cards.
Do **not** set `BILLING_LIVE_ENABLED=true` or use `rzp_live_` keys until you have decided to take real payments.

## 5. Database, backups and restore

* Data lives in `/data/rankpilot.db` on the Fly volume. The server refuses to start in production without `DB_PATH`, and warns if the folder does not look like a mounted volume.
* Migrations run automatically on start (`AUTO_MIGRATE`, default). Before upgrading an existing database a `*.pre-migration-<id>-<time>.bak` copy is made next to it.
* **Automatic backups:** daily to `/data/backups` (`rankpilot-YYYYMMDD-HHMMSS.db`), each verified with `PRAGMA integrity_check`; the newest 7 are kept.
* **These are on the same volume.** They protect against mistakes and corruption, not against losing the volume. Copy them off-site regularly, e.g. `fly ssh sftp shell` and `get /data/backups/<file>` to your PC (check `fly ssh sftp --help`), or on demand `fly ssh console -C "node scripts/backup-db.js /data/backups/manual.db"`.
* **Restore** (tested locally on a stopped server): `npm run restore -- <backup-file>` first checks the file and changes nothing; add `--yes` to replace the database. The old database is kept as `<db>.before-restore-<time>`, so a restore can be undone. The server must be stopped while restoring.
  * The restore refuses to run while the server, a backup, a migration or another restore holds the database (`<db>.lock`, released automatically if a process dies). An older version of the app does not take this lock, so still stop the server.
  * The backup is copied and checked first, and swapped in with one rename. If the process is killed, the database is either the old one or the restored one; the next start logs which.
  * A restore brings back the sessions, passwords and reset tokens as they were at backup time.
  * Leave room for about three extra copies of the database while restoring.
  **On Fly this has not been tested.** A running Fly machine restarts when its process stops, so plan it as: stop the machine (`fly machine stop`), start a one-off machine with the same volume that runs the restore command (see `fly machine run --help`), then start the app machine again. Practise this once with a throw-away app before you need it.

## 6. Rollback

* **Frontend:** Cloudflare Pages, your project, Deployments, pick the last good deployment, Rollback (instant, no rebuild).
* **Backend code:** `fly releases` lists releases; redeploy the previous image (`fly deploy --image <previous image>`; image names are shown by `fly releases --image`). The database is not touched by a code rollback.
* **A release that added a database migration:** old code may not understand the new schema. Stop the app, restore the `*.pre-migration-*.bak` (or the latest verified backup) as in section 5, then deploy the old code.
* **Bad data change / corruption:** restore the newest good backup (section 5).
* **Payments:** to switch payments off immediately, remove the Razorpay secrets (`fly secrets unset RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET`); the app keeps working without payments.

## 7. Post-deploy checklist (run against your real URLs before announcing anything)

1. `https://api.yourdomain.in/health` returns `{"status":"ok","db":"ok"}`.
2. `https://app.yourdomain.in/#/pricing` loads; refresh keeps the page; no red errors in the browser console.
3. Sign up, sign out, sign in. In browser dev tools the `rp_session` cookie is HttpOnly, Secure, SameSite Lax.
4. Run an audit of a real public site; it appears in History after a page refresh; run it twice and open the comparison.
5. Download JSON, HTML and PDF.
6. With a Pro plan (granted via `fly ssh console -C "npm run grant-plan -- you@email pro 30"`) try the AI assistant.
7. Payments (test keys only): Razorpay test payment; the plan activates only after server-side verification/webhook.
8. Open the site on a phone. Create a second account and confirm it sees none of the first account's audits.
9. `fly deploy` once more and confirm accounts and audits are still there (proves the volume works).
10. Check `fly logs`: request lines contain method, path, status and time only.

## 8. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Server exits at start with `[config] error: DB_PATH is required` | Set `DB_PATH=/data/rankpilot.db` and mount the volume at `/data` |
| `[config] error: ... cannot be created or written to` | Volume not attached or wrong path: `fly volumes list`, check `[[mounts]]` in `fly.toml` |
| Warning "does not look like a mounted persistent volume" | The folder is on the container's temporary disk. Do not use real data until fixed |
| `ALLOWED_ORIGINS is required` / `must not be "*"` | `fly secrets set ALLOWED_ORIGINS=https://app.yourdomain.in` |
| `TRUST_PROXY is required` | `TRUST_PROXY=1` (already in `fly.toml`) |
| Every API call returns 426 | HTTPS not detected: `TRUST_PROXY` missing, or you are calling the machine over plain HTTP |
| Browser shows a CORS error | `ALLOWED_ORIGINS` differs from the page's exact origin (scheme, host, no trailing slash) |
| Login works but you are signed out on the next click | Cookie blocked: frontend and API are on different sites (e.g. `pages.dev` + `fly.dev`). Use `app.` and `api.` of one domain |
| Everyone gets 429 "Too many..." | Proxy IP being counted: `TRUST_PROXY=1` missing |
| Health check failing on Fly | `fly logs`; usually a crash at start (config errors above) or the volume not mounted |
| "Payments are off" | Razorpay secrets not set (expected until you add them) |
| "This URL can't be audited" | The SSRF guard refuses private/internal addresses by design; only public websites work |
| AI assistant shows the setup guide | No AI key configured (`GROQ_API_KEY` or `AI_*`) |
| Cloudflare build fails with a Node error | Set `NODE_VERSION=22` (the repo also has a `.node-version` file) |
| Password reset emails never arrive | There is no email provider yet (known limitation, section 10) |
| Data disappeared after a deploy | `DB_PATH` was not on the volume. Restore the newest backup from the volume or your off-site copy |

## 9. What was tested, and what was not

Tested in the build sandbox: the full server test suite; a local rehearsal that ran the backend with `NODE_ENV=production`
behind a local TLS proxy, frontend and API on two origins of one site, driven by a real browser (sign-up, sign-in, sign-out,
expired session, history after reload, comparison, JSON/HTML/PDF exports, AI assistant through a fake provider, plan gating, test-mode
billing endpoints, CORS, CSRF, SSRF blocking, rate limits, data isolation between two users, 390px mobile layout), restart persistence,
automatic backup and a restore drill.

**Not tested** (impossible from the build sandbox): a real deployment on Fly.io or Cloudflare Pages, the Docker image build (no Docker daemon was available),
real DNS/certificates, auditing a live public website (outbound DNS is blocked there; audit logic is covered by unit tests and seeded audits),
the real Razorpay checkout window and real Razorpay test keys, and the restore procedure on Fly.

## 10. Known limitations

* No email provider: password-reset links cannot be delivered in production. Add one (it may cost money, so it needs your approval) before promising self-service resets.
* Backups on the same volume are not off-site backups (section 5).
* SQLite means a single backend machine; moving to PostgreSQL is the path to scaling out.
* `npm audit` still reports advisories in the HTML-parsing libraries used by `cheerio`. Fetched pages are parsed in a worker thread with limits on size (3 MB), nesting depth (512), element count, memory and time (`PARSE_TIMEOUT_MS`, default 5 s; 15 s for AI content analysis), so a hostile page cannot block the server. One page is parsed at a time by default (`PARSE_CONCURRENCY`). Heavy traffic of slow pages can still fill the parsing queue (users then get "busy"). Re-check `npm audit` periodically.
* No Content-Security-Policy yet (Razorpay's checkout needs script/frame allowances; add one after testing with real test keys). Other security headers are set in `public/_headers` and by the backend.
