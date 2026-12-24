// Production configuration checks. Pure function: give it an environment object, get back problems.
//   errors   -> the server must not start (it would lose data, or not work at all)
//   warnings -> it starts, but the operator should look at them
// Used by preflight.js at start-up and by the tests. It never prints secret values.

export function checkProductionConfig(env = process.env) {
  const errors = [];
  const warnings = [];
  if (env.NODE_ENV !== "production") return { errors, warnings };

  if (!env.ALLOWED_ORIGINS) {
    errors.push("ALLOWED_ORIGINS is required when NODE_ENV=production (e.g. https://app.yoursite.com). Cookies are sent with credentials, so the exact frontend origin must be named.");
  } else {
    for (const origin of env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)) {
      if (origin === "*") errors.push('ALLOWED_ORIGINS must not be "*": credentials are sent with requests.');
      else if (!/^https:\/\//i.test(origin)) warnings.push(`ALLOWED_ORIGINS contains a non-HTTPS origin (${origin}). Fine for a staging test, not for real users.`);
      else if (origin.endsWith("/")) warnings.push(`ALLOWED_ORIGINS entry "${origin}" ends with "/". Browsers send origins without a trailing slash, so it will not match.`);
    }
  }

  if (!env.DB_PATH) {
    if (env.ALLOW_EPHEMERAL_DB === "true") {
      warnings.push("DB_PATH is not set and ALLOW_EPHEMERAL_DB=true: the database lives inside the app folder and is ERASED on every redeploy. Use this for throw-away demos only.");
    } else {
      errors.push("DB_PATH is required when NODE_ENV=production. Point it at a persistent disk or volume (e.g. DB_PATH=/data/rankpilot.db). Without it user accounts and audits are stored on a temporary filesystem and are lost on redeploy. (Throw-away demo only: ALLOW_EPHEMERAL_DB=true.)");
    }
  } else if (!/^(\/|[A-Za-z]:[\\/])/.test(env.DB_PATH)) {
    warnings.push("DB_PATH is a relative path. Use an absolute path on the persistent volume so it cannot end up in the wrong folder.");
  }

  if (!env.TRUST_PROXY) {
    errors.push("TRUST_PROXY is required when NODE_ENV=production (usually TRUST_PROXY=1). Hosting platforms terminate HTTPS in front of the app; without it every request looks like plain HTTP and is refused, and rate limits see the proxy's IP instead of the visitor's.");
  } else if (!Number.isInteger(Number(env.TRUST_PROXY)) || Number(env.TRUST_PROXY) < 1) {
    errors.push("TRUST_PROXY must be a whole number of proxy hops, 1 or more (e.g. TRUST_PROXY=1).");
  }

  if (String(env.COOKIE_SAMESITE || "").toLowerCase() === "none") {
    warnings.push("COOKIE_SAMESITE=none: only needed when the frontend and the API are on different sites. Two subdomains of one domain can use the default (lax).");
  }
  if (env.COOKIE_SECURE === "false") warnings.push("COOKIE_SECURE=false is ignored in production; cookies are always Secure there.");
  if (env.BILLING_ALLOW_TEST_IN_PRODUCTION === "true") {
    warnings.push("BILLING_ALLOW_TEST_IN_PRODUCTION=true: Razorpay TEST keys are accepted. Fine for staging; never for real customers.");
  }
  if (env.AUTO_MIGRATE === "false") warnings.push("AUTO_MIGRATE=false: run `npm run migrate` before each deploy, or the server will refuse to start.");
  if (!env.BACKUP_DIR) {
    warnings.push("BACKUP_DIR is not set: no automatic database backups. Set it (e.g. BACKUP_DIR=/data/backups) and also keep an off-site copy.");
  }
  return { errors, warnings };
}
