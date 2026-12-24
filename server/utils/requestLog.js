// One log line per finished request, without anything sensitive:
// method, path (no query string; long token-like segments masked), status and duration.
// No IP address, cookies, headers or bodies are ever logged.
// On when NODE_ENV=production (JSON lines, easy for hosting log tools) or LOG_REQUESTS=true (readable text).
// LOG_REQUESTS=false turns it off.

const SKIP = new Set(["/health"]);

export function safePath(path) {
  return String(path || "/")
    .split("/")
    .map((seg) => (seg.length >= 24 && /^[A-Za-z0-9_-]+$/.test(seg) ? ":redacted" : seg))
    .join("/")
    .slice(0, 200);
}

export function requestLog(env = process.env, write = (line) => console.log(line)) {
  const on = env.LOG_REQUESTS ? env.LOG_REQUESTS === "true" : env.NODE_ENV === "production";
  if (!on) return (req, res, next) => next();
  const json = env.NODE_ENV === "production";
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const path = safePath(req.baseUrl + req.path);
      if (SKIP.has(path)) return;
      const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
      write(json
        ? JSON.stringify({ t: new Date().toISOString(), type: "request", method: req.method, path, status: res.statusCode, ms })
        : `${req.method} ${path} ${res.statusCode} ${ms}ms`);
    });
    next();
  };
}
